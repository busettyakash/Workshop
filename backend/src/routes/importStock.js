import { Router } from 'express'
import { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix, withTimeout, flushCacheTasks } from '../lib/fastCache.js'
import { clearProductsCache } from './products.js'
import { clearProductHsnCache } from '../lib/productCache.js'
import { resolvePackageQuantity, parsePackageQuantityInput, withPackageQuantity, resolveContainerUnitLabel, isContainerUomName, DIRECT_MEASURE_UNIT_LIST } from '../lib/packageQuantity.js'
import { parseAndValidateHsn } from '../lib/gstUtils.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

const LOG_PREFIX = '[ImportStock]'

import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'


async function clearImportStockCache(userId, { includeProducts = true, noteId = null } = {}) {
  try {
    clearMemoryCachePrefix(`import_stock:${userId}`)
    clearMemoryCachePrefix(`import_stock_note:${userId}`)
    clearMemoryCachePrefix(`profit_margin:${userId}`)
    clearMemoryCachePrefix(`reports:purchase-report:v3:${userId}`)
    clearMemoryCachePrefix('reports:sales-report:')

    const tasks = [
      withTimeout(redis.del(`profit_margin:${userId}`).catch(() => { }), 250),
      deleteCachedPattern(redis, `import_stock:${userId}*`),
      noteId
        ? withTimeout(redis.del(`import_stock_note:${userId}:${noteId}`).catch(() => { }), 250)
        : deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      deleteCachedPattern(redis, `reports:purchase-report:v3:${userId}*`),
    ]
    if (includeProducts) {
      clearProductHsnCache(userId)
      tasks.push(clearProductsCache(userId))
    }
    await flushCacheTasks(tasks)
  } catch (_err) {
    console.warn('%s Failed to clear import stock cache: %s', LOG_PREFIX, _err?.message || _err)
  }
}

async function ensureImportStockSchema() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'import_stock'
         AND column_name IN ('official_hsn','updated_price','updated_price_date','buyer_name','buyer_phone','buyer_city','buyer_state','buying_price','price_covers','loose_kg','package_quantity','unit_name','note','add_stock_qty','paid_amount','amount_paid','total_amount','balance_due','payment_mode','created_by_name','created_by_email','created_by_role')) AS i_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'import_stock'
         AND column_name = 'bag_weight') AS i_legacy_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'import_stock_payments'
         AND column_name IN ('payment_date','note','notes')) AS p_cols
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.i_cols) === 22 && Number(row?.i_legacy_col) === 0 && Number(row?.p_cols) === 3) {
    return
  }

  // Batch all ALTER TABLE ADD COLUMN calls into a single DO $$ block — 1 round trip instead of 15+
  await query(`
    DO $$
    BEGIN
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS official_hsn VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS updated_price DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS updated_price_date DATE DEFAULT CURRENT_DATE;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_name TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_phone TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_city TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_state TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buying_price DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS price_covers DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS loose_kg NUMERIC(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS package_quantity NUMERIC DEFAULT 1;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS note TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS add_stock_qty NUMERIC;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS paid_amount DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS amount_paid DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS total_amount DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS balance_due DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'import_stock' AND column_name = 'bag_weight'
      ) THEN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'import_stock' AND column_name = 'package_quantity'
        ) THEN
          ALTER TABLE import_stock RENAME COLUMN bag_weight TO package_quantity;
        ELSE
          UPDATE import_stock SET package_quantity = COALESCE(package_quantity, bag_weight, 1);
          ALTER TABLE import_stock DROP COLUMN bag_weight;
        END IF;
      END IF;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS package_quantity NUMERIC DEFAULT 1;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS unit_name VARCHAR(100);
    END $$;
    CREATE TABLE IF NOT EXISTS import_stock_payments (
      id SERIAL PRIMARY KEY,
      import_stock_id INT NOT NULL,
      user_id TEXT NOT NULL,
      amount DECIMAL(10, 2) NOT NULL,
      payment_mode VARCHAR(50) NOT NULL,
      payment_date DATE,
      note TEXT,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS payment_date DATE;
    ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS note TEXT;
    ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS notes TEXT;
    ALTER TABLE import_stock_payments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE import_stock_payments FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS import_stock_payments_user_policy ON public.import_stock_payments;
    DROP POLICY IF EXISTS user_isolation_policy ON public.import_stock_payments;
    CREATE POLICY user_isolation_policy ON public.import_stock_payments FOR ALL USING ((user_id = (select current_setting('app.current_user_id'::text, true))) OR ((select current_setting('app.bypass_rls'::text, true)) = 'on'::text));
  `)
}

function computeSyncedFinancialValues(item, payRow) {
  const stockQty = Number.parseFloat(item.stock || 0)
  const bagWeight = isContainerUomName(item.unit_name) ? resolvePackageQuantity(item, 1) : 1
  const buyingPrice = Number.parseFloat(item.buying_price || 0)
  const priceCovers = Number.parseFloat(item.price_covers || 0)

  let totalAmount = 0
  if (priceCovers > 0) {
    totalAmount = stockQty * bagWeight * (buyingPrice / priceCovers)
  } else {
    totalAmount = stockQty * buyingPrice
  }
  totalAmount = Math.round(totalAmount * 100) / 100

  const totalPaid = Math.round(Number.parseFloat(payRow?.total_paid || 0) * 100) / 100
  const lastPaymentMode = payRow?.last_payment_mode || null
  const balanceDue = Math.max(0, Math.round((totalAmount - totalPaid) * 100) / 100)
  return { totalAmount, totalPaid, lastPaymentMode, balanceDue }
}

async function syncImportStockFinancials(importStockId, userId) {
  const parsedId = Number.parseInt(importStockId, 10)
  if (!Number.isInteger(parsedId) || parsedId <= 0) return

  try {
    const [itemRes, payRes] = await Promise.all([
      query(
        'SELECT id, stock, unit_name, COALESCE(package_quantity, 1) AS package_quantity, buying_price, price_covers FROM import_stock WHERE id = $1 AND user_id = $2',
        [parsedId, userId]
      ),
      query(
        `SELECT COALESCE(SUM(amount), 0) AS total_paid,
                (SELECT payment_mode FROM import_stock_payments WHERE import_stock_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1) AS last_payment_mode
         FROM import_stock_payments
         WHERE import_stock_id = $1 AND user_id = $2`,
        [parsedId, userId]
      )
    ])

    if (!itemRes.rows.length) return

    const { totalAmount, totalPaid, lastPaymentMode, balanceDue } = computeSyncedFinancialValues(itemRes.rows[0], payRes.rows[0])

    await query(
      `UPDATE import_stock
       SET total_amount = $1,
           amount_paid = $2,
           paid_amount = $2,
           balance_due = $3,
           payment_mode = COALESCE($4, payment_mode)
       WHERE id = $5 AND user_id = $6`,
      [totalAmount, totalPaid, balanceDue, lastPaymentMode, parsedId, userId]
    )
  } catch (err) {
    console.error('[ImportStock] Error syncing financials:', err.message)
  }
}

