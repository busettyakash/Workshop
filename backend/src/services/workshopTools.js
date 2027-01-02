import { hasWorkspacePermission, isWorkspaceOwnerOrAdmin } from '../middleware/auth.js'
import { buildGstReportData, buildGstr1OfflineJson, parseDateRange } from '../routes/gst.js'
import { parseAndValidateHsn } from '../lib/gstUtils.js'
import redis from '../lib/redis.js'
import { query } from '../lib/db.js'
import { sendEmail } from '../lib/smtp.js'
import { syncGmailInbox } from '../lib/imap.js'
import { clearMemoryCachePrefix, deleteCached, deleteCachedPattern } from '../lib/fastCache.js'
import { clearProductsCache } from '../routes/products.js'
import { clearProductHsnCache, getProductHsnMap } from '../lib/productCache.js'
import { clearQuoteCache, dispatchQuoteEmail } from '../routes/quotes.js'
import { resolvePackageQuantity, withPackageQuantity, isContainerUomName, DIRECT_MEASURE_UNIT_LIST } from '../lib/packageQuantity.js'
import { ensureUomsTable } from '../routes/uoms.js'
import { createBillWithItems, cancelBillById, clearBillingCache } from '../routes/billing.js'
import { extractTemplateFields, extractCustomTemplateFields, filterCustomTemplateFields, parseTemplateFields } from '../lib/billTemplateTokens.js'
import {
  generateQuoteNumber,
  resolveValidUntilDate,
  normalizeQuoteLineItems,
  calculateQuoteTotals
} from '../lib/chatQuoteHelpers.js'

function formatStockAndPriceDisplays(row) {
  const stock = Number.parseFloat(row.stock || 0)
  const unit = String(row.unit || '').trim() || 'unit'
  const unitName = String(row.unit_name || '').trim()
  const bw = Number.parseFloat(row.package_quantity || 1) || 1
  const pc = Number.parseFloat(row.price_covers || 0)
  const isContainer = unitName && isContainerUomName(unitName)

  let stock_display = `${stock} ${unitName || unit}`
  if (isContainer && bw > 1) {
    stock_display = `${stock} ${unitName} (${bw} ${unit} each, total ${stock * bw} ${unit})`
  }

  const rawSell = Number.parseFloat(row.selling_price ?? row.price ?? 0)
  const unitLabel = isContainer ? unitName.replace(/s$/i, '') : unit
  let selling_price_display = `₹${rawSell.toFixed(2)}`
  if (pc > 0 && bw > 0 && pc !== bw) {
    const sellPerCovers = Math.round(((rawSell / bw) * pc) * 100) / 100
    selling_price_display = `₹${rawSell.toFixed(2)} per ${unitLabel} (₹${sellPerCovers.toFixed(2)} per ${pc} ${unit})`
  } else if (pc > 0) {
    selling_price_display = `₹${rawSell.toFixed(2)} (per ${pc} ${unit})`
  }

  const out = { ...row, stock_display, selling_price_display }
  if (row.buying_price !== undefined && row.buying_price !== null) {
    const rawBuy = Number.parseFloat(row.buying_price || 0)
    out.buying_price_display = pc > 0 ? `₹${rawBuy.toFixed(2)} (per ${pc} ${unit})` : `₹${rawBuy.toFixed(2)}`
  }
  return out
}

