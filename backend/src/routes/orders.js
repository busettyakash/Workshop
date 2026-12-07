import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

export async function clearOrdersCache(userId) {
  try {
    clearMemoryCachePrefix(`orders:${userId}:`)
    await deleteCachedPattern(redis, `orders:${userId}:*`).catch(() => { })
  } catch (_e) {
    // Intentionally ignored: cache invalidation failure should not throw
  }
}

let ensureOrdersSchemaPromise

async function ensureOrdersSchema() {
  const checkRes = await query(`
    SELECT COUNT(*) AS cols
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'quotes'
      AND column_name IN ('order_number', 'customer_company', 'created_by_name', 'created_by_email', 'created_by_role')
  `).catch(() => ({ rows: [] }))

  if (Number(checkRes.rows[0]?.cols) === 5) {
    return
  }

  await query(`
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS order_number VARCHAR(50);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_company VARCHAR(255);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
  `)
}

router.use(async (_req, _res, next) => {
  try {
    ensureOrdersSchemaPromise ||= ensureOrdersSchema().catch((err) => {
      ensureOrdersSchemaPromise = null
      throw err
    })
    await ensureOrdersSchemaPromise
    next()
  } catch (err) {
    next(err)
  }
})

function ordersUnion(whereClause = '') {
  return `
    SELECT *
    FROM (
      SELECT
        q.id,
        'quote' AS source,
        COALESCE(NULLIF(q.order_number, ''), 'ORD-' || REPLACE(q.quote_number, 'QT-', ''), 'ORD-' || q.id::text) AS order_number,
        NULL::text AS bill_number,
        q.quote_number,
        NULL::integer AS customer_id,
        q.customer_company,
        q.customer_name,
        q.customer_phone,
        q.customer_email,
        q.total_amount,
        q.tax_amount,
        q.status,
        NULL::date AS due_date,
        q.issue_date,
        q.valid_until,
        q.line_items::text AS line_items,
        q.notes,
        q.user_id,
        COALESCE(
          NULLIF(TRIM(q.created_by_name), 'Admin'),
          NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
          sp.shop_name,
          'Admin'
        ) AS created_by_name,
        COALESCE(q.created_by_email, '') AS created_by_email,
        CASE WHEN q.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
        q.created_at,
        q.updated_at
      FROM quotes q
      LEFT JOIN shop_profiles sp ON q.user_id::text = sp.user_id::text
      WHERE (q.user_id::text = $1::text OR q.user_id = 'default-user' OR $1 = 'default-user')
        AND q.status ILIKE 'Accepted'
    ) orders
    ${whereClause}
  `
}

async function fetchOrdersWithCursor(res, { conditions, params, limit, cursor }) {
  params.push(cursor.created_at, cursor.id)
  conditions.push(`(created_at, id) < ($${params.length - 1}, $${params.length})`)
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  params.push(limit + 1)

  const { rows } = await query(
    `${ordersUnion(where)} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
    params
  )
  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()
  const nextCursor = (hasNextPage && rows.length > 0)
    ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id })
    : null

  return res.json({ data: rows, limit, hasNextPage, nextCursor })
}


/* GET /api/orders */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { page, limit, offset, cursor } = parsePaginationParams(req.query, 20)
  const { search, _t } = req.query
  const cacheKey = (!search && !cursor && !_t) ? `orders:${userId}:list:${page}:${limit}` : null

  const params = [userId]
  const conditions = []

  if (search?.trim()) {
    params.push(`%${search.trim()}%`)
    conditions.push(`(
      COALESCE(order_number, '') ILIKE $${params.length}
      OR COALESCE(quote_number, '') ILIKE $${params.length}
      OR COALESCE(customer_name, '') ILIKE $${params.length}
      OR COALESCE(customer_email, '') ILIKE $${params.length}
    )`)
  }

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }

    if (cursor?.created_at && cursor?.id) {
      return await fetchOrdersWithCursor(res, { conditions, params, limit, cursor })
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const countRes = await query(`SELECT COUNT(*) FROM (${ordersUnion(where)}) counted_orders`, params)
    const total = Number.parseInt(countRes.rows[0].count, 10) || 0
    const totalPages = Math.ceil(total / limit) || 1

    params.push(limit, offset)
    const { rows } = await query(
      `${ordersUnion(where)} ORDER BY created_at DESC, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    )

    const hasNextPage = page < totalPages
    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null
    const nextCursor = (hasNextPage && lastRow)
      ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id })
      : null

    const result = { data: rows, total, page, limit, totalPages, hasNextPage, nextCursor }
    if (cacheKey) void setCached(redis, cacheKey, result, 30)
    return res.json(result)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* GET /api/orders/summary */
router.get('/summary', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const cacheKey = req.query._t ? null : `orders:${userId}:summary`

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }

    const { rows } = await query(
      `SELECT status, COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total
       FROM (${ordersUnion()}) order_summary
       GROUP BY status`,
      [userId]
    )

    if (cacheKey) void setCached(redis, cacheKey, rows, 30)
    res.json(rows)
  } catch (err) {
    console.error('[Orders Summary Error]', err)
    res.status(500).json({ error: 'Failed to fetch order summary' })
  }
})

/* GET /api/orders/:id */
router.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const cacheKey = `orders:${userId}:item:${req.params.id}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const params = [userId, req.params.id]
    const conditions = ['id::text = $2::text']

    const { rows } = await query(ordersUnion(`WHERE ${conditions.join(' AND ')}`), params)
    if (!rows.length) return res.status(404).json({ error: 'Order not found' })

    void setCached(redis, cacheKey, rows[0], 60)
    res.json(rows[0])
  } catch (err) {
    console.error('[Order GET Error]', err)
    res.status(500).json({ error: 'Failed to fetch order' })
  }
})

export default router
