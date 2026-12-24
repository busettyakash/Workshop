/**
 * Extracts unique scalar placeholder names from an HTML invoice template.
 * Items loops and raw item table tokens are skipped.
 */
export function extractTemplateFields(templateHtml) {
  let html = String(templateHtml || '')
  if (!html.trim()) return []
  html = html
    .replace(/\{\{#each\s+(?:items|line_items)\}\}[\s\S]*?\{\{\/each\}\}/gi, '')
    .replace(/\{\{#(items|line_items)\}\}[\s\S]*?\{\{\/\1\}\}/gi, '')
    .replace(/\{\{\{\s*(items|itemsRows|items_rows)\s*\}\}\}/gi, '')
    .replace(/\{\{\s*(items|itemsRows|items_rows)\s*\}\}/gi, '')

  const fields = []
  const seen = new Set()
  const regex = /\{\{\s*([A-Za-z_]\w*)\s*\}\}/g
  let match
  while ((match = regex.exec(html)) !== null) {
    const key = match[1]
    const lower = key.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    fields.push(key)
  }
  return fields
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
