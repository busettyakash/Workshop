export function getPackageQuantity(item, fallback = 1) {
  const parsed = Number.parseFloat(item?.package_quantity ?? item?.packageQuantity)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function isContainerUomName(unitName) {
  const clean = String(unitName || '').trim().toLowerCase()
  return Boolean(clean)
}

export function getBulkUnitDetails(unit, unitName = '') {
  const short = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (!short && !rawName) return null
  const name = rawName || short
  return {
    isBulk: Boolean(rawName && isContainerUomName(rawName)),
    short: short || name,
    name,
    pluralName: rawName || name,
    unitName: name,
  }
}

export function formatStockDisplay(stock, packageQuantity = 1, unit = '', looseKg = 0, unitName = '') {
  const packs = Number.parseFloat(stock || 0) || 0
  const loose = Number.parseFloat(looseKg || 0) || 0
  const pkgQty = Number.parseFloat(packageQuantity || 1) || 1
  const code = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (rawName && isContainerUomName(rawName) && pkgQty > 1) {
    if (packs > 0 && loose > 0) return `${packs} ${rawName} ${loose} ${code}`.trim()
    if (packs > 0) return `${packs} ${rawName}`.trim()
    if (loose > 0) return `${loose} ${code}`.trim()
    return `0 ${rawName}`.trim()
  }
  return `${packs} ${rawName || code}`.trim()
}
