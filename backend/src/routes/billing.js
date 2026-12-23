import { Router } from 'express'
import crypto from 'node:crypto'
import pool, { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix, flushCacheTasks, withTimeout } from '../lib/fastCache.js'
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
    await flushCacheTasks(tasks)
  } catch (err) {
    console.warn('[Billing Cache Clear Warning]', err.message)
  }
}


const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

async function ensureBillingSchema() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bills'
         AND column_name IN ('bill_number','created_by_name','created_by_email','created_by_role','tax_rate','tax_amount')) AS b_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bills'
         AND column_name IN ('template_fields')) AS b_extra,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'shop_profiles'
         AND column_name = 'address') AS sp_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'people'
         AND column_name = 'address') AS ppl_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products'
         AND column_name = 'loose_kg') AS p_col,
      (SELECT COUNT(*) FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN ('idx_bills_user_id_text_created_at', 'idx_quotes_order_number')) AS b_idxs
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.b_cols) === 6 && Number(row?.b_extra) === 1 && Number(row?.sp_col) === 1 && Number(row?.ppl_col) === 1 && Number(row?.p_col) === 1 && Number(row?.b_idxs) === 2) {
    return
  }

  await query(`
    ALTER TABLE bill_items ALTER COLUMN quantity TYPE NUMERIC(10, 2) USING quantity::numeric(10, 2);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS bill_number VARCHAR(50);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) DEFAULT 0;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) DEFAULT 0;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS template_fields JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE bills DROP CONSTRAINT IF EXISTS bills_customer_id_fkey;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS loose_kg NUMERIC(10, 2) DEFAULT 0;
    CREATE INDEX IF NOT EXISTS idx_bills_user_id_status ON bills (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_bills_user_id_created_at ON bills (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bills_user_id_text_created_at ON bills ((user_id::text), created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items (bill_id);
    CREATE INDEX IF NOT EXISTS idx_products_user_id_name ON products (user_id, name);
    CREATE INDEX IF NOT EXISTS idx_quotes_order_number ON quotes (order_number);
  `)
}

router.use(async (_req, _res, next) => {
  try {
    await ensureSchemaOnce('billing', ensureBillingSchema)
    next()
  } catch (err) {
    next(err)
  }
})

import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'

