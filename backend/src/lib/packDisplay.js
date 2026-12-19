function resolveProdName(prodName, dbUnit) {
  if (typeof prodName === 'string' && prodName.trim()) return prodName
  if (typeof dbUnit === 'string' && !['kgs', 'kg', 'ltrs', 'ltr', 'pcs', 'pc', 'box', 'boxes', 'bag', 'bags'].includes(dbUnit.toLowerCase())) {
    return dbUnit
  }
  return ''
}

function inferBagWeight(bw, pNameLower) {
  if (bw > 1 || !pNameLower) return bw
  const nameWeightMatch = pNameLower.match(/\b(\d{1,6})\s*(kgs?|ltrs?|liters?|mtrs?)\b/i)
  if (nameWeightMatch?.[1]) {
    return Number.parseFloat(nameWeightMatch[1])
  }
  if (pNameLower.includes('soddalu')) return 50
  if (pNameLower.includes('kurnool') || pNameLower.includes('rice')) return 26
  return bw
}

export function cleanUnitStr(rawUnit) {
  const uClean = String(rawUnit || '').trim()
  const lower = uClean.toLowerCase()
  if (lower.includes('bag')) return 'bag'
  if (lower.includes('box') || lower.includes('carton')) return 'box'
  if (lower.includes('pack') || lower.includes('pkt')) return 'pack'
  if (uClean.includes(':') || uClean.includes('₹') || uClean.includes('/')) {
    if (lower.includes('/ltr') || lower.includes('ltr')) return 'ltrs'
    if (lower.includes('/kg') || lower.includes('kg')) return 'kgs'
    if (lower.includes('/mtr') || lower.includes('mtr')) return 'mtrs'
    if (lower.includes('/box') || lower.includes('box')) return 'box'
    if (lower.includes('/pc') || lower.includes('pc')) return 'pcs'
    return uClean.split(':')[0].trim()
  }
  return uClean
}

export function getExplicitLineDiscount(li) {
  const explicit = Number.parseFloat(li?.discount ?? li?.discount_amount ?? li?.discountAmount ?? li?.disc ?? Number.NaN)
  if (!Number.isNaN(explicit) && explicit >= 0) return explicit
  const qty = Number.parseFloat(li?.quantity || li?.qty || 1)
  const rate = Number.parseFloat(li?.rate || li?.price || 0)
  const lineGross = qty * rate
  const lineAmt = Number.parseFloat(li?.amount ?? li?.line_total ?? Number.NaN)
  if (!Number.isNaN(lineAmt) && lineGross > lineAmt + 0.01) {
    return Math.round((lineGross - lineAmt) * 100) / 100
  }
  return 0
}

