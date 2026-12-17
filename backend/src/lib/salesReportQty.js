import { resolvePackageQuantity, isContainerUomName } from './packageQuantity.js'

const BASE_UNIT_WORDS = new Set([
  'kg', 'kgs', 'kilogram', 'kilograms',
  'g', 'gm', 'gram', 'grams',
  'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres', 'l',
  'ml', 'milliliter', 'milliliters',
  'mtr', 'mtrs', 'meter', 'meters', 'metre', 'metres', 'm',
  'ft', 'feet', 'foot',
  'pc', 'pcs', 'piece', 'pieces',
  'unit', 'units'
])

const CONTAINER_UNIT_WORDS = [
  'bag', 'bags', 'drum', 'drums', 'can', 'cans',
  'roll', 'rolls', 'box', 'boxes', 'carton', 'cartons', 'ctn',
  'dozen', 'doz', 'pack', 'packs', 'pkt', 'bundle', 'bundles',
  'pipe', 'pipes', 'set', 'sets', 'bottle', 'bottles'
]

/**
 * Resolves the base-unit quantity deducted for a `product_stock_history` row,
 * handling mixed container (e.g. Bags) and base-unit (e.g. kgs) deductions.
 */
export function resolveHistoryDeductionBaseQty(historyRow, prod) {
  const qtyAbs = Math.abs(Number.parseFloat(historyRow?.qty_change) || 0)
  if (qtyAbs <= 0) return { baseQty: 0, isContainerSale: false, inferredPkgQty: 1 }

  const bw = resolvePackageQuantity(prod, 1)
  const notes = String(historyRow?.notes || '')

  // Extract per-container pack size when available, e.g. "(50kg) (4900 kg) for"
  const noteBwMatch = /\(\s*([\d.]+)\s*[a-z]+\s*\)\s*\(\s*[\d.]+\s*[a-z]+\s*\)\s+for\b/i.exec(notes)
  const noteBw = noteBwMatch ? (Number.parseFloat(noteBwMatch[1]) || 1) : 1
  const effectiveBw = bw > 1 ? bw : noteBw

  // Match buildDeductionNote format: "Deducted 98 bag (50kg) (4900 kg) for quote acceptance"
  const totalBaseMatch = /\(([\d.]+)\s*[a-z]+\)\s+for\b/i.exec(notes)
  if (totalBaseMatch) {
    const parsedTotal = Number.parseFloat(totalBaseMatch[1])
    if (Number.isFinite(parsedTotal) && parsedTotal > 0) {
      return { baseQty: parsedTotal, isContainerSale: effectiveBw > 1, inferredPkgQty: effectiveBw }
    }
  }

  const noteUnitMatch = /\bdeducted\s+[\d.]+\s*([a-z]+)/i.exec(notes)
  if (noteUnitMatch) {
    const noteUnit = noteUnitMatch[1].toLowerCase()
    if (CONTAINER_UNIT_WORDS.includes(noteUnit)) {
      return {
        baseQty: effectiveBw > 1 ? qtyAbs * effectiveBw : qtyAbs,
        isContainerSale: effectiveBw > 1,
        inferredPkgQty: effectiveBw
      }
    }
    if (BASE_UNIT_WORDS.has(noteUnit)) {
      return { baseQty: qtyAbs, isContainerSale: false, inferredPkgQty: 1 }
    }
  }

  const hasContainerConfig = effectiveBw > 1 && (isContainerUomName(prod?.unit_name) || Number.parseFloat(prod?.loose_kg || 0) > 0)
  if (!hasContainerConfig) {
    return { baseQty: qtyAbs, isContainerSale: false, inferredPkgQty: 1 }
  }

  if (historyRow?.stock_before != null && historyRow?.stock_after != null) {
    const stockDelta = Number.parseFloat(historyRow.stock_before) - Number.parseFloat(historyRow.stock_after)
    if (stockDelta >= 1 && Math.abs(stockDelta - qtyAbs) <= 0.01) {
      return { baseQty: qtyAbs * effectiveBw, isContainerSale: true, inferredPkgQty: effectiveBw }
    }
  }

  return { baseQty: qtyAbs, isContainerSale: false, inferredPkgQty: 1 }
}