function parseOptionalInt(val) {
  if (val === undefined || val === null || val === '') return null
  const parsed = Number.parseInt(val, 10)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeGstType(gstType) {
  const raw = String(gstType || '').trim().toLowerCase()
  if (raw === 'gst' || raw === 'non_gst') return raw
  return null
}

function buildBillingFilterValues(queryObj, includeStatus = true) {
  const { status, search, date, month, year, startDate, endDate, gstType, gst } = queryObj
  const statusFilter = (includeStatus && status && status !== 'all') ? status : null
  const searchPattern = search?.trim() ? `%${search.trim()}%` : null
  const exactDate = date || null
  const yearInt = exactDate ? null : parseOptionalInt(year)
  const monthInt = exactDate ? null : parseOptionalInt(month)
  const startDateVal = exactDate ? null : (startDate || null)
  const endDateVal = exactDate ? null : (endDate || null)
  const gstFilter = normalizeGstType(gstType ?? gst)
  return [statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter]
}

function normalizeBillingSort(sort) {
  if (sort === 'id_asc' || sort === 'id_desc' || sort === 'amount_asc' || sort === 'amount_desc') return sort
  return 'default'
}

async function fetchBillsWithCursor({ userId, filterValues, cursor, limit, sortMode }) {
  const [statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter] = filterValues
  const cursorCreatedAt = cursor.created_at || null
  const cursorId = cursor.id || null
  const cursorAmount = cursor.amount ?? null

  const { rows } = await query(
    `SELECT b.*,
       COALESCE(p.name, 'General Customer') AS customer_name,
       COALESCE(p.phone, '') AS customer_phone,
       COALESCE(p.email, '') AS customer_email,
       COALESCE(p.address, '') AS customer_address,
       COALESCE(p.company_name, p.company, '') AS customer_company,
       COALESCE(NULLIF(TRIM(b.created_by_name), 'Admin'), NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''), sp.shop_name, 'Admin') AS created_by_name,
       CASE WHEN b.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
       COALESCE(b.created_by_email, sp.email, '') AS created_by_email,
       sp.shop_name,
       sp.gstin AS shop_gstin,
       sp.phone AS shop_phone,
       sp.address AS shop_address,
       sp.email AS shop_email,
       COALESCE(NULLIF(b.tax_rate, 0), NULLIF(qt_gst.quote_tax_rate, 0), 0) AS effective_tax_rate,
       COALESCE(
         NULLIF(b.tax_amount, 0),
         NULLIF(qt_gst.quote_tax_amount, 0),
         CASE
           WHEN COALESCE(bi_tot.items_subtotal, 0) > 0
             AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
           THEN ROUND((COALESCE(b.amount, 0) - GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)))::numeric, 2)
           ELSE 0
         END
       ) AS effective_tax_amount,
       (
         COALESCE(b.tax_amount, 0) > 0
         OR COALESCE(b.tax_rate, 0) > 0
         OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
         OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
         OR (
           COALESCE(bi_tot.items_subtotal, 0) > 0
           AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
         )
       ) AS is_gst_bill
     FROM bills b
     LEFT JOIN people p ON b.customer_id = p.id
     LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
       FROM bill_items bi
       WHERE bi.bill_id = b.id
     ) bi_tot ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
       FROM quotes q
       WHERE b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
       LIMIT 1
     ) qt_gst ON true
     WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
       AND ($2::text IS NULL OR b.status = $2)
       AND ($3::text IS NULL OR COALESCE(p.name, '') ILIKE $3 OR COALESCE(b.bill_number, '') ILIKE $3 OR COALESCE(b.order_number, '') ILIKE $3 OR CAST(b.id AS TEXT) ILIKE $3)
       AND ($4::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4)
       AND ($5::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
       AND ($6::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $6)
       AND ($7::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $7)
       AND ($8::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $8)
       AND (
         $14::text IS NULL
         OR (
           $14 = 'gst' AND (
             COALESCE(b.tax_amount, 0) > 0
             OR COALESCE(b.tax_rate, 0) > 0
             OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
             OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
             OR (
               COALESCE(bi_tot.items_subtotal, 0) > 0
               AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
             )
           )
         )
         OR (
           $14 = 'non_gst' AND NOT (
             COALESCE(b.tax_amount, 0) > 0
             OR COALESCE(b.tax_rate, 0) > 0
             OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
             OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
             OR (
               COALESCE(bi_tot.items_subtotal, 0) > 0
               AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
             )
           )
         )
       )
       AND (
         $9::text IS NULL
         OR ($9 = 'id_asc' AND b.id > $11::integer)
         OR ($9 = 'id_desc' AND b.id < $11::integer)
         OR ($9 = 'amount_asc' AND (b.amount, b.id) > ($12::numeric, $11::integer))
         OR ($9 = 'amount_desc' AND (b.amount, b.id) < ($12::numeric, $11::integer))
         OR ($9 = 'default' AND (b.created_at, b.id) < ($10::timestamptz, $11::integer))
       )
     ORDER BY
       CASE WHEN $9::text = 'id_asc' THEN b.id END ASC,
       CASE WHEN $9::text = 'id_desc' THEN b.id END DESC,
       CASE WHEN $9::text = 'amount_asc' THEN b.amount END ASC,
       CASE WHEN $9::text = 'amount_desc' THEN b.amount END DESC,
       CASE WHEN $9::text = 'default' THEN b.created_at END DESC,
       CASE WHEN $9::text IN ('amount_asc', 'amount_desc', 'default') THEN b.id END DESC
     LIMIT $13`,
    [userId, statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, sortMode, cursorCreatedAt, cursorId, cursorAmount, limit + 1, gstFilter]
  )

  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()
  const nextCursor = (hasNextPage && rows.length > 0)
    ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id, amount: rows[rows.length - 1].amount })
    : null

  return { data: rows, limit, hasNextPage, nextCursor }
}