export function parseItemsArray(raw) {
  if (Array.isArray(raw)) return raw
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function mergeLineItemMetadata(primaryItems, fallbackRaw) {
  const primary = parseItemsArray(primaryItems)
  const fallback = parseItemsArray(fallbackRaw)
  if (primary.length === 0) return fallback
  if (fallback.length === 0) return primary

  return primary.map((item, idx) => {
    if (!item || typeof item !== 'object') return item
    const pId = item.product_id || item.productId || item.id
    const pName = String(item.product_name || item.name || item.productName || '').trim().toLowerCase()
    const match = fallback.find((fb, fbIdx) => {
      if (!fb || typeof fb !== 'object') return false
      const fbId = fb.product_id || fb.productId || fb.id
      if (pId && fbId && String(pId) === String(fbId)) return true
      const fbName = String(fb.product_name || fb.name || fb.productName || '').trim().toLowerCase()
      if (pName && fbName && pName === fbName) return true
      return fbIdx === idx && fallback.length === primary.length
    }) || fallback[idx]

    if (!match || typeof match !== 'object') return item
    return {
      ...match,
      ...item,
      unit: item.unit || match.unit || '',
      unitLabel: item.unitLabel || match.unitLabel || '',
      unit_name: item.unit_name || match.unit_name || '',
      hsn_code: item.hsn_code || item.hsn || match.hsn_code || match.hsn || '',
      sku: item.sku || match.sku || '',
      package_quantity: item.package_quantity ?? item.packageQuantity ?? match.package_quantity ?? match.packageQuantity,
      bag_weight: item.bag_weight ?? item.bagWeight ?? match.bag_weight ?? match.bagWeight,
      price_covers: item.price_covers ?? match.price_covers,
      discount: item.discount ?? item.discount_amount ?? item.discountAmount ?? item.disc ?? match.discount ?? match.discount_amount ?? match.discountAmount ?? match.disc
    }
  })
}

export function findCatalogProductForLine(catalogMap = {}, li = {}) {
  if (!catalogMap || typeof catalogMap !== 'object') return null
  const pId = li.product_id || li.productId || li.id
  const prodNameRaw = (typeof li === 'string' && li.trim())
    ? li
    : (li.name || li.product_name || li.productName || li.product || li.item_name || li.title || li.description || '')
  const normSearch = prodNameRaw ? String(prodNameRaw).toLowerCase().replace(/[-_]/g, ' ').trim() : ''

  return (pId && catalogMap[String(pId)])
    || (prodNameRaw && catalogMap[String(prodNameRaw).toLowerCase().trim()])
    || (normSearch && catalogMap[normSearch])
    || Object.values(catalogMap).find((p) => {
      if (!p?.name || !normSearch) return false
      const pNorm = String(p.name).toLowerCase().replace(/[-_]/g, ' ').trim()
      return pNorm === normSearch || pNorm.includes(normSearch) || normSearch.includes(pNorm)
    })
    || null
}

function resolveBoxUnit(u, qty, bw) {
  if (!['box', 'boxes', 'carton', 'cartons', 'pkt', 'pack', 'packs'].includes(u)) return null
  let unitName = 'Pack'
  if (u === 'box' || u === 'boxes') {
    unitName = qty === 1 ? 'Box' : 'Boxes'
  }
  const sub = bw > 1 ? `${bw} pcs/${unitName}` : unitName
  return { displayQty: qty, displayUnit: unitName, subtext: sub }
}

function resolveCountUnit(u, qty) {
  if (['pcs', 'pc', 'piece', 'pieces'].includes(u)) return { displayQty: qty, displayUnit: 'pcs', subtext: 'pcs' }
  if (['doz', 'dozen'].includes(u)) return { displayQty: qty, displayUnit: 'doz', subtext: 'Dozen' }
  if (['set', 'sets'].includes(u)) return { displayQty: qty, displayUnit: 'set', subtext: 'Set' }
  return null
}

function resolveLengthUnit(u, qty, bw, uRaw, dbUnitStr) {
  if (['meters', 'meter', 'mtr', 'mtrs', 'm'].includes(u)) {
    const unitCode = uRaw || dbUnitStr || 'mtrs'
    const sub = bw > 1 ? `${bw} ${unitCode}` : unitCode
    return { displayQty: qty, displayUnit: unitCode, subtext: sub }
  }
  if (['ft', 'feet', 'foot'].includes(u)) {
    return { displayQty: qty, displayUnit: 'ft', subtext: bw > 1 ? `${bw}ft Bundle` : 'ft' }
  }
  return null
}

function resolveVolumeUnit(u, qty, bw) {
  if (['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l'].includes(u)) {
    return { displayQty: qty, displayUnit: 'ltrs', subtext: bw > 1 ? `${bw}L Drum` : 'ltrs' }
  }
  if (['ml', 'milliliter', 'milliliters'].includes(u)) {
    return { displayQty: qty, displayUnit: 'ml', subtext: 'ml' }
  }
  return null
}

function resolveWeightUnit(u, qty, bw, isQuoteFlow) {
  if (['bag', 'bags', 'kgs', 'kg', 'kilogram', 'kilograms'].includes(u) || bw > 1) {
    if (isQuoteFlow) {
      const bagUnit = Number.parseFloat(qty) === 1 ? 'Bag' : 'Bags'
      const sub = bw > 1 ? `Bag (${bw}kg)` : 'Bag'
      return { displayQty: qty, displayUnit: bagUnit, subtext: sub }
    }
    const sub = bw > 1 ? `Bag (${bw}kg)` : 'kgs'
    return { displayQty: qty, displayUnit: 'kgs', subtext: sub }
  }
  return null
}

/**
 * Mirrors BillPreview.jsx's `resolvePackDisplay` so PDFs and emails match the live invoice preview.
 */
export function resolvePackDisplay(rawUnit, qty, bagWeight, dbUnit, prodName = '', isQuoteFlow = false, customUnitName = '') {
  const pName = resolveProdName(prodName, dbUnit)
  const bw = inferBagWeight(Number.parseFloat(bagWeight || 1), pName.toLowerCase())
  const uRaw = cleanUnitStr(rawUnit)
  const dbUnitStr = (typeof dbUnit === 'string' && dbUnit.trim()) ? dbUnit.trim() : ''
  const u = (uRaw || dbUnitStr).toLowerCase().trim()
  const cleanUnitName = String(customUnitName || '').trim()

  if (cleanUnitName) {
    const uRawLow = uRaw.toLowerCase()
    const dbLow = dbUnitStr.toLowerCase()
    const isLengthAlias = ['m', 'mtr', 'mtrs', 'meter', 'meters'].includes(uRawLow) && ['m', 'mtr', 'mtrs', 'meter', 'meters'].includes(dbLow)
    const isWeightAlias = ['kg', 'kgs', 'kilogram', 'kilograms'].includes(uRawLow) && ['kg', 'kgs', 'kilogram', 'kilograms'].includes(dbLow)
    const codeLabel = (isLengthAlias || isWeightAlias || !uRaw || (bw <= 1 && dbUnitStr))
      ? (dbUnitStr || uRaw || cleanUnitName)
      : uRaw
    const unitCode = dbUnitStr || codeLabel
    const sub = bw > 1 ? `${cleanUnitName} (${bw} ${unitCode})` : cleanUnitName
    return { displayQty: qty, displayUnit: codeLabel, subtext: sub }
  }

  return resolveBoxUnit(u, qty, bw)
    || resolveCountUnit(u, qty)
    || resolveLengthUnit(u, qty, bw, uRaw, dbUnitStr)
    || resolveVolumeUnit(u, qty, bw)
    || resolveWeightUnit(u, qty, bw, isQuoteFlow)
    || { displayQty: qty, displayUnit: uRaw || dbUnitStr || 'unit', subtext: uRaw || dbUnitStr || 'unit' }
}

/**
 * Mirrors BillPreview.jsx's benchmark rate calculation (`price_covers` + `uomShort`).
 */
export function resolveBenchmarkRate({ price, bagWeight, priceCovers, dbProd, rawUnit }) {
  let uomShort = String(dbProd?.unit || rawUnit || '').trim()
  if (!uomShort || ['bag', 'pack', 'unit'].includes(uomShort.toLowerCase())) {
    uomShort = 'kg'
  }

  const pc = Number.parseFloat(dbProd?.price_covers ?? priceCovers ?? 0)
  const bw = Number.parseFloat(bagWeight || 1)
  const rawP = Number.parseFloat(dbProd?.updated_price || dbProd?.price || price || 0)

  let benchmarkRate = price
  let benchmarkLabel = ''
  let hasBenchmark = false

  if (pc > 0 && bw > 0 && pc !== bw) {
    benchmarkRate = (rawP / bw) * pc
    benchmarkLabel = `${pc} ${uomShort} price`
    hasBenchmark = true
  } else if (pc > 0) {
    benchmarkRate = rawP
    benchmarkLabel = `${pc} ${uomShort} price`
    hasBenchmark = true
  }

  return { benchmarkRate, benchmarkLabel, hasBenchmark }
}

export function resolveInvoiceLinePresentation(li, idx, { catalogMap = {}, items = [], grossSubtotal = 0, lineDiscounts = 0, totalDiscount = 0, isQuoteFlow = false } = {}) {
  const qty = Number.parseFloat(li?.qty ?? li?.quantity ?? 1)
  const price = Number.parseFloat(li?.price ?? li?.rate ?? 0)
  const disc = getExplicitLineDiscount(li)
  const lineTotalGross = price * qty

  let itemDisc = disc
  if (itemDisc === 0 && lineDiscounts === 0 && totalDiscount > 0) {
    itemDisc = items.length === 1
      ? totalDiscount
      : Math.round(((lineTotalGross / (grossSubtotal || 1)) * totalDiscount) * 100) / 100
  }

  const pId = li?.product_id || li?.productId || li?.id
  const prodNameRaw = (typeof li === 'string' && li.trim())
    ? li
    : (li?.name || li?.product_name || li?.productName || li?.product || li?.item_name || li?.title || li?.description || '')

  const dbProd = findCatalogProductForLine(catalogMap, li)
  const prodName = prodNameRaw || dbProd?.name || 'Product Item'
  const rawUnit = li?.unit || li?.unitLabel || dbProd?.unit || ''
  const dbUnit = dbProd?.unit || ''
  const customUnitName = dbProd?.unit_name || li?.unit_name || ''

  let bagWeight = Number.parseFloat(
    li?.package_quantity ?? li?.packageQuantity ?? li?.bag_weight ?? li?.bagWeight ?? li?.pack_weight ?? li?.packWeight ??
    dbProd?.package_quantity ?? dbProd?.packageQuantity ?? dbProd?.bag_weight ?? dbProd?.bagWeight ?? dbProd?.pack_weight ?? dbProd?.packWeight ?? 0
  )
  if (Number.isNaN(bagWeight) || bagWeight <= 0) {
    const nameMatch = prodName.match(/\b(\d{1,6})\s*(kgs?|ltrs?|liters?|mtrs?)\b/i)
    bagWeight = nameMatch?.[1] ? Number.parseFloat(nameMatch[1]) : 1
  }

  const { displayQty, displayUnit, subtext } = resolvePackDisplay(rawUnit, qty, bagWeight, dbUnit, prodName, isQuoteFlow, customUnitName)
  const { benchmarkRate, benchmarkLabel, hasBenchmark } = resolveBenchmarkRate({
    price,
    bagWeight,
    priceCovers: li?.price_covers,
    dbProd,
    rawUnit
  })

  const rawHsn = li?.hsn_code || li?.hsn || li?.sku || dbProd?.hsn || dbProd?.hsn_code || dbProd?.sku || ''
  const hsnCode = (!rawHsn || rawHsn === '—' || rawHsn === '-')
    ? `1006${String(pId || (idx + 1001)).padStart(4, '0')}`
    : rawHsn

  return {
    hsnCode,
    prodName,
    subtext,
    displayQty,
    displayUnit,
    qty,
    price,
    hasBenchmark,
    benchmarkRate,
    benchmarkLabel,
    lineTotalGross,
    itemDisc
  }
}
