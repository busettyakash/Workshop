import { parseTemplateFields } from '../lib/billTemplateTokens.js'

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

function parseItemsList(rawItems) {
  let items = rawItems
  if (typeof items === 'string') {
    try { items = JSON.parse(items) } catch { return '-' }
  }
  if (!Array.isArray(items) || items.length === 0) return '-'
  return items
    .map((it) => {
      const qty = it.quantity ?? it.qty ?? 1
      const unit = it.unit ? ` ${it.unit}` : ''
      const rate = it.rate ?? it.price ?? 0
      return `${it.name || 'Item'} x${qty}${unit} @ ₹${rate}`
    })
    .join('; ')
}

function formatMoney(val) {
  if (val === null || val === undefined || val === '') return '-'
  return `₹${val}`
}

function formatTemplateFields(raw) {
  const entries = Object.entries(parseTemplateFields(raw))
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
  if (!entries.length) return '-'
  return entries.map(([k, v]) => `${k}: ${v}`).join('; ')
}

function formatQuoteRow(q) {
  return {
    quote_number: q.quote_number || '-',
    order_number: q.order_number || '-',
    company: q.customer_company || q.shop_name || '-',
    customer: q.customer_name || '-',
    phone: q.customer_phone || '-',
    email: q.customer_email || '-',
    items: parseItemsList(q.line_items),
    tax: `${q.tax_rate || 0}% (₹${q.tax_amount || 0})`,
    total: formatMoney(q.total_amount ?? 0),
    status: q.status || '-',
    issue_date: formatCellValue(q.issue_date),
    valid_until: formatCellValue(q.valid_until)
  }
}

const DATASET_ROW_FORMATTERS = {
  quotes: formatQuoteRow,
  orders: formatQuoteRow,
  products: (p) => ({
    id: p.id ?? '-',
    name: p.name || '-',
    sku: p.sku || '-',
    hsn_code: p.hsn_code || '-',
    category: p.category || '-',
    price: formatMoney(p.price),
    updated_price: formatMoney(p.updated_price),
    package_quantity: p.package_quantity ?? p.bag_weight ?? '-',
    stock: p.stock ?? 0,
    unit: p.unit || '-',
    status: p.status || '-'
  }),
  import_stock: (i) => ({
    id: i.id ?? '-',
    name: i.name || '-',
    sku: i.sku || '-',
    hsn_code: i.hsn_code || '-',
    category: i.category || '-',
    stock: i.stock ?? 0,
    unit: i.unit || '-',
    package_quantity: i.package_quantity ?? i.bag_weight ?? 1,
    buying_price: formatMoney(i.buying_price),
    selling_price: formatMoney(i.selling_price ?? i.price),
    supplier: i.supplier_name || '-',
    phone: i.buyer_phone || '-',
    location: [i.buyer_city, i.buyer_state].filter(Boolean).join(', ') || '-',
    total_cost: formatMoney(i.total_supplier_cost),
    paid: formatMoney(i.total_paid_to_supplier),
    balance_due: formatMoney(i.remaining_balance_due),
    status: i.status || '-'
  }),
  bills: (b) => ({
    bill_number: b.bill_number || `#${b.id}`,
    customer: b.customer_name || '-',
    company: b.customer_company || '-',
    phone: b.customer_phone || '-',
    items: parseItemsList(b.items),
    discount: b.discount ? formatMoney(b.discount) : '-',
    tax: `${b.tax_rate || 0}% (${formatMoney(b.tax_amount ?? 0)})`,
    amount: formatMoney(b.amount),
    status: b.status || '-',
    due_date: formatCellValue(b.due_date),
    paid_at: formatCellValue(b.paid_at),
    template_fields: formatTemplateFields(b.template_fields),
    notes: b.notes || '-'
  }),
  people: (p) => ({
    id: p.id ?? '-',
    name: p.name || '-',
    company: p.company || '-',
    persona: p.persona || '-',
    phone: p.phone || '-',
    email: p.email || '-',
    status: p.status || '-',
    notes: p.notes || '-'
  }),
  notes: (n) => ({
    id: n.id ?? '-',
    title: n.title || '-',
    content: n.body || n.content || '-',
    attachment: n.attachment_name || '-',
    created_at: formatCellValue(n.created_at)
  }),
  deals: (d) => ({
    id: d.id ?? '-',
    title: d.title || '-',
    value: formatMoney(d.value),
    stage: d.stage || '-',
    owner: d.owner || '-',
    close_date: formatCellValue(d.close_date),
    status: d.status || '-'
  }),
  revenue_summary: (r) => ({
    day: formatCellValue(r.day),
    total_bills: r.total_bills ?? 0,
    revenue: formatMoney(r.revenue)
  }),
  top_products: (t) => ({
    name: t.name || '-',
    total_qty: t.total_qty ?? 0
  })
}

const DATASET_CTAS = {
  quotes: 'Need to create a new quote? Share Customer Name (and Company/Email) + Product Items (Name, Quantity, Price) to create one.',
  quotes_summary: 'Need to create a new quote? Share Customer Name (and Company/Email) + Product Items (Name, Quantity, Price) to create one.',
  orders: 'Need to create a new quote or review customer bills? Share what you want to do next.',
  products: 'Need to add a new product batch? Say "add new stock" to follow the 3-step stock wizard.',
  import_stock: 'Need to add new stock or update an existing batch? Say "add new stock" (3-step wizard) or tell me what to update.',
  bills: 'Need to create an invoice, fill template fields (vehicle number, bank details), mark a bill paid, or check unpaid invoices?',
  people: 'Need to add a new contact? Share Name (and Email, Phone, Company, Persona), or ask to create a quote for one of these customers.',
  notes: 'Need to add a new note? Share a title and message.',
  deals: 'Need to create a quote or add a contact for one of these deals?',
  revenue_summary: 'Need detailed customer invoices (bills) or top selling products?',
  top_products: 'Need full product inventory details or to add new stock?'
}

