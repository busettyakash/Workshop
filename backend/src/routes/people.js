import { Router } from 'express'
import { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { requireAuth, requirePermission, hasWorkspacePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'

/* Ensure table exists with user_id */
const ensureTable = async () => {
  const checkRes = await query(`
    SELECT COUNT(*) AS p_cols
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'people'
      AND column_name IN ('user_id','company','company_name','address','gstin','created_by_name','created_by_email','created_by_role')
  `).catch(() => ({ rows: [] }))

  if (Number(checkRes.rows[0]?.p_cols) === 8) {
    return
  }

  await query(`
    CREATE TABLE IF NOT EXISTS people (
      id           SERIAL PRIMARY KEY,
      name         TEXT NOT NULL,
      email        TEXT,
      phone        TEXT,
      persona      TEXT DEFAULT 'Lead',
      status       TEXT DEFAULT 'active',
      notes        TEXT,
      address      TEXT,
      gstin        TEXT,
      user_id      TEXT,
      created_at   TIMESTAMPTZ DEFAULT NOW(),
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE people ADD COLUMN IF NOT EXISTS user_id TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS company TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS company_name TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS gstin TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
  `)
}

router.use(async (_req, _res, next) => {
  try {
    await ensureSchemaOnce('people_gstin_v1', ensureTable)
    next()
  } catch (err) {
    next(err)
  }
})

export async function clearPeopleCache(userId) {
  try {
    clearMemoryCachePrefix(`people:${userId}:`)
    clearMemoryCachePrefix('billing:')
    clearMemoryCachePrefix(`reports:dashboard:${userId}`)
    clearMemoryCachePrefix(`reports:top-customers:${userId}`)
    await Promise.all([
      deleteCachedPattern(redis, `people:${userId}:*`),
      deleteCachedPattern(redis, `billing:list:${userId}:*`),
      deleteCachedPattern(redis, `billing:item:${userId}:*`),
      deleteCachedPattern(redis, `reports:dashboard:${userId}*`),
      deleteCachedPattern(redis, `reports:top-customers:${userId}*`),
    ]).catch(() => {})
  } catch (_e) {
    // Intentionally ignored: cache invalidation failure should not block operations
  }
}



/* GET /api/people */
router.get('/', async (req, res) => {
  const userId = req.workspaceId
  const { page, limit, offset, cursor } = parsePaginationParams(req.query, 20)
  const { search = '', status = '', persona = '', sort = '', _t } = req.query

  const searchPattern = search ? `%${search}%` : null
  const statusFilter = (status && status !== 'all') ? status : null
  const personaFilter = (persona && persona !== 'all') ? persona : null
  const sortMode = (sort === 'name_asc' || sort === 'name_desc') ? sort : 'default'

  // Skip cache when _t (cache-bust) param is present — always serve fresh DB data
  const cacheKey = _t ? null : `people:${userId}:${JSON.stringify({ page, limit, offset, cursor, search, status, persona, sort })}`

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
        return res.json(cached)
      }
    }

    if (cursor) {
      const cursorCreatedAt = cursor.created_at || null
      const cursorId = cursor.id || null
      const { rows } = await query(
        `SELECT people.*, 
           COALESCE(
             NULLIF(TRIM(people.created_by_name), 'Admin'),
             NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
             sp.shop_name,
             'Admin'
           ) AS created_by_name, 
            CASE WHEN people.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role 
         FROM people
         LEFT JOIN shop_profiles sp ON people.user_id::text = sp.user_id::text
         WHERE people.user_id = $1
           AND ($2::text IS NULL OR people.name ILIKE $2 OR people.email ILIKE $2 OR people.company ILIKE $2 OR people.company_name ILIKE $2)
           AND ($3::text IS NULL OR people.status = $3)
           AND ($4::text IS NULL OR people.persona = $4)
           AND ($5::timestamptz IS NULL OR $6::integer IS NULL OR (people.created_at, people.id) < ($5, $6))
         ORDER BY
           CASE WHEN $7::text = 'name_asc' THEN people.name END ASC,
           CASE WHEN $7::text = 'name_desc' THEN people.name END DESC,
           CASE WHEN $7::text = 'default' THEN people.created_at END DESC,
           people.id DESC
         LIMIT $8`,
        [userId, searchPattern, statusFilter, personaFilter, cursorCreatedAt, cursorId, sortMode, limit + 1]
      )
      const hasNextPage = rows.length > limit
      if (hasNextPage) rows.pop()
      const nextCursor = (hasNextPage && rows.length > 0)
        ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id })
        : null

      const result = { data: rows, limit, hasNextPage, nextCursor }
      if (cacheKey) void setCached(redis, cacheKey, result, 60)
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
      return res.json(result)
    }

    const { rows: rawRows } = await query(
      `SELECT people.*, 
         COALESCE(
           NULLIF(TRIM(people.created_by_name), 'Admin'),
           NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
           sp.shop_name,
           'Admin'
         ) AS created_by_name, 
          CASE WHEN people.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role, 
         COUNT(*) OVER() AS _total_count 
       FROM people
       LEFT JOIN shop_profiles sp ON people.user_id::text = sp.user_id::text
       WHERE people.user_id = $1
         AND ($2::text IS NULL OR people.name ILIKE $2 OR people.email ILIKE $2 OR people.company ILIKE $2 OR people.company_name ILIKE $2)
         AND ($3::text IS NULL OR people.status = $3)
         AND ($4::text IS NULL OR people.persona = $4)
       ORDER BY
         CASE WHEN $5::text = 'name_asc' THEN people.name END ASC,
         CASE WHEN $5::text = 'name_desc' THEN people.name END DESC,
         CASE WHEN $5::text = 'default' THEN people.created_at END DESC,
         people.id DESC
       LIMIT $6 OFFSET $7`,
      [userId, searchPattern, statusFilter, personaFilter, sortMode, limit, offset]
    )

    const total = rawRows.length > 0 ? Number.parseInt(rawRows[0]._total_count, 10) : 0
    const rows = rawRows.map(r => { const { _total_count, ...rest } = r; return rest })
    const totalPages = Math.ceil(total / limit) || 1

    const result = { data: rows, total, page, limit, totalPages }
    if (cacheKey) void setCached(redis, cacheKey, result, 60)
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    return res.json(result)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* POST /api/people */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, email, phone, persona, status, notes, company, company_name, address, gstin } = req.body
  if (!name) return res.status(400).json({ error: 'name is required' })
  const normalizedPersona = String(persona || 'Lead').trim().toLowerCase()
  const isCustOrVendor = normalizedPersona === 'customer' || normalizedPersona === 'vendor'
  const trimmedAddress = String(address || '').trim()
  const normalizedGstin = isCustOrVendor ? String(gstin || '').trim().toUpperCase().slice(0, 15) : ''
  if (isCustOrVendor && !trimmedAddress) {
    return res.status(400).json({ error: 'Address is required for Customer and Vendor' })
  }
  const compVal = company || company_name || ''
  const creatorName = (req.user?.firstName || req.user?.first_name)
    ? `${req.user.firstName || req.user.first_name} ${req.user?.lastName || req.user?.last_name || ''}`.trim()
    : (req.user?.shopName || req.user?.email?.split('@')[0] || 'Admin')
  const creatorEmail = req.user?.email || ''
  const creatorRole = req.memberRole?.toLowerCase() === 'member' ? 'Member' : 'Admin'
  try {
    const { rows } = await query(
      `INSERT INTO people (name, email, phone, persona, status, notes, company, company_name, address, gstin, user_id, created_by_name, created_by_email, created_by_role, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),NOW()) RETURNING *`,
      [name, email || '', phone || '', persona || 'Lead', status || 'active', notes || '', compVal, compVal, trimmedAddress, normalizedGstin, userId, creatorName, creatorEmail, creatorRole]
    )
    await clearPeopleCache(userId)
    res.status(201).json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/people/:id/overview */
router.get('/:id/overview', requirePermission('people', 'read'), async (req, res) => {
  const userId = req.workspaceId
  try {
    const personRes = await query(
      `SELECT people.*,
         COALESCE(
           NULLIF(TRIM(people.created_by_name), 'Admin'),
           NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
           sp.shop_name,
           'Admin'
         ) AS created_by_name,
         CASE WHEN people.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role
       FROM people
       LEFT JOIN shop_profiles sp ON people.user_id::text = sp.user_id::text
       WHERE people.id = $1 AND people.user_id = $2
       LIMIT 1`,
      [req.params.id, userId]
    )
    if (!personRes.rows.length) {
      return res.status(404).json({ error: 'Person not found' })
    }
    const person = personRes.rows[0]
    const personEmail = String(person.email || '').trim()
    const personName = String(person.name || '').trim()

    const canReadBilling = hasWorkspacePermission(req, 'billing', 'read')
    const canReadQuotes = hasWorkspacePermission(req, 'quotes', 'read')

    const [billsSummaryRes, recentBillsRes, quotesRes] = await Promise.all([
      canReadBilling
        ? query(
            `SELECT
               COUNT(*)::int AS total_invoices,
               COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, 'unpaid')) = 'paid' THEN 1 ELSE 0 END), 0)::int AS paid_count,
               COALESCE(SUM(COALESCE(amount, 0)), 0)::numeric(14,2) AS total_billed,
               COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, 'unpaid')) <> 'paid' THEN COALESCE(amount, 0) ELSE 0 END), 0)::numeric(14,2) AS balance_due
             FROM bills
             WHERE user_id::text = $1::text AND customer_id = $2`,
            [userId, person.id]
          ).catch((err) => {
            console.error('[PEOPLE OVERVIEW] bills summary query failed:', err.message)
            return null
          })
        : Promise.resolve({ skipped: true }),
      canReadBilling
        ? query(
            `SELECT id, bill_number, order_number, amount, discount, tax_rate, tax_amount, status, due_date, created_at
             FROM bills
             WHERE user_id::text = $1::text AND customer_id = $2
             ORDER BY created_at DESC, id DESC
             LIMIT 5`,
            [userId, person.id]
          ).catch((err) => {
            console.error('[PEOPLE OVERVIEW] recent bills query failed:', err.message)
            return null
          })
        : Promise.resolve({ skipped: true }),
      canReadQuotes
        ? query(
            `SELECT id, quote_number, order_number, total_amount, tax_rate, tax_amount, status, created_at, items,
                    COUNT(*) OVER()::int AS total_quotes
             FROM quotes
             WHERE user_id::text = $1::text
               AND (
                 ($2::text <> '' AND LOWER(COALESCE(customer_email, '')) = LOWER($2::text))
                 OR (
                   $3::text <> ''
                   AND LOWER(COALESCE(customer_name, '')) = LOWER($3::text)
                   AND (
                     $2::text = ''
                     OR LOWER(COALESCE(customer_email, '')) = ''
                     OR LOWER(COALESCE(customer_email, '')) = LOWER($2::text)
                   )
                 )
               )
             ORDER BY created_at DESC, id DESC
             LIMIT 5`,
            [userId, personEmail, personName]
          ).catch((err) => {
            console.error('[PEOPLE OVERVIEW] quotes query failed:', err.message)
            return null
          })
        : Promise.resolve({ skipped: true }),
    ])

    const billsSummaryUnavailable = canReadBilling && billsSummaryRes === null
    const recentBillsUnavailable = canReadBilling && recentBillsRes === null
    const quotesUnavailable = canReadQuotes && quotesRes === null

    const summary = (canReadBilling && billsSummaryRes?.rows?.[0]) || null
    const recentBills = (canReadBilling && recentBillsRes?.rows) || []
    const rawQuotes = (canReadQuotes && quotesRes?.rows) || []
    let totalQuotes = null
    if (canReadQuotes && !quotesUnavailable) {
      totalQuotes = rawQuotes.length > 0 ? Number(rawQuotes[0].total_quotes || 0) : 0
    }
    const recentQuotes = rawQuotes.map(({ total_quotes: _tq, ...rest }) => rest)

    const partial = billsSummaryUnavailable || recentBillsUnavailable || quotesUnavailable

    return res.json({
      person,
      permissions: {
        canReadBilling,
        canReadQuotes,
      },
      partial,
      unavailable: {
        billsSummary: billsSummaryUnavailable,
        recentBills: recentBillsUnavailable,
        quotes: quotesUnavailable,
      },
      stats: {
        totalInvoices: summary ? Number(summary.total_invoices || 0) : null,
        paidCount: summary ? Number(summary.paid_count || 0) : null,
        totalBilled: summary ? Number(summary.total_billed || 0) : null,
        balanceDue: summary ? Number(summary.balance_due || 0) : null,
        totalQuotes,
      },
      latestInvoice: canReadBilling && !recentBillsUnavailable ? (recentBills[0] || null) : null,
      latestQuote: canReadQuotes && !quotesUnavailable ? (recentQuotes[0] || null) : null,
      recentBills: canReadBilling && !recentBillsUnavailable ? recentBills : [],
      recentQuotes: canReadQuotes && !quotesUnavailable ? recentQuotes : [],
    })
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* GET /api/people/:id */
router.get('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query('SELECT * FROM people WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    if (!rows.length) return res.status(404).json({ error: 'Person not found' })
    res.json({ data: rows[0] })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/people/:id */
router.put('/:id', async (req, res) => {
  const userId = req.workspaceId
  const { name, email, phone, persona, status, notes, company, company_name, address, gstin } = req.body
  if (!name) return res.status(400).json({ error: 'name is required' })
  const normalizedPersona = String(persona || 'Lead').trim().toLowerCase()
  const isCustOrVendor = normalizedPersona === 'customer' || normalizedPersona === 'vendor'
  const trimmedAddress = String(address || '').trim()
  const normalizedGstin = isCustOrVendor ? String(gstin || '').trim().toUpperCase().slice(0, 15) : ''
  if (isCustOrVendor && !trimmedAddress) {
    return res.status(400).json({ error: 'Address is required for Customer and Vendor' })
  }
  const compVal = company || company_name || ''
  try {
    const { rows } = await query(
      `UPDATE people SET name=$1, email=$2, phone=$3, persona=$4, status=$5, notes=$6, company=$7, company_name=$8, address=$9, gstin=$10, updated_at=NOW()
       WHERE id=$11 AND user_id = $12 RETURNING *`,
      [name, email || '', phone || '', persona || 'Lead', status || 'active', notes || '', compVal, compVal, trimmedAddress, normalizedGstin, req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Person not found' })
    await clearPeopleCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/people/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    await query('DELETE FROM people WHERE id=$1 AND user_id = $2', [req.params.id, userId])
    await clearPeopleCache(userId)
    res.json({ message: 'Person deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
