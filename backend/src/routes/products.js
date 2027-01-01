import { Router } from 'express'
import { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { clearProductHsnCache } from '../lib/productCache.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix } from '../lib/fastCache.js'
import { resolvePackageQuantity, parsePackageQuantityInput, withPackageQuantity, resolveContainerUnitLabel } from '../lib/packageQuantity.js'
import { parseAndValidateHsn } from '../lib/gstUtils.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

export async function clearProductsCache(userId) {
  try {
    clearMemoryCachePrefix(`products:list:${userId}`)
    clearMemoryCachePrefix(`products:${userId}`)
    clearMemoryCachePrefix('products:list:default-user')
    clearMemoryCachePrefix('products:default-user')
    clearMemoryCachePrefix(`import_stock:${userId}`)
    clearMemoryCachePrefix(`import_stock_note:${userId}`)
    clearMemoryCachePrefix(`profit_margin:${userId}`)
    clearMemoryCachePrefix(`reports:dashboard:${userId}`)
    clearMemoryCachePrefix(`reports:categories:${userId}`)
    clearMemoryCachePrefix(`reports:sales-report:v2:${userId}`)
    clearMemoryCachePrefix(`reports:purchase-report:v3:${userId}`)
    await Promise.all([
      deleteCachedPattern(redis, `products:list:${userId}*`),
      deleteCachedPattern(redis, `products:${userId}*`),
      deleteCachedPattern(redis, 'products:list:default-user*'),
      deleteCachedPattern(redis, 'products:default-user*'),
      deleteCachedPattern(redis, `import_stock:${userId}*`),
      deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      deleteCachedPattern(redis, `profit_margin:${userId}*`),
      deleteCachedPattern(redis, `reports:dashboard:${userId}*`),
      deleteCachedPattern(redis, `reports:categories:${userId}*`),
      deleteCachedPattern(redis, `reports:sales-report:v2:${userId}*`),
      deleteCachedPattern(redis, `reports:purchase-report:v3:${userId}*`),
    ]).catch(() => { })
  } catch (_e) {
    // Intentionally ignored: cache invalidation failure should not interrupt response
  }
}

import { parsePaginationParams, encodeCursor } from '../utils/pagination.js'

async function ensureProductsSchema() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products'
         AND column_name IN ('next_restock_time','updated_price','updated_price_date','official_hsn','price_covers','package_quantity','unit_name','created_by_name','created_by_email','created_by_role')) AS p_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products'
         AND column_name = 'bag_weight') AS p_legacy_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'product_stock_history'
         AND column_name = 'loose_kg_after') AS psh_col,
      (SELECT COUNT(*) FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'product_price_history') AS pph_tbl
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.p_cols) === 10 && Number(row?.p_legacy_col) === 0 && Number(row?.psh_col) === 1 && Number(row?.pph_tbl) === 1) {
    return
  }

  await query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'bag_weight'
      ) THEN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'package_quantity'
        ) THEN
          ALTER TABLE products RENAME COLUMN bag_weight TO package_quantity;
        ELSE
          UPDATE products SET package_quantity = COALESCE(package_quantity, bag_weight, 1);
          ALTER TABLE products DROP COLUMN bag_weight;
        END IF;
      END IF;
    END $$;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS next_restock_time TEXT DEFAULT 'TBD';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_price DECIMAL(10, 2);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_price_date DATE DEFAULT CURRENT_DATE;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS official_hsn VARCHAR(50);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS price_covers DECIMAL(10, 2);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS package_quantity NUMERIC DEFAULT 1;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_name VARCHAR(100);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
    CREATE TABLE IF NOT EXISTS product_price_history (
      id SERIAL PRIMARY KEY,
      product_id INT NOT NULL,
      user_id TEXT NOT NULL,
      old_price NUMERIC(10, 2),
      new_price NUMERIC(10, 2) NOT NULL,
      effective_date DATE DEFAULT CURRENT_DATE,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS product_stock_history (
      id SERIAL PRIMARY KEY,
      product_id INT NOT NULL,
      user_id TEXT NOT NULL,
      change_type TEXT NOT NULL,
      qty_change NUMERIC(10, 2) NOT NULL,
      stock_before NUMERIC(10, 2),
      stock_after NUMERIC(10, 2),
      loose_kg_after NUMERIC(10, 2),
      source TEXT,
      source_ref TEXT,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE product_stock_history ADD COLUMN IF NOT EXISTS loose_kg_after NUMERIC(10, 2);
    CREATE INDEX IF NOT EXISTS idx_products_user_sku ON products (user_id, sku);
  `)
}

router.use(async (_req, _res, next) => {
  try {
    await ensureSchemaOnce('products', ensureProductsSchema)
    next()
  } catch (err) {
    next(err)
  }
})

function getIndianDateStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

async function logPriceHistory(productId, userId, oldPrice, newPrice, effectiveDate, notes = 'Price update') {
  if (!newPrice || Number.isNaN(Number.parseFloat(newPrice))) return
  try {
    await query(
      `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
      [productId, userId, oldPrice ? Number.parseFloat(oldPrice) : null, Number.parseFloat(newPrice), effectiveDate || new Date().toISOString().split('T')[0], notes]
    )
  } catch (e) {
    console.warn('[Products] Price history log error:', e.message)
  }
}