router.use(async (req, _res, next) => {
  try {
    ensureSchemaOnce('import_stock_indexes_v1', async () => {
      await Promise.all([
        query('CREATE INDEX IF NOT EXISTS idx_import_stock_payments_stock_user_created ON import_stock_payments (import_stock_id, user_id, created_at DESC)'),
      ])
    }).catch((err) => {
      console.warn('[ImportStock Index Setup Warning]', err.message)
    })
    const schemaPromise = ensureSchemaOnce('import_stock', ensureImportStockSchema)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      await schemaPromise
    }
    next()
  } catch (err) {
    next(err)
  }
})

// One payment aggregate per page row. ARRAY_AGG picks the latest payment mode in
// the same scan instead of running a second correlated lookup per row.
const PAYMENTS_AGG_LATERAL = `
     LEFT JOIN LATERAL (
       SELECT
         COALESCE(SUM(amount), 0) AS payments_total,
         COUNT(*)::int AS payments_count,
         MAX(created_at) AS last_payment_at,
         MAX(payment_date) AS last_payment_date,
         (ARRAY_AGG(payment_mode ORDER BY created_at DESC))[1] AS last_payment_mode
       FROM import_stock_payments
       WHERE import_stock_id = i.id AND user_id = i.user_id
     ) pay_agg ON true`

// Latest matching product for one page row (`i`). The expression indexes on
// products let Postgres use each match condition without splitting the query.
const PRODUCT_LOOKUP_LATERAL = `
     LEFT JOIN LATERAL (
       SELECT p.id, p.stock, p.loose_kg, p.unit_name, p.price_covers, p.updated_price, p.updated_price_date, p.updated_at
       FROM products p
       WHERE (p.user_id::text IN (i.user_id::text, 'default-user') OR i.user_id::text = 'default-user')
         AND (
           (i.sku IS NOT NULL AND i.sku <> '' AND i.sku <> 'N/A' AND p.sku = i.sku)
           OR LOWER(TRIM(p.name)) = LOWER(TRIM(i.name))
         )
       ORDER BY p.updated_at DESC, p.created_at DESC
       LIMIT 1
     ) p ON true`

function getIndianDateStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

function normalizeImportStockSort(sort) {
  if (sort === 'name_asc' || sort === 'name_desc') return sort
  return 'default'
}

async function fetchImportStockCursor(res, { userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter, sortMode, limit, cursor, cacheKey }) {
  const cursorCreatedAt = cursor.created_at || null
  const cursorId = cursor.id || null
  const { rows } = await query(
    `WITH page_rows AS (
       SELECT i.*
       FROM import_stock i
       WHERE i.user_id = $1
         AND ($2::text IS NULL OR i.name ILIKE $2 OR i.sku ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
         AND ($3::text IS NULL OR i.status = $3)
         AND ($8::date IS NULL OR (i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $8::date)
         AND ($9::date IS NULL OR EXISTS (
           SELECT 1 FROM import_stock_payments ip_f
           WHERE ip_f.import_stock_id = i.id AND ip_f.user_id = i.user_id
             AND COALESCE((ip_f.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, ip_f.payment_date) = $9::date
         ))
         AND ($4::timestamptz IS NULL OR $5::integer IS NULL OR (i.created_at, i.id) < ($4, $5))
       ORDER BY
         CASE WHEN $6::text = 'name_asc' THEN i.name END ASC,
         CASE WHEN $6::text = 'name_desc' THEN i.name END DESC,
         CASE WHEN $6::text = 'default' THEN i.created_at END DESC,
         i.id DESC
       LIMIT $7
     )
     SELECT
       i.*,
       COALESCE(
         NULLIF(TRIM(i.created_by_name), 'Admin'),
         NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
         sp.shop_name,
         'Admin'
       ) AS created_by_name,
       CASE WHEN i.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
       p.id AS product_id,
       i.stock AS batch_stock,
       i.unit_name AS batch_unit_name,
       i.price_covers AS batch_price_covers,
       COALESCE(pay_agg.payments_total, 0) AS payments_total,
       COALESCE(pay_agg.payments_count, 0) AS payments_count,
       pay_agg.last_payment_mode,
       pay_agg.last_payment_at,
       pay_agg.last_payment_date,
       CASE WHEN i.status = 'added' THEN COALESCE(p.stock, i.stock) ELSE i.stock END AS stock,
       CASE WHEN i.status = 'added' THEN COALESCE(p.loose_kg, i.loose_kg) ELSE i.loose_kg END AS loose_kg,
       CASE WHEN i.status = 'added' THEN COALESCE(p.unit_name, i.unit_name) ELSE i.unit_name END AS unit_name,
       CASE WHEN i.status = 'added' THEN COALESCE(p.price_covers, i.price_covers) ELSE i.price_covers END AS price_covers,
       CASE 
         WHEN i.status = 'added' THEN COALESCE(p.updated_price, i.updated_price)
         ELSE i.updated_price
       END AS updated_price,
       CASE 
         WHEN i.status = 'added' AND p.updated_price IS NOT NULL THEN COALESCE(GREATEST(p.updated_price_date, (p.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), p.updated_price_date, i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
         WHEN i.updated_price IS NOT NULL THEN COALESCE(GREATEST(i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
         ELSE COALESCE(p.updated_price_date, i.updated_price_date)
       END AS updated_price_date
     FROM page_rows i
     LEFT JOIN shop_profiles sp ON i.user_id::text = sp.user_id::text
${PAYMENTS_AGG_LATERAL}
${PRODUCT_LOOKUP_LATERAL}
     ORDER BY
       CASE WHEN $6::text = 'name_asc' THEN i.name END ASC,
       CASE WHEN $6::text = 'name_desc' THEN i.name END DESC,
       CASE WHEN $6::text = 'default' THEN i.created_at END DESC,
       i.id DESC`,
    [userId, searchPattern, statusFilter, cursorCreatedAt, cursorId, sortMode, limit + 1, createdDateFilter, paymentDateFilter]
  )
  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()
  const nextCursor = (hasNextPage && rows.length > 0)
    ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id })
    : null

  const responsePayload = { data: rows.map(withPackageQuantity), limit, hasNextPage, nextCursor }
  void setCached(redis, cacheKey, responsePayload, 180)
  return res.json(responsePayload)
}

