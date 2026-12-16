import { hasWorkspacePermission, isWorkspaceOwnerOrAdmin } from '../middleware/auth.js'
import redis from '../lib/redis.js'
import { query } from '../lib/db.js'
import { sendEmail } from '../lib/smtp.js'
import { syncGmailInbox } from '../lib/imap.js'
import { clearMemoryCachePrefix, deleteCached, deleteCachedPattern } from '../lib/fastCache.js'
import { clearProductsCache } from '../routes/products.js'
import { clearProductHsnCache, getProductHsnMap } from '../lib/productCache.js'
import { clearQuoteCache, dispatchQuoteEmail } from '../routes/quotes.js'
import { resolvePackageQuantity, parsePackageQuantityInput, withPackageQuantity } from '../lib/packageQuantity.js'
import {
  generateQuoteNumber,
  resolveValidUntilDate,
  normalizeQuoteLineItems,
  calculateQuoteTotals
} from '../lib/chatQuoteHelpers.js'

const DATASET_HANDLERS = {
  products: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT id, name, sku, hsn_code, category, price, updated_price, price_covers, COALESCE(package_quantity, 1) AS package_quantity, stock, unit, status, description, created_by_name, created_at
               FROM products
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(name, '') ILIKE $${params.length} OR COALESCE(sku, '') ILIKE $${params.length} OR COALESCE(hsn_code, '') ILIKE $${params.length} OR COALESCE(category, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  import_stock: async (userId, searchPattern, status, limit) => {
    let sql = `
      SELECT 
        i.id,
        i.name,
        i.sku,
        i.hsn_code,
        i.category,
        i.stock,
        i.unit,
        COALESCE(i.package_quantity, 1) AS package_quantity,
        i.buying_price,
        i.price AS selling_price,
        i.updated_price,
        i.price_covers,
        i.buyer_name AS supplier_name,
        i.buyer_phone,
        i.buyer_city,
        i.buyer_state,
        ROUND(
          (i.stock::numeric * COALESCE(NULLIF(i.package_quantity::numeric, 0), 1) * (COALESCE(i.buying_price::numeric, 0) / COALESCE(NULLIF(i.price_covers::numeric, 0), 1))),
          2
        ) AS total_supplier_cost,
        COALESCE(isp_tot.paid_amount, 0) AS total_paid_to_supplier,
        ROUND(
          (i.stock::numeric * COALESCE(NULLIF(i.package_quantity::numeric, 0), 1) * (COALESCE(i.buying_price::numeric, 0) / COALESCE(NULLIF(i.price_covers::numeric, 0), 1))) - 
          COALESCE(isp_tot.paid_amount, 0),
          2
        ) AS remaining_balance_due,
        i.status,
        i.created_at
      FROM import_stock i
      LEFT JOIN (
        SELECT isp.import_stock_id, SUM(isp.amount) AS paid_amount
        FROM import_stock_payments isp
        GROUP BY isp.import_stock_id
      ) isp_tot ON isp_tot.import_stock_id = i.id
      WHERE (i.user_id::text = $1::text OR i.user_id = 'default-user' OR $1 = 'default-user')
    `
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND i.status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(i.name, '') ILIKE $${params.length} OR COALESCE(i.sku, '') ILIKE $${params.length} OR COALESCE(i.buyer_name, '') ILIKE $${params.length} OR COALESCE(i.category, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY i.id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  bills: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT b.id, b.bill_number, b.amount, b.discount, b.status, b.due_date, b.paid_at, b.notes, b.created_at, b.items,
                      p.name AS customer_name, COALESCE(NULLIF(p.company_name, ''), p.company) AS customer_company, p.phone AS customer_phone, p.email AS customer_email
               FROM bills b 
               LEFT JOIN people p ON b.customer_id = p.id 
               WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND b.status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(b.bill_number, '') ILIKE $${params.length} OR COALESCE(p.name, '') ILIKE $${params.length} OR COALESCE(p.company, '') ILIKE $${params.length} OR b.items::text ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY b.id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  orders: async (userId, searchPattern, _status, limit) => {
    let sql = `SELECT id,
                      COALESCE(NULLIF(order_number, ''), 'ORD-' || REPLACE(quote_number, 'QT-', ''), 'ORD-' || id::text) AS order_number,
                      quote_number, shop_name, customer_company, customer_name, customer_phone, customer_email,
                      line_items, tax_rate, tax_amount, total_amount, status, issue_date, valid_until, created_at
               FROM quotes
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
                 AND status ILIKE 'Accepted'`
    const params = [userId]
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (
        COALESCE(order_number, '') ILIKE $${params.length}
        OR COALESCE(quote_number, '') ILIKE $${params.length}
        OR COALESCE(customer_name, '') ILIKE $${params.length}
        OR COALESCE(customer_company, '') ILIKE $${params.length}
        OR COALESCE(customer_email, '') ILIKE $${params.length}
      )`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  quotes: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT id, quote_number, order_number, shop_name, customer_company, customer_name,
                      customer_phone, customer_email, line_items, tax_rate, tax_amount, total_amount,
                      status, issue_date, valid_until, notes, created_by_name, created_at
               FROM quotes
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND status = $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (
        COALESCE(quote_number, '') ILIKE $${params.length}
        OR COALESCE(order_number, '') ILIKE $${params.length}
        OR COALESCE(customer_name, '') ILIKE $${params.length}
        OR COALESCE(customer_company, '') ILIKE $${params.length}
        OR COALESCE(shop_name, '') ILIKE $${params.length}
        OR COALESCE(customer_email, '') ILIKE $${params.length}
      )`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  people: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT id, name, email, phone, COALESCE(NULLIF(company_name, ''), company) AS company, persona, status, notes, created_at
               FROM people
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(name, '') ILIKE $${params.length} OR COALESCE(email, '') ILIKE $${params.length} OR COALESCE(company, '') ILIKE $${params.length} OR COALESCE(company_name, '') ILIKE $${params.length} OR COALESCE(phone, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  notes: async (userId, searchPattern, _st, limit) => {
    let sql = `SELECT id, title, body, content, attachment_name, created_at
               FROM notes
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(title, '') ILIKE $${params.length} OR COALESCE(body, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  deals: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT id, title, value, stage, owner, close_date, status
               FROM deals
               WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(title, '') ILIKE $${params.length} OR COALESCE(stage, '') ILIKE $${params.length} OR COALESCE(owner, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    return query(sql, params)
  },
  revenue_summary: async (userId, _sp, _st, limit) => query("SELECT (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS day, COUNT(*) AS total_bills, SUM(amount) AS revenue FROM bills WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user') GROUP BY day ORDER BY day DESC LIMIT $2", [userId, limit]),
  top_products: async (userId, _sp, _st, limit) => query("SELECT bi.name, SUM(bi.qty) AS total_qty FROM bill_items bi WHERE (bi.user_id::text = $1::text OR bi.user_id = 'default-user' OR $1 = 'default-user') GROUP BY bi.name ORDER BY total_qty DESC LIMIT $2", [userId, limit]),
  quotes_summary: async (userId) => query(
    "SELECT status, COUNT(*) AS count, SUM(total_amount) AS total_value FROM quotes WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user') GROUP BY status",
    [userId]
  ),
}

const DATASET_READ_PERMISSIONS = {
  products: ['products'],
  import_stock: ['import_stock'],
  bills: ['billing', 'paid', 'unpaid'],
  orders: ['orders', 'quotes'],
  quotes: ['quotes'],
  people: ['people'],
  notes: ['notes'],
  deals: ['billing', 'quotes'],
  revenue_summary: ['reports', 'billing'],
  top_products: ['reports', 'products'],
  quotes_summary: ['reports', 'quotes'],
}

function hasDatasetReadAccess(req, dataset) {
  const allowedModules = DATASET_READ_PERMISSIONS[dataset]
  if (!allowedModules) return false
  return allowedModules.some((mod) => hasWorkspacePermission(req, mod, 'read'))
}

/**
 * Queries Workshop business datasets scoped to the authenticated workspace.
 */
export async function queryBusinessData(args, userId, req) {
  const { dataset, search, status, limit: rawLimit } = args || {}
  const limit = Math.min(Math.max(Number.parseInt(rawLimit, 10) || 20, 1), 50)
  const searchPattern = search ? `%${String(search).trim()}%` : null

  const handler = DATASET_HANDLERS[dataset]
  if (!handler) {
    return { error: `Unsupported dataset: ${dataset}` }
  }
  if (req && !hasDatasetReadAccess(req, dataset)) {
    return { error: `Forbidden: Missing read permission for ${dataset}` }
  }

  if (dataset === 'quotes_summary') {
    const [summaryRes, detailsRes] = await Promise.all([
      handler(userId, searchPattern, status, limit),
      DATASET_HANDLERS.quotes(userId, searchPattern, status, limit)
    ])
    return {
      success: true,
      count: summaryRes.rows?.length || 0,
      data: summaryRes.rows || [],
      quotes: detailsRes.rows || []
    }
  }

  const res = await handler(userId, searchPattern, status, limit)
  return { success: true, count: res.rows?.length || 0, data: res.rows || [] }
}

/**
 * Sends an email via SMTP and logs sent/inbox copies in PostgreSQL.
 */
export async function sendEmailTool(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'emails', 'edit')) {
    return { error: 'Forbidden: Missing emails.edit permission' }
  }
  const reqUser = req?.user || req
  const { to, subject, body } = args || {}
  if (!to || !subject || !body) {
    return { error: 'to, subject and body are required' }
  }

  try {
    const recipientEmail = to.toLowerCase().trim()
    const senderEmail = reqUser?.email || ''
    let recipientUserId = recipientEmail === senderEmail.toLowerCase().trim() ? userId : null

    if (!recipientUserId) {
      const recipientRes = await query(
        'SELECT user_id FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [recipientEmail]
      )
      recipientUserId = recipientRes.rows[0]?.user_id || null
    }

    if (recipientUserId) {
      await query(
        `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'inbox', $6, NOW(), NOW())`,
        [reqUser?.shopName || senderEmail || 'Me', senderEmail || 'Me', subject.trim(), body, body.slice(0, 120), recipientUserId]
      )

      const recipientKeys = await redis.keys(`emails:${recipientUserId}:*`).catch(() => [])
      await Promise.all(recipientKeys.map((key) => redis.del(key).catch(() => { })))
    }
  } catch (inboxErr) {
    console.error('[Emails AI Recipient Inbox Error]:', inboxErr.message)
  }

  const smtpResult = await sendEmail({
    to: to.trim(),
    subject: subject.trim(),
    html: body.replaceAll('\n', '<br/>')
  })

  if (smtpResult?.error) {
    return { error: smtpResult.error.message || 'Failed to send email via SMTP' }
  }

  const { rows } = await query(
    `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, user_id, created_at, updated_at)
     VALUES ('Me', $1, $2, $3, $4, 'sent', $5, NOW(), NOW()) RETURNING *`,
    [to.trim(), subject.trim(), body, body.slice(0, 120), userId]
  )
  try {
    const keys = await redis.keys(`emails:${userId}:*`).catch(() => [])
    await Promise.all(keys.map((key) => redis.del(key).catch(() => { })))
  } catch { }

  return { success: true, email: rows[0], message: 'Email sent successfully via SMTP' }
}

/**
 * Reads inbox/sent emails for the workspace, optionally syncing Gmail IMAP first.
 */
export async function handleReadEmails(args, userId, reqUser) {
  const { direction = 'inbox', search, limit: rawLimit = 20, sync = false } = args || {}
  const safeDirection = direction === 'sent' ? 'sent' : 'inbox'
  const limit = Math.min(Math.max(Number.parseInt(rawLimit, 10) || 20, 1), 50)
  const searchPattern = search ? `%${String(search).trim()}%` : null

  let syncInfo = null
  if (sync) {
    const userEmail = (reqUser?.email || '').toLowerCase().trim()
    const configuredUser = (process.env.SMTP_USER || '').toLowerCase().trim()
    if (configuredUser && (!userEmail || userEmail === configuredUser)) {
      syncInfo = await syncGmailInbox(userId, { limit: 25 }).catch((err) => ({ synced: 0, error: err.message }))
      clearMemoryCachePrefix(`emails:${userId}:`)
      await deleteCachedPattern(redis, `emails:${userId}:*`).catch(() => { })
    } else {
      syncInfo = { synced: 0, note: 'IMAP sync skipped for non-primary workspace email.' }
    }
  }

  const { rows } = await query(
    `SELECT id, from_name, from_email, to_email, subject, preview, body, is_read, starred, direction, created_at
     FROM emails
     WHERE user_id = $1 AND direction = $2
       AND ($3::text IS NULL OR from_name ILIKE $3 OR from_email ILIKE $3 OR subject ILIKE $3 OR body ILIKE $3)
     ORDER BY created_at DESC
     LIMIT $4`,
    [userId, safeDirection, searchPattern, limit]
  )

  return {
    success: true,
    direction: safeDirection,
    count: rows.length,
    sync: syncInfo,
    emails: rows
  }
}

async function invalidateStockAndProductCaches(userId) {
  try {
    clearMemoryCachePrefix(`import_stock:${userId}`)
    clearMemoryCachePrefix(`import_stock_note:${userId}`)
    await deleteCached(redis, `profit_margin:${userId}`)
    await Promise.all([
      deleteCachedPattern(redis, `import_stock:${userId}*`),
      deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      clearProductsCache(userId)
    ]).catch(() => { })
  } catch (err) {
    console.warn('[Workshop Tools] Failed to clear stock caches:', err.message)
  }
}

function parseOptionalNumber(val, fallback) {
  if (val !== undefined && val !== null && val !== '') {
    const parsed = Number.parseFloat(val)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function parseOptionalString(val, fallback) {
  if (val === undefined) return fallback
  return val ? String(val).trim() : null
}

function buildUpdatedStockFields(args, primary) {
  const finalName = args.name ? String(args.name).trim() : primary.name
  const finalSku = args.sku ? String(args.sku).trim() : primary.sku
  const finalHsn = parseOptionalString(args.hsn_code, primary.hsn_code)
  const finalCategory = parseOptionalString(args.category, primary.category)

  let finalSellingPrice = primary.price
  if (args.selling_price !== undefined && args.selling_price !== null && args.selling_price !== '') {
    finalSellingPrice = Number.parseFloat(args.selling_price)
  } else if (args.price !== undefined && args.price !== null && args.price !== '') {
    finalSellingPrice = Number.parseFloat(args.price)
  }

  const finalBuyingPrice = parseOptionalNumber(args.buying_price, primary.buying_price)
  const finalPriceCovers = parseOptionalNumber(args.price_covers, primary.price_covers)
  const finalUpdatedPrice = parseOptionalNumber(args.updated_price, primary.updated_price)
  const finalStock = parseOptionalNumber(args.stock, Number.parseFloat(primary.stock) || 0)
  const finalUnit = args.unit ? String(args.unit).trim() : (primary.unit || 'pcs')
  const finalBagWeight = parsePackageQuantityInput(args, resolvePackageQuantity(primary, 1))
  const finalBuyerName = parseOptionalString(args.buyer_name, primary.buyer_name)
  const finalBuyerPhone = parseOptionalString(args.buyer_phone, primary.buyer_phone)
  const finalBuyerCity = parseOptionalString(args.buyer_city, primary.buyer_city)
  const finalBuyerState = parseOptionalString(args.buyer_state, primary.buyer_state)
  const finalStatus = args.status || primary.status || 'active'
  const finalDesc = args.description !== undefined ? args.description : primary.description
  const finalNote = args.note !== undefined ? args.note : primary.note

  const priceCoversVal = Number.parseFloat(finalPriceCovers || 0)
  const buyingPriceVal = finalBuyingPrice !== null && finalBuyingPrice !== undefined ? Number.parseFloat(finalBuyingPrice) : 0
  const rawTotal = priceCoversVal > 0
    ? finalStock * finalBagWeight * (buyingPriceVal / priceCoversVal)
    : finalStock * buyingPriceVal
  const totalAmount = Math.round(rawTotal * 100) / 100
  const paidAmount = Number.parseFloat(primary.paid_amount || primary.amount_paid || 0)
  const balanceDue = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100)

  return {
    finalName, finalSku, finalHsn, finalCategory, finalSellingPrice, finalBuyingPrice,
    finalPriceCovers, finalUpdatedPrice, finalStock, finalUnit, finalBagWeight,
    finalBuyerName, finalBuyerPhone, finalBuyerCity, finalBuyerState,
    finalStatus, finalDesc, finalNote, totalAmount, balanceDue
  }
}

async function findExistingImportStock(userId, { id, sku, name }) {
  const searchId = id ? Number.parseInt(id, 10) : null
  const searchSku = sku ? String(sku).trim() : null
  const searchName = name ? String(name).trim() : null

  if (searchId) {
    const res = await query('SELECT * FROM import_stock WHERE id = $1 AND user_id = $2', [searchId, userId])
    if (res.rows.length) return res.rows
  }

  if (searchSku || searchName) {
    const res = await query(
      `SELECT * FROM import_stock 
       WHERE user_id = $1
         AND (
           ($2::text IS NOT NULL AND sku IS NOT NULL AND LOWER(TRIM(sku)) = LOWER(TRIM($2)))
           OR ($3::text IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM($3)))
         )
       ORDER BY (CASE WHEN status = 'added' THEN 1 WHEN status = 'active' THEN 2 ELSE 3 END), id DESC`,
      [userId, searchSku || null, searchName || null]
    )
    if (res.rows.length) return res.rows
  }

  if (searchName) {
    const res = await query(
      `SELECT * FROM import_stock 
       WHERE user_id = $1 AND name ILIKE $2
       ORDER BY (CASE WHEN status = 'added' THEN 1 WHEN status = 'active' THEN 2 ELSE 3 END), id DESC`,
      [userId, `%${searchName}%`]
    )
    return res.rows
  }

  return []
}

/**
 * Updates an existing import stock item (or creates one if no match exists).
 */
export async function handleUpdateImportStock(args, userId, reqUser) {
  const existingRows = await findExistingImportStock(userId, args || {})
  if (!existingRows.length) {
    return await handleAddImportStock(args, userId, reqUser)
  }

  const primary = existingRows[0]
  if (existingRows.length > 1) {
    const duplicateIds = existingRows.slice(1).map(r => r.id)
    await query('DELETE FROM import_stock WHERE id = ANY($1) AND user_id = $2', [duplicateIds, userId]).catch(() => { })
  }

  const f = buildUpdatedStockFields(args || {}, primary)
  const { rows } = await query(
    `UPDATE import_stock 
     SET name = $1, sku = $2, hsn_code = $3, category = $4, price = $5, buying_price = $6,
         price_covers = $7, updated_price = $8, stock = $9, unit = $10, package_quantity = $11,
         buyer_name = $12, buyer_phone = $13, buyer_city = $14, buyer_state = $15,
         status = $16, description = $17, note = $18, total_amount = $19, balance_due = $20,
         updated_at = NOW()
     WHERE id = $21 AND user_id = $22
     RETURNING *`,
    [
      f.finalName, f.finalSku, f.finalHsn, f.finalCategory, f.finalSellingPrice, f.finalBuyingPrice,
      f.finalPriceCovers, f.finalUpdatedPrice, f.finalStock, f.finalUnit, f.finalBagWeight,
      f.finalBuyerName, f.finalBuyerPhone, f.finalBuyerCity, f.finalBuyerState,
      f.finalStatus, f.finalDesc, f.finalNote, f.totalAmount, f.balanceDue,
      primary.id, userId
    ]
  )

  await query(
    `UPDATE products 
     SET name = $1, category = $2, price = $3, stock = $4, unit = $5, package_quantity = $6, updated_at = NOW()
     WHERE user_id = $7 AND (
       (sku IS NOT NULL AND sku <> '' AND sku <> 'N/A' AND sku = $8)
       OR LOWER(TRIM(name)) = LOWER(TRIM($9))
     )`,
    [f.finalName, f.finalCategory, f.finalSellingPrice, f.finalStock, f.finalUnit, f.finalBagWeight, userId, f.finalSku || 'N/A', f.finalName]
  ).catch(() => { })

  clearProductHsnCache(userId)
  await invalidateStockAndProductCaches(userId)

  return {
    success: true,
    action: 'updated',
    product: withPackageQuantity(rows[0]),
    message: `Updated product "${rows[0].name}" successfully: Buying Price=₹${f.finalBuyingPrice ?? 0}, Selling Price=₹${f.finalSellingPrice ?? 0}, Category=${f.finalCategory || 'None'}, Stock=${f.finalStock} ${f.finalUnit}, Status=${f.finalStatus}.`
  }
}

function buildReviewImportNote({
  buyer_name, buyer_phone, buyer_city, buyer_state,
  name, sku, category, package_quantity, bag_weight, unit, buying_price, price_covers, updated_price, stock
}) {
  const bw = Number.parseFloat(package_quantity ?? bag_weight) || 1
  const pc = Number.parseFloat(price_covers) || 0
  const buyP = Number.parseFloat(buying_price || 0)
  let buyRateValue = buyP
  if (pc > 0) {
    buyRateValue = buyP / pc
  } else if (bw > 0) {
    buyRateValue = buyP / bw
  }
  const buyRate = buyRateValue.toFixed(2)
  const locationText = [buyer_city, buyer_state].filter(Boolean).join(', ') || 'Not provided'
  return `=== REVIEW IMPORT STOCK SUMMARY ===

SUPPLIER / BUYER DETAILS:
Name: ${buyer_name || 'Not provided'}
Phone: ${buyer_phone || 'Not provided'}
Location: ${locationText}

PRODUCT SPECIFICATIONS:
Product Name: ${name}
SKU / Barcode: ${sku || 'N/A'}
Category: ${category || 'General'}
Package Quantity: ${bw} ${unit} per pack

PRICING & UNIT RATE ANALYSIS:
Buying Price (Supplier): ₹${buyP > 0 ? buyP.toFixed(2) : '—'} (₹${buyRate} / ${unit} cost)
Updated Market Price: ${updated_price ? `₹${Number.parseFloat(updated_price).toFixed(2)}` : '—'}

TOTAL INVENTORY STOCK:
Total Quantity: ${stock} ${unit}
Package Quantity: ${bw} ${unit} / pack
Total Volume / Quantity: ${(Number.parseFloat(stock || 0) * bw).toLocaleString('en-IN')} ${unit}`
}

/**
 * Stages a new product in import_stock or updates a matching existing entry.
 */
export async function handleAddImportStock(args, userId, reqUser) {
  const {
    name, sku, hsn_code, category, price, selling_price, buying_price, price_covers,
    updated_price, stock, status, unit,
    buyer_name, buyer_phone, buyer_city, buyer_state, description, note
  } = args || {}

  if (!name) {
    return { error: 'Product name is required' }
  }

  if (buyer_phone && !/^[0-9+\-\s()]{7,15}$/.test(String(buyer_phone).trim())) {
    return { error: 'Enter a valid supplier phone number (7-15 digits)' }
  }

  const existingCheck = await query(
    `SELECT id FROM import_stock 
     WHERE user_id = $1 AND (
       LOWER(TRIM(name)) = LOWER(TRIM($2))
       OR ($3::text IS NOT NULL AND sku IS NOT NULL AND LOWER(TRIM(sku)) = LOWER(TRIM($3)))
     )
     ORDER BY (CASE WHEN status = 'added' THEN 1 WHEN status = 'active' THEN 2 ELSE 3 END), id DESC
     LIMIT 1`,
    [userId, name.trim(), sku ? sku.trim() : null]
  )

  if (existingCheck.rows.length > 0) {
    return await handleUpdateImportStock({ ...args, id: existingCheck.rows[0].id }, userId, reqUser)
  }

  let sellingPriceVal = parseOptionalNumber(selling_price, parseOptionalNumber(price, null))
  const buyingPriceVal = parseOptionalNumber(buying_price, null)
  const priceCoversVal = parseOptionalNumber(price_covers, null)
  const updatedPriceVal = parseOptionalNumber(updated_price, null)
  if (sellingPriceVal === null && buyingPriceVal !== null) {
    sellingPriceVal = buyingPriceVal
  }

  const stockQty = Number.parseFloat(stock) || 0
  const bagWeightVal = parsePackageQuantityInput(args, 1)
  const unitVal = unit ? String(unit).trim() : 'pcs'
  const statusVal = status || 'pending'

  let totalAmount = 0
  if (buyingPriceVal !== null) {
    totalAmount = priceCoversVal > 0
      ? Math.round(stockQty * bagWeightVal * (buyingPriceVal / priceCoversVal) * 100) / 100
      : Math.round(stockQty * buyingPriceVal * 100) / 100
  }
  const reviewNote = note || buildReviewImportNote({
    buyer_name, buyer_phone, buyer_city, buyer_state,
    name: name.trim(), sku, category, bag_weight: bagWeightVal,
    unit: unitVal, buying_price: buyingPriceVal, price_covers: priceCoversVal,
    updated_price: updatedPriceVal, stock: stockQty
  })

  const creatorName = (reqUser?.firstName || reqUser?.first_name)
    ? `${reqUser.firstName || reqUser.first_name} ${reqUser?.lastName || reqUser?.last_name || ''}`.trim()
    : (reqUser?.shopName || reqUser?.email?.split('@')[0] || 'Admin')
  const creatorEmail = reqUser?.email || ''
  const creatorRole = reqUser?.role?.toLowerCase() === 'member' ? 'Member' : 'Admin'

  const { rows } = await query(
    `INSERT INTO import_stock (
      name, sku, hsn_code, category, price, buying_price, price_covers, updated_price,
      stock, status, unit, description, package_quantity,
      buyer_name, buyer_phone, buyer_city, buyer_state, note,
      total_amount, balance_due, amount_paid, paid_amount,
      created_by_name, created_by_email, created_by_role, user_id, created_at, updated_at
    )
     VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18,
      $19, $20, 0, 0,
      $21, $22, $23, $24, NOW(), NOW()
    ) RETURNING *`,
    [
      name.trim(),
      sku ? sku.trim() : null,
      hsn_code ? String(hsn_code).trim() : null,
      category ? category.trim() : null,
      sellingPriceVal,
      buyingPriceVal,
      priceCoversVal,
      updatedPriceVal,
      stockQty,
      statusVal,
      unitVal,
      description || null,
      bagWeightVal,
      buyer_name ? buyer_name.trim() : null,
      buyer_phone ? buyer_phone.trim() : null,
      buyer_city ? buyer_city.trim() : null,
      buyer_state ? buyer_state.trim() : null,
      reviewNote,
      totalAmount,
      totalAmount,
      creatorName,
      creatorEmail,
      creatorRole,
      userId
    ]
  )

  clearProductHsnCache(userId)
  await invalidateStockAndProductCaches(userId)
  return { success: true, action: 'created', product: withPackageQuantity(rows[0]) }
}

/**
 * Deletes an import_stock item by id, sku, or name.
 */
export async function handleDeleteImportStock(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'import_stock', 'delete')) {
    return { error: 'Forbidden: Missing import_stock.delete permission' }
  }
  const { id, name, sku } = args || {}
  const parsedId = id || null
  const trimmedSku = sku ? String(sku).trim() : null
  const trimmedName = name ? String(name).trim() : null

  if (!parsedId && !trimmedSku && !trimmedName) {
    return { error: 'id, name, or sku is required to delete' }
  }

  const { rows } = await query(
    `DELETE FROM import_stock
     WHERE user_id = $1
       AND (
         ($2::integer IS NOT NULL AND id = $2)
         OR ($3::text IS NOT NULL AND sku IS NOT NULL AND LOWER(TRIM(sku)) = LOWER(TRIM($3)))
         OR ($4::text IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM($4)))
       )
     RETURNING id, name`,
    [userId, parsedId, trimmedSku, trimmedName]
  )

  clearProductHsnCache(userId)
  await invalidateStockAndProductCaches(userId)
  return { success: true, deletedCount: rows.length, deletedItems: rows }
}

/**
 * Adds a workspace note.
 */
export async function handleAddNote(args, userId) {
  const { title, body = '' } = args || {}
  if (!title) return { error: 'title is required' }
  const { rows } = await query(
    `INSERT INTO notes (title, body, user_id, created_at, updated_at)
     VALUES ($1, $2, $3, NOW(), NOW()) RETURNING *`,
    [title.trim(), body, userId]
  )
  clearMemoryCachePrefix(`notes:${userId}:`)
  await deleteCachedPattern(redis, `notes:${userId}:*`).catch(() => { })
  return { success: true, note: rows[0] }
}

/**
 * Creates a contact in the people table.
 */
export async function handleCreatePerson(args, userId) {
  const { name, email = '', phone = '', company = '', persona = 'Lead', notes = '' } = args || {}
  if (!name) return { error: 'name is required' }
  const validPersonas = ['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other']
  const matchedPersona = validPersonas.find(p => p.toLowerCase() === String(persona).toLowerCase()) || persona || 'Lead'
  const compVal = company?.trim() ? company.trim() : null

  const { rows } = await query(
    `INSERT INTO people (name, email, phone, company, company_name, persona, notes, user_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW()) RETURNING *`,
    [name.trim(), email.trim(), phone.trim(), compVal, compVal, matchedPersona, notes, userId]
  )
  clearMemoryCachePrefix(`people:${userId}:`)
  clearMemoryCachePrefix(`reports:dashboard:${userId}`)
  clearMemoryCachePrefix(`reports:top-customers:${userId}`)
  await Promise.all([
    deleteCachedPattern(redis, `people:${userId}:*`),
    deleteCachedPattern(redis, `reports:dashboard:${userId}*`),
    deleteCachedPattern(redis, `reports:top-customers:${userId}*`),
  ]).catch(() => { })
  return { success: true, person: rows[0] }
}

async function findMatchingCustomer(userId, customerName, customerEmail) {
  if (customerEmail) {
    const byEmail = await query(
      `SELECT name, email, phone, company, company_name FROM people
       WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
         AND LOWER(email) = LOWER($2)
       ORDER BY id DESC LIMIT 1`,
      [userId, String(customerEmail).trim()]
    ).catch(() => ({ rows: [] }))
    if (byEmail.rows[0]) return byEmail.rows[0]
  }
  if (customerName) {
    const cleanName = String(customerName).trim()
    const byName = await query(
      `SELECT name, email, phone, company, company_name FROM people
       WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
         AND name ILIKE $2
       ORDER BY CASE WHEN LOWER(name) = LOWER($3) THEN 0 ELSE 1 END, id DESC LIMIT 1`,
      [userId, `%${cleanName}%`, cleanName]
    ).catch(() => ({ rows: [] }))
    if (byName.rows[0]) return byName.rows[0]
  }
  return null
}

/**
 * Creates a real quotation in Postgres with an auto-generated QT-XXXXXX number.
 */
export async function handleCreateQuote(args, userId, req) {
  const canEdit = req ? hasWorkspacePermission(req, 'quotes', 'edit') : true
  if (!canEdit) {
    return { error: 'Permission denied: you do not have permission to create quotes.' }
  }

  const rawCustomerName = String(args?.customer_name || '').trim()
  if (!rawCustomerName) {
    return { error: 'customer_name is required to create a quote.' }
  }

  const catalogMap = await getProductHsnMap(userId).catch(() => ({}))
  const normalized = normalizeQuoteLineItems(args?.items, catalogMap)
  if (normalized.error) {
    return { error: normalized.error }
  }

  const matchedPerson = await findMatchingCustomer(userId, rawCustomerName, args?.customer_email)
  const customerName = matchedPerson?.name || rawCustomerName
  const customerEmail = String(args?.customer_email || matchedPerson?.email || '').trim()
  const customerPhone = String(args?.customer_phone || matchedPerson?.phone || '').trim()
  const customerCompany = String(
    args?.customer_company || args?.shop_name || matchedPerson?.company_name || matchedPerson?.company || ''
  ).trim()
  const shopName = String(args?.shop_name || customerCompany || customerName).trim()

  const totals = calculateQuoteTotals(normalized.subtotal, args?.tax_rate)
  const quoteNumber = generateQuoteNumber()
  const issueDate = new Date().toISOString().split('T')[0]
  const validUntil = resolveValidUntilDate(args?.valid_until)
  const notes = String(args?.notes || '').trim()

  const { rows } = await query(
    `INSERT INTO quotes (
      quote_number, shop_name, customer_company, customer_name, customer_phone, customer_email,
      total_amount, tax_amount, tax_rate, status, issue_date, valid_until, notes, line_items,
      user_id, created_by_name, created_by_email, created_by_role
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Draft', $10, $11, $12, $13, $14, $15, $16, $17)
    RETURNING *`,
    [
      quoteNumber, shopName, customerCompany, customerName, customerPhone, customerEmail,
      totals.totalAmount, totals.taxAmount, totals.taxRate, issueDate, validUntil, notes,
      JSON.stringify(normalized.items), userId,
      req?.user?.name || req?.user?.email || 'AI Assistant',
      req?.user?.email || '',
      req?.user?.workspaceRole || req?.user?.role || ''
    ]
  )

  let createdQuote = rows[0]
  await clearQuoteCache(userId)

  let emailResult = null
  if (args?.send_email === true) {
    if (createdQuote.customer_email) {
      emailResult = await dispatchQuoteEmail({ quote: createdQuote, userId, req, catalogMap })
      if (emailResult.ok) {
        createdQuote = { ...createdQuote, status: 'Sent' }
      }
    } else {
      emailResult = { ok: false, error: 'Customer email is missing; quote saved as Draft.' }
    }
  }

  return {
    success: true,
    quote: {
      id: createdQuote.id,
      quote_number: createdQuote.quote_number,
      customer_name: createdQuote.customer_name,
      customer_email: createdQuote.customer_email,
      customer_phone: createdQuote.customer_phone,
      customer_company: createdQuote.customer_company,
      line_items: normalized.items,
      subtotal: totals.subtotal,
      tax_rate: totals.taxRate,
      tax_amount: totals.taxAmount,
      total_amount: totals.totalAmount,
      status: createdQuote.status,
      issue_date: issueDate,
      valid_until: validUntil
    },
    email_result: emailResult
  }
}

async function findQuoteForAction(userId, quoteId, quoteNumber) {
  if (quoteId) {
    const res = await query(
      `SELECT * FROM quotes
       WHERE id = $1 AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user')
       LIMIT 1`,
      [quoteId, userId]
    )
    if (res.rows[0]) return res.rows[0]
  }
  if (quoteNumber) {
    const res = await query(
      `SELECT * FROM quotes
       WHERE LOWER(quote_number) = LOWER($1)
         AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user')
       ORDER BY id DESC LIMIT 1`,
      [String(quoteNumber).trim(), userId]
    )
    if (res.rows[0]) return res.rows[0]
  }
  return null
}

/**
 * Sends an existing quotation to its customer via email and marks status Sent.
 */
export async function handleSendQuoteEmail(args, userId, req) {
  const canEdit = req ? hasWorkspacePermission(req, 'quotes', 'edit') : true
  if (!canEdit) {
    return { error: 'Permission denied: you do not have permission to send quotes.' }
  }

  if (!args?.quote_id && !args?.quote_number) {
    return { error: 'quote_number or quote_id is required to send a quote email.' }
  }

  let quote = await findQuoteForAction(userId, args.quote_id, args.quote_number)
  if (!quote) {
    return { error: `Quote not found for ${args.quote_number || args.quote_id}.` }
  }

  const overrideEmail = String(args?.customer_email || '').trim()
  if (overrideEmail && overrideEmail !== quote.customer_email) {
    const updated = await query(
      'UPDATE quotes SET customer_email = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [overrideEmail, quote.id]
    )
    if (updated.rows[0]) quote = updated.rows[0]
  }

  const result = await dispatchQuoteEmail({ quote, userId, req })
  return {
    success: result.ok,
    quote_number: quote.quote_number,
    status: result.ok ? 'Sent' : (result.status || quote.status),
    message: result.message || result.error,
    ...(result.ok ? {} : { error: result.error || result.message || 'Quote delivery failed.' })
  }
}

/**
 * Lists Units of Measure (UOMs) configured for the workspace.
 */
export async function handleListUoms(userId) {
  const { rows } = await query(
    `SELECT id, code, name, category, is_bulk, presets, status
     FROM uoms
     WHERE user_id::text = $1
     ORDER BY id ASC`,
    [String(userId)]
  ).catch(() => ({ rows: [] }))

  return { success: true, count: rows.length, uoms: rows }
}

/**
 * Creates a new Unit of Measure (UOM) for the workspace if it does not already exist.
 */
export async function handleCreateUom(args, userId, req) {
  const canCreate = req
    ? (isWorkspaceOwnerOrAdmin(req) || hasWorkspacePermission(req, 'import_stock', 'edit'))
    : true
  if (!canCreate) {
    return { error: 'Forbidden: Only workspace owners/admins or stock editors can create UOMs.' }
  }

  const code = String(args?.code || '').toLowerCase().trim()
  const name = String(args?.name || '').trim()
  if (!code || !name) {
    return { error: 'Both UOM code (e.g. "bag", "kg", "crate") and name (e.g. "Bags", "Kilograms") are required.' }
  }

  const existing = await query(
    `SELECT id, code, name, category, is_bulk, presets, status
     FROM uoms
     WHERE user_id::text = $1 AND LOWER(code) = LOWER($2)
     LIMIT 1`,
    [String(userId), code]
  ).catch(() => ({ rows: [] }))

  if (existing.rows[0]) {
    return { success: true, action: 'existing', uom: existing.rows[0] }
  }

  const { rows } = await query(
    `INSERT INTO uoms (user_id, code, name, category, is_bulk, presets, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
     RETURNING id, code, name, category, is_bulk, presets, status`,
    [
      String(userId),
      code,
      name,
      String(args?.category || 'Count').trim() || 'Count',
      Boolean(args?.is_bulk),
      String(args?.presets || '1').trim() || '1',
      String(args?.status || 'Active').trim() || 'Active'
    ]
  )

  await deleteCached(redis, `uoms:list:${userId}`).catch(() => { })
  return { success: true, action: 'created', uom: rows[0] }
}

const TOOL_HANDLERS = {
  list_uoms: (_args, userId) => handleListUoms(userId),
  create_uom: (args, userId, req) => handleCreateUom(args, userId, req),
  add_to_import_stock: (args, userId, req) => handleAddImportStock(args, userId, req?.user),
  update_import_stock: (args, userId, req) => handleUpdateImportStock(args, userId, req?.user),
  delete_import_stock: (args, userId, req) => handleDeleteImportStock(args, userId, req),
  query_business_data: (args, userId, req) => queryBusinessData(args, userId, req),
  send_email: (args, userId, req) => sendEmailTool(args, userId, req),
  read_emails: (args, userId, req) => handleReadEmails(args, userId, req?.user),
  add_note: (args, userId) => handleAddNote(args, userId),
  create_person: (args, userId) => handleCreatePerson(args, userId),
  create_quote: (args, userId, req) => handleCreateQuote(args, userId, req),
  send_quote_email: (args, userId, req) => handleSendQuoteEmail(args, userId, req),
}

/**
 * Executes a registered Workshop business tool by name.
 */
export async function executeWorkshopTool(toolName, args, userId, req) {
  const handler = TOOL_HANDLERS[toolName]
  if (!handler) {
    return { error: `Unknown tool: ${toolName}` }
  }
  return await handler(args, userId, req)
}
