import { Router } from 'express'
import crypto from 'node:crypto'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix } from '../lib/fastCache.js'
import { getProductHsnMap, enrichItemsWithCache } from '../lib/productCache.js'
import { clearProductsCache } from './products.js'
import { deductStockForItemsBatch, insertBillItemsBatch } from '../lib/batchHelpers.js'

export async function clearBillingCache(userId) {
  try {
    // Clear memory caches immediately (sync, instant)
    clearMemoryCachePrefix('billing:')
    clearMemoryCachePrefix('reports:')
    clearMemoryCachePrefix(`profit_margin:${userId || ''}`)
    clearMemoryCachePrefix(`orders:${userId || ''}:`)

    // Clear Redis in parallel
    const tasks = [
      deleteCachedPattern(redis, 'reports:*'),
    ]
    if (userId) {
      tasks.push(
        deleteCachedPattern(redis, `billing:list:${userId}:*`),
        deleteCachedPattern(redis, `billing:summary:${userId}:*`),
        deleteCachedPattern(redis, `billing:daily-stats:${userId}:*`),
        deleteCachedPattern(redis, `billing:item:${userId}:*`),
        deleteCachedPattern(redis, `profit_margin:${userId}*`),
        deleteCachedPattern(redis, `orders:${userId}:*`),
      )
    } else {
      tasks.push(
        deleteCachedPattern(redis, 'billing:*'),
        deleteCachedPattern(redis, 'profit_margin:*'),
        deleteCachedPattern(redis, 'orders:*'),
      )
    }
    await Promise.all(tasks)
  } catch (err) {
    console.warn('[Billing Cache Clear Warning]', err.message)
  }
}


const router = Router()
router.use(requireAuth)

let ensureBillingSchemaPromise

async function ensureBillingSchema() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bills'
         AND column_name IN ('bill_number','created_by_name','created_by_email','created_by_role')) AS b_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'shop_profiles'
         AND column_name = 'address') AS sp_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products'
         AND column_name = 'loose_kg') AS p_col
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.b_cols) === 4 && Number(row?.sp_col) === 1 && Number(row?.p_col) === 1) {
    return
  }

  await query(`
    ALTER TABLE bill_items ALTER COLUMN quantity TYPE NUMERIC(10, 2) USING quantity::numeric(10, 2);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS bill_number VARCHAR(50);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
    ALTER TABLE bills DROP CONSTRAINT IF EXISTS bills_customer_id_fkey;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS loose_kg NUMERIC(10, 2) DEFAULT 0;
    CREATE INDEX IF NOT EXISTS idx_bills_user_id_status ON bills (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_bills_user_id_created_at ON bills (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items (bill_id);
    CREATE INDEX IF NOT EXISTS idx_products_user_id_name ON products (user_id, name);
  `)
}

router.use(async (_req, _res, next) => {
  try {
    ensureBillingSchemaPromise ||= ensureBillingSchema().catch((err) => {
      ensureBillingSchemaPromise = null
      console.warn('[Billing Schema Warning]', err.message)
      throw err
    })
    await ensureBillingSchemaPromise
    next()
  } catch (err) {
    next(err)
  }
})

import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'

