/**
 * Resolves package quantity from either `package_quantity` (canonical) or legacy `bag_weight`.
 */
export function resolvePackageQuantity(record, fallback = 1) {
  const raw = record?.package_quantity ?? record?.packageQuantity ?? record?.bag_weight ?? record?.bagWeight
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Resolves a positive numeric package quantity from request payloads.
 */
export function parsePackageQuantityInput(body, fallback = 1) {
  const raw = body?.package_quantity ?? body?.packageQuantity ?? body?.bag_weight ?? body?.bagWeight
  if (raw === undefined || raw === null || raw === '') return fallback
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Normalizes API product / import_stock rows so both `package_quantity` and `bag_weight` stay populated.
 */
export function withPackageQuantity(record) {
  if (!record || typeof record !== 'object') return record
  const pkgQty = resolvePackageQuantity(record, 1)
  return {
    ...record,
    package_quantity: pkgQty,
    bag_weight: pkgQty
  }
}

/**
 * Resolves a human-friendly container label for multi-unit bulk packages (e.g. Rolls, Bundles, Bags, Boxes, Drums).
 */
export function resolveContainerUnitLabel(rawUnit, qty = 1) {
  const u = String(rawUnit || '').toLowerCase().trim()
  const isPlural = Number(qty) !== 1
  if (['meters', 'meter', 'mtr', 'mtrs', 'm'].includes(u)) return isPlural ? 'Rolls' : 'Roll'
  if (['ft', 'feet', 'foot'].includes(u)) return isPlural ? 'Bundles' : 'Bundle'
  if (['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l'].includes(u)) return isPlural ? 'Drums' : 'Drum'
  if (['box', 'boxes', 'carton', 'cartons', 'ctn'].includes(u)) return isPlural ? 'Boxes' : 'Box'
  if (['doz', 'dozen'].includes(u)) return 'Dozen'
  if (['set', 'sets'].includes(u)) return isPlural ? 'Sets' : 'Set'
  return isPlural ? 'Bags' : 'Bag'
}

export const DIRECT_MEASURE_UNIT_LIST = [
  'kilogram', 'kilograms', 'kg', 'kgs',
  'gram', 'grams', 'g', 'gm',
  'liter', 'liters', 'litre', 'litres', 'ltr', 'ltrs', 'l',
  'milliliter', 'milliliters', 'ml',
  'meter', 'meters', 'metre', 'metres', 'mtr', 'mtrs', 'm',
  'feet', 'foot', 'ft',
  'piece', 'pieces', 'pc', 'pcs',
  'unit', 'units'
]

const DIRECT_MEASURE_UNIT_NAMES = new Set(DIRECT_MEASURE_UNIT_LIST)

/**
 * Returns true when `stock` counts multi-unit containers (e.g. Bags, Boxes, Rolls, Drums),
 * and false when `unitName` is itself a direct base measurement unit (e.g. Kilograms, Meters, Liters, Pieces).
 */
export function isContainerUomName(unitName) {
  const clean = String(unitName || '').trim().toLowerCase()
  if (!clean) return true
  return !DIRECT_MEASURE_UNIT_NAMES.has(clean)
}