async function fetchImportStockOffset(res, { userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter, sortMode, limit, offset, page, cacheKey }) {
  const [rowsRes, countRes] = await Promise.all([
    query(
      `WITH page_rows AS (
         SELECT i.*
         FROM import_stock i
         WHERE i.user_id = $1
           AND ($2::text IS NULL OR i.name ILIKE $2 OR i.sku ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
           AND ($3::text IS NULL OR i.status = $3)
           AND ($7::date IS NULL OR (i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $7::date)
           AND ($8::date IS NULL OR EXISTS (
             SELECT 1 FROM import_stock_payments ip_f
             WHERE ip_f.import_stock_id = i.id AND ip_f.user_id = i.user_id
               AND COALESCE((ip_f.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, ip_f.payment_date) = $8::date
           ))
         ORDER BY
           CASE WHEN $4::text = 'name_asc' THEN i.name END ASC,
           CASE WHEN $4::text = 'name_desc' THEN i.name END DESC,
           CASE WHEN $4::text = 'default' THEN i.created_at END DESC,
           i.id DESC
         LIMIT $5 OFFSET $6
       )
       SELECT
         i.*,
         COALESCE(
           NULLIF(TRIM(i.created_by_name), 'Admin'),
           NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
           sp.shop_name,
           'Admin'
         ) AS created_by_name,
         CASE WHEN i.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
         p.id AS product_id,
         i.stock AS batch_stock,
         i.unit_name AS batch_unit_name,
         i.price_covers AS batch_price_covers,
         COALESCE(pay_agg.payments_total, 0) AS payments_total,
         COALESCE(pay_agg.payments_count, 0) AS payments_count,
         pay_agg.last_payment_mode,
       pay_agg.last_payment_at,
       pay_agg.last_payment_date,
         CASE WHEN i.status = 'added' THEN COALESCE(p.stock, i.stock) ELSE i.stock END AS stock,
         CASE WHEN i.status = 'added' THEN COALESCE(p.loose_kg, i.loose_kg) ELSE i.loose_kg END AS loose_kg,
         CASE WHEN i.status = 'added' THEN COALESCE(p.unit_name, i.unit_name) ELSE i.unit_name END AS unit_name,
         CASE WHEN i.status = 'added' THEN COALESCE(p.price_covers, i.price_covers) ELSE i.price_covers END AS price_covers,
         CASE 
           WHEN i.status = 'added' THEN COALESCE(p.updated_price, i.updated_price)
           ELSE i.updated_price
         END AS updated_price,
         CASE 
           WHEN i.status = 'added' AND p.updated_price IS NOT NULL THEN COALESCE(GREATEST(p.updated_price_date, (p.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), p.updated_price_date, i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
           WHEN i.updated_price IS NOT NULL THEN COALESCE(GREATEST(i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
           ELSE COALESCE(p.updated_price_date, i.updated_price_date)
         END AS updated_price_date
       FROM page_rows i
       LEFT JOIN shop_profiles sp ON i.user_id::text = sp.user_id::text
${PAYMENTS_AGG_LATERAL}
${PRODUCT_LOOKUP_LATERAL}
       ORDER BY
         CASE WHEN $4::text = 'name_asc' THEN i.name END ASC,
         CASE WHEN $4::text = 'name_desc' THEN i.name END DESC,
         CASE WHEN $4::text = 'default' THEN i.created_at END DESC,
         i.id DESC`,
      [userId, searchPattern, statusFilter, sortMode, limit, offset, createdDateFilter, paymentDateFilter]
    ),
    query(
      `SELECT COUNT(*) FROM import_stock i
       WHERE i.user_id = $1
         AND ($2::text IS NULL OR i.name ILIKE $2 OR i.sku ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
         AND ($3::text IS NULL OR i.status = $3)
         AND ($4::date IS NULL OR (i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4::date)
         AND ($5::date IS NULL OR EXISTS (
           SELECT 1 FROM import_stock_payments ip_f
           WHERE ip_f.import_stock_id = i.id AND ip_f.user_id = i.user_id
             AND COALESCE((ip_f.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, ip_f.payment_date) = $5::date
         ))`,
      [userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter]
    )
  ])

  const total = Number.parseInt(countRes.rows[0]?.count, 10) || 0
  const rows = rowsRes.rows.map(withPackageQuantity)
  const totalPages = Math.ceil(total / limit) || 1

  const hasNextPage = page < totalPages
  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null
  const nextCursor = (hasNextPage && lastRow)
    ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id })
    : null

  const responsePayload = {
    data: rows,
    total,
    page,
    limit,
    totalPages,
    hasNextPage,
    nextCursor
  }
  void setCached(redis, cacheKey, responsePayload, 180)
  return res.json(responsePayload)
}

/* GET /api/import-stock */
router.get('/', async (req, res) => {
  const userId = req.workspaceId
  const { page, limit, offset, cursor } = parsePaginationParams(req.query, 20)
  const { search, status, sort, createdDate, paymentDate } = req.query
  const createdDateFilter = (typeof createdDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(createdDate.trim())) ? createdDate.trim() : null
  const paymentDateFilter = (typeof paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate.trim())) ? paymentDate.trim() : null

  const searchPattern = search ? `%${search}%` : null
  const statusFilter = (status && status !== 'all') ? status : null
  const sortMode = normalizeImportStockSort(sort)
  const cacheKey = `import_stock:${userId}:${JSON.stringify({ search, status, sort, createdDate: createdDateFilter, paymentDate: paymentDateFilter, page, limit, cursor })}`

  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) {
      return res.json(typeof cached === 'string' ? JSON.parse(cached) : cached)
    }

    if (cursor) {
      return await fetchImportStockCursor(res, { userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter, sortMode, limit, cursor, cacheKey })
    }
    return await fetchImportStockOffset(res, { userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter, sortMode, limit, offset, page, cacheKey })
  } catch (err) {
    console.error('%s GET / ERROR', LOG_PREFIX)
    return res.status(500).json({ error: err.message })
  }
})