function formatQueryResult(result, args) {
  const dataset = args?.dataset || 'records'
  const cta = DATASET_CTAS[dataset]

  if (dataset === 'quotes_summary') {
    if (!result?.data?.length && !result?.quotes?.length) {
      return `No quotes found.\n\n${cta}`
    }
    const totalCount = (result.data || []).reduce((sum, row) => sum + Number(row.count || 0), 0)
    const parts = [`Total Quotes Created: ${totalCount}`]
    if (result.data?.length) {
      parts.push(formatMarkdownTable(result.data))
    }
    if (result.quotes?.length) {
      parts.push(`Quote Details:\n\n${formatMarkdownTable(result.quotes.map(formatQuoteRow))}`)
    }
    parts.push(cta)
    return parts.join('\n\n')
  }

  if (!result?.data?.length) {
    return cta ? `No ${dataset} records found.\n\n${cta}` : `No ${dataset} records found.`
  }

  const rowFormatter = DATASET_ROW_FORMATTERS[dataset]
  const formattedRows = rowFormatter ? result.data.map(rowFormatter) : result.data
  const tableText = `Found ${result.count} ${dataset} record(s):\n\n${formatMarkdownTable(formattedRows)}`
  return cta ? `${tableText}\n\n${cta}` : tableText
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
  const emailCta = 'Need to send an email or sync your inbox? Share recipient, subject, and message (or ask me to sync inbox).'
  if (!result?.emails?.length) {
    return `No ${folder} emails found.\n\n${emailCta}`
  }
  const rows = result.emails.map((mail) => ({
    id: mail.id,
    from: mail.from_email || mail.from_name,
    to: mail.to_email || '-',
    subject: mail.subject,
    date: mail.created_at ? String(mail.created_at).slice(0, 10) : '-'
  }))
  return `Found ${result.count} ${folder} email(s):\n\n${formatMarkdownTable(rows)}\n\n${emailCta}`
}

function formatUomsResult(result) {
  const uomCta = 'Need to create a new UOM or add new stock using one of these units?'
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
  return `Available UOMs (${result.count}):\n\n${formatMarkdownTable(rows)}\n\n${uomCta}`
}

function formatCreateBillResult(result) {
  const b = result?.bill
  if (!b) return 'Bill created.'
  const itemsText = parseItemsList(b.items)
  const lines = [
    `Bill Created: ${b.bill_number} (${b.status})`,
    `Customer: ${b.customer_name || 'Walk-in Customer'}${b.customer_created ? ' (new contact created)' : ''}`,
    `Items: ${itemsText}`,
    `Discount: ₹${b.discount ?? 0} | Tax: ${b.tax_rate ?? 0}% (₹${b.tax_amount ?? 0})`,
    `Total: ₹${b.amount}`,
    `Due Date: ${formatCellValue(b.due_date)}`
  ]
  if (b.template_fields && Object.keys(b.template_fields).length) {
    lines.push(`Template Fields: ${formatTemplateFields(b.template_fields)}`)
  }
  return lines.join('\n')
}

function formatBillTemplatesResult(result) {
  if (!result?.templates?.length) {
    return 'No bill templates found. Upload an HTML template in Billing -> Template Manager first.'
  }
  const rows = result.templates.map((t) => ({
    id: t.id,
    name: t.name,
    default: t.is_default ? 'Yes' : 'No',
    fields: (t.fields || []).join(', ') || '-',
    custom_fields: (t.custom_fields || []).join(', ') || '-'
  }))
  return `Found ${result.count ?? rows.length} bill template(s):\n\n${formatMarkdownTable(rows)}`
}

function formatBillTemplateResult(result) {
  const t = result?.template
  if (!t) return 'Bill template not found.'
  const lines = [
    `Template: ${t.name} (ID ${t.id}${t.is_default ? ', default' : ''})`,
    `Placeholders: ${(t.fields || []).join(', ') || '-'}`,
    `Custom Fields: ${(t.custom_fields || []).join(', ') || '-'}`
  ]
  return lines.join('\n')
}

const TOOL_TEXT_FORMATTERS = {
  create_bill: formatCreateBillResult,
  update_bill_template_fields: (result) => {
    const updatedKeys = Object.keys(result.updated_fields || {})
    const billLabel = result.bill_number || `#${result.bill_id}`
    return `Bill ${billLabel}: saved template fields (${updatedKeys.join(', ') || 'none'}). Current values: ${formatTemplateFields(result.template_fields)}`
  },
  mark_bill_paid: (result) => {
    const billLabel = result.bill?.bill_number || `#${result.bill?.id}`
    return `Bill ${billLabel}: marked paid (Total ₹${result.bill?.amount ?? 0}).`
  },
  list_bill_templates: formatBillTemplatesResult,
  get_bill_template: formatBillTemplateResult,
  add_import_stock_payment: (result) => `Recorded supplier payment of ₹${result.payment?.amount ?? 0} (${result.payment_mode || 'Cash'}) for "${result.product_name}". Total Payable: ₹${result.total_amount ?? 0}, Total Paid: ₹${result.total_paid ?? 0}, Balance Due: ₹${result.balance_due ?? 0}.`,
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
    return `Added stock "${p.name}" (${p.stock ?? 0} ${p.unit || 'pcs'}, Package Quantity: ${p.package_quantity ?? p.bag_weight ?? 1}, Buying: ₹${p.buying_price ?? 0}, Selling: ₹${p.price ?? 0}, Total Payable: ₹${p.total_amount ?? 0}, Status: ${p.status || 'pending'}).`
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
