const AUTO_TOKEN_KEYS = new Set([
  'shopname', 'shop_name', 'companyname', 'supplier_name', 'suppliername',
  'shopgstin', 'shop_gstin', 'companygstin', 'supplier_gstin', 'gstin',
  'shopphone', 'shop_phone', 'supplier_phone', 'shopemail', 'shop_email',
  'shopstate', 'shop_state', 'shopaddress', 'shop_address', 'supplier_address',
  'supplier_address_line1', 'supplier_address_line2', 'supplier_city',
  'supplier_state', 'supplier_pincode',
  'invoiceid', 'invoice_id', 'invoiceno', 'billno', 'billnumber', 'bill_number',
  'ordernumber', 'order_number', 'quotenumber', 'quote_number',
  'date', 'invoicedate', 'invoice_date', 'duedate', 'due_date', 'terms',
  'paymentterms', 'payment_terms', 'status',
  'customerid', 'customer_id', 'customername', 'customer_name', 'buyer_name',
  'buyername', 'customercompany', 'customer_company', 'buyer_company',
  'customerphone', 'customer_phone', 'buyer_phone',
  'customeremail', 'customer_email', 'customeraddress', 'customer_address',
  'buyer_address', 'customerstate', 'customer_state', 'buyer_city',
  'buyer_state', 'buyer_pincode', 'customergstin', 'customer_gstin', 'buyer_gstin',
  'subtotal', 'total_taxable_amount', 'totaltaxableamount', 'grosssubtotal',
  'discount', 'taxrate', 'tax_rate', 'halftaxrate', 'cgst', 'cgst_amount',
  'sgst', 'sgst_amount', 'igst_amount', 'cess_amount', 'cess_non_advol_amount',
  'other_amount', 'tax', 'taxamount', 'tax_amount', 'total', 'totalamount',
  'total_amount', 'total_invoice_amount', 'totalinvoiceamount',
  'notes', 'remarks', 'billtype', 'bill_type', 'hsn', 'hsn_code',
  'amountinwords', 'amount_in_words', 'taxamountinwords', 'tax_amount_in_words',
  'totalquantity', 'total_quantity'
])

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
 * Returns only placeholders that are specific to the template and need manual input.
 */
export function filterCustomTemplateFields(fields) {
  return fields.filter((key) => !AUTO_TOKEN_KEYS.has(String(key).toLowerCase()))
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