async function fetchBillsWithOffset({ userId, filterValues, page, limit, offset, sortMode }) {
  const [statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter] = filterValues

  let total = 0
  let rows = []

  if (!gstFilter) {
    // Fast path ("All" tab): count without lateral subqueries and limit/offset BEFORE lateral tax lookup (max ~20 rows)
    const fastParams = [userId, statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal]
    const [countRes, listRes] = await Promise.all([
      query(
        `SELECT COUNT(*) FROM bills b
         LEFT JOIN people p ON b.customer_id = p.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND ($2::text IS NULL OR b.status = $2)
           AND ($3::text IS NULL OR COALESCE(p.name, '') ILIKE $3 OR COALESCE(b.bill_number, '') ILIKE $3 OR COALESCE(b.order_number, '') ILIKE $3 OR CAST(b.id AS TEXT) ILIKE $3)
           AND ($4::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4)
           AND ($5::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
           AND ($6::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $6)
           AND ($7::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $7)
           AND ($8::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $8)`,
        fastParams
      ),
      query(
        `WITH paged_bills AS (
           SELECT b.*,
             COALESCE(p.name, 'General Customer') AS customer_name,
             COALESCE(p.phone, '') AS customer_phone,
             COALESCE(p.email, '') AS customer_email,
             COALESCE(p.address, '') AS customer_address,
             COALESCE(p.company_name, p.company, '') AS customer_company
           FROM bills b
           LEFT JOIN people p ON b.customer_id = p.id
           WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
             AND ($2::text IS NULL OR b.status = $2)
             AND ($3::text IS NULL OR COALESCE(p.name, '') ILIKE $3 OR COALESCE(b.bill_number, '') ILIKE $3 OR COALESCE(b.order_number, '') ILIKE $3 OR CAST(b.id AS TEXT) ILIKE $3)
             AND ($4::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4)
             AND ($5::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
             AND ($6::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $6)
             AND ($7::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $7)
             AND ($8::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $8)
           ORDER BY
             CASE WHEN $9::text = 'id_asc' THEN b.id END ASC,
             CASE WHEN $9::text = 'id_desc' THEN b.id END DESC,
             CASE WHEN $9::text = 'amount_asc' THEN b.amount END ASC,
             CASE WHEN $9::text = 'amount_desc' THEN b.amount END DESC,
             CASE WHEN $9::text = 'default' THEN b.created_at END DESC,
             CASE WHEN $9::text IN ('amount_asc', 'amount_desc', 'default') THEN b.id END DESC
           LIMIT $10 OFFSET $11
         )
         SELECT b.*,
           COALESCE(NULLIF(TRIM(b.created_by_name), 'Admin'), NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''), sp.shop_name, 'Admin') AS created_by_name,
           CASE WHEN b.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
           COALESCE(b.created_by_email, sp.email, '') AS created_by_email,
           sp.shop_name,
           sp.gstin AS shop_gstin,
           sp.phone AS shop_phone,
           sp.address AS shop_address,
           sp.email AS shop_email,
           COALESCE(NULLIF(b.tax_rate, 0), NULLIF(qt_gst.quote_tax_rate, 0), 0) AS effective_tax_rate,
           COALESCE(
             NULLIF(b.tax_amount, 0),
             NULLIF(qt_gst.quote_tax_amount, 0),
             CASE
               WHEN COALESCE(bi_tot.items_subtotal, 0) > 0
                 AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
               THEN ROUND((COALESCE(b.amount, 0) - GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)))::numeric, 2)
               ELSE 0
             END
           ) AS effective_tax_amount,
           (
             COALESCE(b.tax_amount, 0) > 0
             OR COALESCE(b.tax_rate, 0) > 0
             OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
             OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
             OR (
               COALESCE(bi_tot.items_subtotal, 0) > 0
               AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
             )
           ) AS is_gst_bill
         FROM paged_bills b
         LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
           FROM bill_items bi
           WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0 AND bi.bill_id = b.id
         ) bi_tot ON true
         LEFT JOIN LATERAL (
           SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
           FROM quotes q
           WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0
             AND b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
           LIMIT 1
         ) qt_gst ON true`,
        [...fastParams, sortMode, limit, offset]
      )
    ])
    total = Number.parseInt(countRes.rows[0]?.count, 10) || 0
    rows = listRes.rows || []
  } else {
    // Filtered GST / Non-GST path: single pass with COUNT(*) OVER() so laterals run once instead of twice
    const filterParams = [userId, statusFilter, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter]
    const listRes = await query(
      `WITH base_bills AS (
         SELECT b.*,
           COALESCE(p.name, 'General Customer') AS customer_name,
           COALESCE(p.phone, '') AS customer_phone,
           COALESCE(p.email, '') AS customer_email,
           COALESCE(p.address, '') AS customer_address,
           COALESCE(p.company_name, p.company, '') AS customer_company
         FROM bills b
         LEFT JOIN people p ON b.customer_id = p.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND ($2::text IS NULL OR b.status = $2)
           AND ($3::text IS NULL OR COALESCE(p.name, '') ILIKE $3 OR COALESCE(b.bill_number, '') ILIKE $3 OR COALESCE(b.order_number, '') ILIKE $3 OR CAST(b.id AS TEXT) ILIKE $3)
           AND ($4::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $4)
           AND ($5::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
           AND ($6::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $6)
           AND ($7::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $7)
           AND ($8::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $8)
       ),
       classified AS (
         SELECT b.*,
           COALESCE(NULLIF(b.tax_rate, 0), NULLIF(qt_gst.quote_tax_rate, 0), 0) AS effective_tax_rate,
           COALESCE(
             NULLIF(b.tax_amount, 0),
             NULLIF(qt_gst.quote_tax_amount, 0),
             CASE
               WHEN COALESCE(bi_tot.items_subtotal, 0) > 0
                 AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
               THEN ROUND((COALESCE(b.amount, 0) - GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)))::numeric, 2)
               ELSE 0
             END
           ) AS effective_tax_amount,
           (
             COALESCE(b.tax_amount, 0) > 0
             OR COALESCE(b.tax_rate, 0) > 0
             OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
             OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
             OR (
               COALESCE(bi_tot.items_subtotal, 0) > 0
               AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
             )
           ) AS is_gst_bill
         FROM base_bills b
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
           FROM bill_items bi
           WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0 AND bi.bill_id = b.id
         ) bi_tot ON true
         LEFT JOIN LATERAL (
           SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
           FROM quotes q
           WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0
             AND b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
           LIMIT 1
         ) qt_gst ON true
       )
       SELECT c.*,
         COUNT(*) OVER() AS _total_count,
         COALESCE(NULLIF(TRIM(c.created_by_name), 'Admin'), NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''), sp.shop_name, 'Admin') AS created_by_name,
         CASE WHEN c.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role,
         COALESCE(c.created_by_email, sp.email, '') AS created_by_email,
         sp.shop_name,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone,
         sp.address AS shop_address,
         sp.email AS shop_email
       FROM classified c
       LEFT JOIN shop_profiles sp ON c.user_id::text = sp.user_id::text
       WHERE ($9 = 'gst' AND c.is_gst_bill) OR ($9 = 'non_gst' AND NOT c.is_gst_bill)
       ORDER BY
         CASE WHEN $10::text = 'id_asc' THEN c.id END ASC,
         CASE WHEN $10::text = 'id_desc' THEN c.id END DESC,
         CASE WHEN $10::text = 'amount_asc' THEN c.amount END ASC,
         CASE WHEN $10::text = 'amount_desc' THEN c.amount END DESC,
         CASE WHEN $10::text = 'default' THEN c.created_at END DESC,
         CASE WHEN $10::text IN ('amount_asc', 'amount_desc', 'default') THEN c.id END DESC
       LIMIT $11 OFFSET $12`,
      [...filterParams, sortMode, limit, offset]
    )
    rows = listRes.rows || []
    total = rows.length > 0 ? (Number.parseInt(rows[0]._total_count, 10) || 0) : 0
    rows.forEach(r => { delete r._total_count })
  }

  const totalPages = Math.ceil(total / limit) || 1
  const hasNextPage = page < totalPages
  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null
  const nextCursor = (hasNextPage && lastRow)
    ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id, amount: lastRow.amount })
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
  const { sort, status, search, date, month, year, startDate, endDate, gstType, gst, _t } = req.query
  const resolvedGstType = normalizeGstType(gstType ?? gst) || 'all'
  const cacheKey = (!search && !cursor && !_t)
    ? `billing:list:${userId}:${status || 'all'}:${resolvedGstType}:${sort || 'default'}:${date || ''}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}:${page}:${limit}`
    : null

  const filterValues = buildBillingFilterValues(req.query, true)
  const sortMode = normalizeBillingSort(sort)

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }

    if (cursor) {
      const cursorResult = await fetchBillsWithCursor({ userId, filterValues, cursor, limit, sortMode })
      return res.json(cursorResult)
    }

    const offsetResult = await fetchBillsWithOffset({ userId, filterValues, page, limit, offset, sortMode })
    if (cacheKey) {
      if (process.env.VERCEL) {
        await withTimeout(setCached(redis, cacheKey, offsetResult, 30), 150)
      } else {
        void setCached(redis, cacheKey, offsetResult, 30)
      }
    }

    res.json(offsetResult)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/billing/summary — paid/unpaid totals with optional date/month/year/gst filters */