/* GET /api/import-stock/:id */
router.get('/:id', async (req, res) => {
  const userId = req.workspaceId
  const noteKey = `import_stock_note:${userId}:${req.params.id}`
  try {
    // Serve from cache (60s TTL) — cleared on every payment add/delete/edit
    const cached = await getCached(redis, noteKey, 100)
    if (cached) {
      return res.json(typeof cached === 'string' ? JSON.parse(cached) : cached)
    }

    // Run all 3 queries in parallel to avoid 3 sequential round-trips
    const [stockRes, paymentsRes] = await Promise.all([
      query(
        `SELECT i.id, i.status, i.created_at, i.updated_at, i.user_id, i.buying_price, i.buyer_name, i.buyer_phone, i.buyer_city, i.buyer_state, i.add_stock_qty, i.paid_amount, i.payment_mode, i.total_amount, i.amount_paid, i.balance_due,
          CASE WHEN i.status = 'added' THEN COALESCE(p.name, i.name) ELSE i.name END AS name,
          CASE WHEN i.status = 'added' THEN COALESCE(p.sku, i.sku) ELSE i.sku END AS sku,
          CASE WHEN i.status = 'added' THEN COALESCE(p.official_hsn, i.official_hsn) ELSE i.official_hsn END AS official_hsn,
          CASE WHEN i.status = 'added' THEN COALESCE(p.category, i.category) ELSE i.category END AS category,
          CASE WHEN i.status = 'added' THEN COALESCE(p.price, i.price) ELSE i.price END AS price,
          CASE WHEN i.status = 'added' THEN COALESCE(p.price_covers, i.price_covers) ELSE i.price_covers END AS price_covers,
          CASE WHEN i.status = 'added' THEN COALESCE(p.updated_price, i.updated_price) ELSE i.updated_price END AS updated_price,
          CASE 
            WHEN i.status = 'added' AND p.updated_price IS NOT NULL THEN COALESCE(GREATEST(p.updated_price_date, (p.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), p.updated_price_date, i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
            WHEN i.updated_price IS NOT NULL THEN COALESCE(GREATEST(i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date), i.updated_price_date, (i.updated_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)
            ELSE COALESCE(p.updated_price_date, i.updated_price_date)
          END AS updated_price_date,
          p.id AS product_id,
          i.stock AS stock,
          CASE WHEN i.status = 'added' THEN COALESCE(p.unit, i.unit) ELSE i.unit END AS unit,
          CASE WHEN i.status = 'added' THEN COALESCE(p.description, i.description) ELSE i.description END AS description,
          CASE WHEN i.status = 'added' THEN COALESCE(p.unit_name, i.unit_name) ELSE i.unit_name END AS unit_name,
          CASE WHEN i.status = 'added' THEN COALESCE(p.package_quantity, i.package_quantity, 1) ELSE COALESCE(i.package_quantity, 1) END AS package_quantity,
          COALESCE(p.loose_kg, i.loose_kg) AS loose_kg,
          COALESCE(p.stock, i.stock) AS live_product_stock
         FROM import_stock i
         LEFT JOIN LATERAL (
           SELECT id, name, sku, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, unit, unit_name, description, package_quantity, loose_kg, updated_at
           FROM products 
           WHERE (user_id::text = i.user_id::text OR user_id = 'default-user')
             AND (
               (i.sku IS NOT NULL AND i.sku <> '' AND i.sku <> 'N/A' AND sku = i.sku)
               OR (LOWER(TRIM(name)) = LOWER(TRIM(i.name)))
             ) 
           ORDER BY updated_at DESC, created_at DESC LIMIT 1
         ) p ON true
         WHERE i.id = $1 AND i.user_id = $2`,
        [req.params.id, userId]
      ),
      query(
        `SELECT id, amount, payment_mode, payment_date, COALESCE(note, notes) as note, created_at 
         FROM import_stock_payments 
         WHERE import_stock_id = $1 AND user_id = $2 
         ORDER BY created_at DESC`,
        [req.params.id, userId]
      ),
    ])

    if (!stockRes.rows.length) {
      console.warn('%s GET /:id — NOT FOUND', LOG_PREFIX)
      return res.status(404).json({ error: 'Import stock not found' })
    }

    const rec = withPackageQuantity(stockRes.rows[0])
    const responsePayload = {
      data: {
        ...rec,
        payments: paymentsRes.rows
      }
    }

    // Cache for 60s — invalidated on any payment or stock edit
    void setCached(redis, noteKey, responsePayload, 60)
    res.json(responsePayload)
  } catch (err) {
    console.error('%s GET /:id ERROR', LOG_PREFIX)
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/import-stock */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, sku, hsn_code, official_hsn, category, price, buying_price, price_covers, updated_price, updated_price_date, stock, status, unit, unit_name, description, buyer_name, buyer_phone, buyer_city, buyer_state, note, add_stock_qty } = req.body
  const hasExplicitHsn = official_hsn !== undefined || hsn_code !== undefined
  const rawHsnValue = official_hsn !== undefined ? official_hsn : hsn_code
  const parsedHsn = hasExplicitHsn
    ? parseAndValidateHsn(rawHsnValue)
    : { value: null, error: null }
  if (parsedHsn.error) return res.status(400).json({ error: parsedHsn.error })
  const cleanHsnCode = parsedHsn.value
  const packageQtyVal = parsePackageQuantityInput(req.body, 1)
  console.log('%s POST / — creating stock item', LOG_PREFIX)
  if (!name || price === undefined || price === null || price === '') {
    console.warn('%s POST / — VALIDATION FAILED: missing required fields', LOG_PREFIX)
    return res.status(400).json({ error: 'name and price are required' })
  }
  const parsedPrice = Number.parseFloat(price)
  if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
    return res.status(400).json({ error: 'price must be a non-negative number' })
  }
  if (buying_price !== undefined && buying_price !== null && buying_price !== '') {
    const parsedBuying = Number.parseFloat(buying_price)
    if (!Number.isFinite(parsedBuying) || parsedBuying < 0) {
      return res.status(400).json({ error: 'buying_price must be a non-negative number' })
    }
  }
  if (stock !== undefined && stock !== null && stock !== '') {
    const parsedStock = Number.parseFloat(stock)
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      return res.status(400).json({ error: 'stock must be a non-negative number' })
    }
  }
  const creatorName = (req.user?.firstName || req.user?.first_name)
    ? `${req.user.firstName || req.user.first_name} ${req.user?.lastName || req.user?.last_name || ''}`.trim()
    : (req.user?.shopName || req.user?.email?.split('@')[0] || 'Admin')
  const creatorEmail = req.user?.email || ''
  const creatorRole = req.memberRole?.toLowerCase() === 'member' ? 'Member' : 'Admin'

  try {
    const stockQty = Number.parseFloat(stock) || 0
    const buyingPriceVal = Number.parseFloat(buying_price) || 0
    const priceCoversVal = Number.parseFloat(price_covers) || 0

    let totalAmount = 0
    const stockFactor = isContainerUomName(unit_name) ? packageQtyVal : 1
    if (priceCoversVal > 0) {
      totalAmount = stockQty * stockFactor * (buyingPriceVal / priceCoversVal)
    } else {
      totalAmount = stockQty * buyingPriceVal
    }
    totalAmount = Math.round(totalAmount * 100) / 100
    const balanceDue = totalAmount

    const { rows } = await query(
      `INSERT INTO import_stock (
        name, sku, official_hsn, category, price, buying_price, price_covers, updated_price, updated_price_date,
        stock, status, unit, unit_name, description, user_id, package_quantity, buyer_name, buyer_phone,
        buyer_city, buyer_state, note, add_stock_qty, total_amount, amount_paid, paid_amount,
        balance_due, created_by_name, created_by_email, created_by_role, created_at, updated_at
      )
       VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14, $15, $16, $17, $18,
        $19, $20, $21, $22, $23, 0, 0,
        $24, $25, $26, $27, NOW(), NOW()
      ) RETURNING *`,
      [
        name, sku, cleanHsnCode, category, price,
        buying_price ? Number.parseFloat(buying_price) : null,
        price_covers ? Number.parseFloat(price_covers) : null,
        updated_price ? Number.parseFloat(updated_price) : null,
        updated_price_date || getIndianDateStr(),
        stock || 0, status || 'pending', unit || '', unit_name ? String(unit_name).trim() : null, description, userId, packageQtyVal,
        buyer_name || null, buyer_phone || null, buyer_city || null, buyer_state || null,
        note || null,
        add_stock_qty ? Number.parseFloat(add_stock_qty) : null,
        totalAmount,
        balanceDue,
        creatorName, creatorEmail, creatorRole
      ]
    )
    console.log('%s POST / SUCCESS', LOG_PREFIX)
    await clearImportStockCache(userId)
    res.status(201).json(withPackageQuantity(rows[0]))
  } catch (err) {
    console.error('%s POST / ERROR', LOG_PREFIX)
    res.status(500).json({ error: err.message })
  }
})