const DATASET_HANDLERS = {
  products: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT id, name, official_hsn, category, price, updated_price, price_covers, COALESCE(package_quantity, 1) AS package_quantity, stock, unit, unit_name, status, description, created_by_name, created_at
               FROM products
               WHERE user_id::text = $1::text`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(name, '') ILIKE $${params.length} OR COALESCE(official_hsn, '') ILIKE $${params.length} OR COALESCE(category, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY id DESC LIMIT $${params.length}`
    const result = await query(sql, params)
    return { ...result, rows: result.rows.map(formatStockAndPriceDisplays) }
  },
  import_stock: async (userId, searchPattern, status, limit) => {
    const stockFactorSql = `CASE WHEN LOWER(TRIM(COALESCE(i.unit_name, ''))) = ANY($2::text[]) THEN 1 ELSE GREATEST(COALESCE(i.package_quantity::numeric, 1), 1) END`
    let sql = `
      SELECT 
        i.id,
        i.name,
        i.official_hsn,
        i.category,
        i.stock,
        i.unit,
        i.unit_name,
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
          (i.stock::numeric * ${stockFactorSql} * (COALESCE(i.buying_price::numeric, 0) / COALESCE(NULLIF(i.price_covers::numeric, 0), 1))),
          2
        ) AS total_supplier_cost,
        COALESCE(isp_tot.paid_amount, 0) AS total_paid_to_supplier,
        ROUND(
          (i.stock::numeric * ${stockFactorSql} * (COALESCE(i.buying_price::numeric, 0) / COALESCE(NULLIF(i.price_covers::numeric, 0), 1))) - 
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
      WHERE i.user_id::text = $1::text
    `
    const params = [userId, DIRECT_MEASURE_UNIT_LIST]
    if (status) {
      params.push(status)
      sql += ` AND i.status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(i.name, '') ILIKE $${params.length} OR COALESCE(i.official_hsn, '') ILIKE $${params.length} OR COALESCE(i.buyer_name, '') ILIKE $${params.length} OR COALESCE(i.category, '') ILIKE $${params.length})`
    }
    params.push(limit)
    sql += ` ORDER BY i.id DESC LIMIT $${params.length}`
    const result = await query(sql, params)
    return { ...result, rows: result.rows.map(formatStockAndPriceDisplays) }
  },
  bills: async (userId, searchPattern, status, limit) => {
    let sql = `SELECT b.id, b.bill_number, b.order_number, b.amount, b.discount, b.tax_rate, b.tax_amount, b.status, b.due_date, b.paid_at, b.notes, b.template_fields, b.created_at, b.items,
                      p.name AS customer_name, COALESCE(NULLIF(p.company_name, ''), p.company) AS customer_company, p.phone AS customer_phone, p.email AS customer_email, p.address AS customer_address
               FROM bills b 
               LEFT JOIN people p ON b.customer_id = p.id 
               WHERE b.user_id::text = $1::text`
    const params = [userId]
    if (status) {
      params.push(status)
      sql += ` AND b.status ILIKE $${params.length}`
    }
    if (searchPattern) {
      params.push(searchPattern)
      sql += ` AND (COALESCE(b.bill_number, '') ILIKE $${params.length} OR COALESCE(b.order_number, '') ILIKE $${params.length} OR COALESCE(p.name, '') ILIKE $${params.length} OR COALESCE(p.company, '') ILIKE $${params.length} OR COALESCE(b.template_fields::text, '') ILIKE $${params.length} OR b.items::text ILIKE $${params.length})`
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
               WHERE user_id::text = $1::text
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
               WHERE user_id::text = $1::text`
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
               WHERE user_id::text = $1::text`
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
               WHERE user_id::text = $1::text`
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
               WHERE user_id::text = $1::text`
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
  revenue_summary: async (userId, _sp, _st, limit) => query("SELECT (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS day, COUNT(*) AS total_bills, SUM(amount) AS revenue FROM bills WHERE user_id::text = $1::text GROUP BY day ORDER BY day DESC LIMIT $2", [userId, limit]),
  top_products: async (userId, _sp, _st, limit) => query(
    "SELECT p.name, SUM(bi.quantity) AS total_qty FROM bill_items bi JOIN bills b ON bi.bill_id = b.id JOIN products p ON bi.product_id = p.id AND p.user_id::text = b.user_id::text WHERE b.user_id::text = $1::text GROUP BY p.id, p.name ORDER BY total_qty DESC LIMIT $2",
    [userId, limit]
  ),
  quotes_summary: async (userId) => query(
    "SELECT status, COUNT(*) AS count, SUM(total_amount) AS total_value FROM quotes WHERE user_id::text = $1::text GROUP BY status",
    [userId]
  ),
  recent_activity: async (userId, _sp, _st, limit, req) => {
    const canReadBilling = !req || hasWorkspacePermission(req, 'billing', 'read') || hasWorkspacePermission(req, 'reports', 'read')
    const canReadProducts = !req || hasWorkspacePermission(req, 'products', 'read') || hasWorkspacePermission(req, 'reports', 'read')

    const tasks = []
    let billingRows = []
    let productRows = []

    if (canReadBilling) {
      tasks.push(
        query(
          `SELECT
             (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS day,
             COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) <> 'cancelled')::int AS total_bills,
             COALESCE(SUM(amount) FILTER (WHERE LOWER(COALESCE(status, '')) <> 'cancelled'), 0)::numeric(12,2) AS total_revenue,
             COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_count,
             COUNT(*) FILTER (WHERE status = 'unpaid')::int AS pending_count
           FROM bills
           WHERE user_id::text = $1::text
           GROUP BY day
           ORDER BY day DESC
           LIMIT 7`,
          [userId]
        ).then((r) => { billingRows = r.rows || [] })
      )
    }

    if (canReadProducts) {
      tasks.push(
        query(
          `SELECT id, name, official_hsn, category, price, updated_price, updated_price_date, updated_at, unit
           FROM products
           WHERE user_id::text = $1::text
             AND updated_price IS NOT NULL
             AND updated_price <> price
           ORDER BY updated_at DESC NULLS LAST, id DESC
           LIMIT $2`,
          [userId, limit]
        ).then((r) => { productRows = r.rows || [] })
      )
    }

    await Promise.all(tasks)

    const todayRow = billingRows[0] || null
    const prevRow = billingRows[1] || null
    const currRev = Number(todayRow?.total_revenue || 0)
    const prevRev = Number(prevRow?.total_revenue || 0)
    const currPending = Number(todayRow?.pending_count || 0)
    const prevPending = Number(prevRow?.pending_count || 0)
    const revenueChangePct = prevRev > 0 ? Math.round(((currRev - prevRev) / prevRev) * 1000) / 10 : null

    const priceIncreased = []
    const priceDecreased = []
    for (const p of productRows) {
      const base = Number.parseFloat(p.price || 0)
      const updated = Number.parseFloat(p.updated_price || 0)
      if (!Number.isFinite(base) || !Number.isFinite(updated) || updated === base) continue
      const diff = Math.round((updated - base) * 100) / 100
      const entry = {
        id: p.id,
        name: p.name,
        category: p.category,
        base_price: base,
        updated_price: updated,
        difference: diff,
        unit: p.unit,
        updated_at: p.updated_price_date || p.updated_at,
      }
      if (updated > base) priceIncreased.push(entry)
      else priceDecreased.push(entry)
    }

    return {
      rows: [
        {
          sales_revenue: canReadBilling ? {
            latest_day: todayRow?.day || null,
            latest_revenue: currRev,
            latest_bills: Number(todayRow?.total_bills || 0),
            previous_day: prevRow?.day || null,
            previous_revenue: prevRev,
            change_percent: revenueChangePct,
          } : null,
          pending_bills: canReadBilling ? {
            grouping: 'by_creation_date',
            latest_day: todayRow?.day || null,
            latest_day_pending: currPending,
            previous_day: prevRow?.day || null,
            previous_day_pending: prevPending,
            change: currPending - prevPending,
          } : null,
          price_changes: canReadProducts ? {
            total_changed: priceIncreased.length + priceDecreased.length,
            increased_count: priceIncreased.length,
            decreased_count: priceDecreased.length,
            increased_products: priceIncreased,
            decreased_products: priceDecreased,
          } : null,
        }
      ],
    }
  },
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
  recent_activity: ['dashboard', 'reports', 'billing', 'products'],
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

  const res = await handler(userId, searchPattern, status, limit, req)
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

function hasValue(val) {
  return val !== undefined && val !== null && val !== ''
}

function parseExplicitPackageQuantity(args) {
  const raw = args?.package_quantity
  if (!hasValue(raw)) return { provided: false }
  const parsed = Number.parseFloat(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { error: 'package_quantity must be a positive number.' }
  }
  return { provided: true, value: parsed }
}

function firstUomPreset(uom) {
  return String(uom?.presets || '')
    .split(',')
    .map((value) => Number.parseFloat(value.trim()))
    .find((value) => Number.isFinite(value) && value > 0) || null
}

const UOM_TOOL_COLUMNS = 'id, code, name, category, is_bulk, presets, status'

async function findWorkspaceUom(userId, unitInput) {
  const clean = String(unitInput || '').trim()
  if (!clean) return null
  await ensureUomsTable()
  const { rows } = await query(
    `SELECT ${UOM_TOOL_COLUMNS}
     FROM uoms
     WHERE user_id::text = $1
       AND (LOWER(TRIM(code)) = LOWER(TRIM($2)) OR LOWER(TRIM(name)) = LOWER(TRIM($2)))
     ORDER BY CASE WHEN LOWER(TRIM(code)) = LOWER(TRIM($2)) THEN 0 ELSE 1 END,
              CASE WHEN LOWER(COALESCE(status, '')) = 'inactive' THEN 1 ELSE 0 END,
              id ASC
     LIMIT 1`,
    [String(userId), clean]
  )
  return rows[0] || null
}

/**
 * Resolves the UOM record and package quantity for a stock add/update.
 * Bulk UOMs need a positive package quantity (or preset); direct units use 1 by default.
 */
async function resolveStockUnitAndPackage(userId, args, existing = null) {
  const providedUnit = hasValue(args?.unit) ? String(args.unit).trim() : ''
  const unitProvided = providedUnit !== ''
  const baseUnit = unitProvided ? providedUnit : (existing?.unit || 'pcs')
  const uom = await findWorkspaceUom(userId, baseUnit)

  if (unitProvided && !uom) {
    return { error: `UOM "${providedUnit}" was not found. Call list_uoms to see available units or create_uom to add it.` }
  }

  const unit = uom?.code ? String(uom.code).trim() : baseUnit
  const unitChanged = Boolean(existing) && String(existing.unit || '').toLowerCase().trim() !== unit.toLowerCase()
  if (uom && String(uom.status || '').toLowerCase() === 'inactive' && (!existing || unitChanged)) {
    return { error: `UOM "${uom.name || uom.code}" is Inactive. Choose an active UOM or set it Active first.` }
  }

  let unitName
  if (uom?.name) {
    unitName = String(uom.name).trim()
  } else if (existing && !unitProvided) {
    unitName = existing.unit_name || null
  } else {
    unitName = baseUnit
  }

  const explicitPkg = parseExplicitPackageQuantity(args || {})
  if (explicitPkg.error) return { error: explicitPkg.error }

  let packageQuantity
  if (explicitPkg.provided) {
    packageQuantity = explicitPkg.value
  } else if (existing && !unitChanged) {
    packageQuantity = resolvePackageQuantity(existing, 1)
  } else {
    const preset = firstUomPreset(uom)
    if (preset) packageQuantity = preset
    else if (uom?.is_bulk) {
      return { error: `package_quantity is required for bulk UOM "${uom.name || uom.code}".` }
    } else {
      packageQuantity = 1
    }
  }

  return { unit, unitName, packageQuantity }
}

function calculateStockTotalAmount(stockQty, packageQuantity, unitName, buyingPrice, priceCovers) {
  const stockFactor = isContainerUomName(unitName) ? packageQuantity : 1
  const rawTotal = priceCovers > 0
    ? stockQty * stockFactor * (buyingPrice / priceCovers)
    : stockQty * buyingPrice
  return Math.round(rawTotal * 100) / 100
}

function toStoredPackagePrice(rawPrice, priceCovers, packageQuantity) {
  const p = Number.parseFloat(rawPrice)
  if (!Number.isFinite(p)) return rawPrice
  const pc = Number.parseFloat(priceCovers || 0)
  const bw = Number.parseFloat(packageQuantity || 0)
  if (pc > 0 && bw > 0 && pc !== bw) {
    return Math.round(((p / pc) * bw) * 100) / 100
  }
  return p
}

function buildUpdatedStockFields(args, primary, stockUnit) {
  const finalName = args.name ? String(args.name).trim() : primary.name
  const rawHsnInput = args.official_hsn !== undefined ? args.official_hsn : args.hsn_code
  let finalHsn = primary.official_hsn
  if (rawHsnInput !== undefined) {
    finalHsn = rawHsnInput === null || String(rawHsnInput).trim() === '' ? null : String(rawHsnInput).trim()
  }
  const finalCategory = parseOptionalString(args.category, primary.category)

  const finalUnit = stockUnit.unit
  const finalUnitName = stockUnit.unitName
  const finalBagWeight = stockUnit.packageQuantity
  const finalPriceCovers = parseOptionalNumber(args.price_covers, primary.price_covers)
  const finalBuyingPrice = parseOptionalNumber(args.buying_price, primary.buying_price)

  let finalSellingPrice = primary.price
  if (args.selling_price !== undefined && args.selling_price !== null && args.selling_price !== '') {
    finalSellingPrice = toStoredPackagePrice(args.selling_price, finalPriceCovers, finalBagWeight)
  } else if (args.price !== undefined && args.price !== null && args.price !== '') {
    finalSellingPrice = toStoredPackagePrice(args.price, finalPriceCovers, finalBagWeight)
  }

  let finalUpdatedPrice = primary.updated_price
  if (args.updated_price !== undefined && args.updated_price !== null && args.updated_price !== '') {
    finalUpdatedPrice = toStoredPackagePrice(args.updated_price, finalPriceCovers, finalBagWeight)
  } else if (args.updated_price === null || args.updated_price === '') {
    finalUpdatedPrice = null
  }
  const finalStock = parseOptionalNumber(args.stock, Number.parseFloat(primary.stock) || 0)
  const finalBuyerName = parseOptionalString(args.buyer_name, primary.buyer_name)
  const finalBuyerPhone = parseOptionalString(args.buyer_phone, primary.buyer_phone)
  const finalBuyerCity = parseOptionalString(args.buyer_city, primary.buyer_city)
  const finalBuyerState = parseOptionalString(args.buyer_state, primary.buyer_state)
  const finalStatus = args.status || primary.status || 'active'
  const finalDesc = args.description !== undefined ? args.description : primary.description
  const finalNote = args.note !== undefined ? args.note : primary.note

  const priceCoversVal = Number.parseFloat(finalPriceCovers || 0)
  const buyingPriceVal = finalBuyingPrice !== null && finalBuyingPrice !== undefined ? Number.parseFloat(finalBuyingPrice) : 0
  const totalAmount = calculateStockTotalAmount(finalStock, finalBagWeight, finalUnitName, buyingPriceVal, priceCoversVal)
  const paidAmount = Number.parseFloat(primary.paid_amount || primary.amount_paid || 0)
  const balanceDue = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100)

  return {
    finalName, finalHsn, finalCategory, finalSellingPrice, finalBuyingPrice,
    finalPriceCovers, finalUpdatedPrice, finalStock, finalUnit, finalUnitName, finalBagWeight,
    finalBuyerName, finalBuyerPhone, finalBuyerCity, finalBuyerState,
    finalStatus, finalDesc, finalNote, totalAmount, balanceDue
  }
}

async function findExistingImportStock(userId, { id, name }) {
  const searchId = id ? Number.parseInt(id, 10) : null
  const searchName = name ? String(name).trim() : null

  if (searchId) {
    const res = await query('SELECT * FROM import_stock WHERE id = $1 AND user_id = $2', [searchId, userId])
    if (res.rows.length) return res.rows
  }

  if (searchName) {
    const res = await query(
      `SELECT * FROM import_stock 
       WHERE user_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2))
       ORDER BY (CASE WHEN status = 'added' THEN 1 WHEN status = 'active' THEN 2 ELSE 3 END), id DESC`,
      [userId, searchName]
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
  const rawHsnInput = args?.official_hsn !== undefined ? args.official_hsn : args?.hsn_code
  const hsnCheck = parseAndValidateHsn(rawHsnInput)
  if (hsnCheck.error) return { error: hsnCheck.error }

  const existingRows = await findExistingImportStock(userId, args || {})
  if (!existingRows.length) {
    return await handleAddImportStock(args, userId, reqUser)
  }

  const primary = existingRows[0]
  if (existingRows.length > 1) {
    const duplicateIds = existingRows.slice(1).map(r => r.id)
    await query('DELETE FROM import_stock WHERE id = ANY($1) AND user_id = $2', [duplicateIds, userId]).catch(() => { })
  }

  const stockUnit = await resolveStockUnitAndPackage(userId, args || {}, primary)
  if (stockUnit.error) return { error: stockUnit.error }

  const f = buildUpdatedStockFields(args || {}, primary, stockUnit)
  const { rows } = await query(
    `UPDATE import_stock 
     SET name = $1, official_hsn = $2, category = $3, price = $4, buying_price = $5,
         price_covers = $6, updated_price = $7, stock = $8, unit = $9, unit_name = $10, package_quantity = $11,
         buyer_name = $12, buyer_phone = $13, buyer_city = $14, buyer_state = $15,
         status = $16, description = $17, note = $18, total_amount = $19, balance_due = $20,
         updated_at = NOW()
     WHERE id = $21 AND user_id = $22
     RETURNING *`,
    [
      f.finalName, f.finalHsn, f.finalCategory, f.finalSellingPrice, f.finalBuyingPrice,
      f.finalPriceCovers, f.finalUpdatedPrice, f.finalStock, f.finalUnit, f.finalUnitName, f.finalBagWeight,
      f.finalBuyerName, f.finalBuyerPhone, f.finalBuyerCity, f.finalBuyerState,
      f.finalStatus, f.finalDesc, f.finalNote, f.totalAmount, f.balanceDue,
      primary.id, userId
    ]
  )

  await query(
    `UPDATE products 
     SET name = $1, official_hsn = $2, category = $3, price = $4, stock = $5, unit = $6, unit_name = $7, package_quantity = $8, updated_at = NOW()
     WHERE user_id = $9 AND LOWER(TRIM(name)) = LOWER(TRIM($10))`,
    [f.finalName, f.finalHsn, f.finalCategory, f.finalSellingPrice, f.finalStock, f.finalUnit, f.finalUnitName, f.finalBagWeight, userId, f.finalName]
  ).catch(() => { })

  clearProductHsnCache(userId)
  await invalidateStockAndProductCaches(userId)

  return {
    success: true,
    action: 'updated',
    product: withPackageQuantity(rows[0]),
    message: `Updated product "${rows[0].name}" successfully: Buying Price=₹${f.finalBuyingPrice ?? 0}, Selling Price=₹${f.finalSellingPrice ?? 0}, Category=${f.finalCategory || 'None'}, Stock=${f.finalStock} ${f.finalUnit}, Unit=${f.finalUnitName || f.finalUnit}, Package Quantity=${f.finalBagWeight}, Status=${f.finalStatus}.`
  }
}

function buildReviewImportNote({
  buyer_name, buyer_phone, buyer_city, buyer_state,
  name, category, package_quantity, unit, unit_name, buying_price, price_covers, updated_price, stock
}) {
  const bw = Number.parseFloat(package_quantity) || 1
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
  const totalUnitName = unit_name || unit
  const stockFactor = isContainerUomName(unit_name) ? bw : 1
  return `=== REVIEW IMPORT STOCK SUMMARY ===

SUPPLIER / BUYER DETAILS:
Name: ${buyer_name || 'Not provided'}
Phone: ${buyer_phone || 'Not provided'}
Location: ${locationText}

PRODUCT SPECIFICATIONS:
Product Name: ${name}
Category: ${category || 'General'}
Package Quantity: ${bw} ${unit} per pack

PRICING & UNIT RATE ANALYSIS:
Buying Price (Supplier): ₹${buyP > 0 ? buyP.toFixed(2) : '—'} (₹${buyRate} / ${unit} cost)
Updated Market Price: ${updated_price ? `₹${Number.parseFloat(updated_price).toFixed(2)}` : '—'}

TOTAL INVENTORY STOCK:
Total Quantity: ${stock} ${totalUnitName}
Package Quantity: ${bw} ${unit} / pack
Total Volume / Quantity: ${(Number.parseFloat(stock || 0) * stockFactor).toLocaleString('en-IN')} ${totalUnitName}`
}

/**
 * Stages a new product in import_stock or updates a matching existing entry.
 */
export async function handleAddImportStock(args, userId, reqUser) {
  const {
    name, sku, hsn_code, category, price, selling_price, buying_price, price_covers,
    updated_price, stock, status,
    buyer_name, buyer_phone, buyer_city, buyer_state, description, note
  } = args || {}

  if (!name) {
    return { error: 'Product name is required' }
  }

  if (buyer_phone && !/^[0-9+\-\s()]{7,15}$/.test(String(buyer_phone).trim())) {
    return { error: 'Enter a valid supplier phone number (7-15 digits)' }
  }

  const rawHsnInput = args?.official_hsn !== undefined ? args.official_hsn : hsn_code
  const hsnCheck = parseAndValidateHsn(rawHsnInput)
  if (hsnCheck.error) return { error: hsnCheck.error }

  const existingCheck = await query(
    `SELECT id FROM import_stock 
     WHERE user_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2))
     ORDER BY (CASE WHEN status = 'added' THEN 1 WHEN status = 'active' THEN 2 ELSE 3 END), id DESC
     LIMIT 1`,
    [userId, name.trim()]
  )

  if (existingCheck.rows.length > 0) {
    return await handleUpdateImportStock({ ...args, id: existingCheck.rows[0].id }, userId, reqUser)
  }

  const stockUnit = await resolveStockUnitAndPackage(userId, args || {}, null)
  if (stockUnit.error) return { error: stockUnit.error }
  const { unit: unitVal, unitName: unitNameVal, packageQuantity: bagWeightVal } = stockUnit

  const rawSellingPriceVal = parseOptionalNumber(selling_price, parseOptionalNumber(price, null))
  const buyingPriceVal = parseOptionalNumber(buying_price, null)
  const priceCoversVal = parseOptionalNumber(price_covers, null)
  const rawUpdatedPriceVal = parseOptionalNumber(updated_price, null)
  if (!Number.isFinite(rawSellingPriceVal) || rawSellingPriceVal <= 0) {
    return { error: 'A positive selling_price (or fallback price) is required to add new import stock.' }
  }
  const sellingPriceVal = toStoredPackagePrice(rawSellingPriceVal, priceCoversVal, bagWeightVal)
  const updatedPriceVal = rawUpdatedPriceVal !== null
    ? toStoredPackagePrice(rawUpdatedPriceVal, priceCoversVal, bagWeightVal)
    : null

  const stockQty = Number.parseFloat(stock) || 0
  const statusVal = status || 'pending'
  const totalAmount = buyingPriceVal !== null
    ? calculateStockTotalAmount(stockQty, bagWeightVal, unitNameVal, buyingPriceVal, priceCoversVal || 0)
    : 0
  const reviewNote = note || buildReviewImportNote({
    buyer_name, buyer_phone, buyer_city, buyer_state,
    name: name.trim(), sku, category, package_quantity: bagWeightVal,
    unit: unitVal, unit_name: unitNameVal, buying_price: buyingPriceVal, price_covers: priceCoversVal,
    updated_price: updatedPriceVal, stock: stockQty
  })

  const creatorName = (reqUser?.firstName || reqUser?.first_name)
    ? `${reqUser.firstName || reqUser.first_name} ${reqUser?.lastName || reqUser?.last_name || ''}`.trim()
    : (reqUser?.shopName || reqUser?.email?.split('@')[0] || 'Admin')
  const creatorEmail = reqUser?.email || ''
  const creatorRole = reqUser?.role?.toLowerCase() === 'member' ? 'Member' : 'Admin'

  const { rows } = await query(
    `INSERT INTO import_stock (
      name, official_hsn, category, price, buying_price, price_covers, updated_price,
      stock, status, unit, unit_name, description, package_quantity,
      buyer_name, buyer_phone, buyer_city, buyer_state, note,
      total_amount, balance_due, amount_paid, paid_amount,
      created_by_name, created_by_email, created_by_role, user_id, created_at, updated_at
    )
     VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18,
      $19, $20, 0, 0,
      $21, $22, $23, $24, NOW(), NOW()
    ) RETURNING *`,
    [
      name.trim(),
      hsnCheck.value,
      category ? category.trim() : null,
      sellingPriceVal,
      buyingPriceVal,
      priceCoversVal,
      updatedPriceVal,
      stockQty,
      statusVal,
      unitVal,
      unitNameVal,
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
  const { id, name } = args || {}
  const parsedId = id || null
  const trimmedName = name ? String(name).trim() : null

  if (!parsedId && !trimmedName) {
    return { error: 'id or name is required to delete' }
  }

  const { rows } = await query(
    `DELETE FROM import_stock
     WHERE user_id = $1
       AND (
         ($2::integer IS NOT NULL AND id = $2)
         OR ($3::text IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM($3)))
       )
     RETURNING id, name`,
    [userId, parsedId, trimmedName]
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
      `SELECT id, name, email, phone, company, company_name FROM people
       WHERE user_id::text = $1::text
         AND LOWER(email) = LOWER($2)
       ORDER BY id DESC LIMIT 1`,
      [userId, String(customerEmail).trim()]
    ).catch(() => ({ rows: [] }))
    if (byEmail.rows[0]) return byEmail.rows[0]
  }
  if (customerName) {
    const cleanName = String(customerName).trim()
    const byName = await query(
      `SELECT id, name, email, phone, company, company_name FROM people
       WHERE user_id::text = $1::text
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
       WHERE id = $1 AND user_id::text = $2::text
       LIMIT 1`,
      [quoteId, userId]
    )
    if (res.rows[0]) return res.rows[0]
  }
  if (quoteNumber) {
    const res = await query(
      `SELECT * FROM quotes
       WHERE LOWER(quote_number) = LOWER($1)
         AND user_id::text = $2::text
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

function resolveCatalogProduct(catalogMap, item, name) {
  if (!catalogMap) return null
  const byId = catalogMap.byId || catalogMap
  const byName = catalogMap.byName || catalogMap
  if (item.product_id && byId[String(item.product_id)]) return byId[String(item.product_id)]
  if (!name) return null
  const clean = String(name).toLowerCase().trim()
  const norm = clean.replaceAll('-', ' ').replaceAll('_', ' ')
  return byName[clean] || byName[norm] || null
}

function buildBillItemsPayload(rawItems, catalogMap) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: 'At least one item with name and quantity is required.' }
  }
  const items = []
  for (let index = 0; index < rawItems.length; index++) {
    const raw = rawItems[index] || {}
    const rawName = String(raw.name || raw.product_name || raw.productName || '').trim()
    const matched = resolveCatalogProduct(catalogMap, raw, rawName)
    const name = rawName || matched?.name || ''
    if (!name) return { error: `Item #${index + 1} is missing a product name.` }

    const qty = Number(raw.quantity ?? raw.qty ?? 1)
    if (!Number.isFinite(qty) || qty <= 0) {
      return { error: `Quantity for "${name}" must be greater than zero.` }
    }

    const explicitPrice = raw.unit_price ?? raw.price ?? raw.rate
    let price = explicitPrice !== undefined && explicitPrice !== null && explicitPrice !== ''
      ? Number(explicitPrice)
      : Number(matched?.updated_price ?? matched?.price)
    if (!Number.isFinite(price) || price < 0) {
      return { error: `Unit price is required for "${name}" because it was not found in your product catalog.` }
    }
    price = Number(price.toFixed(2))

    const gross = qty * price
    const discountPercent = Number(raw.discount_percent ?? raw.discountPercent ?? 0)
    let discountAmount = Number(raw.discount_amount ?? raw.discountAmount ?? raw.discount ?? 0)
    if (Number.isFinite(discountPercent) && discountPercent > 0 && raw.discount_amount === undefined && raw.discountAmount === undefined) {
      discountAmount = Number(((gross * Math.min(100, discountPercent)) / 100).toFixed(2))
    }
    discountAmount = Number.isFinite(discountAmount) ? Math.max(0, Number(discountAmount.toFixed(2))) : 0

    const hsn = String(raw.hsn_code || raw.hsn || matched?.hsn || '').trim()
    const unit = String(raw.unit || matched?.unit || 'Unit').trim() || 'Unit'
    items.push({
      product_id: matched?.id || raw.product_id || null,
      name,
      product_name: name,
      productName: name,
      hsn_code: hsn,
      hsn,
      qty,
      quantity: qty,
      price,
      rate: price,
      discount: discountAmount,
      unit,
      unit_name: raw.unit_name || matched?.unit_name || ''
    })
  }
  return { items }
}

async function resolveBillCustomer(userId, args) {
  if (args?.customer_id) {
    const { rows } = await query(
      `SELECT id, name, email, phone, COALESCE(NULLIF(company_name, ''), company) AS company
       FROM people WHERE id = $1 AND user_id::text = $2::text LIMIT 1`,
      [args.customer_id, userId]
    )
    if (!rows.length) return { error: `Customer #${args.customer_id} was not found.` }
    return { person: rows[0], created: false }
  }
  const matched = await findMatchingCustomer(userId, args?.customer_name, args?.customer_email)
  if (matched) return { person: matched, created: false }
  const rawName = String(args?.customer_name || '').trim()
  if (!rawName) return { person: null, created: false }
  const created = await handleCreatePerson({
    name: rawName,
    email: args?.customer_email || '',
    phone: args?.customer_phone || '',
    company: args?.customer_company || args?.shop_name || '',
    persona: 'Customer'
  }, userId)
  if (created.error) return { error: created.error }
  return { person: created.person, created: true }
}

/**
 * Creates a real bill/invoice with items, stock deduction, and optional template fields.
 */
export async function handleCreateBill(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'Forbidden: Missing billing.edit permission' }
  }
  const catalogMap = await getProductHsnMap(userId).catch(() => ({}))
  const built = buildBillItemsPayload(args?.items, catalogMap)
  if (built.error) return { error: built.error }

  const customerResult = await resolveBillCustomer(userId, args || {})
  if (customerResult.error) return { error: customerResult.error }

  const status = String(args?.status || 'unpaid').toLowerCase() === 'paid' ? 'paid' : 'unpaid'
  const templateFields = parseTemplateFields(args?.template_fields)
  const payload = {
    customer_id: customerResult.person?.id || null,
    bill_number: args?.bill_number,
    items: built.items,
    discount: args?.discount,
    tax_rate: args?.tax_rate,
    tax_amount: args?.tax_amount,
    due_date: status === 'paid' ? null : (args?.due_date || null),
    notes: args?.notes || '',
    status,
    template_fields: templateFields
  }

  const bill = await createBillWithItems({
    userId,
    user: req?.user || req,
    memberRole: req?.memberRole,
    payload
  })

  const customerName = customerResult.person?.name || args?.customer_name || 'Walk-in Customer'
  return {
    success: true,
    action: 'created',
    bill: {
      id: bill.id,
      bill_number: bill.bill_number,
      customer_name: customerName,
      customer_created: customerResult.created,
      items: built.items,
      discount: bill.discount,
      tax_rate: bill.tax_rate,
      tax_amount: bill.tax_amount,
      amount: bill.amount,
      status: bill.status,
      due_date: bill.due_date,
      notes: bill.notes,
      template_fields: parseTemplateFields(bill.template_fields)
    }
  }
}

async function findBillForTool(userId, { bill_id, bill_number }) {
  if (bill_id) {
    const { rows } = await query(
      `SELECT id, bill_number, amount, status, due_date, paid_at, template_fields
       FROM bills WHERE id = $1 AND user_id::text = $2::text LIMIT 1`,
      [bill_id, userId]
    )
    if (rows[0]) return rows[0]
  }
  if (bill_number) {
    const { rows } = await query(
      `SELECT id, bill_number, amount, status, due_date, paid_at, template_fields
       FROM bills WHERE LOWER(bill_number) = LOWER($1)
         AND user_id::text = $2::text
       ORDER BY id DESC LIMIT 1`,
      [String(bill_number).trim(), userId]
    )
    if (rows[0]) return rows[0]
  }
  return null
}

/**
 * Saves custom template field values (vehicle number, bank details, etc.) for one bill.
 */
export async function handleUpdateBillTemplateFields(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'Forbidden: Missing billing.edit permission' }
  }
  if (!args?.bill_id && !args?.bill_number) {
    return { error: 'bill_id or bill_number is required.' }
  }

  const bill = await findBillForTool(userId, args)
  if (!bill) return { error: `Bill not found for ${args.bill_number || args.bill_id}.` }

  const incoming = parseTemplateFields(args?.fields)
  if (!Object.keys(incoming).length) {
    return { error: 'At least one field value is required in fields.' }
  }

  const activeTemplate = await findBillTemplate(userId)
  const placeholderMap = new Map()
  if (activeTemplate?.html) {
    for (const key of extractCustomTemplateFields(activeTemplate.html)) {
      placeholderMap.set(key.toLowerCase(), key)
    }
  }

  const normalizedIncoming = {}
  for (const [key, value] of Object.entries(incoming)) {
    normalizedIncoming[placeholderMap.get(key.toLowerCase()) || key] = value
  }

  const existing = parseTemplateFields(bill.template_fields)
  const merged = args.replace === true ? normalizedIncoming : { ...existing, ...normalizedIncoming }
  await query(
    `UPDATE bills SET template_fields = $1::jsonb, updated_at = NOW()
     WHERE id = $2 AND user_id::text = $3::text`,
    [JSON.stringify(merged), bill.id, userId]
  )
  await clearBillingCache(userId)

  return {
    success: true,
    action: 'updated',
    bill_id: bill.id,
    bill_number: bill.bill_number,
    template_name: activeTemplate?.name || null,
    updated_fields: normalizedIncoming,
    template_fields: merged
  }
}

/**
 * Marks an existing bill as paid.
 */
export async function handleMarkBillPaid(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'Forbidden: Missing billing.edit permission' }
  }
  if (!args?.bill_id && !args?.bill_number) {
    return { error: 'bill_id or bill_number is required.' }
  }
  const bill = await findBillForTool(userId, args)
  if (!bill) return { error: `Bill not found for ${args.bill_number || args.bill_id}.` }
  const { rows } = await query(
    `UPDATE bills SET status = 'paid', updated_at = NOW()
     WHERE id = $1 AND user_id::text = $2::text
     RETURNING id, bill_number, amount, status, due_date, paid_at`,
    [bill.id, userId]
  )
  await clearBillingCache(userId)
  return { success: true, action: 'paid', bill: rows[0] }
}

