// Shared unit display for invoices, quotations and PDF documents.
// Product name shows: UnitName (UnitCode).
// Quantity shows the unit name on quotations and the unit code on bills.
export function resolveCustomUnitDisplay({ unitName, unitCode, qty, bagWeight, quoteFlow = false }) {
  const name = String(unitName || '').trim()
  if (!name) return null

  const rawCode = String(unitCode || '').trim()
  const code = /^[^\s()]+$/.test(rawCode) ? rawCode : ''
  const bw = Number.parseFloat(bagWeight || 1)

  let subtext = name
  if (code && code !== name) {
    const weightPrefix = bw > 1 ? `${bw} ` : ''
    subtext = `${name} (${weightPrefix}${code})`
  }

  return {
    displayQty: qty,
    displayUnit: quoteFlow ? name : (code || name),
    subtext
  }
}
