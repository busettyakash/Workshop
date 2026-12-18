// Shared unit display for invoices, quotations and PDF documents.
// Quotations show the unit name on the quantity, e.g. "10 package (boxes)".
// The product name line shows the unit name and the unit code, e.g. "package (boxes) (pcs)".
// Bills show the unit code on the quantity.
export function resolveCustomUnitLabel({ unitName }) {
  return String(unitName || '').trim()
}

export function resolveCustomUnitProductLabel({ unitName, unitCode }) {
  const name = String(unitName || '').trim()
  const code = String(unitCode || '').trim()
  if (!name) return code
  if (!code || code === name) return name
  // Unit name already holds the code, e.g. "package (boxes)" with code "boxes".
  if (name.toLowerCase().includes(code.toLowerCase())) return name
  return `${name} (${code})`
}

export function resolveCustomUnitDisplay({ unitName, unitCode, qty, bagWeight, quoteFlow = false }) {
  const name = String(unitName || '').trim()
  if (!name) return null

  const rawCode = String(unitCode || '').trim()
  const code = /^[^\s()]+$/.test(rawCode) ? rawCode : ''
  const bw = Number.parseFloat(bagWeight || 1)

  if (quoteFlow) {
    return {
      displayQty: qty,
      displayUnit: name,
      subtext: resolveCustomUnitProductLabel({ unitName: name, unitCode: code })
    }
  }

  let subtext = name
  if (code && code !== name) {
    const weightPrefix = bw > 1 ? `${bw} ` : ''
    subtext = `${name} (${weightPrefix}${code})`
  }

  return {
    displayQty: qty,
    displayUnit: code || name,
    subtext
  }
}