router.get('/summary', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { search, date, month, year, startDate, endDate, gstType, gst, _t } = req.query
  const resolvedGstType = normalizeGstType(gstType ?? gst) || 'all'
  const cacheKey = (!search && !_t)
    ? `billing:summary:${userId}:${resolvedGstType}:${date || ''}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}`
    : null
  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)
    }
    const [, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter] = buildBillingFilterValues(req.query, false)
    let rows = []

    if (!gstFilter) {
      let rangeStartDate = null
      let rangeEndExclusiveDate = null
      let monthOnly = null

      if (exactDate) {
        rangeStartDate = exactDate
        const d = new Date(`${exactDate}T00:00:00Z`)
        d.setUTCDate(d.getUTCDate() + 1)
        rangeEndExclusiveDate = d.toISOString().slice(0, 10)
      } else if (startDateVal || endDateVal) {
        rangeStartDate = startDateVal || null
        if (endDateVal) {
          const d = new Date(`${endDateVal}T00:00:00Z`)
          d.setUTCDate(d.getUTCDate() + 1)
          rangeEndExclusiveDate = d.toISOString().slice(0, 10)
        }
      } else if (yearInt !== null && monthInt !== null) {
        rangeStartDate = `${yearInt}-${String(monthInt).padStart(2, '0')}-01`
        const d = new Date(Date.UTC(yearInt, monthInt, 1))
        rangeEndExclusiveDate = d.toISOString().slice(0, 10)
      } else if (yearInt !== null) {
        rangeStartDate = `${yearInt}-01-01`
        rangeEndExclusiveDate = `${yearInt + 1}-01-01`
      } else if (monthInt !== null) {
        monthOnly = monthInt
      }

      const summaryRes = searchPattern
        ? await query(
          `SELECT b.status, COUNT(*) AS count, COALESCE(SUM(b.amount), 0) AS total
           FROM bills b
           LEFT JOIN people p ON b.customer_id = p.id
           WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
             AND (COALESCE(p.name, '') ILIKE $2 OR COALESCE(b.bill_number, '') ILIKE $2 OR COALESCE(b.order_number, '') ILIKE $2 OR CAST(b.id AS TEXT) ILIKE $2)
             AND ($3::date IS NULL OR b.created_at >= ($3::date AT TIME ZONE 'Asia/Kolkata'))
             AND ($4::date IS NULL OR b.created_at < ($4::date AT TIME ZONE 'Asia/Kolkata'))
             AND ($5::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
           GROUP BY b.status`,
          [userId, searchPattern, rangeStartDate, rangeEndExclusiveDate, monthOnly]
        )
        : await query(
          `SELECT b.status, COUNT(*) AS count, COALESCE(SUM(b.amount), 0) AS total
           FROM bills b
           WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
             AND ($2::date IS NULL OR b.created_at >= ($2::date AT TIME ZONE 'Asia/Kolkata'))
             AND ($3::date IS NULL OR b.created_at < ($3::date AT TIME ZONE 'Asia/Kolkata'))
             AND ($4::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $4)
           GROUP BY b.status`,
          [userId, rangeStartDate, rangeEndExclusiveDate, monthOnly]
        )
      rows = summaryRes.rows
    } else {
      const summaryRes = await query(
        `WITH base_bills AS (
           SELECT b.id, b.status, b.amount, b.discount, b.tax_amount, b.tax_rate, b.order_number
           FROM bills b
           LEFT JOIN people p ON b.customer_id = p.id
           WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
             AND ($2::text IS NULL OR COALESCE(p.name, '') ILIKE $2 OR COALESCE(b.bill_number, '') ILIKE $2 OR COALESCE(b.order_number, '') ILIKE $2 OR CAST(b.id AS TEXT) ILIKE $2)
             AND ($3::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $3)
             AND ($4::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $4)
             AND ($5::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
             AND ($6::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $6)
             AND ($7::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $7)
         ),
         classified AS (
           SELECT b.status, b.amount,
             (
               COALESCE(b.tax_amount, 0) > 0
               OR COALESCE(b.tax_rate, 0) > 0
               OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
               OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
               OR (
                 COALESCE(bi_tot.items_subtotal, 0) > 0
                 AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
               )
             ) AS is_gst_bill
           FROM base_bills b
           LEFT JOIN LATERAL (
             SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
             FROM bill_items bi
             WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0 AND bi.bill_id = b.id
           ) bi_tot ON true
           LEFT JOIN LATERAL (
             SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
             FROM quotes q
             WHERE COALESCE(b.tax_amount, 0) = 0 AND COALESCE(b.tax_rate, 0) = 0
               AND b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
             LIMIT 1
           ) qt_gst ON true
         )
         SELECT c.status, COUNT(*) AS count, COALESCE(SUM(c.amount), 0) AS total
         FROM classified c
         WHERE ($8 = 'gst' AND c.is_gst_bill) OR ($8 = 'non_gst' AND NOT c.is_gst_bill)
         GROUP BY c.status`,
        [userId, searchPattern, exactDate, yearInt, monthInt, startDateVal, endDateVal, gstFilter]
      )
      rows = summaryRes.rows
    }

    if (cacheKey) {
      if (process.env.VERCEL) {
        await withTimeout(setCached(redis, cacheKey, rows, 30), 150)
      } else {
        void setCached(redis, cacheKey, rows, 30)
      }
    }
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/billing/daily-stats — bills grouped by day: count, revenue, paid count, pending count */
router.get('/daily-stats', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { month, year, startDate, endDate, gstType, gst, _t } = req.query
  const gstFilter = normalizeGstType(gstType ?? gst)
  const resolvedGstType = gstFilter || 'all'
  const cacheKey = !_t
    ? `billing:daily-stats:${userId}:${resolvedGstType}:${month || ''}:${year || ''}:${startDate || ''}:${endDate || ''}`
    : null

  const startDateVal = startDate || null
  const endDateVal = endDate || null
  const yearInt = startDateVal ? null : parseOptionalInt(year)
  const monthInt = startDateVal ? null : parseOptionalInt(month)
  const useDefaultRange = !startDateVal && !endDateVal && monthInt === null && yearInt === null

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
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
         FROM bill_items bi
         WHERE bi.bill_id = b.id
       ) bi_tot ON true
       LEFT JOIN LATERAL (
         SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
         FROM quotes q
         WHERE b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
         LIMIT 1
       ) qt_gst ON true
       WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
         AND ($2::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= $2)
         AND ($3::date IS NULL OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date <= $3)
         AND ($4::integer IS NULL OR EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $4)
         AND ($5::integer IS NULL OR EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) = $5)
         AND ($6::boolean = false OR (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date >= (CURRENT_DATE - INTERVAL '29 days'))
         AND (
           $7::text IS NULL
           OR (
             $7 = 'gst' AND (
               COALESCE(b.tax_amount, 0) > 0
               OR COALESCE(b.tax_rate, 0) > 0
               OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
               OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
               OR (
                 COALESCE(bi_tot.items_subtotal, 0) > 0
                 AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
               )
             )
           )
           OR (
             $7 = 'non_gst' AND NOT (
               COALESCE(b.tax_amount, 0) > 0
               OR COALESCE(b.tax_rate, 0) > 0
               OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
               OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
               OR (
                 COALESCE(bi_tot.items_subtotal, 0) > 0
                 AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
               )
             )
           )
         )
       GROUP BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date
       ORDER BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date DESC`,
      [userId, startDateVal, endDateVal, yearInt, monthInt, useDefaultRange, gstFilter]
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
         COALESCE(p.email, '') AS customer_email,
         COALESCE(p.address, '') AS customer_address,
         COALESCE(p.company_name, p.company, '') AS customer_company,
         sp.shop_name,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone,
         sp.address AS shop_address,
         sp.email AS shop_email,
         COALESCE(NULLIF(b.tax_rate, 0), NULLIF(qt_gst.quote_tax_rate, 0), 0) AS effective_tax_rate,
         COALESCE(
           NULLIF(b.tax_amount, 0),
           NULLIF(qt_gst.quote_tax_amount, 0),
           CASE
             WHEN COALESCE(bi_tot.items_subtotal, 0) > 0
               AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
             THEN ROUND((COALESCE(b.amount, 0) - GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)))::numeric, 2)
             ELSE 0
           END
         ) AS effective_tax_amount,
         (
           COALESCE(b.tax_amount, 0) > 0
           OR COALESCE(b.tax_rate, 0) > 0
           OR COALESCE(qt_gst.quote_tax_amount, 0) > 0
           OR COALESCE(qt_gst.quote_tax_rate, 0) > 0
           OR (
             COALESCE(bi_tot.items_subtotal, 0) > 0
             AND COALESCE(b.amount, 0) > GREATEST(0, COALESCE(bi_tot.items_subtotal, 0) - COALESCE(b.discount, 0)) + 0.01
           )
         ) AS is_gst_bill
       FROM bills b
       LEFT JOIN people p ON b.customer_id = p.id
       LEFT JOIN shop_profiles sp ON b.user_id::text = sp.user_id::text
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(bi.quantity * bi.price), 0) AS items_subtotal
         FROM bill_items bi
         WHERE bi.bill_id = b.id
       ) bi_tot ON true
       LEFT JOIN LATERAL (
         SELECT COALESCE(q.tax_amount, 0) AS quote_tax_amount, COALESCE(q.tax_rate, 0) AS quote_tax_rate
         FROM quotes q
         WHERE b.order_number IS NOT NULL AND b.order_number <> '' AND q.order_number = b.order_number
         LIMIT 1
       ) qt_gst ON true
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

function calculateBillAmount(items, amount, discount, taxRate = 0) {
  const computedAmount = (items || []).reduce((acc, item) => {
    const qty = Number.parseFloat(item.qty || 1)
    const price = Number.parseFloat(item.price || 0)
    const itemDisc = Number.parseFloat(item.discount || 0)
    return acc + Math.max(0, (qty * price) - itemDisc)
  }, 0)
  if (amount !== undefined) return Number.parseFloat(amount)
  const taxableBase = Math.max(0, computedAmount - Number.parseFloat(discount || 0))
  const rate = Math.max(0, Number.parseFloat(taxRate || 0) || 0)
  return Number((taxableBase + (taxableBase * (rate / 100))).toFixed(2))
}

function resolveBillTaxFields(items, rawTaxRate, rawTaxAmount, discount) {
  const parsedTaxRate = Math.max(0, Number.parseFloat(rawTaxRate || 0) || 0)
  if (rawTaxAmount !== undefined && rawTaxAmount !== null && rawTaxAmount !== '') {
    const parsedAmt = Math.max(0, Number.parseFloat(rawTaxAmount) || 0)
    return { taxRate: parsedTaxRate, taxAmount: Number(parsedAmt.toFixed(2)) }
  }
  if (parsedTaxRate <= 0) {
    return { taxRate: 0, taxAmount: 0 }
  }
  const itemsTotal = (items || []).reduce((acc, item) => {
    const qty = Number.parseFloat(item.qty || item.quantity || 1)
    const price = Number.parseFloat(item.price || item.rate || 0)
    const itemDisc = Number.parseFloat(item.discount || 0)
    return acc + Math.max(0, (qty * price) - itemDisc)
  }, 0)
  const taxableBase = Math.max(0, itemsTotal - Math.max(0, Number.parseFloat(discount || 0) || 0))
  const computedTax = (taxableBase * parsedTaxRate) / 100
  return { taxRate: parsedTaxRate, taxAmount: Number(computedTax.toFixed(2)) }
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
  taxRate,
  taxAmount,
  due_date,
  notes,
  status,
  userId,
  createdByName,
  createdByEmail,
  createdByRole,
  templateFields,
  dbQuery = query
}) {
  const resDb = await dbQuery(
    `INSERT INTO bills (customer_id, bill_number, items, amount, discount, tax_rate, tax_amount, due_date, notes, status, user_id, created_by_name, created_by_email, created_by_role, template_fields, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, NOW(), NOW())
     RETURNING *`,
    [
      parsedCustomerId,
      billNumber,
      finalItemsJson,
      finalAmount,
      Number.parseFloat(discount || 0),
      Number.parseFloat(taxRate || 0),
      Number.parseFloat(taxAmount || 0),
      due_date || null,
      notes || '',
      status || 'unpaid',
      userId,
      createdByName || null,
      createdByEmail || null,
      createdByRole || null,
      JSON.stringify(templateFields || {})
    ]
  )
  return resDb.rows
}

async function deductStockForBillItems(items, userId, billId, dbQuery = query) {
  await deductStockForItemsBatch({
    items,
    userId,
    source: 'Bill',
    sourceRef: billId,
    actionLabel: 'bill creation',
    dbQuery
  })
}

async function insertBillItems(billId, items, dbQuery = query) {
  await insertBillItemsBatch({ billId, items, dbQuery, returnRows: false })
}

/**
 * Creates a bill with its line items and stock deduction inside one transaction.
 * Shared by POST /api/billing and the AI/MCP create_bill tool.
 */
export async function createBillWithItems({ userId, user = null, memberRole = null, payload = {} }) {
  const { customer_id, bill_number: customBillNum, items, amount, due_date, notes, discount, status, tax_rate, tax_amount, template_fields } = payload
  const cleanTemplateFields = (template_fields && typeof template_fields === 'object' && !Array.isArray(template_fields)) ? template_fields : {}

  const finalAmount = calculateBillAmount(items, amount, discount, tax_rate)
  const parsedCustomerId = Number.isInteger(Number(customer_id)) && Number(customer_id) > 0 ? Number.parseInt(customer_id, 10) : null
  const billNumber = await generateUniqueBillNumber(customBillNum)

  const catalogMap = await getProductHsnMap(userId)
  const enrichedItems = enrichItemsWithCache(items || [], catalogMap)
  const finalItemsJson = JSON.stringify(enrichedItems)

  const creatorName = (user?.firstName || user?.first_name)
    ? `${user.firstName || user.first_name} ${user?.lastName || user?.last_name || ''}`.trim()
    : (user?.shopName || user?.email?.split('@')[0] || 'Admin')
  const creatorEmail = user?.email || ''
  const creatorRole = String(memberRole || '').toLowerCase() === 'member' ? 'Member' : 'Admin'

  const lineDiscountsSum = (items || []).reduce((acc, it) => acc + (Number.parseFloat(it.discount) || 0), 0)
  const orderDiscount = Number.parseFloat(discount || 0)
  const finalDiscount = orderDiscount >= lineDiscountsSum ? orderDiscount : (orderDiscount + lineDiscountsSum)
  const { taxRate: finalTaxRate, taxAmount: finalTaxAmount } = resolveBillTaxFields(items, tax_rate, tax_amount, discount)

  let client
  let hasTxError = false
  try {
    client = await pool.connect()
    const txQuery = (text, params) => client.query(text, params)
    if (userId) {
      await client.query(`SELECT set_config('app.current_user_id', $1, false), set_config('app.bypass_rls', 'off', false)`, [String(userId)])
    } else {
      await client.query(`SELECT set_config('app.current_user_id', '', false), set_config('app.bypass_rls', 'on', false)`)
    }
    client.currentUserId = userId ? String(userId) : null
    client.bypassRls = !userId

    await client.query('BEGIN')

    const insertedRows = await insertBillRecord({
      parsedCustomerId,
      billNumber,
      finalItemsJson,
      finalAmount,
      discount: finalDiscount,
      taxRate: finalTaxRate,
      taxAmount: finalTaxAmount,
      due_date,
      notes,
      status,
      userId,
      createdByName: creatorName,
      createdByEmail: creatorEmail,
      createdByRole: creatorRole,
      templateFields: cleanTemplateFields,
      dbQuery: txQuery
    })

    const billRecord = insertedRows[0]
    if (billRecord?.id) {
      await insertBillItems(billRecord.id, enrichedItems, txQuery)
    }
    await deductStockForBillItems(enrichedItems, userId, billRecord?.id, txQuery)

    await client.query('COMMIT')

    if (userId) {
      clearMemoryCachePrefix(`import_stock:${userId}`)
      clearMemoryCachePrefix(`import_stock_note:${userId}`)
      clearProductsCache(userId).catch(() => { })
      await flushCacheTasks([
        deleteCachedPattern(redis, `import_stock:${userId}*`),
        deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      ])
    }
    await clearBillingCache(userId)

    return billRecord
  } catch (err) {
    hasTxError = true
    if (client) {
      await client.query('ROLLBACK').catch(() => { })
    }
    console.error('[Create Bill Error]', err)
    throw err
  } finally {
    client?.release(hasTxError)
  }
}

/* POST /api/billing */
router.post('/', async (req, res) => {
  try {
    const billRecord = await createBillWithItems({
      userId: req.workspaceId,
      user: req.user,
      memberRole: req.memberRole,
      payload: req.body
    })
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

/* PATCH /api/billing/:id/template-fields — Save custom field values for the bill template */
router.patch('/:id/template-fields', async (req, res) => {
  const userId = req.workspaceId
  const billId = Number.parseInt(req.params.id, 10)
  if (!Number.isInteger(billId) || billId <= 0 || String(billId) !== String(req.params.id).trim()) {
    return res.status(400).json({ error: 'Invalid bill ID' })
  }

  const rawFields = req.body?.template_fields
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    return res.status(400).json({ error: 'template_fields must be an object' })
  }

  const entries = Object.entries(rawFields)
  if (entries.length > 100) {
    return res.status(400).json({ error: 'Too many template fields (maximum 100)' })
  }

  const sanitizedFields = {}
  for (const [key, val] of entries) {
    if (!/^\w{1,64}$/.test(key)) {
      return res.status(400).json({ error: `Invalid template field key: ${key}` })
    }
    if (val !== null && val !== undefined && typeof val === 'object') {
      return res.status(400).json({ error: `Template field "${key}" must be a primitive value` })
    }
    sanitizedFields[key] = val === null || val === undefined ? '' : String(val).slice(0, 500)
  }

  try {
    const { rows } = await query(
      `UPDATE bills SET template_fields = $1::jsonb, updated_at = NOW()
       WHERE id = $2::int AND (user_id::text = $3::text OR user_id = 'default-user' OR $3 = 'default-user')
       RETURNING id, template_fields`,
      [JSON.stringify(sanitizedFields), billId, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Bill not found' })
    await clearBillingCache(userId)
    return res.json(rows[0])
  } catch (err) {
    console.error('[Billing Template Fields Error]', err.message)
    return res.status(500).json({ error: 'Failed to save template fields' })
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