async function logImportStockDelta(prodId, userId, totalStockDelta, currentLiveStock, finalProductStock, unit) {
  if (totalStockDelta === 0) return
  const changeType = totalStockDelta > 0 ? 'added' : 'deducted'
  const changeNotes = totalStockDelta > 0
    ? `Stock updated via Import Stock edit (+${totalStockDelta} ${unit || 'bags'})`
    : `Stock updated via Import Stock edit (${totalStockDelta} ${unit || 'bags'})`

  await query(
    `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
    [prodId, userId, changeType, totalStockDelta, currentLiveStock, finalProductStock, 'Import Stock Update', changeNotes]
  ).catch(() => { })
}

async function logImportPriceChange(prodId, userId, oldEffective, newEffective, finalPriceDate) {
  if (newEffective === oldEffective) return
  await query(
    `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
    [prodId, userId, oldEffective, newEffective, finalPriceDate, 'Import Stock Update']
  ).catch(() => console.warn('%s Price history log error', LOG_PREFIX))
}

async function syncProductStockFromImportEdit(userId, oldRec, body, finalUpdatedPrice, finalPriceDate, importId) {
  if (String(oldRec?.status || '').toLowerCase() !== 'added') return
  const existingProduct = await query(
    `SELECT id, stock, price, updated_price FROM products WHERE user_id=$1 AND (sku=$2 OR name=$3) LIMIT 1`,
    [userId, oldRec.sku || 'N/A', oldRec.name]
  )
  if (!existingProduct.rows.length) return

  const prod = existingProduct.rows[0]
  const oldEffective = prod.updated_price !== null && prod.updated_price !== undefined && prod.updated_price !== ''
    ? Number.parseFloat(prod.updated_price)
    : Number.parseFloat(prod.price || 0)

  const currentLiveStock = prod.stock !== undefined && prod.stock !== null ? Number.parseFloat(prod.stock) : 0
  const explicitAddStock = (body.add_stock_qty !== undefined && body.add_stock_qty !== null && body.add_stock_qty !== '') ? Number.parseFloat(body.add_stock_qty) : 0

  const oldBatchStock = Number.parseFloat(oldRec.stock || 0)
  const newBatchStock = body.stock !== undefined && body.stock !== null ? Number.parseFloat(body.stock) : oldBatchStock
  const batchStockDiff = newBatchStock - oldBatchStock

  const totalStockDelta = explicitAddStock !== 0 ? explicitAddStock : batchStockDiff
  const finalProductStock = currentLiveStock + totalStockDelta
  const finalImportBatchStock = explicitAddStock !== 0 ? (oldBatchStock + explicitAddStock) : newBatchStock

  await query(
    `UPDATE import_stock SET stock = $1, add_stock_qty = NULL WHERE id = $2 AND user_id = $3`,
    [finalImportBatchStock, importId, userId]
  )

  const nextPkgQty = parsePackageQuantityInput(body, 1)
  const hasExplicitSyncHsn = body.official_hsn !== undefined || body.hsn_code !== undefined
  const rawSyncHsnValue = body.official_hsn !== undefined ? body.official_hsn : body.hsn_code
  const parsedSyncHsn = hasExplicitSyncHsn
    ? parseAndValidateHsn(rawSyncHsnValue)
    : { value: null, error: null }
  const syncHsnProvided = hasExplicitSyncHsn && !parsedSyncHsn.error
  await query(
    `UPDATE products SET name=$1, sku=$2, official_hsn=CASE WHEN $15::boolean THEN $3 ELSE official_hsn END, category=$4, price=$5, price_covers=$6, updated_price=$7, updated_price_date=$8, stock=$9, unit=$10, unit_name=$11, description=$12, package_quantity=$13, updated_at=NOW()
     WHERE id=$14`,
    [
      body.name, body.sku, parsedSyncHsn.value, body.category, body.price,
      body.price_covers ? Number.parseFloat(body.price_covers) : null,
      finalUpdatedPrice,
      finalPriceDate,
      finalProductStock,
      body.unit || '', body.unit_name ? String(body.unit_name).trim() : null, body.description, nextPkgQty, prod.id, syncHsnProvided
    ]
  )

  await logImportStockDelta(prod.id, userId, totalStockDelta, currentLiveStock, finalProductStock, body.unit)

  const newEffective = finalUpdatedPrice !== null && finalUpdatedPrice !== undefined
    ? finalUpdatedPrice
    : Number.parseFloat(body.price)

  await logImportPriceChange(prod.id, userId, oldEffective, newEffective, finalPriceDate)
}

