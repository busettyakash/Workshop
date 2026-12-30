/**
 * Parse raw markdown table lines into clean headers and data rows,
 * dropping internal technical ID columns and preserving content
 * even if a row is missing its trailing pipe delimiter.
 */
export function parseMarkdownTable(rawTableLines) {
  const parsedRows = rawTableLines
    .map(line => {
      const parts = line.split('|').map(c => c.trim())
      if (parts.length > 0 && parts[0] === '') parts.shift()
      if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
      return parts
    })
    .filter(row => row.length > 0 && !row.every(c => /^[-:]+$/.test(c)))

  if (parsedRows.length === 0) return { headers: [], dataRows: [] }

  const headerRow = parsedRows[0]
  const excludedIndices = new Set()
  headerRow.forEach((col, cIdx) => {
    const cleanCol = col.replaceAll('*', '').trim().toLowerCase()
    if (cleanCol === 'id' || cleanCol === 'user_id' || cleanCol === 'uid') {
      excludedIndices.add(cIdx)
    }
  })

  const cleanRows = parsedRows.map(row => row.filter((_, idx) => !excludedIndices.has(idx)))
  if (cleanRows.length === 0) return { headers: [], dataRows: [] }

  return {
    headers: cleanRows[0],
    dataRows: cleanRows.slice(1)
  }
}

export function padTableRow(row, targetLength, fill = '—') {
  return row.length < targetLength
    ? [...row, ...new Array(targetLength - row.length).fill(fill)]
    : row
}
