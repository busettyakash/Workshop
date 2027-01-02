const ITEM_BLOCK_PATTERNS = [
  /\{\{#each\s+(?:items|line_items)\}\}[\s\S]*?\{\{\/each\}\}/gi,
  /\{\{#(items|line_items)\}\}[\s\S]*?\{\{\/\1\}\}/gi,
  /\{\{\{\s*(items|itemsRows|items_rows)\s*\}\}\}/gi,
  /\{\{\s*(items|itemsRows|items_rows)\s*\}\}/gi,
]

/**
 * Extracts unique scalar placeholder names from an HTML invoice template.
 * Items loops and raw item table tokens are skipped.
 */
export function extractTemplateFields(templateHtml) {
  const source = String(templateHtml || '')
  if (!source.trim()) return []

  const withoutItems = ITEM_BLOCK_PATTERNS.reduce(
    (acc, pattern) => acc.replace(pattern, ''),
    source,
  )
  const uniqueByLower = new Map()
  for (const [, token] of withoutItems.matchAll(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g)) {
    const key = token.toLowerCase()
    if (!uniqueByLower.has(key)) uniqueByLower.set(key, token)
  }
  return Array.from(uniqueByLower.values())
}

/**
 * Returns template placeholders discovered in the template HTML without hardcoded filtering.
 */
export function filterCustomTemplateFields(fields) {
  return Array.isArray(fields) ? fields : []
}

export function extractCustomTemplateFields(templateHtml) {
  return filterCustomTemplateFields(extractTemplateFields(templateHtml))
}

/**
 * Parses a template_fields JSONB value into a plain object.
 */
export function parseTemplateFields(raw) {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
}