/* PUT /api/import-stock/:id */
router.put('/:id', async (req, res) => {
  const userId = req.workspaceId
  const { name, sku, hsn_code, official_hsn, category, price, buying_price, price_covers, updated_price, updated_price_date, stock, status, unit, unit_name, description, buyer_name, buyer_phone, buyer_city, buyer_state, note, add_stock_qty } = req.body
  const hasExplicitHsn = official_hsn !== undefined || hsn_code !== undefined
  const rawHsnValue = official_hsn !== undefined ? official_hsn : hsn_code
  const parsedHsn = hasExplicitHsn
    ? parseAndValidateHsn(rawHsnValue)
    : { value: null, error: null }
  if (parsedHsn.error) return res.status(400).json({ error: parsedHsn.error })
  const cleanHsnCode = parsedHsn.value
  const packageQtyVal = parsePackageQuantityInput(req.body, 1)
  console.log('%s PUT /:id', LOG_PREFIX)
  try {
    const oldImport = await query('SELECT sku, name, stock, status, updated_price, updated_price_date FROM import_stock WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    const oldRec = oldImport.rows[0]

    const isUpdatedPriceChanged = updated_price !== undefined && updated_price !== null && String(updated_price) !== String(oldRec?.updated_price)
    const todayStr = getIndianDateStr()
    const finalPriceDate = isUpdatedPriceChanged
      ? todayStr
      : (updated_price_date || oldRec?.updated_price_date || todayStr)

    let finalUpdatedPrice = oldRec?.updated_price
    if (updated_price !== undefined && updated_price !== null && updated_price !== '') {
      finalUpdatedPrice = Number.parseFloat(updated_price)
    }

    const { rows } = await query(
      `UPDATE import_stock SET name=$1, sku=$2, official_hsn=CASE WHEN $24::boolean THEN $3 ELSE official_hsn END, category=$4, price=$5, buying_price=$6, price_covers=$7, updated_price=$8, updated_price_date=$9, stock=$10, status=$11, unit=$12, unit_name=$13, description=$14, package_quantity=$15, buyer_name=$16, buyer_phone=$17, buyer_city=$18, buyer_state=$19, note=$20, add_stock_qty=$21, updated_at=NOW()
       WHERE id=$22 AND user_id = $23 RETURNING *`,
      [
        name, sku, cleanHsnCode, category, price,
        buying_price ? Number.parseFloat(buying_price) : null,
        price_covers ? Number.parseFloat(price_covers) : null,
        finalUpdatedPrice,
        finalPriceDate,
        stock, status || 'pending', unit || '', unit_name ? String(unit_name).trim() : null, description, packageQtyVal,
        buyer_name || null, buyer_phone || null, buyer_city || null, buyer_state || null,
        note || null,
        add_stock_qty ? Number.parseFloat(add_stock_qty) : null,
        req.params.id, userId, hasExplicitHsn
      ]
    )
    if (!rows.length) {
      console.warn('%s PUT /:id NOT FOUND', LOG_PREFIX)
      return res.status(404).json({ error: 'Import stock not found' })
    }

    if (oldRec && String(oldRec.status || '').toLowerCase() === 'added') {
      await syncProductStockFromImportEdit(userId, oldRec, req.body, finalUpdatedPrice, finalPriceDate, req.params.id)
    }

    await syncImportStockFinancials(req.params.id, userId)
    console.log('%s PUT /:id — SUCCESS', LOG_PREFIX)
    await clearImportStockCache(userId)
    return res.json(withPackageQuantity(rows[0]))
  } catch (err) {
    console.error('%s PUT /:id ERROR', LOG_PREFIX)
    return res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/import-stock/:id/payment */
router.patch('/:id/payment', requirePermission('import_stock', 'edit'), async (req, res) => {
  const userId = req.workspaceId
  const { paid_amount, payment_mode } = req.body
  try {
    const { rows } = await query(
      `UPDATE import_stock 
       SET paid_amount = $1, payment_mode = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING *`,
      [
        paid_amount !== undefined && paid_amount !== '' ? Number.parseFloat(paid_amount) : 0,
        payment_mode || null,
        req.params.id,
        userId
      ]
    )
    if (!rows.length) return res.status(404).json({ error: 'Import stock not found' })
    await clearImportStockCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/import-stock/:id/payments */
router.post('/:id/payments', requirePermission('import_stock', 'edit'), async (req, res) => {
  const userId = req.workspaceId
  const { amount, payment_mode, payment_date, note, notes } = req.body
  const paymentNote = note || notes || null
  const parsedAmount = Number.parseFloat(amount)
  if (!amount || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ error: 'Valid amount is required' })
  }
  const importStockId = req.params.id
  try {
    // Single-CTE query: verify parent, insert payment, recompute batch financials, and update import_stock in 1 DB round-trip
    const { rows } = await query(
      `WITH inserted AS (
         INSERT INTO import_stock_payments (import_stock_id, user_id, amount, payment_mode, payment_date, note, notes, created_at)
         SELECT i.id, $2, $3, $4, $5, $6, $6, NOW()
         FROM import_stock i
         WHERE i.id = $1 AND i.user_id = $2
         RETURNING *
       ),
       combined AS (
         SELECT amount, payment_mode, created_at, id
         FROM import_stock_payments
         WHERE import_stock_id = $1 AND user_id = $2
         UNION ALL
         SELECT amount, payment_mode, created_at, id
         FROM inserted
       ),
       pay_totals AS (
         SELECT
           COALESCE(SUM(amount), 0) AS total_paid,
           (SELECT payment_mode FROM combined ORDER BY created_at DESC, id DESC LIMIT 1) AS last_payment_mode
         FROM combined
       ),
       calc AS (
         SELECT
           i.id,
           ROUND((
             CASE WHEN COALESCE(i.price_covers, 0) > 0 THEN
               COALESCE(i.stock, 0)
               * (CASE
                     WHEN LOWER(TRIM(COALESCE(i.unit_name, ''))) = ANY($7::text[]) THEN 1
                    ELSE GREATEST(COALESCE(i.package_quantity, 1), 1)
                  END)
               * (COALESCE(i.buying_price, 0) / i.price_covers)
             ELSE
               COALESCE(i.stock, 0) * COALESCE(i.buying_price, 0)
             END
           )::numeric, 2) AS total_amount,
           ROUND(COALESCE(pt.total_paid, 0)::numeric, 2) AS total_paid,
           pt.last_payment_mode
         FROM import_stock i
         CROSS JOIN pay_totals pt
         WHERE i.id = $1 AND i.user_id = $2
           AND EXISTS (SELECT 1 FROM inserted)
       ),
       updated AS (
         UPDATE import_stock i
         SET total_amount = calc.total_amount,
             amount_paid = calc.total_paid,
             paid_amount = calc.total_paid,
             balance_due = GREATEST(0, ROUND((calc.total_amount - calc.total_paid)::numeric, 2)),
             payment_mode = COALESCE(calc.last_payment_mode, i.payment_mode)
         FROM calc
         WHERE i.id = calc.id AND i.user_id = $2
       )
       SELECT * FROM inserted`,
      [importStockId, userId, parsedAmount, payment_mode || 'Cash', payment_date || getIndianDateStr(), paymentNote, DIRECT_MEASURE_UNIT_LIST]
    )

    if (!rows.length) {
      return res.status(404).json({ error: 'Import stock record not found' })
    }

    await clearImportStockCache(userId, { includeProducts: false, noteId: importStockId })
    return res.status(201).json(rows[0])
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/import-stock/:id/payments/:paymentId */
router.delete('/:id/payments/:paymentId', requirePermission('import_stock', 'delete'), async (req, res) => {
  const userId = req.workspaceId
  const importStockId = req.params.id
  try {
    await query(
      `WITH deleted AS (
         DELETE FROM import_stock_payments
         WHERE id = $1 AND import_stock_id = $2 AND user_id = $3
         RETURNING id
       ),
       remaining AS (
         SELECT amount, payment_mode, created_at, id
         FROM import_stock_payments
         WHERE import_stock_id = $2 AND user_id = $3
           AND id NOT IN (SELECT id FROM deleted)
       ),
       pay_totals AS (
         SELECT
           COALESCE(SUM(amount), 0) AS total_paid,
           (SELECT payment_mode FROM remaining ORDER BY created_at DESC, id DESC LIMIT 1) AS last_payment_mode
         FROM remaining
       ),
       calc AS (
         SELECT
           i.id,
           ROUND((
             CASE WHEN COALESCE(i.price_covers, 0) > 0 THEN
               COALESCE(i.stock, 0)
               * (CASE
                     WHEN LOWER(TRIM(COALESCE(i.unit_name, ''))) = ANY($4::text[]) THEN 1
                    ELSE GREATEST(COALESCE(i.package_quantity, 1), 1)
                  END)
               * (COALESCE(i.buying_price, 0) / i.price_covers)
             ELSE
               COALESCE(i.stock, 0) * COALESCE(i.buying_price, 0)
             END
           )::numeric, 2) AS total_amount,
           ROUND(COALESCE(pt.total_paid, 0)::numeric, 2) AS total_paid,
           pt.last_payment_mode
         FROM import_stock i
         CROSS JOIN pay_totals pt
         WHERE i.id = $2 AND i.user_id = $3
       )
       UPDATE import_stock i
       SET total_amount = calc.total_amount,
           amount_paid = calc.total_paid,
           paid_amount = calc.total_paid,
           balance_due = GREATEST(0, ROUND((calc.total_amount - calc.total_paid)::numeric, 2)),
           payment_mode = COALESCE(calc.last_payment_mode, i.payment_mode)
       FROM calc
       WHERE i.id = calc.id AND i.user_id = $3`,
      [req.params.paymentId, importStockId, userId, DIRECT_MEASURE_UNIT_LIST]
    )

    await clearImportStockCache(userId, { includeProducts: false, noteId: importStockId })
    return res.json({ success: true })
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

function getImportUnitLabel(item, importedQty) {
  if (item.unit_name) return item.unit_name
  if (resolvePackageQuantity(item, 1) > 1) {
    return resolveContainerUnitLabel(item.unit, importedQty)
  }
  return item.unit || ''
}

async function bulkSyncOrInsertProductsFromImport(importRows, userId) {
  if (!importRows.length) return []

  const skus = [...new Set(importRows.map(it => it.sku || 'N/A'))]
  const names = [...new Set(importRows.map(it => it.name).filter(Boolean))]

  const existingRes = await query(
    `SELECT id, name, sku, price, updated_price, stock, loose_kg
     FROM products
     WHERE user_id = $1 AND (sku = ANY($2::text[]) OR name = ANY($3::text[]))`,
    [userId, skus, names]
  )
  const existingProducts = existingRes.rows || []

  const toUpdate = []
  const toInsert = []
  const priceHistory = []
  const stockHistory = []

  for (const item of importRows) {
    const dateStr = item.updated_price_date || new Date().toISOString().split('T')[0]
    const looseKg = Number.parseFloat(item.loose_kg || 0)
    const priceCovers = item.price_covers ? Number.parseFloat(item.price_covers) : null
    const existing = existingProducts.find(p => (item.sku && p.sku === item.sku) || p.name === item.name)

    if (existing) {
      const targetId = existing.id
      const prevP = existing.updated_price || existing.price
      const newP = item.updated_price || item.price
      const currentStock = Number.parseFloat(existing.stock || 0)
      const importedQty = Number.parseFloat(item.stock || 0)
      const newStock = currentStock + importedQty
      const newLoose = Number.parseFloat(existing.loose_kg || 0) + looseKg
      const unitLabel = getImportUnitLabel(item, importedQty)

      existing.stock = newStock
      existing.loose_kg = newLoose
      existing.price = item.price
      existing.updated_price = item.updated_price || null

      toUpdate.push({
        id: targetId,
        addStock: importedQty,
        addLoose: looseKg,
        price: item.price,
        priceCovers,
        updatedPrice: item.updated_price || null,
        dateStr,
        unit: item.unit || '',
        unitName: item.unit_name || null,
        packageQuantity: resolvePackageQuantity(item, 1)
      })

      priceHistory.push({
        productId: targetId,
        oldPrice: prevP,
        newPrice: newP,
        dateStr,
        notes: 'Import Stock Restock'
      })

      if (importedQty > 0) {
        const supplierSuffix = item.buyer_name ? ` (Supplier: ${item.buyer_name})` : ''
        stockHistory.push({
          productId: targetId,
          qtyChange: importedQty,
          stockBefore: currentStock,
          stockAfter: newStock,
          notes: `Restocked +${importedQty} ${unitLabel} via Stock Import${supplierSuffix}`
        })
      }
    } else {
      toInsert.push({ item, dateStr, looseKg, priceCovers })
    }
  }

  const targetIds = toUpdate.map(u => u.id)

  if (toUpdate.length > 0) {
    await query(
      `UPDATE products AS p
       SET stock = p.stock + v.add_stock,
           loose_kg = COALESCE(p.loose_kg, 0) + v.add_loose,
           price = v.price,
           price_covers = v.price_covers,
           updated_price = v.updated_price,
           updated_price_date = v.date_str::date,
           unit = COALESCE(v.unit, p.unit),
           unit_name = COALESCE(v.unit_name, p.unit_name),
           package_quantity = v.package_quantity,
           status = 'active',
           updated_at = NOW()
       FROM (
         SELECT
           UNNEST($1::int[]) AS id,
           UNNEST($2::numeric[]) AS add_stock,
           UNNEST($3::numeric[]) AS add_loose,
           UNNEST($4::numeric[]) AS price,
           UNNEST($5::numeric[]) AS price_covers,
           UNNEST($6::numeric[]) AS updated_price,
           UNNEST($7::text[]) AS date_str,
           UNNEST($8::numeric[]) AS package_quantity,
           UNNEST($9::text[]) AS unit,
           UNNEST($10::text[]) AS unit_name
       ) AS v
       WHERE p.id = v.id`,
      [
        toUpdate.map(u => u.id),
        toUpdate.map(u => u.addStock),
        toUpdate.map(u => u.addLoose),
        toUpdate.map(u => u.price),
        toUpdate.map(u => u.priceCovers),
        toUpdate.map(u => u.updatedPrice),
        toUpdate.map(u => u.dateStr),
        toUpdate.map(u => u.packageQuantity),
        toUpdate.map(u => u.unit),
        toUpdate.map(u => u.unitName)
      ]
    )
  }

  if (toInsert.length > 0) {
    const insertedRes = await query(
      `INSERT INTO products
         (name, sku, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, loose_kg, unit, unit_name, status, description, user_id, package_quantity, created_by_name, created_by_email, created_by_role, created_at, updated_at)
       SELECT
         UNNEST($1::text[]),
         UNNEST($2::text[]),
         UNNEST($3::text[]),
         UNNEST($4::text[]),
         UNNEST($5::numeric[]),
         UNNEST($6::numeric[]),
         UNNEST($7::numeric[]),
         UNNEST($8::date[]),
         UNNEST($9::numeric[]),
         UNNEST($10::numeric[]),
         UNNEST($11::text[]),
         UNNEST($12::text[]),
         'active',
         UNNEST($13::text[]),
         $14,
         UNNEST($15::numeric[]),
         UNNEST($16::text[]),
         UNNEST($17::text[]),
         UNNEST($18::text[]),
         NOW(),
         NOW()
       RETURNING id`,
      [
        toInsert.map(x => x.item.name),
        toInsert.map(x => x.item.sku || null),
        toInsert.map(x => x.item.official_hsn || x.item.hsn_code || null),
        toInsert.map(x => x.item.category || null),
        toInsert.map(x => x.item.price),
        toInsert.map(x => x.priceCovers),
        toInsert.map(x => x.item.updated_price || null),
        toInsert.map(x => x.dateStr),
        toInsert.map(x => x.item.stock),
        toInsert.map(x => x.looseKg),
        toInsert.map(x => x.item.unit || ''),
        toInsert.map(x => x.item.unit_name || null),
        toInsert.map(x => x.item.description || null),
        userId,
        toInsert.map(x => resolvePackageQuantity(x.item, 1)),
        toInsert.map(x => x.item.created_by_name || 'Admin'),
        toInsert.map(x => x.item.created_by_email || ''),
        toInsert.map(x => (x.item.created_by_role?.toLowerCase() === 'member' ? 'Member' : 'Admin'))
      ]
    )

    insertedRes.rows.forEach((row, idx) => {
      const { item, dateStr } = toInsert[idx]
      const targetId = row.id
      targetIds.push(targetId)
      const importedQty = Number.parseFloat(item.stock || 0)
      const unitLabel = getImportUnitLabel(item, importedQty)

      priceHistory.push({
        productId: targetId,
        oldPrice: null,
        newPrice: item.price,
        dateStr: new Date().toISOString().split('T')[0],
        notes: 'Initial Base Price'
      })
      if (item.updated_price) {
        priceHistory.push({
          productId: targetId,
          oldPrice: item.price,
          newPrice: item.updated_price,
          dateStr,
          notes: 'Updated Price'
        })
      }
      if (importedQty > 0) {
        const supplierSuffix = item.buyer_name ? ` (Supplier: ${item.buyer_name})` : ''
        stockHistory.push({
          productId: targetId,
          qtyChange: importedQty,
          stockBefore: 0,
          stockAfter: importedQty,
          notes: `Initial imported stock of ${importedQty} ${unitLabel} from Stock Import${supplierSuffix}`
        })
      }
    })
  }

  const historyBatches = []
  if (priceHistory.length > 0) {
    historyBatches.push(
      query(
        `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
         SELECT UNNEST($1::int[]), $2, UNNEST($3::numeric[]), UNNEST($4::numeric[]), UNNEST($5::date[]), UNNEST($6::text[]), NOW()`,
        [
          priceHistory.map(h => h.productId),
          userId,
          priceHistory.map(h => h.oldPrice ?? null),
          priceHistory.map(h => h.newPrice),
          priceHistory.map(h => h.dateStr),
          priceHistory.map(h => h.notes)
        ]
      ).catch(() => { })
    )
  }
  if (stockHistory.length > 0) {
    historyBatches.push(
      query(
        `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
         SELECT UNNEST($1::int[]), $2, 'added', UNNEST($3::numeric[]), UNNEST($4::numeric[]), UNNEST($5::numeric[]), 'Stock Import', UNNEST($6::text[]), NOW()`,
        [
          stockHistory.map(h => h.productId),
          userId,
          stockHistory.map(h => h.qtyChange),
          stockHistory.map(h => h.stockBefore),
          stockHistory.map(h => h.stockAfter),
          stockHistory.map(h => h.notes)
        ]
      ).catch(() => { })
    )
  }
  Promise.all(historyBatches).catch(() => { })
  return targetIds
}

async function syncOrInsertProductFromImportItem(item, userId) {
  const [targetId] = await bulkSyncOrInsertProductsFromImport([item], userId)
  return targetId
}

/* POST /api/import-stock/bulk-add-to-products */
router.post('/bulk-add-to-products', async (req, res) => {
  const userId = req.workspaceId
  const { ids } = req.body
  console.log('%s POST /bulk-add-to-products', LOG_PREFIX)
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    console.warn(`${LOG_PREFIX} POST /bulk-add-to-products — VALIDATION FAILED: invalid ids`)
    return res.status(400).json({ error: 'ids array is required' })
  }
  try {
    const { rows: importRows } = await query(
      "SELECT * FROM import_stock WHERE id = ANY($1::int[]) AND status = 'active' AND user_id = $2",
      [ids, userId]
    )
    if (!importRows.length) {
      console.warn(`${LOG_PREFIX} POST /bulk-add-to-products — No valid active items found`)
      return res.status(400).json({ error: 'No active status import stock found for the provided IDs' })
    }

    console.log(`${LOG_PREFIX} POST /bulk-add-to-products — Adding ${importRows.length} items to products`)
    await bulkSyncOrInsertProductsFromImport(importRows, userId)

    const { rows } = await query(
      "UPDATE import_stock SET status = 'added', updated_at = NOW() WHERE id = ANY($1::int[]) AND user_id = $2 RETURNING *",
      [ids, userId]
    )

    await clearImportStockCache(userId)
    console.log(`${LOG_PREFIX} POST /bulk-add-to-products — SUCCESS, ${importRows.length} products added`)
    return res.json({ message: `${importRows.length} products added successfully`, data: rows })
  } catch (err) {
    console.error('%s POST /bulk-add-to-products ERROR', LOG_PREFIX)
    return res.status(500).json({ error: err.message })
  }
})

/* POST /api/import-stock/:id/add-to-products */
router.post('/:id/add-to-products', async (req, res) => {
  const userId = req.workspaceId
  console.log('%s POST /:id/add-to-products', LOG_PREFIX)
  try {
    const { rows: importRows } = await query('SELECT * FROM import_stock WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    if (!importRows.length) {
      console.warn('%s POST /:id/add-to-products NOT FOUND', LOG_PREFIX)
      return res.status(404).json({ error: 'Pending import stock not found' })
    }
    const item = importRows[0]

    if (item.status !== 'active') {
      console.warn('%s POST /:id/add-to-products Not active status', LOG_PREFIX)
      return res.status(400).json({ error: 'Only stock items with "active" status can be added to products' })
    }

    await syncOrInsertProductFromImportItem(item, userId)

    const { rows } = await query(
      "UPDATE import_stock SET status = 'added', updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *",
      [req.params.id, userId]
    )

    await clearImportStockCache(userId)
    console.log('%s POST /:id/add-to-products — SUCCESS', LOG_PREFIX)
    return res.json(rows[0])
  } catch (err) {
    console.error('%s POST /:id/add-to-products ERROR', LOG_PREFIX)
    return res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/import-stock/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  console.log('%s DELETE /:id', LOG_PREFIX)
  try {
    const delRes = await query(
      `WITH deleted_stock AS (
         DELETE FROM import_stock WHERE id = $1 AND user_id = $2
         RETURNING id, name, sku, status
       ),
       deleted_payments AS (
         DELETE FROM import_stock_payments WHERE import_stock_id = $1 AND user_id = $2
       )
       UPDATE products p
       SET status = 'inactive', updated_at = NOW()
       FROM deleted_stock ds
       WHERE p.user_id = $2
         AND LOWER(COALESCE(ds.status, '')) = 'added'
         AND (
           (ds.sku IS NOT NULL AND ds.sku <> '' AND ds.sku <> 'N/A' AND p.sku = ds.sku)
           OR LOWER(TRIM(p.name)) = LOWER(TRIM(ds.name))
         )
         AND NOT EXISTS (
           SELECT 1 FROM import_stock i2
           WHERE i2.user_id = $2
             AND i2.id <> ds.id
             AND (
               (p.sku IS NOT NULL AND p.sku <> '' AND p.sku <> 'N/A' AND i2.sku = p.sku)
               OR LOWER(TRIM(i2.name)) = LOWER(TRIM(p.name))
             )
         )
       RETURNING p.id`,
      [req.params.id, userId]
    )
    const deactivatedCount = delRes.rowCount || 0
    await clearImportStockCache(userId, { includeProducts: deactivatedCount > 0 })
    console.log('%s DELETE /:id — SUCCESS (deactivated=%d)', LOG_PREFIX, deactivatedCount)
    res.json({ message: 'Import stock deleted', deactivatedProducts: deactivatedCount })
  } catch (err) {
    console.error('%s DELETE /:id ERROR', LOG_PREFIX)
    res.status(500).json({ error: err.message })
  }
})

export default router