export async function logStockHistory(paramsOrProductId, ...rest) {
  const opts = (typeof paramsOrProductId === 'object' && paramsOrProductId !== null)
    ? paramsOrProductId
    : {
      productId: paramsOrProductId,
      userId: rest[0],
      changeType: rest[1],
      qtyChange: rest[2],
      stockBefore: rest[3],
      stockAfter: rest[4],
      source: rest[5],
      sourceRef: rest[6],
      notes: rest[7],
      looseKgAfter: rest[8] ?? null
    }

  const { productId, userId, changeType, qtyChange, stockBefore, stockAfter, source, sourceRef, notes, looseKgAfter } = opts

  try {
    await query(
      `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, loose_kg_after, source, source_ref, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
      [productId, userId, changeType, qtyChange, stockBefore ?? null, stockAfter ?? null, looseKgAfter ?? null, source || null, sourceRef || null, notes || null]
    )
  } catch (e) {
    console.warn('[Products] Stock history log error:', e.message)
  }
}

function normalizeProductSort(sort) {
  switch (sort) {
    case 'price_asc':
    case 'price_desc':
    case 'stock_asc':
    case 'stock_desc':
      return sort
    default:
      return 'default'
  }
}

async function fetchProductsWithCursor(res, { userId, searchPattern, categoryFilter, finalStatus, createdDateFilter, limit, sortMode, cursor }) {
  const cursorCreatedAt = cursor.created_at || null
  const cursorId = cursor.id || null
  const { rows } = await query(
    `WITH paged_products AS (
       SELECT products.*
       FROM products
       WHERE (products.user_id::text = $1::text OR products.user_id = 'default-user' OR $1 = 'default-user')
         AND ($2::text IS NULL OR COALESCE(products.name, '') ILIKE $2 OR COALESCE(products.sku, '') ILIKE $2 OR COALESCE(products.official_hsn, '') ILIKE $2)
         AND ($3::text IS NULL OR products.category = $3)
         AND ($4::text IS NULL OR products.status = $4)
         AND ($9::date IS NULL OR (products.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $9::date)
         AND ($5::timestamptz IS NULL OR $6::integer IS NULL OR (products.created_at, products.id) < ($5, $6))
       ORDER BY
         CASE WHEN $7::text = 'price_asc' THEN products.price END ASC,
         CASE WHEN $7::text = 'price_desc' THEN products.price END DESC,
         CASE WHEN $7::text = 'stock_asc' THEN products.stock END ASC,
         CASE WHEN $7::text = 'stock_desc' THEN products.stock END DESC,
         CASE WHEN $7::text = 'default' THEN products.created_at END DESC,
         products.id DESC
       LIMIT $8
     )
     SELECT paged_products.*,
       COALESCE(NULLIF(TRIM(paged_products.unit_name), ''), uom_fb.name) AS unit_name,
       COALESCE(
         NULLIF(TRIM(paged_products.created_by_name), 'Admin'),
         NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
         sp.shop_name,
         'Admin'
       ) AS created_by_name,
       CASE WHEN paged_products.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role
     FROM paged_products
     LEFT JOIN shop_profiles sp ON paged_products.user_id::text = sp.user_id::text
     LEFT JOIN LATERAL (
       SELECT name FROM uoms u
       WHERE u.user_id::text = paged_products.user_id::text
         AND LOWER(TRIM(u.code)) = LOWER(TRIM(paged_products.unit))
       ORDER BY u.id ASC LIMIT 1
     ) uom_fb ON (paged_products.unit_name IS NULL OR TRIM(paged_products.unit_name) = '')
     ORDER BY
       CASE WHEN $7::text = 'price_asc' THEN paged_products.price END ASC,
       CASE WHEN $7::text = 'price_desc' THEN paged_products.price END DESC,
       CASE WHEN $7::text = 'stock_asc' THEN paged_products.stock END ASC,
       CASE WHEN $7::text = 'stock_desc' THEN paged_products.stock END DESC,
       CASE WHEN $7::text = 'default' THEN paged_products.created_at END DESC,
       paged_products.id DESC`,
    [userId, searchPattern, categoryFilter, finalStatus, cursorCreatedAt, cursorId, sortMode, limit + 1, createdDateFilter]
  )
  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()
  const nextCursor = (hasNextPage && rows.length > 0)
    ? encodeCursor({ created_at: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id })
    : null

  return res.json({ data: rows.map(withPackageQuantity), limit, hasNextPage, nextCursor })
}

async function fetchProductsWithOffset({ userId, searchPattern, categoryFilter, finalStatus, createdDateFilter, page, limit, offset, sortMode }) {
  const { rows: rawRows } = await query(
    `WITH paged_products AS (
       SELECT products.*, COUNT(*) OVER() AS _total_count
       FROM products
       WHERE (products.user_id::text = $1::text OR products.user_id = 'default-user' OR $1 = 'default-user')
         AND ($2::text IS NULL OR COALESCE(products.name, '') ILIKE $2 OR COALESCE(products.sku, '') ILIKE $2 OR COALESCE(products.official_hsn, '') ILIKE $2)
         AND ($3::text IS NULL OR products.category = $3)
         AND ($4::text IS NULL OR products.status = $4)
         AND ($8::date IS NULL OR (products.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $8::date)
       ORDER BY
         CASE WHEN $5::text = 'price_asc' THEN products.price END ASC,
         CASE WHEN $5::text = 'price_desc' THEN products.price END DESC,
         CASE WHEN $5::text = 'stock_asc' THEN products.stock END ASC,
         CASE WHEN $5::text = 'stock_desc' THEN products.stock END DESC,
         CASE WHEN $5::text = 'default' THEN products.created_at END DESC,
         products.id DESC
       LIMIT $6 OFFSET $7
     )
     SELECT paged_products.*,
       COALESCE(NULLIF(TRIM(paged_products.unit_name), ''), uom_fb.name) AS unit_name,
       COALESCE(
         NULLIF(TRIM(paged_products.created_by_name), 'Admin'),
         NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
         sp.shop_name,
         'Admin'
       ) AS created_by_name,
       CASE WHEN paged_products.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role
     FROM paged_products
     LEFT JOIN shop_profiles sp ON paged_products.user_id::text = sp.user_id::text
     LEFT JOIN LATERAL (
       SELECT name FROM uoms u
       WHERE u.user_id::text = paged_products.user_id::text
         AND LOWER(TRIM(u.code)) = LOWER(TRIM(paged_products.unit))
       ORDER BY u.id ASC LIMIT 1
     ) uom_fb ON (paged_products.unit_name IS NULL OR TRIM(paged_products.unit_name) = '')
     ORDER BY
       CASE WHEN $5::text = 'price_asc' THEN paged_products.price END ASC,
       CASE WHEN $5::text = 'price_desc' THEN paged_products.price END DESC,
       CASE WHEN $5::text = 'stock_asc' THEN paged_products.stock END ASC,
       CASE WHEN $5::text = 'stock_desc' THEN paged_products.stock END DESC,
       CASE WHEN $5::text = 'default' THEN paged_products.created_at END DESC,
       paged_products.id DESC`,
    [userId, searchPattern, categoryFilter, finalStatus, sortMode, limit, offset, createdDateFilter]
  )

  const total = rawRows.length > 0 ? Number.parseInt(rawRows[0]._total_count, 10) : 0
  const rows = rawRows.map(r => { const { _total_count, ...rest } = r; return withPackageQuantity(rest) })
  const totalPages = Math.ceil(total / limit) || 1
  const hasNextPage = page < totalPages
  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null
  const nextCursor = (hasNextPage && lastRow)
    ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id })
    : null

  return { data: rows, total, page, limit, totalPages, hasNextPage, nextCursor }
}

/* GET /api/products */
router.get('/', async (req, res) => {
  const userId = req.workspaceId
  const { page, limit, offset, cursor } = parsePaginationParams(req.query, 20)
  const { search, category, status, sort, createdDate, _t } = req.query
  const createdDateFilter = (typeof createdDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(createdDate.trim())) ? createdDate.trim() : null

  const searchPattern = search?.trim() ? `%${search.trim()}%` : null
  const categoryFilter = category || null
  const finalStatus = status === 'all' ? null : (status || 'active')
  const sortMode = normalizeProductSort(sort)

  // Cache non-search first-page results for 30s to avoid repeated DB hits
  const canCache = !search && !cursor && page === 1 && !category && !createdDateFilter && !_t
  const cacheKey = canCache
    ? `products:list:${userId}:${finalStatus || 'active'}:${sort || 'default'}:${limit}`
    : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 500)
      if (cached) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
        return res.json(cached)
      }
    }

    if (cursor) {
      return await fetchProductsWithCursor(res, { userId, searchPattern, categoryFilter, finalStatus, createdDateFilter, limit, sortMode, cursor })
    }
    const result = await fetchProductsWithOffset({ userId, searchPattern, categoryFilter, finalStatus, createdDateFilter, page, limit, offset, sortMode })

    if (cacheKey && result) void setCached(redis, cacheKey, result, 30)
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    return res.json(result)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

async function findProductForPriceHistory(productId, userId) {
  let { rows: prodRows } = await query(
    `SELECT * FROM products WHERE (id::text = $1 OR sku = $1 OR name = $1) AND (user_id::text = $2 OR user_id = 'default-user') ORDER BY updated_at DESC LIMIT 1`,
    [productId, userId]
  )

  if (!prodRows.length) {
    const { rows: impRows } = await query(
      `SELECT i.*, p.id as real_prod_id FROM import_stock i LEFT JOIN products p ON (p.sku = i.sku OR p.name = i.name) WHERE i.id::text = $1 LIMIT 1`,
      [productId]
    )
    if (impRows.length && impRows[0].real_prod_id) {
      prodRows = (await query(`SELECT * FROM products WHERE id = $1`, [impRows[0].real_prod_id])).rows
    }
  }

  return prodRows[0] || null
}

async function ensureBasePriceLog(prod, userId, rows) {
  const hasBaseLog = rows.some(r => r.old_price === null)
  if (hasBaseLog) return

  const createdTime = prod.created_at ? new Date(prod.created_at).toISOString() : new Date().toISOString()
  try {
    const insertedBase = await query(
      `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
       VALUES ($1, $2, NULL, $3, $4, 'Initial Base Price', $5) RETURNING *`,
      [prod.id, userId, Number.parseFloat(prod.price), createdTime.split('T')[0], createdTime]
    )
    if (insertedBase.rows.length) {
      rows.push(insertedBase.rows[0])
    }
  } catch (e) {
    console.warn('[Products] Failed to persist initial base price log:', e.message)
  }
}

async function ensureUpdatedPriceLog(prod, userId, rows) {
  const updatedPriceNum = prod.updated_price ? Number.parseFloat(prod.updated_price) : null
  if (updatedPriceNum === null || Number.isNaN(updatedPriceNum)) return

  const hasUpdated = rows.some(r => Number.parseFloat(r.new_price) === updatedPriceNum)
  if (hasUpdated) return

  let updatedTime = new Date().toISOString()
  if (prod.updated_at) {
    updatedTime = new Date(prod.updated_at).toISOString()
  } else if (prod.updated_price_date) {
    updatedTime = new Date(prod.updated_price_date).toISOString()
  }
  try {
    const insertedUpd = await query(
      `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, 'Updated Price', $6) RETURNING *`,
      [prod.id, userId, Number.parseFloat(prod.price), updatedPriceNum, updatedTime.split('T')[0], updatedTime]
    )
    if (insertedUpd.rows.length) {
      rows.unshift(insertedUpd.rows[0])
    }
  } catch (e) {
    console.warn('[Products] Failed to persist updated price log:', e.message)
  }
}

/* GET /api/products/:id/price-history */
router.get('/:id/price-history', async (req, res) => {
  const userId = req.workspaceId
  const productId = req.params.id

  try {
    const prod = await findProductForPriceHistory(productId, userId)
    if (!prod) return res.status(404).json({ error: 'Product not found' })

    const { rows } = await query(
      `SELECT * FROM product_price_history WHERE product_id = $1 AND (user_id::text = $2 OR user_id = 'default-user') ORDER BY created_at DESC`,
      [prod.id, userId]
    )

    await ensureBasePriceLog(prod, userId, rows)
    await ensureUpdatedPriceLog(prod, userId, rows)

    return res.json(rows)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

function resolveInitialStockMeta(prod, impItem, initialQty) {
  const isImport = Boolean(impItem)
  let unitLabel = prod.unit_name || prod.unit || ''
  if (!prod.unit_name && resolvePackageQuantity(prod, 1) > 1) {
    unitLabel = resolveContainerUnitLabel(prod.unit, initialQty)
  }
  const initialSource = isImport ? 'Stock Import' : 'Initial Base Stock'
  const supplierName = impItem?.buyer_name
  const supplierText = supplierName ? ` from ${supplierName}` : ''
  const initialNotes = isImport
    ? `Initial imported stock of ${initialQty} ${unitLabel}${supplierText}`
    : `Initial base stock of ${initialQty} ${unitLabel}`
  const createdAt = impItem?.created_at || prod.created_at || new Date().toISOString()

  return { initialSource, initialNotes, createdAt }
}

async function backfillInitialStockHistory(productId, userId) {
  const prodRes = await query('SELECT * FROM products WHERE id = $1 AND (user_id = $2 OR user_id = \'default-user\')', [productId, userId])
  if (prodRes.rows.length === 0) return []

  const prod = prodRes.rows[0]
  const impRes = await query(
    `SELECT * FROM import_stock 
     WHERE (user_id = $1 OR user_id = 'default-user') 
       AND ((sku IS NOT NULL AND sku <> '' AND sku <> 'N/A' AND sku = $2) OR LOWER(TRIM(name)) = LOWER(TRIM($3)))
     ORDER BY id DESC LIMIT 1`,
    [userId, prod.sku || 'N/A', prod.name]
  )

  const impItem = impRes.rows[0]
  const initialQty = Number.parseFloat(impItem?.stock || prod.stock || 0)
  if (initialQty <= 0) return []

  const { initialSource, initialNotes, createdAt } = resolveInitialStockMeta(prod, impItem, initialQty)

  const insRes = await query(
    `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
     VALUES ($1, $2, 'added', $3, 0, $4, $5, $6, $7) RETURNING *`,
    [productId, userId, initialQty, initialQty, initialSource, initialNotes, createdAt]
  ).catch(() => ({ rows: [] }))

  if (insRes.rows.length > 0) {
    return insRes.rows
  }

  return [{
    id: 'init-stock',
    product_id: Number(productId),
    user_id: userId,
    change_type: 'added',
    qty_change: initialQty,
    stock_before: 0,
    stock_after: initialQty,
    source: initialSource,
    notes: initialNotes,
    created_at: createdAt
  }]
}

/* GET /api/products/:id/stock-history */
router.get('/:id/stock-history', async (req, res) => {
  const userId = req.workspaceId
  const productId = req.params.id
  try {
    let { rows } = await query(
      `SELECT * FROM product_stock_history WHERE product_id = $1 AND (user_id = $2 OR user_id = 'default-user' OR $2 = 'default-user') ORDER BY created_at DESC LIMIT 100`,
      [productId, userId]
    )

    if (rows.length === 0) {
      rows = await backfillInitialStockHistory(productId, userId)
    }

    return res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/products/categories */
router.get('/categories', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query(
      `SELECT DISTINCT TRIM(category) AS category
       FROM products
       WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
         AND NULLIF(TRIM(category), '') IS NOT NULL
       ORDER BY category ASC`,
      [userId]
    )
    return res.json(rows.map(r => r.category))
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* GET /api/products/:id */
router.get('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query('SELECT * FROM products WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    if (!rows.length) return res.status(404).json({ error: 'Product not found' })
    res.json(withPackageQuantity(rows[0]))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/products */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, sku, hsn_code, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, unit, unit_name, status, description, next_restock_time } = req.body
  const parsedHsn = parseAndValidateHsn(official_hsn ?? hsn_code)
  if (parsedHsn.error) return res.status(400).json({ error: parsedHsn.error })
  const packageQty = parsePackageQuantityInput(req.body, 1)
  if (!name || price === undefined || price === null || price === '') return res.status(400).json({ error: 'name and price are required' })
  const parsedPrice = Number.parseFloat(price)
  if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return res.status(400).json({ error: 'price must be a non-negative number' })
  if (stock !== undefined && stock !== null && stock !== '') {
    const parsedStock = Number.parseFloat(stock)
    if (!Number.isFinite(parsedStock) || parsedStock < 0) return res.status(400).json({ error: 'stock must be a non-negative number' })
  }
  if (updated_price !== undefined && updated_price !== null && updated_price !== '') {
    const parsedUpdated = Number.parseFloat(updated_price)
    if (!Number.isFinite(parsedUpdated) || parsedUpdated < 0) return res.status(400).json({ error: 'updated_price must be a non-negative number' })
  }
  if (price_covers !== undefined && price_covers !== null && price_covers !== '') {
    const parsedCovers = Number.parseFloat(price_covers)
    if (!Number.isFinite(parsedCovers) || parsedCovers < 0) return res.status(400).json({ error: 'price_covers must be a non-negative number' })
  }
  const finalHsn = parsedHsn.value
  const creatorName = (req.user?.firstName || req.user?.first_name)
    ? `${req.user.firstName || req.user.first_name} ${req.user?.lastName || req.user?.last_name || ''}`.trim()
    : (req.user?.shopName || req.user?.email?.split('@')[0] || 'Admin')
  const creatorEmail = req.user?.email || ''
  const creatorRole = req.memberRole?.toLowerCase() === 'member' ? 'Member' : 'Admin'

  try {
    const { rows } = await query(
      `INSERT INTO products (name, sku, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, unit, unit_name, status, description, next_restock_time, user_id, package_quantity, created_by_name, created_by_email, created_by_role, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW(),NOW()) RETURNING *`,
      [
        name, sku || finalHsn, finalHsn, category, price,
        price_covers ? Number.parseFloat(price_covers) : null,
        updated_price ? Number.parseFloat(updated_price) : null,
        updated_price_date || new Date().toISOString().split('T')[0],
        stock || 0, unit || '', unit_name ? String(unit_name).trim() : null, status || 'active', description, next_restock_time || 'TBD', userId, packageQty,
        creatorName, creatorEmail, creatorRole
      ]
    )
    const newProduct = withPackageQuantity(rows[0])
    clearProductHsnCache(userId)
    await clearProductsCache(userId)
    await logPriceHistory(newProduct.id, userId, null, newProduct.price, new Date().toISOString().split('T')[0], 'Initial Base Price')
    if (newProduct.updated_price) {
      await logPriceHistory(newProduct.id, userId, newProduct.price, newProduct.updated_price, newProduct.updated_price_date, 'Updated Price')
    }

    if (Number.parseFloat(newProduct.stock || 0) > 0) {
      const initialQty = Number.parseFloat(newProduct.stock)
      const pkgQty = resolvePackageQuantity(newProduct, 1)
      let unitName = newProduct.unit_name || newProduct.unit || ''
      if (!newProduct.unit_name && pkgQty > 1) {
        unitName = resolveContainerUnitLabel(newProduct.unit, initialQty)
      }
      await query(
        `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
         VALUES ($1, $2, 'added', $3, 0, $4, 'Initial Base Stock', $5, NOW())`,
        [newProduct.id, userId, initialQty, initialQty, `Initial base stock of ${initialQty} ${unitName}`]
      ).catch(() => { })
    }

    res.status(201).json(newProduct)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/products/:id/price-history */
router.post('/:id/price-history', async (req, res) => {
  const userId = req.workspaceId
  const productId = req.params.id
  const { old_price, new_price, effective_date, notes } = req.body
  if (!new_price || Number.isNaN(Number.parseFloat(new_price))) {
    return res.status(400).json({ error: 'Valid new_price is required' })
  }
  try {
    const effDate = effective_date || new Date().toISOString()
    const { rows } = await query(
      `INSERT INTO product_price_history (product_id, user_id, old_price, new_price, effective_date, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        productId,
        userId,
        old_price !== null && old_price !== undefined && !Number.isNaN(Number.parseFloat(old_price)) ? Number.parseFloat(old_price) : null,
        Number.parseFloat(new_price),
        effDate.split('T')[0],
        notes || 'Price adjustment log',
        effDate
      ]
    )
    res.status(201).json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/products/:id/price-history/:logId */
router.delete('/:id/price-history/:logId', async (req, res) => {
  const userId = req.workspaceId
  try {
    await query(
      'DELETE FROM product_price_history WHERE id = $1 AND product_id = $2 AND user_id = $3',
      [req.params.logId, req.params.id, userId]
    )
    res.json({ message: 'Price history log deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

async function recordProductStockAndPriceUpdates(updatedProd, oldProduct, userId, { isUpdatedPriceChanged, isPriceChanged, finalUpdatedPriceDate, todayStr }) {
  const oldStockVal = oldProduct?.stock !== undefined && oldProduct?.stock !== null ? Number.parseFloat(oldProduct.stock) : 0
  const newStockVal = updatedProd?.stock !== undefined && updatedProd?.stock !== null ? Number.parseFloat(updatedProd.stock) : oldStockVal
  const stockDiff = newStockVal - oldStockVal

  if (stockDiff !== 0) {
    const changeType = stockDiff > 0 ? 'added' : 'deducted'
    const changeNotes = stockDiff > 0
      ? `Stock quantity updated (+${stockDiff} ${updatedProd.unit || 'bags'})`
      : `Stock quantity updated (${stockDiff} ${updatedProd.unit || 'bags'})`

    await query(
      `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
      [updatedProd.id, userId, changeType, stockDiff, oldStockVal, newStockVal, 'Stock Update', changeNotes]
    ).catch(() => { })
  }

  if (isUpdatedPriceChanged && updatedProd.updated_price) {
    await logPriceHistory(updatedProd.id, userId, oldProduct?.updated_price || oldProduct?.price, updatedProd.updated_price, finalUpdatedPriceDate, 'Updated Price Changed')
  } else if (isPriceChanged && updatedProd.price) {
    await logPriceHistory(updatedProd.id, userId, oldProduct?.price, updatedProd.price, todayStr, 'Base Price Changed')
  }
}

/* PUT /api/products/:id */
router.put('/:id', async (req, res) => {
  const userId = req.workspaceId
  const { name, sku, hsn_code, official_hsn, category, price, price_covers, updated_price, updated_price_date, stock, unit, unit_name, status, description, next_restock_time } = req.body
  const hasExplicitHsn = official_hsn !== undefined || hsn_code !== undefined
  const rawHsnValue = official_hsn !== undefined ? official_hsn : hsn_code
  const parsedHsn = hasExplicitHsn
    ? parseAndValidateHsn(rawHsnValue)
    : { value: null, error: null }
  if (parsedHsn.error) return res.status(400).json({ error: parsedHsn.error })
  const finalHsn = parsedHsn.value
  try {
    const { rows: existingRows } = await query('SELECT * FROM products WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    if (!existingRows.length) return res.status(404).json({ error: 'Product not found' })
    const oldProduct = existingRows[0]
    const nextPkgQty = parsePackageQuantityInput(req.body, resolvePackageQuantity(oldProduct, 1))

    const isUpdatedPriceChanged = updated_price !== undefined && updated_price !== null && String(updated_price) !== String(oldProduct?.updated_price)
    const isPriceChanged = price !== undefined && price !== null && String(price) !== String(oldProduct?.price)

    const todayStr = getIndianDateStr()
    const finalUpdatedPriceDate = (isUpdatedPriceChanged || isPriceChanged)
      ? todayStr
      : (updated_price_date || oldProduct?.updated_price_date || todayStr)

    let finalUpdatedPrice = oldProduct?.updated_price
    if (updated_price !== undefined && updated_price !== null && updated_price !== '') {
      finalUpdatedPrice = Number.parseFloat(updated_price)
    }

    let nextUnitName = oldProduct?.unit_name ?? null
    if (unit_name !== undefined) {
      nextUnitName = unit_name ? String(unit_name).trim() : null
    }

    const { rows } = await query(
      `UPDATE products SET
         name=COALESCE($1,name),
         sku=COALESCE($2,sku),
         official_hsn=CASE WHEN $18::boolean THEN $3 ELSE official_hsn END,
         category=COALESCE($4,category),
         price=COALESCE($5,price),
         price_covers=COALESCE($6,price_covers),
         updated_price=COALESCE($7,updated_price),
         updated_price_date=COALESCE($8,updated_price_date),
         stock=COALESCE($9,stock),
         status=COALESCE($10,status),
         description=COALESCE($11,description),
         next_restock_time=COALESCE($12,next_restock_time),
         package_quantity=COALESCE($13,package_quantity),
         unit=COALESCE($14,unit),
         unit_name=COALESCE($15,unit_name),
         updated_at=NOW()
       WHERE id=$16 AND user_id=$17 RETURNING *`,
      [
        name, sku || finalHsn, finalHsn, category, price,
        price_covers !== undefined && price_covers !== null && price_covers !== '' ? Number.parseFloat(price_covers) : oldProduct?.price_covers,
        finalUpdatedPrice,
        finalUpdatedPriceDate,
        stock, status, description, next_restock_time, nextPkgQty, unit || oldProduct?.unit,
        nextUnitName,
        req.params.id, userId, hasExplicitHsn
      ]
    )

    const updatedProd = withPackageQuantity(rows[0])
    clearProductHsnCache(userId)
    await clearProductsCache(userId)

    await recordProductStockAndPriceUpdates(updatedProd, oldProduct, userId, {
      isUpdatedPriceChanged,
      isPriceChanged,
      finalUpdatedPriceDate,
      todayStr
    })

    return res.json(updatedProd)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/products/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query('DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, userId])
    await clearProductsCache(userId)
    clearProductHsnCache(userId)
    if (!rows.length) {
      return res.json({ message: 'Product already deleted' })
    }
    res.json({ message: 'Product deleted successfully' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/products/:id/stock */
router.patch('/:id/stock', requirePermission('products', 'edit'), async (req, res) => {
  const userId = req.workspaceId
  const { stock, add_stock } = req.body
  try {
    const { rows: existingRows } = await query('SELECT * FROM products WHERE id = $1 AND user_id = $2', [req.params.id, userId])
    if (!existingRows.length) return res.status(404).json({ error: 'Product not found' })
    const oldProduct = existingRows[0]
    const oldStock = Number.parseFloat(oldProduct.stock || 0)

    let newStock = oldStock
    if (add_stock !== undefined && !Number.isNaN(Number.parseFloat(add_stock))) {
      newStock = oldStock + Number.parseFloat(add_stock)
    } else if (stock !== undefined && !Number.isNaN(Number.parseFloat(stock))) {
      newStock = Number.parseFloat(stock)
    }

    const qtyDiff = newStock - oldStock

    const { rows } = await query(
      'UPDATE products SET stock = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING *',
      [newStock, req.params.id, userId]
    )
    await clearProductsCache(userId)

    if (qtyDiff !== 0) {
      const changeType = qtyDiff > 0 ? 'added' : 'deducted'
      const changeNotes = qtyDiff > 0
        ? `Stock quantity updated (+${qtyDiff} ${oldProduct.unit || 'bags'})`
        : `Stock quantity updated (${qtyDiff} ${oldProduct.unit || 'bags'})`

      await query(
        `INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, source, notes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [oldProduct.id, userId, changeType, qtyDiff, oldStock, newStock, 'Stock Update', changeNotes]
      ).catch(() => { })
    }

    // Note: import_stock table is NOT synced here so it preserves the original purchased quantity

    res.json(withPackageQuantity(rows[0]))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