function buildBillingWhere(queryObj, userId, includeStatus = true) {
  const { status, search, date, month, year, startDate, endDate } = queryObj
  const params = [userId]
  const conditions = ["(b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')"]

  if (includeStatus && status && status !== 'all') {
    params.push(status)
    conditions.push(`b.status = $${params.length}`)
  }

  if (search?.trim()) {
    params.push(`%${search.trim()}%`)
    conditions.push(`(
      COALESCE(p.name, '') ILIKE $${params.length} 
      OR COALESCE(b.bill_number, '') ILIKE $${params.length} 
      OR COALESCE(b.order_number, '') ILIKE $${params.length} 
      OR CAST(b.id AS TEXT) ILIKE $${params.length}
    )`)
  }

  if (date) {
    params.push(date)
    conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $${params.length}::date`)
  } else {
    if (year) {
      params.push(Number.parseInt(year, 10))
      conditions.push(`EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $${params.length}`)
    }
    if (month) {
      params.push(Number.parseInt(month, 10))
      conditions.push(`EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $${params.length}`)
    }
    if (startDate) {
      params.push(startDate)
      conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $${params.length}::date`)
    }
    if (endDate) {
      params.push(endDate)
      conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $${params.length}::date`)
    }
  }

  return { where: `WHERE ${conditions.join(' AND ')}`, params }
}

function resolveBillingSort(sort) {
  if (sort === 'id_asc') return 'b.id ASC'
  if (sort === 'id_desc') return 'b.id DESC'
  if (sort === 'amount_asc') return 'b.amount ASC, b.id DESC'
  if (sort === 'amount_desc') return 'b.amount DESC, b.id DESC'
  return 'b.created_at DESC, b.id DESC'
}

async function fetchBillsWithCursor({ where, params, cursor, limit, orderCol }) {
  const cursorParams = [...params]
  const cursorConditions = [where ? where.replace(/^WHERE /, '') : '']
  if (cursor.created_at && cursor.id) {
    cursorParams.push(cursor.created_at, cursor.id)
    cursorConditions.push(`(b.created_at, b.id) < ($${cursorParams.length - 1}, $${cursorParams.length})`)
  }
  const cursorWhere = `WHERE ${cursorConditions.filter(Boolean).join(' AND ')}`
  cursorParams.push(limit + 1)

  const { rows } = await query(
    `SELECT b.*,
       COALESCE(p.name, 'General Customer') AS customer_name,
       COALESCE(p.phone, '') AS customer_phone,
       COALESCE(NULLIF(TRIM(b.created_by_name), 'Admin'), NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''), sp.shop_name, 'Admin') AS created_by_name,
       CASE WHEN b.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
       COALESCE(b.created_by_email, sp.email, '') AS created_by_email,
       sp.shop_name,
       sp.gstin AS shop_gstin,
       sp.phone AS shop_phone
     FROM bills b
     LEFT JOIN people p ON b.customer_id = p.id
     LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
     ${cursorWhere} ORDER BY ${orderCol}
     LIMIT $${cursorParams.length}`,
    cursorParams
  )

  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()
  const nextCursor = (hasNextPage && rows.length > 0)
    ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id })
    : null

  return { data: rows, limit, hasNextPage, nextCursor }
}

async function fetchBillsWithOffset({ where, params, page, limit, offset, orderCol }) {
  const countParams = [...params]
  const listParams = [...params, limit, offset]

  const [count, listRes] = await Promise.all([
    query(
      `SELECT COUNT(*) FROM bills b 
       LEFT JOIN people p ON b.customer_id = p.id
       ${where}`,
      countParams
    ),
    query(
      `SELECT b.*,
         COALESCE(p.name, 'General Customer') AS customer_name,
         COALESCE(p.phone, '') AS customer_phone,
         COALESCE(NULLIF(TRIM(b.created_by_name), 'Admin'), NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''), sp.shop_name, 'Admin') AS created_by_name,
         CASE WHEN b.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
         COALESCE(b.created_by_email, sp.email, '') AS created_by_email,
         sp.shop_name,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone
       FROM bills b
       LEFT JOIN people p ON b.customer_id = p.id
       LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
       ${where} ORDER BY ${orderCol}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    )
  ])

  const total = Number.parseInt(count.rows[0]?.count, 10) || 0
  const totalPages = Math.ceil(total / limit) || 1
  const rows = listRes.rows || []

  const hasNextPage = page < totalPages
  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null
  const nextCursor = (hasNextPage && lastRow)
    ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id })
    : null

  return {
    data: rows,
    total,
    page,
    limit,
    totalPages,
    hasNextPage,
    nextCursor
  }
}

/* GET /api/billing?status=paid|unpaid&date=YYYY-MM-DD&month=1-12&year=2026 */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { page, limit, offset, cursor } = parsePaginationParams(req.query, 20)
  const { sort, status, search, date, month, year, startDate, endDate, _t } = req.query
  const cacheKey = (!search && !cursor && !_t)
    ? `billing:list:${userId}:${status || 'all'}:${sort || 'default'}:${date || ''}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}:${page}:${limit}`
    : null

  const { where, params } = buildBillingWhere(req.query, userId, true)
  const orderCol = resolveBillingSort(sort)

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }

    if (cursor) {
      const cursorResult = await fetchBillsWithCursor({ where, params, cursor, limit, orderCol })
      return res.json(cursorResult)
    }

    const offsetResult = await fetchBillsWithOffset({ where, params, page, limit, offset, orderCol })
    if (cacheKey) void setCached(redis, cacheKey, offsetResult, 30)

    res.json(offsetResult)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/billing/summary — paid/unpaid totals with optional date/month/year filters */
