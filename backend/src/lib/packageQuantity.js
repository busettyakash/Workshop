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
export function resolveContainerUnitLabel(rawUnit, _qty = 1) {
  return String(rawUnit || '').trim()
}

import { DIRECT_MEASURE_UNIT_LIST } from './uomConstants.js'

/**
 * Returns whether a configured UOM is a multi-unit container.
 * The UOM table is the source of truth. The string fallback is kept for
 * legacy callers that do not yet have the UOM row available.
 */
export function isContainerUomName(unitOrRecord) {
  if (unitOrRecord && typeof unitOrRecord === 'object' && 'is_bulk' in unitOrRecord) {
    return Boolean(unitOrRecord.is_bulk)
  }
  const clean = String(unitOrRecord || '').trim().toLowerCase()
  if (!clean) return true
  return !new Set(DIRECT_MEASURE_UNIT_LIST).has(clean)
}

export { DIRECT_MEASURE_UNIT_LIST }
