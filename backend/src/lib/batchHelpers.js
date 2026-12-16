import { query as defaultQuery } from './db.js'
import { resolvePackageQuantity, resolveContainerUnitLabel, isContainerUomName } from './packageQuantity.js'

const CONTAINER_KEYWORDS = [
  'bag', 'bags', 'drum', 'drums', 'can', 'cans',
  'roll', 'rolls', 'box', 'boxes', 'carton', 'cartons',
  'dozen', 'doz', 'pack', 'packs', 'bundle', 'bundles'
]

let ensureStockHistoryColPromise = null

async function ensureStockHistoryColumn(dbQuery) {
  if (!ensureStockHistoryColPromise) {
    ensureStockHistoryColPromise = dbQuery(
      `ALTER TABLE product_stock_history ADD COLUMN IF NOT EXISTS loose_kg_after NUMERIC(10, 2)`
    ).catch(() => {
      ensureStockHistoryColPromise = null
    })
  }
  await ensureStockHistoryColPromise
}

function isBaseUnitItem(itemUnitStr, prodUnitStr) {
  if (itemUnitStr) return !CONTAINER_KEYWORDS.some(c => itemUnitStr.includes(c))
  if (prodUnitStr) return !CONTAINER_KEYWORDS.some(c => prodUnitStr.includes(c))
  return true
}

function calculateStockDeduction(currentStock, currentLoose, bw, qty, isBaseUnit) {
  const totalBaseBefore = (bw > 1) ? ((currentStock * bw) + currentLoose) : currentStock
  const qtyDeductedBase = (isBaseUnit || bw <= 1) ? qty : (qty * bw)
  const totalBaseAfter = Math.max(0, totalBaseBefore - qtyDeductedBase)

  if (bw > 1) {
    return {
      newStock: Math.floor(totalBaseAfter / bw),
      newLooseKg: +(totalBaseAfter % bw).toFixed(2)
    }
  }
  return { newStock: totalBaseAfter, newLooseKg: 0 }
}

function buildDeductionNote({ isBaseUnit, bw, qty, rawUnit, prodUnit, actionLabel }) {
  if (isBaseUnit || bw <= 1) {
    return `Deducted ${qty} ${rawUnit} for ${actionLabel}`
  }
  const uomLower = (prodUnit || '').toLowerCase()
  const containerLabel = resolveContainerUnitLabel(prodUnit, 1)

  let baseShort = 'kg'
  if (uomLower.includes('liter') || uomLower.includes('ltr')) baseShort = 'ltr'
  else if (uomLower.includes('meter') || uomLower.includes('mtr')) baseShort = 'mtr'
  else if (uomLower === 'ft' || uomLower.includes('feet')) baseShort = 'ft'
  else if (uomLower.includes('box') || uomLower.includes('pc')) baseShort = 'pc'

  const totalBase = +(qty * bw).toFixed(2)
  return `Deducted ${qty} ${containerLabel} (${bw}${baseShort}) (${totalBase} ${baseShort}) for ${actionLabel}`
}

function matchProductForItem(item, products) {
  const prodId = item.product_id || item.id || item.productId
  const itemName = (item.name || item.product_name || item.productName || '').trim().toLowerCase()
  const itemCode = (item.hsn_code || item.hsn || item.sku || '').trim()

  if (prodId) {
    const idStr = String(prodId)
    const byId = products.find(p => String(p.id) === idStr)
    if (byId) return byId
  }
  if (itemName) {
    const byName = products.find(p => (p.name || '').trim().toLowerCase() === itemName)
    if (byName) return byName
  }
  if (itemCode) {
    const byCode = products.find(p => p.hsn_code === itemCode || p.sku === itemCode)
    if (byCode) return byCode
  }
  return null
}

/**
 * Batch-fetch matched products, compute stock deductions in memory,
 * and apply 1 batch UPDATE + 1 batch INSERT into product_stock_history.
 */
