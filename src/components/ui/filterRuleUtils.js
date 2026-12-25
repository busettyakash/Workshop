// Universal text comparison operators supported by the filter bar UI.
// Field names and values are never hardcoded here — they are derived per page.
export const DEFAULT_FILTER_OPERATORS = [
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'not_contains', label: 'does not contain', needsValue: true },
  { value: 'starts_with', label: 'starts with', needsValue: true },
  { value: 'ends_with', label: 'ends with', needsValue: true },
  { value: 'is', label: 'is', needsValue: true },
  { value: 'is_not', label: 'is not', needsValue: true },
  { value: 'empty', label: 'empty', needsValue: false },
  { value: 'not_empty', label: 'not empty', needsValue: false },
]

const HIDDEN_KEYS = new Set([
  'id',
  'user_id',
  'workspace_id',
  'password',
  'password_hash',
  'token',
  'avatar',
  'logo',
  'attachment_data',
  'pdf_base64',
  'line_items',
  'items',
  'template_fields',
  'raw',
  'actions',
  'checkbox',
])

function humanizeKey(key) {
  return String(key || '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim()
}

/**
 * Builds filterable field definitions strictly from the page's visible UI columns.
 * Falls back to row primitive keys only when a page does not supply UI column definitions.
 */
export function deriveFilterFields(rows = [], columns = []) {
  const seen = new Set()
  const result = []

  const pushField = (key, label, getValue) => {
    const cleanKey = String(key || '').trim()
    if (!cleanKey || seen.has(cleanKey) || HIDDEN_KEYS.has(cleanKey.toLowerCase())) return
    seen.add(cleanKey)
    result.push({
      key: cleanKey,
      label: label ? String(label).trim() : humanizeKey(cleanKey),
      ...(typeof getValue === 'function' ? { getValue } : {}),
    })
  }

  // Prefer ordered UI column definitions exclusively so internal DB columns stay hidden
  if (Array.isArray(columns) && columns.length > 0) {
    for (const col of columns) {
      if (!col || !col.key) continue
      pushField(col.key, col.label, col.getValue)
    }
    return result
  }

  // Fallback for pages without explicit column definitions
  if (Array.isArray(rows)) {
    for (const row of rows.slice(0, 25)) {
      if (!row || typeof row !== 'object') continue
      for (const [key, val] of Object.entries(row)) {
        if (val !== null && typeof val === 'object') continue
        pushField(key)
      }
    }
  }

  return result
}

export function isRuleActive(rule) {
  if (!rule) return false
  if (rule.operator === 'empty' || rule.operator === 'not_empty') return true
  return String(rule.value ?? '').trim().length > 0
}

export function formatInvoiceDate(bill) {
  const d = bill?.created_at || bill?.date || bill?.issue_date || bill?.invoice_date
  return d
    ? new Date(d).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
    : ''
}

export function buildInvoiceFilterFields(rows, orderedCols, { getStatus, includePaymentMode = false } = {}) {
  const getters = {
    invoice_id: (bill) => bill.bill_number || (bill.id ? `INV-${String(bill.id).padStart(5, '0')}` : ''),
    source: (bill) => bill.order_number || bill.notes?.match(/ORD-\w+/i)?.[0] || bill.notes?.match(/QT-\w+/i)?.[0] || 'Direct Bill',
    customer: (bill) => bill.customer_name || 'General Customer',
    phone: (bill) => bill.customer_phone || '',
    amount: (bill) => bill.total_amount ?? bill.amount ?? bill.total ?? '',
    total_amount: (bill) => bill.total_amount ?? bill.amount ?? bill.total ?? '',
    date: formatInvoiceDate,
    invoice_date: formatInvoiceDate,
    due_date: (bill) => (bill?.due_date ? formatInvoiceDate({ created_at: bill.due_date }) : ''),
    status: typeof getStatus === 'function' ? getStatus : (bill) => bill.status || 'Pending',
    ...(includePaymentMode ? { payment_mode: (bill) => bill.payment_mode || '' } : {}),
    created_by: (bill) => bill.created_by_name || 'Admin',
  }
  return deriveFilterFields(
    rows,
    (orderedCols || []).map((c) => ({
      key: c.key,
      label: c.dragLabel || c.label,
      getValue: getters[c.key],
    })),
  )
}

export function hasActiveFilterRules(rules, fields) {
  if (!Array.isArray(rules) || rules.length === 0) return false
  const fieldKeys = new Set((fields || []).map((f) => f.key))
  return rules.some((r) => Boolean(r?.field && fieldKeys.has(r.field) && isRuleActive(r)))
}

export function applyFilterRules(rows, rules, fields) {
  if (!Array.isArray(rows) || !Array.isArray(rules) || rules.length === 0) {
    return rows || []
  }
  const fieldMap = new Map((fields || []).map((f) => [f.key, f]))
  const activeRules = rules.filter((r) => Boolean(r?.field && fieldMap.has(r.field) && isRuleActive(r)))
  if (activeRules.length === 0) return rows

  return rows.filter((row) =>
    activeRules.every((rule) => {
      const def = fieldMap.get(rule.field)
      const raw = typeof def.getValue === 'function' ? def.getValue(row) : row?.[rule.field]
      const text = String(raw ?? '').trim().toLowerCase()
      const needle = String(rule.value ?? '').trim().toLowerCase()

      switch (rule.operator) {
        case 'contains':
          return text.includes(needle)
        case 'not_contains':
          return !text.includes(needle)
        case 'starts_with':
          return text.startsWith(needle)
        case 'ends_with':
          return text.endsWith(needle)
        case 'is':
          return text === needle
        case 'is_not':
          return text !== needle
        case 'empty':
          return text.length === 0
        case 'not_empty':
          return text.length > 0
        default:
          return true
      }
    }),
  )
}
