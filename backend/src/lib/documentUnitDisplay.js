// Shared unit display for invoices, quotations and PDF documents.
// Quotations show the unit as UnitName (UnitCode), e.g. "package (boxes)".
// Bills show the unit code on the quantity.
export function resolveCustomUnitLabel({ unitName, unitCode }) {
  const name = String(unitName || '').trim()
  const code = String(unitCode || '').trim()
  if (!name) return code
  if (!code || code === name) return name
  // Unit name already holds the code form, e.g. "package (boxes)".
  if (name.includes('(') && name.includes(')')) return name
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
    const label = resolveCustomUnitLabel({ unitName: name, unitCode: code })
    return {
      displayQty: qty,
      displayUnit: label,
      subtext: label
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