export async function deductStockForItemsBatch({
  items,
  userId,
  source = 'Bill',
  sourceRef = null,
  actionLabel = 'bill creation',
  dbQuery = defaultQuery
}) {
  const validItems = (Array.isArray(items) ? items : []).filter(item => {
    if (!item) return false
    const qty = Number.parseFloat(item.qty || item.quantity || 0)
    return qty > 0
  })
  if (validItems.length === 0) return

  const ids = []
  const namesLower = []
  const codes = []
  for (const item of validItems) {
    const prodId = item.product_id || item.id || item.productId
    const itemName = (item.name || item.product_name || item.productName || '').trim().toLowerCase()
    const itemCode = (item.hsn_code || item.hsn || item.sku || '').trim()
    if (prodId) ids.push(String(prodId))
    if (itemName) namesLower.push(itemName)
    if (itemCode) codes.push(itemCode)
  }

  if (ids.length === 0 && namesLower.length === 0 && codes.length === 0) return

  const effectiveUser = userId || 'default-user'
  const prodRes = await dbQuery(
    `SELECT id, name, sku, hsn_code, stock, loose_kg, COALESCE(package_quantity, 1) AS package_quantity, unit, unit_name
     FROM products
     WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
       AND (
         (cardinality($2::text[]) > 0 AND id::text = ANY($2::text[]))
         OR (cardinality($3::text[]) > 0 AND LOWER(TRIM(name)) = ANY($3::text[]))
         OR (cardinality($4::text[]) > 0 AND (hsn_code = ANY($4::text[]) OR sku = ANY($4::text[])))
       )
     FOR UPDATE`,
    [effectiveUser, [...new Set(ids)], [...new Set(namesLower)], [...new Set(codes)]]
  )

  const products = prodRes?.rows || []
  if (products.length === 0) return

  const updatedProductMap = new Map()
  const historyRows = []

  for (const item of validItems) {
    const prod = matchProductForItem(item, products)
    if (!prod) continue

    const qty = Number.parseFloat(item.qty || item.quantity || 0)
    const bw = resolvePackageQuantity(prod, 1)
    const effectiveStockBw = isContainerUomName(prod.unit_name) ? bw : 1
    const itemUnitStr = String(item.unit || item.unitLabel || '').trim().toLowerCase()
    const prodUnitStr = String(prod.unit || 'pcs').trim().toLowerCase()
    const isBaseUnit = isBaseUnitItem(itemUnitStr, prodUnitStr)
    const rawUnit = item.unit || item.unitLabel || (isBaseUnit ? 'kgs' : prod.unit) || 'pcs'

    const currentStock = Number.parseFloat(prod.stock || 0)
    const currentLoose = Number.parseFloat(prod.loose_kg || 0)
    const { newStock, newLooseKg } = calculateStockDeduction(currentStock, currentLoose, effectiveStockBw, qty, isBaseUnit)

    // Mutate in-memory product so repeated items in the same bill/quote accumulate properly
    prod.stock = newStock
    prod.loose_kg = newLooseKg
    updatedProductMap.set(prod.id, { id: prod.id, stock: newStock, loose_kg: newLooseKg })

    historyRows.push({
      productId: prod.id,
      userId: effectiveUser,
      changeType: 'deducted',
      qtyChange: -qty,
      stockBefore: currentStock,
      stockAfter: newStock,
      looseKgAfter: newLooseKg,
      source,
      sourceRef: sourceRef ? String(sourceRef) : null,
      notes: buildDeductionNote({ isBaseUnit, bw: effectiveStockBw, qty, rawUnit, prodUnit: prod.unit, actionLabel })
    })
  }

  if (updatedProductMap.size === 0) return

  const updates = [...updatedProductMap.values()]
  await dbQuery(
    `UPDATE products AS p
     SET stock = v.stock, loose_kg = v.loose_kg, updated_at = NOW()
     FROM (
       SELECT UNNEST($1::int[]) AS id, UNNEST($2::numeric[]) AS stock, UNNEST($3::numeric[]) AS loose_kg
     ) AS v
     WHERE p.id = v.id`,
    [updates.map(u => u.id), updates.map(u => u.stock), updates.map(u => u.loose_kg)]
  )

  if (historyRows.length > 0) {
    await ensureStockHistoryColumn(dbQuery)
    await dbQuery(
      `INSERT INTO product_stock_history
         (product_id, user_id, change_type, qty_change, stock_before, stock_after, loose_kg_after, source, source_ref, notes, created_at)
       SELECT
         UNNEST($1::int[]),
         UNNEST($2::text[]),
         UNNEST($3::text[]),
         UNNEST($4::numeric[]),
         UNNEST($5::numeric[]),
         UNNEST($6::numeric[]),
         UNNEST($7::numeric[]),
         UNNEST($8::text[]),
         UNNEST($9::text[]),
         UNNEST($10::text[]),
         NOW()`,
      [
        historyRows.map(h => h.productId),
        historyRows.map(h => h.userId),
        historyRows.map(h => h.changeType),
        historyRows.map(h => h.qtyChange),
        historyRows.map(h => h.stockBefore),
        historyRows.map(h => h.stockAfter),
        historyRows.map(h => h.looseKgAfter),
        historyRows.map(h => h.source),
        historyRows.map(h => h.sourceRef),
        historyRows.map(h => h.notes)
      ]
    ).catch(e => console.error('[Batch Stock History Insert Error]', e.message))
  }
}

