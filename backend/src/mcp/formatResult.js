function formatCellValue(value) {
  if (value === null || value === undefined || value === '') return '-'
  if (value instanceof Date) return value.toISOString().split('T')[0]
  if (Array.isArray(value)) return `${value.length} item(s)`
  if (typeof value === 'object') return '[object]'
  return String(value).replaceAll('|', '/').replaceAll('\r', '').replaceAll('\n', ' ').trim()
}

function toColumnHeader(key) {
  return String(key)
    .split('_')
    .map((part) => part ? part[0].toUpperCase() + part.slice(1) : '')
    .join(' ')
}

function formatMarkdownTable(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 'No records found.'
  const keys = Object.keys(rows[0])
  const header = `| ${keys.map(toColumnHeader).join(' | ')} |`
  const divider = `| ${keys.map(() => '---').join(' | ')} |`
  const body = rows.map((row) => `| ${keys.map((k) => formatCellValue(row[k])).join(' | ')} |`)
  return [header, divider, ...body].join('\n')
}

function formatQueryResult(result, args) {
  const dataset = args?.dataset || 'records'
  if (!result?.data?.length) {
    return `No ${dataset} found.`
  }
  return `Found ${result.count} ${dataset} record(s):\n\n${formatMarkdownTable(result.data)}`
}

function formatCreateQuoteResult(result) {
  const q = result?.quote
  if (!q) return 'Quote created.'
  const itemsText = Array.isArray(q.line_items)
    ? q.line_items.map((it) => `${it.name} (${it.quantity} ${it.unit} x ₹${it.rate} = ₹${it.amount})`).join(', ')
    : '-'
  const emailSuffix = q.customer_email ? ` <${q.customer_email}>` : ''
  const lines = [
    `Quote Created: ${q.quote_number} (${q.status})`,
    `Customer: ${q.customer_name}${emailSuffix}`,
    `Items: ${itemsText}`,
    `Total: ₹${q.total_amount} (Tax: ${q.tax_rate}% / ₹${q.tax_amount})`,
    `Valid Until: ${q.valid_until}`
  ]
  if (result.email_result) {
    lines.push(result.email_result.ok
      ? `Email: ${result.email_result.message}`
      : `Email: ${result.email_result.error}`)
  }
  return lines.join('\n')
}

function formatReadEmailsResult(result) {
  const folder = result?.direction || 'inbox'
  if (!result?.emails?.length) {
    return `No ${folder} emails found.`
  }
  const rows = result.emails.map((mail) => ({
    id: mail.id,
    from: mail.from_email || mail.from_name,
    to: mail.to_email || '-',
    subject: mail.subject,
    date: mail.created_at ? String(mail.created_at).slice(0, 10) : '-'
  }))
  return `Found ${result.count} ${folder} email(s):\n\n${formatMarkdownTable(rows)}`
}

function formatUomsResult(result) {
  if (!result?.uoms?.length) {
    return 'No UOMs configured yet. You can create a new UOM with create_uom (for example: code "bag", name "Bags", category "Count", is_bulk true, presets "25,50").'
  }
  const rows = result.uoms.map((u) => ({
    code: u.code,
    name: u.name,
    category: u.category || 'Count',
    bulk: u.is_bulk ? 'Yes' : 'No',
    presets: u.presets || '1',
    status: u.status || 'Active'
  }))
  return `Available UOMs (${result.count}):\n\n${formatMarkdownTable(rows)}`
}

const TOOL_TEXT_FORMATTERS = {
  list_uoms: (result) => formatUomsResult(result),
  create_uom: (result) => {
    const u = result.uom || {}
    const verb = result.action === 'existing' ? 'Already exists' : 'Created UOM'
    return `${verb}: ${u.name} (${u.code}) — Category: ${u.category || 'Count'}, Bulk: ${u.is_bulk ? 'Yes' : 'No'}, Presets: ${u.presets || '1'}`
  },
  query_business_data: formatQueryResult,
  create_quote: (result) => formatCreateQuoteResult(result),
  send_quote_email: (result) => `Quotation ${result.quote_number}: ${result.message} (Status: ${result.status})`,
  add_to_import_stock: (result) => {
    if (result.message) return result.message
    const p = result.product || {}
    return `Added stock "${p.name}" (${p.stock ?? 0} ${p.unit || 'pcs'}, Pack Weight: ${p.bag_weight ?? 1}, Buying: ₹${p.buying_price ?? 0}, Selling: ₹${p.price ?? 0}, Total Payable: ₹${p.total_amount ?? 0}, Status: ${p.status || 'pending'}).`
  },
  update_import_stock: (result) => result.message || 'Import stock updated.',
  delete_import_stock: (result) => {
    const names = (result.deletedItems || []).map((it) => it.name || it.id).join(', ')
    const suffix = names ? `: ${names}` : '.'
    return `Deleted ${result.deletedCount || 0} import stock item(s)${suffix}`
  },
  create_person: (result) => {
    const p = result.person || {}
    const personaText = p.persona ? ` (${p.persona})` : ''
    const emailText = p.email ? ` — ${p.email}` : ''
    return `Contact created: ${p.name}${personaText}${emailText}`
  },
  add_note: (result) => `Note saved: ${result.note?.title || 'Untitled'}`,
  send_email: (result) => result.message || 'Email sent successfully.',
  read_emails: (result) => formatReadEmailsResult(result),
  get_workspace_info: (result) => {
    const userText = result.userEmail ? `, User: ${result.userEmail}` : ''
    return `Workshop MCP connected (v${result.version}) — Workspace: ${result.workspaceId}${userText}`
  },
}

/**
 * Formats an MCP tool result into clean human-readable text without raw JSON wrappers.
 */
export function formatMcpToolText(toolName, result, args = {}) {
  if (result?.error) {
    return `Error: ${result.error}`
  }
  const formatter = TOOL_TEXT_FORMATTERS[toolName]
  if (formatter) {
    return formatter(result, args)
  }
  if (result?.message) return String(result.message)
  return Object.entries(result || {})
    .map(([k, v]) => `${toColumnHeader(k)}: ${formatCellValue(v)}`)
    .join('\n')
}