/**
 * Resolves the base-unit quantity for a bill or quote line item when falling back to invoice rows.
 */
export function resolveLineBaseQty(qty, lineUnit, prod) {
  const numericQty = Number.parseFloat(qty) || 0
  if (numericQty <= 0) return { baseQty: 0, isContainerSale: false }

  const bw = resolvePackageQuantity(prod, 1)
  const hasContainerConfig = bw > 1 && (isContainerUomName(prod?.unit_name) || Number.parseFloat(prod?.loose_kg || 0) > 0)
  if (!hasContainerConfig) {
    return { baseQty: numericQty, isContainerSale: false }
  }

  const lu = String(lineUnit || '').trim().toLowerCase()
  if (lu && !BASE_UNIT_WORDS.has(lu)) {
    const isExplicitContainer = CONTAINER_UNIT_WORDS.some(w => lu.includes(w))
      || (prod?.unit_name && lu === String(prod.unit_name).trim().toLowerCase() && isContainerUomName(lu))
    if (isExplicitContainer) {
      return { baseQty: numericQty * bw, isContainerSale: true }
    }
  }

  return { baseQty: numericQty, isContainerSale: false }
}

/**
 * Formats a base-unit sold total into mixed pack + loose labels (e.g. "99 Bags 30 kgs")
 * matching inventory stock badges, with an optional base-unit subnote (e.g. "4,980 kgs").
 */
export function formatSalesQtyLabels({
  baseQty,
  pkgQty = 1,
  unit = 'pcs',
  unitName = '',
  forceContainerMode = false,
  packMeta,
  customForms
}) {
  const bw = Number.parseFloat(pkgQty) || 1
  const totalBase = Math.round((Number(baseQty) || 0) * 100) / 100
  const usePackMode = bw > 1 && (isContainerUomName(unitName) || forceContainerMode)

  if (usePackMode) {
    const singular = customForms?.singular || packMeta.name
    const plural = customForms?.plural || packMeta.plural
    if (totalBase <= 0) {
      return { label: `0 ${plural}`, baseNote: '', qtyNumeric: 0 }
    }

    let fullPacks = Math.floor(totalBase / bw)
    let looseQty = Math.round((totalBase - (fullPacks * bw)) * 100) / 100
    if (Math.abs(looseQty - bw) < 0.01) {
      fullPacks += 1
      looseQty = 0
    }

    const packLabel = fullPacks === 1 ? singular : plural
    const looseShort = packMeta.looseShort || unit || 'units'
    let label
    let baseNote = ''

    if (fullPacks > 0 && looseQty > 0) {
      label = `${fullPacks.toLocaleString('en-IN')} ${packLabel} ${looseQty.toLocaleString('en-IN')} ${looseShort}`
      baseNote = `${totalBase.toLocaleString('en-IN')} ${looseShort}`
    } else if (fullPacks > 0) {
      label = `${fullPacks.toLocaleString('en-IN')} ${packLabel}`
      baseNote = `${totalBase.toLocaleString('en-IN')} ${looseShort}`
    } else {
      label = `${looseQty.toLocaleString('en-IN')} ${looseShort}`
    }

    return {
      label,
      baseNote,
      qtyNumeric: Math.round((totalBase / bw) * 100) / 100
    }
  }

  const baseUnit = String(unit || '').trim() || 'units'
  const cleanName = String(unitName || '').trim()
  let scalarLabel = baseUnit
  if (cleanName) {
    const useCustom = isContainerUomName(cleanName) && (bw > 1 || cleanName.toLowerCase() !== baseUnit.toLowerCase())
    if (useCustom) {
      scalarLabel = totalBase === 1 ? (customForms?.singular || cleanName) : (customForms?.plural || cleanName)
    }
  }

  return {
    label: `${totalBase.toLocaleString('en-IN')} ${scalarLabel}`,
    baseNote: '',
    qtyNumeric: totalBase
  }
}