/**
 * Batch-insert all line items for a bill in a single SQL statement.
 */
export async function insertBillItemsBatch({ billId, items, dbQuery = defaultQuery, returnRows = false }) {
  const validItems = (Array.isArray(items) ? items : []).filter(Boolean)
  if (!billId || validItems.length === 0) return []

  const billIds = []
  const prodIds = []
  const prodNames = []
  const quantities = []
  const prices = []
  const lineTotals = []

  for (const item of validItems) {
    const parsedProdId = Number.parseInt(item.product_id || item.productId || item.id, 10)
    const prodId = Number.isInteger(parsedProdId) && parsedProdId > 0 ? parsedProdId : null
    const prodName = item.product_name || item.productName || item.name || 'Unknown Product'
    const qty = Number.parseFloat(item.quantity || item.qty || 1)
    const price = Number.parseFloat(item.price || item.rate || 0)
    const lineTotal = Number.parseFloat(item.line_total || item.amount || (qty * price))

    billIds.push(billId)
    prodIds.push(prodId)
    prodNames.push(prodName)
    quantities.push(qty)
    prices.push(price)
    lineTotals.push(lineTotal)
  }

  try {
    const res = await dbQuery(
      `INSERT INTO bill_items (bill_id, product_id, product_name, quantity, price, line_total, created_at)
       SELECT UNNEST($1::int[]), UNNEST($2::int[]), UNNEST($3::text[]), UNNEST($4::numeric[]), UNNEST($5::numeric[]), UNNEST($6::numeric[]), NOW()
       ${returnRows ? 'RETURNING *' : ''}`,
      [billIds, prodIds, prodNames, quantities, prices, lineTotals]
    )
    return res?.rows || []
  } catch (err) {
    // Fallback only for older bill_items schemas missing extra columns; fail if transaction already aborted
    const msg = String(err?.message || '').toLowerCase()
    if (!msg.includes('column') && !msg.includes('does not exist')) {
      throw err
    }
    const res = await dbQuery(
      `INSERT INTO bill_items (bill_id, product_id, quantity, price)
       SELECT UNNEST($1::int[]), UNNEST($2::int[]), UNNEST($3::numeric[]), UNNEST($4::numeric[])
       ${returnRows ? 'RETURNING *' : ''}`,
      [billIds, prodIds, quantities, prices]
    )
    return res?.rows || []
  }
}