router.get('/summary', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { search, date, month, year, startDate, endDate, _t } = req.query
  const cacheKey = (!search && !_t)
    ? `billing:summary:${userId}:${date || ''}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}`
    : null
  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }
    const { where, params } = buildBillingWhere(req.query, userId, false)
    const { rows } = await query(
      `SELECT b.status, COUNT(*) AS count, COALESCE(SUM(b.amount),0) AS total
       FROM bills b
       LEFT JOIN people p ON b.customer_id = p.id
       ${where} GROUP BY b.status`,
      params
    )
    if (cacheKey) void setCached(redis, cacheKey, rows, 30)
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/billing/daily-stats — bills grouped by day: count, revenue, paid count, pending count */
router.get('/daily-stats', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { month, year, startDate, endDate, _t } = req.query
  const cacheKey = !_t
    ? `billing:daily-stats:${userId}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}`
    : null

  const params = [userId]
  const conditions = ["(b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')"]

  if (startDate) {
    params.push(startDate)
    conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $${params.length}::date`)
  }
  if (endDate) {
    params.push(endDate)
    conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $${params.length}::date`)
  }
  if (!startDate && year) {
    params.push(Number.parseInt(year, 10))
    conditions.push(`EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $${params.length}`)
  }
  if (!startDate && month) {
    params.push(Number.parseInt(month, 10))
    conditions.push(`EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $${params.length}`)
  }

  // Default: last 30 days if no date range given
  if (!startDate && !endDate && !month && !year) {
    conditions.push(`(b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= (CURRENT_DATE - INTERVAL '29 days')`)
  }

  const where = `WHERE ${conditions.join(' AND ')}`

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }
    const { rows } = await query(
      `SELECT
         (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS day,
         COUNT(*) AS total_bills,
         COALESCE(SUM(b.amount), 0) AS total_revenue,
         COUNT(*) FILTER (WHERE b.status = 'paid') AS paid_count,
         COALESCE(SUM(b.amount) FILTER (WHERE b.status = 'paid'), 0) AS paid_revenue,
         COUNT(*) FILTER (WHERE b.status = 'unpaid') AS pending_count,
         COALESCE(SUM(b.amount) FILTER (WHERE b.status = 'unpaid'), 0) AS pending_revenue
       FROM bills b
       ${where}
       GROUP BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date
       ORDER BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date DESC`,
      params
    )
    if (cacheKey) void setCached(redis, cacheKey, rows, 60)
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/billing/:id */
router.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const cacheKey = `billing:item:${userId}:${req.params.id}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)
    const { rows } = await query(
      `SELECT b.*,
         COALESCE(p.name, 'General Customer') AS customer_name,
         COALESCE(p.phone, '') AS customer_phone,
         sp.shop_name,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone
       FROM bills b
       LEFT JOIN people p ON b.customer_id = p.id
       LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
       WHERE b.id=$1 AND (b.user_id::text = $2::text OR b.user_id = 'default-user' OR $2 = 'default-user')`,
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Bill not found' })
    void setCached(redis, cacheKey, rows[0], 60)
    return res.json(rows[0])
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

function calculateBillAmount(items, amount, discount) {
  const computedAmount = (items || []).reduce((acc, item) => {
    const qty = Number.parseFloat(item.qty || 1)
    const price = Number.parseFloat(item.price || 0)
    const itemDisc = Number.parseFloat(item.discount || 0)
    return acc + Math.max(0, (qty * price) - itemDisc)
  }, 0)
  return amount !== undefined ? Number.parseFloat(amount) : Math.max(0, computedAmount - Number.parseFloat(discount || 0))
}

async function generateUniqueBillNumber(customBillNum) {
  let billNumber = customBillNum?.trim() ? customBillNum.trim() : `INV-${crypto.randomInt(10000, 100000)}`
  try {
    for (let attempts = 0; attempts < 5; attempts++) {
      const check = await query("SELECT id FROM bills WHERE bill_number = $1 LIMIT 1", [billNumber]).catch(() => ({ rows: [] }))
      if (!check.rows.length) break
      billNumber = `INV-${crypto.randomInt(10000, 100000)}`
    }
  } catch {
    // Intentionally ignored: fallback to generated billNumber
  }
  return billNumber
}

async function insertBillRecord({
  parsedCustomerId,
  billNumber,
  finalItemsJson,
  finalAmount,
  discount,
  due_date,
  notes,
  status,
  userId,
  createdByName,
  createdByEmail,
  createdByRole
}) {
  try {
    const resDb = await query(
      `INSERT INTO bills (customer_id, bill_number, items, amount, discount, due_date, notes, status, user_id, created_by_name, created_by_email, created_by_role, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
       RETURNING *`,
      [
        parsedCustomerId,
        billNumber,
        finalItemsJson,
        finalAmount,
        Number.parseFloat(discount || 0),
        due_date || null,
        notes || '',
        status || 'unpaid',
        userId,
        createdByName || null,
        createdByEmail || null,
        createdByRole || null
      ]
    )
    return resDb.rows
  } catch {
    const resDb = await query(
      `INSERT INTO bills (customer_id, items, amount, discount, due_date, notes, status, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
       RETURNING *`,
      [
        parsedCustomerId,
        finalItemsJson,
        finalAmount,
        Number.parseFloat(discount || 0),
        due_date || null,
        notes || '',
        status || 'unpaid',
        userId
      ]
    )
    return resDb.rows
  }
}

async function deductStockForBillItems(items, userId, billId) {
  await deductStockForItemsBatch({
    items,
    userId,
    source: 'Bill',
    sourceRef: billId,
    actionLabel: 'bill creation',
    dbQuery: query
  })
  if (userId) {
    await Promise.all([
      deleteCachedPattern(redis, `import_stock:${userId}*`),
      deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      clearProductsCache(userId),
    ]).catch(() => {})
  }
}

async function insertBillItems(billId, items) {
  await insertBillItemsBatch({ billId, items, dbQuery: query, returnRows: false })
}

/* POST /api/billing */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { customer_id, bill_number: customBillNum, items, amount, due_date, notes, discount, status } = req.body

  const finalAmount = calculateBillAmount(items, amount, discount)
  const parsedCustomerId = Number.isInteger(Number(customer_id)) && Number(customer_id) > 0 ? Number.parseInt(customer_id, 10) : null
  const billNumber = await generateUniqueBillNumber(customBillNum)

  const catalogMap = await getProductHsnMap()
  const enrichedItems = enrichItemsWithCache(items || [], catalogMap)
  const finalItemsJson = JSON.stringify(enrichedItems)

  const creatorName = (req.user?.firstName || req.user?.first_name)
    ? `${req.user.firstName || req.user.first_name} ${req.user?.lastName || req.user?.last_name || ''}`.trim()
    : (req.user?.shopName || req.user?.email?.split('@')[0] || 'Admin')
  const creatorEmail = req.user?.email || ''
  const creatorRole = req.memberRole?.toLowerCase() === 'member' ? 'Member' : 'Admin'

  const lineDiscountsSum = (items || []).reduce((acc, it) => acc + (Number.parseFloat(it.discount) || 0), 0)
  const orderDiscount = Number.parseFloat(discount || 0)
  const finalDiscount = orderDiscount >= lineDiscountsSum ? orderDiscount : (orderDiscount + lineDiscountsSum)

  try {
    const insertedRows = await insertBillRecord({
      parsedCustomerId,
      billNumber,
      finalItemsJson,
      finalAmount,
      discount: finalDiscount,
      due_date,
      notes,
      status,
      userId,
      createdByName: creatorName,
      createdByEmail: creatorEmail,
      createdByRole: creatorRole
    })

    const billRecord = insertedRows[0]
    if (billRecord?.id) {
      await insertBillItems(billRecord.id, enrichedItems)
    }
    await deductStockForBillItems(enrichedItems, userId, billRecord?.id)

    await clearBillingCache(userId)

    return res.status(201).json(billRecord)
  } catch (err) {
    console.error('[Create Bill Error]', err)
    return res.status(500).json({ error: 'Failed to create bill: ' + err.message })
  }
})

/* PATCH /api/billing/:id/pay — Mark bill as paid */
router.patch('/:id/pay', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query(
      `UPDATE bills SET status = 'paid', updated_at = NOW()
       WHERE id = $1 AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user')
       RETURNING *`,
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Bill not found' })

    await clearBillingCache(userId)

    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/billing/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query(
      `DELETE FROM bills WHERE id = $1 AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user') RETURNING id, bill_number`,
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Bill not found' })

    const deletedBill = rows[0]
    const invoiceNum = deletedBill.bill_number || `INV-${String(deletedBill.id).padStart(5, '0')}`

    await clearBillingCache(userId)

    res.json({ message: `Bill ${invoiceNum} deleted successfully`, bill_number: invoiceNum, id: deletedBill.id })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