/**
 * Cancels an existing bill and atomically restores its deducted product stock.
 */
export async function handleCancelBill(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'Forbidden: Missing billing.edit permission' }
  }
  if (!args?.bill_id && !args?.bill_number) {
    return { error: 'bill_id or bill_number is required.' }
  }
  const bill = await findBillForTool(userId, args)
  if (!bill) return { error: `Bill not found for ${args.bill_number || args.bill_id}.` }
  try {
    const result = await cancelBillById({ billId: bill.id, userId })
    if (result.notFound) {
      return { error: `Bill not found for ${args.bill_number || args.bill_id}.` }
    }
    return {
      success: true,
      action: result.alreadyCancelled ? 'already_cancelled' : 'cancelled',
      message: result.message,
      bill: result.bill,
    }
  } catch (err) {
    if (err?.statusCode === 409) {
      return {
        error: err.message,
        reconciliation_required: true,
        unresolved_products: err.unresolvedProducts || [],
      }
    }
    return { error: err?.message || 'Failed to cancel bill' }
  }
}

const BILL_TEMPLATE_COLUMNS = 'id, name, html, is_default, created_at, updated_at'

async function findBillTemplate(userId, templateId = null) {
  const params = [userId]
  let sql = `SELECT ${BILL_TEMPLATE_COLUMNS} FROM bill_templates WHERE user_id = $1`
  if (templateId) {
    params.push(templateId)
    sql += ` AND id = $${params.length}`
  } else {
    sql += ' AND is_default = true'
  }
  sql += ' LIMIT 1'
  const res = await query(sql, params).catch(() => ({ rows: [] }))
  return res.rows[0] || null
}

