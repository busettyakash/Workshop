function inferPackageQuantity(bw) {
  return bw
}

export function cleanUnitStr(rawUnit) {
  const uClean = String(rawUnit || '').trim()
  if (!uClean) return ''
  if (uClean.includes(':') || uClean.includes('₹') || uClean.includes('/')) {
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

/**
 * Mirrors BillPreview.jsx's `resolvePackDisplay` so PDFs and emails match the live invoice preview.
 */
export function resolvePackDisplay(rawUnit, qty, bagWeight, dbUnit, isQuoteFlow = false, customUnitName = '') {
  const bw = inferPackageQuantity(Number.parseFloat(bagWeight || 1))
  const uRaw = cleanUnitStr(rawUnit)
  const dbUnitStr = (typeof dbUnit === 'string' && dbUnit.trim()) ? dbUnit.trim() : ''
  const cleanUnitName = String(customUnitName || '').trim()
  const unitCode = dbUnitStr || uRaw
  const unitName = cleanUnitName || uRaw || unitCode
  const innerUnit = unitCode && unitCode.toLowerCase() !== unitName.toLowerCase() ? unitCode : ''
  const subtext = bw > 0 && innerUnit ? `${unitName} (${bw} ${innerUnit})` : unitName
  return { displayQty: qty, displayUnit: isQuoteFlow ? unitName : unitCode, subtext }
}

/**
 * Mirrors BillPreview.jsx's benchmark rate calculation (`price_covers` + `uomShort`).
 */
export function resolveBenchmarkRate({ price, bagWeight, priceCovers, dbProd, rawUnit }) {
  let uomShort = String(dbProd?.unit || rawUnit || '').trim()
  if (!uomShort) uomShort = ''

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

  const prodNameRaw = (typeof li === 'string' && li.trim())
    ? li
    : (li?.name || li?.product_name || li?.productName || li?.product || li?.item_name || li?.title || li?.description || '')

  const dbProd = findCatalogProductForLine(catalogMap, li)
  const prodName = prodNameRaw || dbProd?.name || 'Product Item'
  const rawUnit = li?.unit || li?.unitLabel || dbProd?.unit || ''
  const dbUnit = dbProd?.unit || ''
  const customUnitName = dbProd?.unit_name || li?.unit_name || ''

  let pkgQty = Number.parseFloat(
    li?.package_quantity ?? li?.packageQuantity ??
    dbProd?.package_quantity ?? dbProd?.packageQuantity ?? 0
  )
  if (Number.isNaN(pkgQty) || pkgQty <= 0) {
    pkgQty = 1
  }

  const { displayQty, displayUnit, subtext } = resolvePackDisplay(rawUnit, qty, pkgQty, dbUnit, isQuoteFlow, customUnitName)
  const { benchmarkRate, benchmarkLabel, hasBenchmark } = resolveBenchmarkRate({
    price,
    bagWeight: pkgQty,
    priceCovers: li?.price_covers,
    dbProd,
    rawUnit
  })

  const rawPlatformHsn = li?.sku || dbProd?.sku || ''
  const platformHsn = (!rawPlatformHsn || rawPlatformHsn === '—' || rawPlatformHsn === '-') ? '—' : String(rawPlatformHsn).trim()
  const rawOfficialHsn = li?.official_hsn || dbProd?.official_hsn || ''
  const officialHsn = (!rawOfficialHsn || rawOfficialHsn === '—' || rawOfficialHsn === '-') ? '' : String(rawOfficialHsn).trim()
  const hsnCode = officialHsn || '—'

  return {
    hsnCode,
    platformHsn,
    officialHsn: officialHsn || '—',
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
