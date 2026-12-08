import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)
router.use(requirePermission('orders', 'read'))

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

async function fetchOrdersWithCursor(res, { userId, searchPattern, limit, cursor }) {
  const { rows } = await query(
    `SELECT * FROM (
       SELECT
         q.id,
         'quote' AS source,
         COALESCE(NULLIF(q.order_number, ''), 'ORD-' || REPLACE(q.quote_number, 'QT-', ''), 'ORD-' || q.id::text) AS order_number,
         q.quote_number,
         q.customer_name,
         q.customer_phone,
         q.customer_email,
         q.customer_company,
         q.total_amount,
         q.status,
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
     ) cursor_orders
     WHERE (
       $2::text IS NULL
       OR COALESCE(order_number, '') ILIKE $2
       OR COALESCE(quote_number, '') ILIKE $2
       OR COALESCE(customer_name, '') ILIKE $2
       OR COALESCE(customer_email, '') ILIKE $2
     )
       AND (created_at, id) < ($3::timestamptz, $4::int)
     ORDER BY created_at DESC, id DESC
     LIMIT $5`,
    [userId, searchPattern, cursor.created_at, Number.parseInt(cursor.id, 10), limit + 1]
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
  const searchPattern = search?.trim() ? `%${search.trim()}%` : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }

    if (cursor?.created_at && cursor?.id) {
      return await fetchOrdersWithCursor(res, { userId, searchPattern, limit, cursor })
    }

    const { rows: rawRows } = await query(
      `SELECT *, COUNT(*) OVER() AS _total_count FROM (
         SELECT
           q.id,
           'quote' AS source,
           COALESCE(NULLIF(q.order_number, ''), 'ORD-' || REPLACE(q.quote_number, 'QT-', ''), 'ORD-' || q.id::text) AS order_number,
           q.quote_number,
           q.customer_name,
           q.customer_phone,
           q.customer_email,
           q.customer_company,
           q.total_amount,
           q.status,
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
       ) paged_orders
       WHERE (
         $2::text IS NULL
         OR COALESCE(order_number, '') ILIKE $2
         OR COALESCE(quote_number, '') ILIKE $2
         OR COALESCE(customer_name, '') ILIKE $2
         OR COALESCE(customer_email, '') ILIKE $2
       )
       ORDER BY created_at DESC, id DESC
       LIMIT $3 OFFSET $4`,
      [userId, searchPattern, limit, offset]
    )

    const total = rawRows.length > 0 ? Number.parseInt(rawRows[0]._total_count, 10) : 0
    const rows = rawRows.map(r => { const { _total_count, ...rest } = r; return rest })
    const totalPages = Math.ceil(total / limit) || 1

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
       FROM (
         SELECT status, total_amount
         FROM quotes
         WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
           AND status ILIKE 'Accepted'
       ) order_summary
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

    const { rows } = await query(
      `SELECT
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
         AND q.id::text = $2::text`,
      [userId, req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: 'Order not found' })

    void setCached(redis, cacheKey, rows[0], 60)
    res.json(rows[0])
  } catch (err) {
    console.error('[Order GET Error]', err)
    res.status(500).json({ error: 'Failed to fetch order' })
  }
})

export default router