function formatTemplateSummary(template, includeHtml = false) {
  const fields = extractTemplateFields(template.html || '')
  return {
    id: template.id,
    name: template.name,
    is_default: Boolean(template.is_default),
    fields,
    custom_fields: filterCustomTemplateFields(fields),
    created_at: template.created_at,
    updated_at: template.updated_at,
    ...(includeHtml ? { html: template.html } : {})
  }
}

/**
 * Lists bill templates with their placeholder fields.
 */
export async function handleListBillTemplates(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'read')) {
    return { error: 'Forbidden: Missing billing.read permission' }
  }
  const { rows } = await query(
    `SELECT ${BILL_TEMPLATE_COLUMNS}
     FROM bill_templates WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  ).catch(() => ({ rows: [] }))
  const includeHtml = args?.include_html === true
  return {
    success: true,
    count: rows.length,
    templates: rows.map((t) => formatTemplateSummary(t, includeHtml))
  }
}

/**
 * Returns one bill template (by ID or the active default) with its placeholder fields.
 */
export async function handleGetBillTemplate(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'read')) {
    return { error: 'Forbidden: Missing billing.read permission' }
  }
  const row = await findBillTemplate(userId, args?.template_id || null)
  if (!row) {
    return { error: args?.template_id ? 'Bill template not found.' : 'No default bill template is set.' }
  }
  return {
    success: true,
    template: formatTemplateSummary(row, args?.include_html === true)
  }
}

function getIndianDateString() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
}

/**
 * Records a supplier payment for an import stock batch and recalculates balances.
 */
export async function handleAddImportStockPayment(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'import_stock', 'edit')) {
    return { error: 'Forbidden: Missing import_stock.edit permission' }
  }
  const amount = Number.parseFloat(args?.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'A valid payment amount greater than zero is required.' }
  }
  if (!args?.id && !args?.name && !args?.sku) {
    return { error: 'Import stock id, name, or sku is required.' }
  }
  const existingRows = await findExistingImportStock(userId, args)
  if (!existingRows.length) {
    return { error: `Import stock item not found for ${args.id || args.sku || args.name}.` }
  }
  const item = existingRows[0]
  const paymentMode = String(args.payment_mode || 'Cash').trim() || 'Cash'
  const paymentDate = args.payment_date || getIndianDateString()
  const paymentNote = args.note || null

  const { rows: inserted } = await query(
    `INSERT INTO import_stock_payments (import_stock_id, user_id, amount, payment_mode, payment_date, note, notes, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6, NOW()) RETURNING *`,
    [item.id, userId, amount, paymentMode, paymentDate, paymentNote]
  )

  const paidRes = await query(
    `SELECT COALESCE(SUM(amount), 0) AS total_paid FROM import_stock_payments
     WHERE import_stock_id = $1 AND user_id = $2`,
    [item.id, userId]
  )
  const totalPaid = Math.round((Number.parseFloat(paidRes.rows[0]?.total_paid) || 0) * 100) / 100

  const stockQty = Number.parseFloat(item.stock || 0)
  const buyingPrice = Number.parseFloat(item.buying_price || 0)
  const priceCovers = Number.parseFloat(item.price_covers || 0)
  const totalAmount = calculateStockTotalAmount(stockQty, resolvePackageQuantity(item, 1), item.unit_name, buyingPrice, priceCovers)
  const balanceDue = Math.max(0, Math.round((totalAmount - totalPaid) * 100) / 100)

  await query(
    `UPDATE import_stock
     SET total_amount = $1, amount_paid = $2, paid_amount = $2, balance_due = $3,
         payment_mode = $4, updated_at = NOW()
     WHERE id = $5 AND user_id = $6`,
    [totalAmount, totalPaid, balanceDue, paymentMode, item.id, userId]
  )
  clearMemoryCachePrefix(`import_stock_note:${userId}`)
  await deleteCached(redis, `import_stock_note:${userId}:${item.id}`).catch(() => { })
  await invalidateStockAndProductCaches(userId)

  return {
    success: true,
    action: 'payment_added',
    import_stock_id: item.id,
    product_name: item.name,
    supplier_name: item.buyer_name || null,
    payment: inserted[0],
    total_amount: totalAmount,
    total_paid: totalPaid,
    balance_due: balanceDue,
    payment_mode: paymentMode
  }
}

/**
 * Lists Units of Measure (UOMs) configured for the workspace.
 */
export async function handleListUoms(userId) {
  await ensureUomsTable()
  const { rows } = await query(
    `SELECT ${UOM_TOOL_COLUMNS}
     FROM uoms
     WHERE user_id::text = $1
     ORDER BY id ASC`,
    [String(userId)]
  )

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
    return { error: 'Both UOM code and display name are required.' }
  }

  await ensureUomsTable()
  const existing = await query(
    `SELECT ${UOM_TOOL_COLUMNS}
     FROM uoms
     WHERE user_id::text = $1 AND LOWER(code) = LOWER($2)
     LIMIT 1`,
    [String(userId), code]
  )

  if (existing.rows[0]) {
    return { success: true, action: 'existing', uom: existing.rows[0] }
  }

  const { rows } = await query(
    `INSERT INTO uoms (user_id, code, name, category, is_bulk, presets, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
     RETURNING ${UOM_TOOL_COLUMNS}`,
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

export async function handleGetGstSummary(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'read') && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'You do not have permission to view billing / GST data.' }
  }
  const range = parseDateRange(args?.period, args?.from, args?.to)
  if (!range) return { error: 'Invalid period or date range. Use YYYY-MM or YYYY-MM-DD.' }
  const workspaceId = req?.workspaceId || userId
  return await buildGstReportData(workspaceId, range)
}

export async function handleGetGstr1Json(args, userId, req) {
  if (req && !hasWorkspacePermission(req, 'billing', 'read') && !hasWorkspacePermission(req, 'billing', 'edit')) {
    return { error: 'You do not have permission to view billing / GST data.' }
  }
  const range = parseDateRange(args?.period, args?.from, args?.to)
  if (!range) return { error: 'Invalid period or date range. Use YYYY-MM or YYYY-MM-DD.' }
  if (range.fromDate.slice(0, 7) !== range.toDate.slice(0, 7)) {
    return { error: 'GSTR-1 JSON export requires a single filing month. Select From and To dates within the same month.' }
  }
  const workspaceId = req?.workspaceId || userId
  const report = await buildGstReportData(workspaceId, range)
  const includeNonGst = args?.includeNonGst !== false
  return {
    fileName: includeNonGst ? `GSTR1_${report.fp}.json` : `GSTR1_${report.fp}_taxable.json`,
    json: buildGstr1OfflineJson(report, { includeNonGst }),
  }
}

export async function handleSearchHsnSac(args) {
  const q = String(args?.query || '').trim()
  if (!q) return { error: 'query is required (HSN/SAC digits or product/service description).' }
  const isNumericQuery = /^\d+$/.test(q)
  const searchBy = args?.searchBy || (isNumericQuery ? 'byCode' : 'byDesc')
  const category = args?.category === 'goods' || args?.category === 'services' ? args.category : 'all'
  const limit = Math.min(Math.max(Number.parseInt(args?.limit, 10) || 15, 1), 30)

  const existsRes = await query(`SELECT to_regclass('public.hsn_sac_master') IS NOT NULL AS exists`)
  if (!existsRes.rows[0]?.exists) {
    return { matches: [], message: 'Official HSN/SAC directory is not loaded yet. Upload HSN_SAC.xlsx from gst.gov.in first.' }
  }

  const conditions = []
  const params = []
  if (category !== 'all') {
    params.push(category)
    conditions.push(`category = $${params.length}`)
  }
  if (searchBy === 'byCode') {
    const codeQuery = q.replace(/\D/g, '')
    if (!codeQuery) return { matches: [], message: 'Provide numeric digits when searching byCode.' }
    params.push(`${codeQuery}%`)
    conditions.push(`code LIKE $${params.length}`)
  } else {
    params.push(`%${q}%`)
    conditions.push(`description ILIKE $${params.length}`)
  }
  params.push(limit)
  const orderBy = searchBy === 'byCode' ? 'LENGTH(code) ASC, code ASC' : 'LENGTH(code) DESC, code ASC'
  const { rows } = await query(
    `SELECT code, LEFT(code, 2) AS chapter, description, category
     FROM hsn_sac_master
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBy}
     LIMIT $${params.length}`,
    params
  )
  return {
    query: q,
    searchBy,
    category,
    count: rows.length,
    matches: rows,
    note: 'Source: uploaded official GST portal HSN_SAC.xlsx. Verify exact rate/applicability on gst.gov.in before filing.',
  }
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
  create_bill: (args, userId, req) => handleCreateBill(args, userId, req),
  update_bill_template_fields: (args, userId, req) => handleUpdateBillTemplateFields(args, userId, req),
  mark_bill_paid: (args, userId, req) => handleMarkBillPaid(args, userId, req),
  cancel_bill: (args, userId, req) => handleCancelBill(args, userId, req),
  list_bill_templates: (args, userId, req) => handleListBillTemplates(args, userId, req),
  get_bill_template: (args, userId, req) => handleGetBillTemplate(args, userId, req),
  add_import_stock_payment: (args, userId, req) => handleAddImportStockPayment(args, userId, req),
  get_gst_summary: (args, userId, req) => handleGetGstSummary(args, userId, req),
  get_gstr1_json: (args, userId, req) => handleGetGstr1Json(args, userId, req),
  search_hsn_sac: (args) => handleSearchHsnSac(args),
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
