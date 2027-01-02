import { Router } from 'express'
import { createHash, randomUUID } from 'node:crypto'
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
const IDEMPOTENCY_TTL_MS = 15 * 60 * 1000
const IDEMPOTENCY_TTL_SEC = 15 * 60
const idempotencyMemoryCache = new Map()
const idempotencyInFlight = new Map()

function buildImportStockFingerprint(body, cleanHsnCode, packageQtyVal) {
  const payload = {
    name: String(body?.name || '').trim(),
    official_hsn: cleanHsnCode || '',
    category: body?.category ? String(body.category).trim() : '',
    stock: Number.parseFloat(body?.stock) || 0,
    unit: String(body?.unit || '').trim(),
    unit_name: body?.unit_name ? String(body.unit_name).trim() : '',
    package_quantity: packageQtyVal,
    buying_price: body?.buying_price !== undefined && body?.buying_price !== null && body?.buying_price !== '' ? Number.parseFloat(body.buying_price) : null,
    price_covers: body?.price_covers !== undefined && body?.price_covers !== null && body?.price_covers !== '' ? Number.parseFloat(body.price_covers) : null,
    updated_price: body?.updated_price !== undefined && body?.updated_price !== null && body?.updated_price !== '' ? Number.parseFloat(body.updated_price) : null,
    updated_price_date: body?.updated_price_date ? String(body.updated_price_date).trim() : '',
    description: body?.description ? String(body.description).trim() : '',
    add_stock_qty: body?.add_stock_qty !== undefined && body?.add_stock_qty !== null && body?.add_stock_qty !== '' ? Number.parseFloat(body.add_stock_qty) : null,
    price: Number.parseFloat(body?.price) || 0,
    status: String(body?.status || 'pending').trim().toLowerCase(),
    buyer_name: body?.buyer_name ? String(body.buyer_name).trim() : '',
    buyer_phone: body?.buyer_phone ? String(body.buyer_phone).trim() : '',
    buyer_city: body?.buyer_city ? String(body.buyer_city).trim() : '',
    buyer_state: body?.buyer_state ? String(body.buyer_state).trim() : '',
    note: body?.note ? String(body.note).trim() : '',
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function readIdempotencyMemory(cacheKey) {
  const entry = idempotencyMemoryCache.get(cacheKey)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    idempotencyMemoryCache.delete(cacheKey)
    return null
  }
  return entry.value
}

function writeIdempotencyMemory(cacheKey, value) {
  const now = Date.now()
  if (idempotencyMemoryCache.has(cacheKey)) {
    idempotencyMemoryCache.delete(cacheKey)
  }
  // Map iterates in insertion order and all entries share IDEMPOTENCY_TTL_MS,
  // so evicting expired entries from the front is O(1) amortized.
  for (const [k, v] of idempotencyMemoryCache.entries()) {
    if (v.expiresAt <= now) {
      idempotencyMemoryCache.delete(k)
    } else {
      break
    }
  }
  if (idempotencyMemoryCache.size >= 500) {
    const oldestKey = idempotencyMemoryCache.keys().next().value
    if (oldestKey !== undefined) idempotencyMemoryCache.delete(oldestKey)
  }
  idempotencyMemoryCache.set(cacheKey, { value, expiresAt: now + IDEMPOTENCY_TTL_MS })
}

function resolveIdempotencyEnvelope(raw) {
  if (!raw) return null
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (parsed && parsed.response && parsed.response.id) {
    return { fingerprint: parsed.fingerprint || null, response: parsed.response }
  }
  if (parsed && parsed.id) {
    return { fingerprint: null, response: parsed }
  }
  return null
}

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
  if (req.path === '/parse-bill') {
    return next()
  }
  try {
    ensureSchemaOnce('import_stock_indexes_v1', async () => {
      await query('CREATE INDEX IF NOT EXISTS idx_import_stock_payments_stock_user_created ON import_stock_payments (import_stock_id, user_id, created_at DESC)')
    }).catch((err) => {
      console.warn('[ImportStock Index Setup Warning]', err.message)
    })
    const schemaPromise = ensureSchemaOnce('import_stock', ensureImportStockSchema)
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE') {
      await schemaPromise
    } else {
      schemaPromise.catch((err) => {
        console.warn('[ImportStock Schema Warning]', err.message)
      })
    }
    return next()
  } catch (err) {
    return next(err)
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
         AND LOWER(TRIM(p.name)) = LOWER(TRIM(i.name))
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
         AND ($2::text IS NULL OR i.name ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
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
  const rowsRes = await query(
    `WITH filtered AS (
       SELECT i.*, COUNT(*) OVER() AS _total_count
       FROM import_stock i
       WHERE i.user_id = $1
         AND ($2::text IS NULL OR i.name ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
         AND ($3::text IS NULL OR i.status = $3)
         AND ($7::date IS NULL OR (i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $7::date)
         AND ($8::date IS NULL OR EXISTS (
           SELECT 1 FROM import_stock_payments ip_f
           WHERE ip_f.import_stock_id = i.id AND ip_f.user_id = i.user_id
             AND COALESCE((ip_f.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, ip_f.payment_date) = $8::date
         ))
     ),
     page_rows AS (
       SELECT *
       FROM filtered i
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
  )

  let total = rowsRes.rows.length > 0 ? (Number.parseInt(rowsRes.rows[0]._total_count, 10) || 0) : 0
  if (rowsRes.rows.length === 0 && offset > 0) {
    const countRes = await query(
      `SELECT COUNT(*) FROM import_stock i
       WHERE i.user_id = $1
         AND ($2::text IS NULL OR i.name ILIKE $2 OR i.official_hsn ILIKE $2 OR i.buyer_name ILIKE $2)
         AND ($3::text IS NULL OR i.status = $3)
         AND ($4::date IS NULL OR (i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4::date)
         AND ($5::date IS NULL OR EXISTS (
           SELECT 1 FROM import_stock_payments ip_f
           WHERE ip_f.import_stock_id = i.id AND ip_f.user_id = i.user_id
             AND COALESCE((ip_f.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, ip_f.payment_date) = $5::date
         ))`,
      [userId, searchPattern, statusFilter, createdDateFilter, paymentDateFilter]
    )
    total = Number.parseInt(countRes.rows[0]?.count, 10) || 0
  }
  const rows = rowsRes.rows.map(({ _total_count, ...rest }) => withPackageQuantity(rest))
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
           SELECT id, name, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, unit, unit_name, description, package_quantity, loose_kg, updated_at
           FROM products 
           WHERE (user_id::text = i.user_id::text OR user_id = 'default-user')
             AND LOWER(TRIM(name)) = LOWER(TRIM(i.name))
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

function extractHsnUpdate(body = {}) {
  const hasExplicitHsn = body.official_hsn !== undefined || body.hsn_code !== undefined
  const rawHsnValue = body.official_hsn !== undefined ? body.official_hsn : body.hsn_code
  const parsed = hasExplicitHsn ? parseAndValidateHsn(rawHsnValue) : { value: null, error: null }
  return { hasExplicitHsn, ...parsed }
}

/* POST /api/import-stock */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, category, price, buying_price, price_covers, updated_price, updated_price_date, stock, status, unit, unit_name, description, buyer_name, buyer_phone, buyer_city, buyer_state, note, add_stock_qty } = req.body
  const parsedHsn = extractHsnUpdate(req.body)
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

  const idempotencyKey = String(req.get('Idempotency-Key') || req.body?.idempotency_key || '').trim().slice(0, 128)
  const idemCacheKey = idempotencyKey ? `import_stock:idem:result:${userId}:${idempotencyKey}` : null
  const idemLockKey = idempotencyKey ? `import_stock:idem:lock:${userId}:${idempotencyKey}` : null
  const reqFingerprint = idemCacheKey ? buildImportStockFingerprint(req.body, cleanHsnCode, packageQtyVal) : null

  const respondFromEnvelope = (envelope) => {
    if (envelope.fingerprint && envelope.fingerprint !== reqFingerprint) {
      return res.status(409).json({ error: 'Idempotency-Key was already used with a different payload.' })
    }
    return res.status(201).json(envelope.response)
  }

  try {
    if (idemCacheKey) {
      const memHit = readIdempotencyMemory(idemCacheKey)
      if (memHit) return respondFromEnvelope(memHit)

      const inFlightInitial = idempotencyInFlight.get(idemCacheKey)
      if (inFlightInitial) {
        if (inFlightInitial.fingerprint !== reqFingerprint) {
          return res.status(409).json({ error: 'Idempotency-Key was already used with a different payload.' })
        }
        const inFlightResult = await inFlightInitial.promise
        if (inFlightResult) return respondFromEnvelope(inFlightResult)
      }

      const redisHit = await withTimeout(redis.get(idemCacheKey).catch(() => null), 250)
      const parsedRedis = resolveIdempotencyEnvelope(redisHit)
      if (parsedRedis) {
        writeIdempotencyMemory(idemCacheKey, parsedRedis)
        return respondFromEnvelope(parsedRedis)
      }

      // Recheck memory and in-flight after an async Redis miss returns so a
      // delayed stale miss cannot cause a duplicate insert in the same process.
      const memRecheck = readIdempotencyMemory(idemCacheKey)
      if (memRecheck) return respondFromEnvelope(memRecheck)

      const inFlightRecheck = idempotencyInFlight.get(idemCacheKey)
      if (inFlightRecheck) {
        if (inFlightRecheck.fingerprint !== reqFingerprint) {
          return res.status(409).json({ error: 'Idempotency-Key was already used with a different payload.' })
        }
        const inFlightResult = await inFlightRecheck.promise
        if (inFlightResult) return respondFromEnvelope(inFlightResult)
      }
    }

    const executeInsert = async () => {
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
          name, official_hsn, category, price, buying_price, price_covers, updated_price, updated_price_date,
          stock, status, unit, unit_name, description, user_id, package_quantity, buyer_name, buyer_phone,
          buyer_city, buyer_state, note, add_stock_qty, total_amount, amount_paid, paid_amount,
          balance_due, created_by_name, created_by_email, created_by_role, created_at, updated_at
        )
         VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15, $16, $17,
          $18, $19, $20, $21, $22, 0, 0,
          $23, $24, $25, $26, NOW(), NOW()
        ) RETURNING *`,
        [
          name, cleanHsnCode, category, price,
          buying_price !== undefined && buying_price !== null && buying_price !== '' ? Number.parseFloat(buying_price) : null,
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
      const created = withPackageQuantity(rows[0])
      const envelope = { fingerprint: reqFingerprint, response: created }
      await clearImportStockCache(userId)
      if (idemCacheKey) {
        writeIdempotencyMemory(idemCacheKey, envelope)
        await withTimeout(redis.set(idemCacheKey, JSON.stringify(envelope), { ex: IDEMPOTENCY_TTL_SEC }).catch(() => { }), 250)
      }
      return envelope
    }

    let createdEnvelope
    if (idemCacheKey) {
      const lockToken = randomUUID()
      const LOCK_TIMEOUT = Symbol('lock_timeout')
      let acquiredCrossWorkerLock = false
      let redisLockChecked = false
      let lockTimer
      try {
        const lockRes = await Promise.race([
          redis.set(idemLockKey, lockToken, { nx: true, ex: 120 }),
          new Promise((resolve) => {
            lockTimer = setTimeout(() => resolve(LOCK_TIMEOUT), 250)
          }),
        ])
        if (lockRes !== LOCK_TIMEOUT) {
          redisLockChecked = true
          acquiredCrossWorkerLock = lockRes === 'OK' || lockRes === true
        }
      } catch {
        // Redis unavailable: fall back to in-process coordination below.
        redisLockChecked = false
      } finally {
        clearTimeout(lockTimer)
      }

      if (redisLockChecked && !acquiredCrossWorkerLock) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 150))
          const polled = resolveIdempotencyEnvelope(await withTimeout(redis.get(idemCacheKey).catch(() => null), 250))
          if (polled) {
            writeIdempotencyMemory(idemCacheKey, polled)
            return respondFromEnvelope(polled)
          }
        }
        return res.status(409).json({ error: 'A duplicate import stock request is still in progress. Please retry shortly.' })
      }

      try {
        // Re-check memory, in-flight, and Redis after lock handling so a request
        // that finished just before we acquired the lock (or while Redis failed)
        // is reused instead of inserting a duplicate row.
        const memAfterLock = readIdempotencyMemory(idemCacheKey)
        if (memAfterLock) return respondFromEnvelope(memAfterLock)

        const inFlightAfterLock = idempotencyInFlight.get(idemCacheKey)
        if (inFlightAfterLock) {
          if (inFlightAfterLock.fingerprint !== reqFingerprint) {
            return res.status(409).json({ error: 'Idempotency-Key was already used with a different payload.' })
          }
          const inFlightResult = await inFlightAfterLock.promise
          if (inFlightResult) return respondFromEnvelope(inFlightResult)
        }

        if (acquiredCrossWorkerLock) {
          const redisAfterLock = resolveIdempotencyEnvelope(await withTimeout(redis.get(idemCacheKey).catch(() => null), 250))
          if (redisAfterLock) {
            writeIdempotencyMemory(idemCacheKey, redisAfterLock)
            return respondFromEnvelope(redisAfterLock)
          }

          // Synchronously recheck memory and in-flight right after the final async
          // Redis read, with no intervening await before reserving idempotencyInFlight.
          const memFinal = readIdempotencyMemory(idemCacheKey)
          if (memFinal) return respondFromEnvelope(memFinal)

          const inFlightFinal = idempotencyInFlight.get(idemCacheKey)
          if (inFlightFinal) {
            if (inFlightFinal.fingerprint !== reqFingerprint) {
              return res.status(409).json({ error: 'Idempotency-Key was already used with a different payload.' })
            }
            const inFlightResult = await inFlightFinal.promise
            if (inFlightResult) return respondFromEnvelope(inFlightResult)
          }
        }

        const insertPromise = executeInsert()
        idempotencyInFlight.set(idemCacheKey, { fingerprint: reqFingerprint, promise: insertPromise })
        try {
          createdEnvelope = await insertPromise
        } finally {
          idempotencyInFlight.delete(idemCacheKey)
        }
      } finally {
        if (acquiredCrossWorkerLock) {
          const currentOwner = await withTimeout(redis.get(idemLockKey).catch(() => null), 200)
          if (currentOwner === lockToken) {
            await withTimeout(redis.del(idemLockKey).catch(() => { }), 200)
          }
        }
      }
    } else {
      createdEnvelope = await executeInsert()
    }

    console.log('%s POST / SUCCESS', LOG_PREFIX)
    res.status(201).json(createdEnvelope.response)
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
    `SELECT id, stock, price, updated_price FROM products WHERE user_id=$1 AND LOWER(TRIM(name))=LOWER(TRIM($2)) LIMIT 1`,
    [userId, oldRec.name]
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
  const parsedSyncHsn = extractHsnUpdate(body)
  const syncHsnProvided = parsedSyncHsn.hasExplicitHsn && !parsedSyncHsn.error
  await query(
    `UPDATE products SET name=$1, official_hsn=CASE WHEN $14::boolean THEN $2 ELSE official_hsn END, category=$3, price=$4, price_covers=$5, updated_price=$6, updated_price_date=$7, stock=$8, unit=$9, unit_name=$10, description=$11, package_quantity=$12, updated_at=NOW()
     WHERE id=$13`,
    [
      body.name, parsedSyncHsn.value, body.category, body.price,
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
  const { name, category, price, buying_price, price_covers, updated_price, updated_price_date, stock, status, unit, unit_name, description, buyer_name, buyer_phone, buyer_city, buyer_state, note, add_stock_qty } = req.body
  const parsedHsn = extractHsnUpdate(req.body)
  if (parsedHsn.error) return res.status(400).json({ error: parsedHsn.error })
  const { hasExplicitHsn, value: cleanHsnCode } = parsedHsn
  const packageQtyVal = parsePackageQuantityInput(req.body, 1)
  console.log('%s PUT /:id', LOG_PREFIX)
  try {
    const oldImport = await query('SELECT name, stock, status, updated_price, updated_price_date FROM import_stock WHERE id = $1 AND user_id = $2', [req.params.id, userId])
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
      `UPDATE import_stock SET name=$1, official_hsn=CASE WHEN $23::boolean THEN $2 ELSE official_hsn END, category=$3, price=$4, buying_price=$5, price_covers=$6, updated_price=$7, updated_price_date=$8, stock=$9, status=$10, unit=$11, unit_name=$12, description=$13, package_quantity=$14, buyer_name=$15, buyer_phone=$16, buyer_city=$17, buyer_state=$18, note=$19, add_stock_qty=$20, updated_at=NOW()
       WHERE id=$21 AND user_id = $22 RETURNING *`,
      [
        name, cleanHsnCode, category, price,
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

  const names = [...new Set(importRows.map(it => it.name).filter(Boolean))]

  const existingRes = await query(
    `SELECT id, name, price, updated_price, stock, loose_kg
     FROM products
     WHERE user_id = $1 AND LOWER(TRIM(name)) = ANY($2::text[])`,
    [userId, names.map(n => n.trim().toLowerCase())]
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
    const existing = existingProducts.find(p => String(p.name || '').trim().toLowerCase() === String(item.name || '').trim().toLowerCase())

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
         (name, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, loose_kg, unit, unit_name, status, description, user_id, package_quantity, created_by_name, created_by_email, created_by_role, created_at, updated_at)
       SELECT
         UNNEST($1::text[]),
         UNNEST($2::text[]),
         UNNEST($3::text[]),
         UNNEST($4::numeric[]),
         UNNEST($5::numeric[]),
         UNNEST($6::numeric[]),
         UNNEST($7::date[]),
         UNNEST($8::numeric[]),
         UNNEST($9::numeric[]),
         UNNEST($10::text[]),
         UNNEST($11::text[]),
         'active',
         UNNEST($12::text[]),
         $13,
         UNNEST($14::numeric[]),
         UNNEST($15::text[]),
         UNNEST($16::text[]),
         UNNEST($17::text[]),
         NOW(),
         NOW()
       RETURNING id`,
      [
        toInsert.map(x => x.item.name),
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

const ALLOWED_BILL_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
])
const MAX_BILL_BYTES = 10 * 1024 * 1024

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  return JSON.parse(cleaned.slice(start, end + 1))
}

const NON_PRODUCT_LINE_LABELS = new Set([
  'cgst', 'sgst', 'utgst', 'igst', 'gst', 'cess',
  'round off', 'roud off', 'sub total', 'subtotal',
  'grand total', 'total', 'tax total', 'balance due',
  'discount', 'less discount',
])

function isNonProductLine(name) {
  let normalized = String(name || '').trim().toLowerCase().replaceAll(/\s+/g, ' ')
  const atIdx = normalized.indexOf('@')
  if (atIdx > 0) normalized = normalized.slice(0, atIdx).trimEnd()
  const colonIdx = normalized.indexOf(':')
  if (colonIdx > 0) normalized = normalized.slice(0, colonIdx).trimEnd()
  if (normalized.endsWith('%')) {
    const lastSpace = normalized.lastIndexOf(' ')
    if (lastSpace > 0) normalized = normalized.slice(0, lastSpace).trimEnd()
  }
  return NON_PRODUCT_LINE_LABELS.has(normalized)
}

function normalizeParsedBillItems(rawItems) {
  if (!Array.isArray(rawItems)) return []
  return rawItems
    .map((item) => {
      const name = String(item?.name || '').trim()
      if (!name || isNonProductLine(name)) return null
      const rawHsn = String(item?.official_hsn || item?.hsn_code || '').replaceAll(/\D/g, '')
      const hsnCheck = rawHsn ? parseAndValidateHsn(rawHsn) : { value: '', error: null }
      const rawQty = item?.stock ?? item?.quantity
      const hasQty = rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== ''
      const qty = hasQty ? Number.parseFloat(rawQty) : NaN

      const rawPkgQty = item?.package_quantity
      const hasPkgQty = rawPkgQty !== undefined && rawPkgQty !== null && String(rawPkgQty).trim() !== ''
      const pkgQty = hasPkgQty ? Number.parseFloat(rawPkgQty) : NaN

      const rawBuyPrice = item?.buying_price ?? item?.rate
      const hasBuyPrice = rawBuyPrice !== undefined && rawBuyPrice !== null && String(rawBuyPrice).trim() !== ''
      const buyPrice = hasBuyPrice ? Number.parseFloat(rawBuyPrice) : NaN

      const priceCovers = Number.parseFloat(item?.price_covers ?? 0)
      const taxRate = Number.parseFloat(item?.tax_rate ?? 0)
      const lineAmount = Number.parseFloat(item?.line_amount ?? item?.amount ?? 0)
      return {
        name,
        official_hsn: hsnCheck.error ? '' : (hsnCheck.value || ''),
        category: String(item?.category || '').trim(),
        stock: Number.isFinite(qty) && qty >= 0 ? qty : '',
        unit: String(item?.unit || '').trim(),
        unit_name: String(item?.unit_name || '').trim(),
        package_quantity: Number.isFinite(pkgQty) && pkgQty > 0 ? pkgQty : '',
        buying_price: Number.isFinite(buyPrice) && buyPrice >= 0 ? buyPrice : '',
        price_covers: Number.isFinite(priceCovers) && priceCovers > 0 ? priceCovers : '',
        tax_rate: Number.isFinite(taxRate) && taxRate >= 0 ? taxRate : 0,
        line_amount: Number.isFinite(lineAmount) && lineAmount > 0 ? lineAmount : null,
      }
    })
    .filter(Boolean)
}

export async function callGeminiParseBill({ apiKey, mimeType, fileBase64, fetchImpl = fetch, modelTimeoutMs = 20000 }) {
  const custom = String(process.env.GEMINI_MODEL || '').trim()
  const defaults = ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
  const models = custom
    ? [custom, ...defaults.filter((m) => m !== custom)]
    : defaults

  const prompt = `Read this supplier bill / invoice / receipt image or PDF (any template: Tally, Busy, Marg, Vyapar, Zoho, e-invoice, thermal receipt, distributor memo, or handwritten bill) and return STRICT JSON only (no markdown fences, no commentary).
Return this exact shape:
{
  "issuer_company": {
    "name": "",
    "phone": "",
    "city": "",
    "state": "",
    "gstin": ""
  },
  "bill_to_buyer": {
    "name": "",
    "city": "",
    "state": ""
  },
  "invoice": {
    "invoice_number": "",
    "invoice_date": "",
    "grand_total": null
  },
  "items": [
    {
      "name": "",
      "official_hsn": "",
      "category": "",
      "stock": null,
      "unit": "",
      "unit_name": "",
      "package_quantity": null,
      "buying_price": null,
      "price_covers": null,
      "tax_rate": null,
      "line_amount": null
    }
  ]
}
RULES:
1. "issuer_company" is the SELLER/SUPPLIER who issued this bill — regardless of layout (header box, centered letterhead, "Sold By"/"From" block, footer signature "for <Company Name>", or top of thermal receipt). Extract its name, first 10-digit phone number (check header/contact/footer), GSTIN/UIN, city, and state.
2. "bill_to_buyer" is the CUSTOMER ("Buyer", "Bill To", "Ship To", "Consignee", "Party", "To"). NEVER put the buyer into "issuer_company".
3. "invoice": extract Invoice/Bill/Memo/Receipt number, invoice date, and final payable grand_total (including GST & round off). Leave "" or null if missing.
4. "items": include ONLY actual product/service line items. EXCLUDE tax rows (CGST, SGST, IGST, Cess), Round Off, Freight/Transport charges, Discounts, Sub Totals, and Grand Totals.
5. "official_hsn": digits only (4, 6, or 8 digits), or "" if not printed. Never invent codes or defaults.
6. Packed/container items (adapt to whichever format the template uses):
   - Total weight/qty + pack count sub-line (e.g. "265 kgs" and "5 Bags"): "stock" = 5, "unit_name" = "Bags", "unit" = "kgs", "package_quantity" = 265 / 5 = 53.
   - Explicit pack size (e.g. "10 Bags x 50 kg" or "20 Cartons of 12 pcs"): "stock" = 10, "unit_name" = "Bags", "unit" = "kgs", "package_quantity" = 50.
   - Container count & rate per container with no inner size shown (e.g. "10 Bags @ ₹1500/Bag"): "stock" = 10, "unit_name" = "Bags", "unit" = "Bags", "package_quantity" = 1, "buying_price" = 1500, "price_covers" = 1.
   - Loose/unpacked item: "stock" = printed quantity, "unit" = printed unit, "unit_name" = "", "package_quantity" = 1.
7. "buying_price" and "line_amount": ALWAYS extract pre-GST (taxable) values.
   - If the template prints a trade/line discount before GST, compute effective taxable "buying_price" so (stock * package_quantity * buying_price / price_covers) equals the item's taxable "line_amount".
   - If the bill shows GST-inclusive rates only, divide out the GST rate so "buying_price" and "line_amount" are pre-GST.
8. "stock", "unit", and "price_covers" MUST stay in the exact same unit, and always cross-check against "line_amount":
   - If (stock * buying_price) matches "line_amount" for a packed item, "buying_price" is per pack/container so set "price_covers" = "package_quantity" (even if the bill's "per" column prints the base unit).
   - If (stock * package_quantity * buying_price / price_covers) matches "line_amount", keep that matching "price_covers".
   - Rate per 1 kg/pc/ltr/etc.: "price_covers": 1 with that same "unit".
   - Rate per bulk unit (e.g. qtl, ton, dozen, 100 kg): match "price_covers" to the exact unit used by "unit" (or convert both quantity and "price_covers" to the same base unit).
9. "tax_rate": total GST percentage for the item (CGST% + SGST% or IGST%, or 0 if not taxed/composite/exempt).
10. "category": ONLY fill if a category/group column or label is explicitly printed on the bill. Otherwise ALWAYS return "" so the user can fill it manually. NEVER guess or infer a category from the product name.
11. Keep any missing/unreadable text field as "" and numeric field as null. Never guess or hardcode values not visible on the bill.`

  const errors = []
  let sawOverload = false
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), modelTimeoutMs)
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType, data: fileBase64 } },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        })
        if (!response.ok) {
          const errBody = await response.text().catch(() => '')
          const isTransient = response.status === 503 || response.status === 429
          if (isTransient) sawOverload = true
          errors.push(`Model ${model} returned HTTP ${response.status}: ${errBody.slice(0, 160)}`)
          if (isTransient && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 900))
            continue
          }
          break
        }
        const data = await response.json()
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
        const parsed = extractJsonObject(text)
        if (!parsed) {
          errors.push(`Model ${model} returned invalid JSON`)
          break
        }
        return { ok: true, parsed }
      } catch (err) {
        const msg = err?.name === 'AbortError'
          ? `Model ${model} timed out after ${Math.round(modelTimeoutMs / 1000)}s`
          : (err?.message || String(err))
        errors.push(msg)
        break
      } finally {
        clearTimeout(timer)
      }
    }
  }
  return { ok: false, overloaded: sawOverload, error: errors.join(' | ') || 'Gemini bill extraction failed' }
}

function detectBillMimeFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null
  // PDF: %PDF-
  if (buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2D) {
    return 'application/pdf'
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return 'image/jpeg'
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47
    && buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) {
    return 'image/png'
  }
  // WebP: RIFF....WEBP
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp'
  }
  return null
}

/* POST /api/import-stock/parse-bill — Extract supplier bill fields via Gemini Vision/PDF */
router.post('/parse-bill', requirePermission('import_stock', 'create'), async (req, res) => {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return res.status(503).json({ error: 'Bill auto-extract requires GEMINI_API_KEY to be configured on the server.' })
  }

  const rawBase64 = String(req.body?.fileBase64 || '').trim()
  const rawMime = String(req.body?.mimeType || '').trim().toLowerCase()
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime
  if (!rawBase64 || !ALLOWED_BILL_MIME_TYPES.has(mimeType)) {
    return res.status(400).json({ error: 'Please upload a valid JPG, PNG, WebP image or PDF bill.' })
  }

  const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '')
  const buf = Buffer.from(cleanBase64, 'base64')
  if (buf.length === 0 || buf.length > MAX_BILL_BYTES) {
    return res.status(400).json({ error: 'Bill file must be between 1 byte and 10 MB.' })
  }

  const detectedMime = detectBillMimeFromBuffer(buf)
  if (!detectedMime || !ALLOWED_BILL_MIME_TYPES.has(detectedMime)) {
    return res.status(400).json({ error: 'Unsupported or corrupted file content. Please upload a valid JPG, PNG, WebP image or PDF bill.' })
  }

  const result = await callGeminiParseBill({ apiKey, mimeType: detectedMime, fileBase64: cleanBase64 })
  if (!result.ok) {
    console.error('%s POST /parse-bill ERROR: %s', LOG_PREFIX, result.error)
    if (result.overloaded) {
      return res.status(503).json({ error: 'AI bill reader is temporarily busy. Please wait a few seconds and click Retry.' })
    }
    return res.status(502).json({ error: 'Could not read bill details. Please try a clearer image or PDF.' })
  }

  const issuer = result.parsed?.issuer_company || result.parsed?.seller || {}
  const invoice = result.parsed?.invoice || {}
  const items = normalizeParsedBillItems(result.parsed?.items)

  return res.json({
    supplier: {
      buyer_name: String(issuer.name || issuer.seller_name || '').trim(),
      buyer_phone: String(issuer.phone || issuer.seller_phone || '').trim(),
      buyer_city: String(issuer.city || issuer.seller_city || '').trim(),
      buyer_state: String(issuer.state || issuer.seller_state || '').trim(),
      gstin: String(issuer.gstin || issuer.seller_gstin || '').trim(),
    },
    invoice: {
      invoice_number: String(invoice.invoice_number || '').trim(),
      invoice_date: String(invoice.invoice_date || '').trim(),
      grand_total: Number.isFinite(Number.parseFloat(invoice.grand_total)) ? Number.parseFloat(invoice.grand_total) : null,
    },
    items,
  })
})

/* DELETE /api/import-stock/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  console.log('%s DELETE /:id', LOG_PREFIX)
  try {
    const delRes = await query(
      `WITH deleted_stock AS (
         DELETE FROM import_stock WHERE id = $1 AND user_id = $2
         RETURNING id, name, status
       ),
       deleted_payments AS (
         DELETE FROM import_stock_payments WHERE import_stock_id = $1 AND user_id = $2
       )
       UPDATE products p
       SET status = 'inactive', updated_at = NOW()
       FROM deleted_stock ds
       WHERE p.user_id = $2
         AND LOWER(COALESCE(ds.status, '')) = 'added'
         AND LOWER(TRIM(p.name)) = LOWER(TRIM(ds.name))
         AND NOT EXISTS (
           SELECT 1 FROM import_stock i2
           WHERE i2.user_id = $2
             AND i2.id <> ds.id
             AND LOWER(TRIM(i2.name)) = LOWER(TRIM(p.name))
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
