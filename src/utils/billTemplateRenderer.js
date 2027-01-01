import DOMPurify from 'dompurify'
import { getBillingPreferences } from './billingPreferences'
import { extractCodeFromGstin, resolveStateCode } from './gstTaxSplit'

export function formatTemplateFieldLabel(key) {
  return String(key || '')
    .replaceAll('_', ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim()
}

function formatINR(value) {
  const glyph = getBillingPreferences().currencyGlyph || '₹'
  return `${glyph}${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function escapeHtml(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function buildItemRowsHtml(items = []) {
  return items
    .map((it, idx) => `
      <tr>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;">${idx + 1}</td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;font-family:monospace;">${escapeHtml(it.hsn || '-')}</td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;">
          <strong>${escapeHtml(it.name)}</strong>
          ${it.subtext ? `<div style="font-size:11px;color:#64748b;">${escapeHtml(it.subtext)}</div>` : ''}
        </td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;">${escapeHtml(it.qtyDisplay || `${it.qty} ${it.unit}`)}</td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;">${escapeHtml(it.rateFormatted)}</td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;">${escapeHtml(it.discountFormatted)}</td>
        <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:right;font-weight:600;">${escapeHtml(it.totalFormatted)}</td>
      </tr>
    `)
    .join('')
}

/**
 * Returns the placeholder names in an uploaded template that need manual input for a bill.
 * Built-in tokens (customer, totals, items, amount in words...) are filled automatically.
 */
export function getTemplateFields(templateHtml) {
  let html = String(templateHtml || '')
  if (!html.trim()) return []
  // Remove item loops so item-only tokens are not treated as bill fields.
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

function lookupToken(map, rawKey) {
  const key = String(rawKey || '').trim()
  if (!key) return undefined
  if (Object.hasOwn(map, key)) return map[key]
  const lower = key.toLowerCase()
  const matchedKey = Object.keys(map).find(k => k.toLowerCase() === lower)
  return matchedKey ? map[matchedKey] : undefined
}

function renderIfBlocks(html, context) {
  return html.replace(/\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/gi, (_match, key, block) => {
    const val = lookupToken(context, key)
    const truthy = Boolean(val && val !== '0' && val !== '0.00' && val !== '₹0.00' && val !== '—')
    return truthy ? block : ''
  })
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function twoDigitWords(n) {
  if (n < 20) return ONES[n]
  const tens = TENS[Math.floor(n / 10)]
  const ones = ONES[n % 10]
  return ones ? `${tens} ${ones}` : tens
}

function threeDigitWords(n) {
  const hundred = Math.floor(n / 100)
  const rest = n % 100
  const parts = []
  if (hundred) parts.push(`${ONES[hundred]} Hundred`)
  if (rest) parts.push(twoDigitWords(rest))
  return parts.join(' ')
}

/** Convert a number to Indian numbering words, e.g. 18390 → "Eighteen Thousand Three Hundred Ninety" */
function numberToIndianWords(value) {
  let n = Math.floor(Math.abs(Number(value) || 0))
  if (n === 0) return 'Zero'
  const parts = []
  const crore = Math.floor(n / 10000000)
  n %= 10000000
  const lakh = Math.floor(n / 100000)
  n %= 100000
  const thousand = Math.floor(n / 1000)
  n %= 1000
  if (crore) parts.push(`${numberToIndianWords(crore)} Crore`)
  if (lakh) parts.push(`${twoDigitWords(lakh)} Lakh`)
  if (thousand) parts.push(`${twoDigitWords(thousand)} Thousand`)
  if (n) parts.push(threeDigitWords(n))
  return parts.join(' ')
}

/** Parse a formatted amount like "₹18,390.00" or -500 and return the Indian rupee words. */
function formatAmountInWords(raw) {
  const rawStr = String(raw ?? '').trim()
  const isNegative = rawStr.startsWith('-')
  const cleaned = rawStr.replace(/[^0-9.]/g, '')
  const num = Number.parseFloat(cleaned)
  if (!Number.isFinite(num)) return ''
  // Work in whole paise so rounding never gives "100 paise".
  const totalPaise = Math.round(Math.abs(num) * 100)
  const rupees = Math.floor(totalPaise / 100)
  const paise = totalPaise % 100
  const prefix = isNegative && totalPaise > 0 ? 'Minus ' : ''
  const rupeeWords = `${prefix}Indian Rupees ${numberToIndianWords(rupees)}`
  return paise > 0
    ? `${rupeeWords} and ${numberToIndianWords(paise)} paise Only`
    : `${rupeeWords} Only`
}

function buildTotalQuantity(items = []) {
  if (items.length === 0) return ''
  const unitMap = new Map()
  for (const it of items) {
    const rawUnit = String(it.unit || '').trim()
    if (!rawUnit) continue
    const key = rawUnit.toLowerCase()
    if (!unitMap.has(key)) unitMap.set(key, rawUnit)
  }
  // Do not add quantities with different units together.
  if (unitMap.size > 1) return ''
  const rawTotal = items.reduce((sum, it) => sum + (Number.parseFloat(it.qty ?? it.quantity ?? 0) || 0), 0)
  const total = Math.round(rawTotal * 1000) / 1000
  const unit = unitMap.values().next().value || ''
  return unit ? `${total} ${unit}` : String(total)
}

const GST_STATE_CODES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan',
  '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '28': 'Andhra Pradesh',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
}

function resolveStateFromGstin(gstin) {
  const code = String(gstin || '').trim().slice(0, 2)
  return GST_STATE_CODES[code] || ''
}

function parseAddressParts(rawAddress, gstin = '', explicitCity = '', explicitState = '', explicitPincode = '') {
  const raw = String(rawAddress || '').trim()
  let pincode = String(explicitPincode || '').trim()
  let cleaned = raw
  if (!pincode && raw) {
    const pinMatch = /\b(\d{6})\b/.exec(raw)
    if (pinMatch) {
      pincode = pinMatch[1]
      cleaned = raw.replace(pinMatch[0], '').trim()
      while (cleaned.endsWith(',') || cleaned.endsWith('-') || cleaned.endsWith(' ')) {
        cleaned = cleaned.slice(0, -1)
      }
      cleaned = cleaned.trim()
    }
  }

  const parts = cleaned
    .split(/[\n,]+/)
    .map(s => s.trim())
    .filter(Boolean)

  let state = String(explicitState || '').trim()
  let city = String(explicitCity || '').trim()

  if (!state && parts.length >= 2) {
    state = parts.at(-1)
  }
  if (!state) {
    state = resolveStateFromGstin(gstin)
  }

  // Only a multi-line address separates a city line. A single line is street text
  // and must not be repeated as the city.
  if (!city && parts.length >= 2) {
    city = parts.at(-2)
  }

  const streetCount = Math.max(0, parts.length - (parts.length >= 2 ? 2 : 0))
  const line1 = parts.slice(0, Math.min(1, streetCount)).join(', ') || raw
  const line2 = parts.slice(1, streetCount).join(', ')

  return {
    full: raw,
    line1,
    line2,
    city,
    state,
    pincode,
  }
}

function renderEachItemsBlocks(html, items, options = {}) {
  const { preferGrossTaxable = false } = options
  const expandItems = (_match, block) => {
    if (!Array.isArray(items) || items.length === 0) return ''
    return items
      .map((item, index) => {
        const lineTotalVal = item.totalFormatted || item.amount || ''
        const qtyNum = Number.parseFloat(item.quantity ?? item.qty ?? 0)
        const priceNum = Number.parseFloat(item.price ?? 0)
        const rawGross = item.grossAmount ?? item.gross_amount
        let grossAmountVal = lineTotalVal
        if (rawGross !== undefined && rawGross !== '') {
          grossAmountVal = rawGross
        } else if (Number.isFinite(qtyNum) && Number.isFinite(priceNum)) {
          grossAmountVal = formatINR(qtyNum * priceNum)
        }
        const rawDiscount = item.discount || item.discountFormatted || ''
        let discountVal = rawDiscount
        if (typeof rawDiscount === 'number') {
          discountVal = rawDiscount > 0.01 ? formatINR(rawDiscount) : ''
        } else if (typeof rawDiscount === 'string') {
          discountVal = rawDiscount.replace(/^\s*-\s*/, '').trim()
          if (/^[^\d]*$/.test(discountVal) || /^[^\d]*0+(?:\.0+)?$/.test(discountVal)) discountVal = ''
        }
        const itemScope = {
          index: index + 1,
          ...item,
          officialHsn: item.officialHsn || item.official_hsn || item.hsn || item.hsn_code || '',
          official_hsn: item.official_hsn || item.officialHsn || item.hsn || item.hsn_code || '',
          grossAmount: grossAmountVal,
          gross_amount: grossAmountVal,
          discount: discountVal,
          discountFormatted: discountVal,
          product_name: item.product_name || item.name || item.description,
          productName: item.productName || item.name || item.description,
          description: item.description || item.name,
          quantity: item.quantity ?? item.qty,
          unit: item.unit || '',
          unitPrice: item.unitPrice || item.rateFormatted,
          unit_price: item.unit_price || item.rateFormatted,
          lineTotal: item.lineTotal || lineTotalVal,
          taxable_amount: preferGrossTaxable ? grossAmountVal : (item.taxable_amount || lineTotalVal),
          taxableAmount: preferGrossTaxable ? grossAmountVal : (item.taxableAmount || lineTotalVal),
        }
        const withConditionals = renderIfBlocks(block, itemScope)
        return withConditionals.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key) => {
          const val = lookupToken(itemScope, key)
          return val === undefined ? m : escapeHtml(val)
        })
      })
      .join('')
  }

  return html
    .replace(/\{\{#each\s+(?:items|line_items)\}\}([\s\S]*?)\{\{\/each\}\}/gi, expandItems)
    .replace(/\{\{#(items|line_items)\}\}([\s\S]*?)\{\{\/\1\}\}/gi, (_m, _tag, block) => expandItems(_m, block))
}

/**
 * Builds the map of auto-filled token values from bill/customer/shop data and calculations.
 */
export function buildTokenMap(data) {
  const items = Array.isArray(data?.items) ? data.items : []
  const firstItem = items[0] || {}
  const firstHsn = firstItem.officialHsn || firstItem.official_hsn || firstItem.hsn || firstItem.hsn_code || ''
  const amountInWords = data?.amountInWords || formatAmountInWords(data?.total)
  const taxAmountInWords = data?.taxAmountInWords || formatAmountInWords(data?.taxAmount)
  const totalQuantity = data?.totalQuantity || buildTotalQuantity(items)
  let rawTotalDiscount = data?.totalDiscount
  if (typeof rawTotalDiscount === 'number') {
    rawTotalDiscount = rawTotalDiscount > 0.01 ? formatINR(rawTotalDiscount) : ''
  }
  if (rawTotalDiscount === undefined) rawTotalDiscount = data?.discount
  const totalDiscountVal = rawTotalDiscount && !/^[^\d]*0+(?:\.0+)?$/.test(String(rawTotalDiscount))
    ? rawTotalDiscount
    : ''
  const supplierAddr = parseAddressParts(data?.shopAddress, data?.shopGstin, data?.shopCity, data?.shopState, data?.shopPincode)
  const buyerAddr = parseAddressParts(data?.customerAddress, data?.customerGstin, data?.customerCity, data?.customerState, data?.customerPincode)
  const rawCustomFields = data?.customFields || data?.custom_fields || data?.template_fields || {}
  const cf = (rawCustomFields && typeof rawCustomFields === 'object' && !Array.isArray(rawCustomFields)) ? rawCustomFields : {}
  const shopStateCode = String(
    cf.shop_state_code || cf.shopStateCode || data?.shopStateCode || extractCodeFromGstin(data?.shopGstin) || resolveStateCode(supplierAddr.state) || ''
  ).trim()
  const customerStateCode = String(
    cf.customer_state_code || cf.customerStateCode || data?.customerStateCode || extractCodeFromGstin(data?.customerGstin) || resolveStateCode(buyerAddr.state) || ''
  ).trim()

  return {
    shopName: data?.shopName,
    shop_name: data?.shopName,
    companyName: data?.shopName,
    supplier_name: data?.shopName,
    supplierName: data?.shopName,
    shopGstin: data?.shopGstin,
    shop_gstin: data?.shopGstin,
    companyGstin: data?.shopGstin,
    supplier_gstin: data?.shopGstin,
    gstin: data?.shopGstin,
    shopPhone: data?.shopPhone,
    shop_phone: data?.shopPhone,
    supplier_phone: data?.shopPhone,
    shopEmail: data?.shopEmail,
    shop_email: data?.shopEmail,
    shopState: supplierAddr.state,
    shop_state: supplierAddr.state,
    shopStateCode,
    shop_state_code: shopStateCode,
    shopAddress: supplierAddr.full,
    shop_address: supplierAddr.full,
    supplier_address: supplierAddr.full,
    supplier_address_line1: data?.shopAddressLine1 || supplierAddr.line1,
    supplier_address_line2: data?.shopAddressLine2 || supplierAddr.line2,
    supplier_city: supplierAddr.city,
    supplier_state: supplierAddr.state,
    supplier_pincode: supplierAddr.pincode,
    invoiceId: data?.invoiceId,
    invoice_id: data?.invoiceId,
    invoiceNo: data?.invoiceId,
    billNo: data?.invoiceId,
    billNumber: data?.invoiceId,
    bill_number: data?.invoiceId,
    orderNumber: data?.orderNumber,
    order_number: data?.orderNumber,
    quoteNumber: data?.quoteNumber,
    quote_number: data?.quoteNumber,
    ...(data?.isQuote
      ? {
          orderNo: data?.orderNumber,
          order_no: data?.orderNumber,
          referenceNo: data?.quoteNumber,
          reference_no: data?.quoteNumber,
          orderDate: data?.date,
          order_date: data?.date,
        }
      : {}),
    date: data?.date,
    invoiceDate: data?.date,
    invoice_date: data?.date,
    dueDate: data?.dueDate,
    due_date: data?.dueDate,
    terms: data?.terms || data?.dueDate,
    paymentTerms: data?.terms || data?.dueDate,
    payment_terms: data?.terms || data?.dueDate,
    status: data?.status,
    customerId: data?.customerId,
    customer_id: data?.customerId,
    customerName: data?.customerName,
    customer_name: data?.customerName,
    buyer_name: data?.customerName,
    buyerName: data?.customerName,
    customerCompany: data?.customerCompany,
    customer_company: data?.customerCompany,
    buyer_company: data?.customerCompany,
    customerPhone: data?.customerPhone,
    customer_phone: data?.customerPhone,
    buyer_phone: data?.customerPhone,
    customerEmail: data?.customerEmail,
    customer_email: data?.customerEmail,
    customerAddress: buyerAddr.full,
    customer_address: buyerAddr.full,
    buyer_address: buyerAddr.full,
    customerState: buyerAddr.state,
    customer_state: buyerAddr.state,
    customerStateCode,
    customer_state_code: customerStateCode,
    buyer_city: buyerAddr.city,
    buyer_state: buyerAddr.state,
    buyer_pincode: buyerAddr.pincode,
    customerGstin: data?.customerGstin,
    customer_gstin: data?.customerGstin,
    buyer_gstin: data?.customerGstin,
    subtotal: data?.subtotal,
    total_taxable_amount: data?.subtotal,
    totalTaxableAmount: data?.subtotal,
    grossSubtotal: data?.grossSubtotal,
    discount: data?.discount,
    totalDiscount: totalDiscountVal,
    total_discount: totalDiscountVal,
    taxRate: data?.taxRate,
    tax_rate: data?.taxRate,
    halfTaxRate: data?.halfTaxRate,
    cgst: data?.cgst,
    cgst_amount: data?.cgst,
    sgst: data?.sgst,
    sgst_amount: data?.sgst,
    igst: data?.igst || '₹0.00',
    igst_amount: data?.igst || '₹0.00',
    isInterState: data?.isInterState ? 'true' : '',
    isIntraState: data?.isIntraState ? 'true' : '',
    cess_amount: data?.cess || '₹0.00',
    cess_non_advol_amount: data?.cessNonAdvol || '₹0.00',
    other_amount: data?.otherAmount || '₹0.00',
    otherAmount: data?.otherAmount || '₹0.00',
    tax: data?.taxAmount,
    taxAmount: data?.taxAmount,
    tax_amount: data?.taxAmount,
    total: data?.total,
    totalAmount: data?.total,
    total_amount: data?.total,
    total_invoice_amount: data?.total,
    totalInvoiceAmount: data?.total,
    notes: data?.notes,
    remarks: data?.notes,
    billType: data?.billType,
    bill_type: data?.billType,
    hsn: firstHsn,
    hsn_code: firstHsn,
    officialHsn: firstHsn,
    official_hsn: firstHsn,
    amountInWords,
    amount_in_words: amountInWords,
    taxAmountInWords,
    tax_amount_in_words: taxAmountInWords,
    totalQuantity,
    total_quantity: totalQuantity,
  }
}

/**
 * Returns only the template fields that need manual input for the given bill data.
 * Built-in system tokens filled from bill/customer/shop/calculations are excluded.
 */
export function getManualTemplateFields(templateHtml, data) {
  const candidates = getTemplateFields(templateHtml)
  const tokenMap = buildTokenMap(data || {})
  const systemKeys = new Set(Object.keys(tokenMap).map(k => k.toLowerCase()))
  return candidates.filter(key => !systemKeys.has(String(key).toLowerCase()))
}

// Some custom templates have no discount column or placeholder. When such a
// template is used for a bill or quote that has a discount, add one discount
// row so the discount is visible. When there is no discount, leave it as is.
function templateShowsDiscount(html) {
  const tokens = String(html || '').match(/\{\{[^{}]*\}\}/g) || []
  return tokens.some((token) => /discount|other_?amount/i.test(token))
}

function addDiscountRowToCustomHtml(html, discountText) {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const tables = Array.from(doc.querySelectorAll('table'))
    const table = doc.querySelector('table.goods')
      || tables.find((t) => /amount/i.test(t.querySelector('thead')?.textContent || '') && t.querySelectorAll('tbody tr').length > 0)
      || tables.find((t) => t.querySelectorAll('tbody tr').length > 0)
    const tbody = table?.querySelector('tbody')
    if (!tbody) return html

    const headerRow = table.querySelector('thead tr')
    const columnCount = headerRow
      ? Array.from(headerRow.children).reduce((sum, cell) => sum + (Number.parseInt(cell.getAttribute('colspan'), 10) || 1), 0)
      : 1
    const row = doc.createElement('tr')
    row.className = 'ws-auto-discount'
    const labelCell = doc.createElement('td')
    if (columnCount > 1) labelCell.setAttribute('colspan', String(columnCount - 1))
    labelCell.setAttribute('style', 'text-align:right;font-weight:700')
    labelCell.textContent = 'Discount'
    const valueCell = doc.createElement('td')
    valueCell.setAttribute('style', 'text-align:right;font-weight:700')
    valueCell.textContent = discountText
    row.appendChild(labelCell)
    row.appendChild(valueCell)

    const anchor = Array.from(tbody.querySelectorAll('tr')).find((tr) => /\b(total|fill)\b/.test(tr.className || ''))
    if (anchor) {
      anchor.before(row)
    } else {
      tbody.appendChild(row)
    }
    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`
  } catch {
    return html
  }
}

/**
 * Adds a discount row to rendered custom-template HTML when the template has no
 * discount placeholder. Pass an empty discountText when there is no discount.
 */
export function applyAutoDiscountRow(renderedHtml, templateHtml, discountText) {
  if (!renderedHtml || !discountText) return renderedHtml
  if (templateShowsDiscount(templateHtml)) return renderedHtml
  return addDiscountRowToCustomHtml(renderedHtml, discountText)
}

/**
 * Renders a user-uploaded HTML/HBS invoice template with invoice data and sanitizes unsafe scripts.
 */
export function renderCustomBillTemplate(templateHtml, data) {
  const rawHtml = String(templateHtml || '')
  if (!rawHtml.trim()) return ''

  const items = Array.isArray(data.items) ? data.items : []
  const itemsRowsHtml = buildItemRowsHtml(items)
  const tokenMap = buildTokenMap(data)
  const usesOtherAmount = /\{\{\s*other_?amount\s*\}\}/i.test(rawHtml)
  // Templates that subtract discount via {{other_amount}} must show gross amount
  // in Taxable Amount / Tot. Tax'ble Amt so (gross - discount = total).
  if (usesOtherAmount && data?.grossSubtotal) {
    tokenMap.total_taxable_amount = data.grossSubtotal
    tokenMap.totalTaxableAmount = data.grossSubtotal
  }
  const existingKeysLower = new Set(Object.keys(tokenMap).map(k => k.toLowerCase()))

  // Values typed by the user for placeholders that are specific to this template.
  const customFields = data.customFields || data.custom_fields || data.template_fields || {}
  if (customFields && typeof customFields === 'object' && !Array.isArray(customFields)) {
    for (const [key, val] of Object.entries(customFields)) {
      if (/^\w+$/.test(key) && !existingKeysLower.has(key.toLowerCase())) {
        tokenMap[key] = val
        existingKeysLower.add(key.toLowerCase())
      }
    }
  }

  let output = renderEachItemsBlocks(rawHtml, items, { preferGrossTaxable: usesOtherAmount })
  output = renderIfBlocks(output, tokenMap)
  const hasSurvivingIgstOrTaxToken = /\{\{\s*(?:igst(?:_?amount)?|tax(?:_?amount)?)\s*\}\}/i.test(output)

  // Replace raw HTML table rows token without escaping HTML tags
  output = output.replace(/\{\{\{?\s*(items|itemsRows|items_rows)\s*\}?\}\}/gi, itemsRowsHtml)

  // Replace both triple-brace and double-brace scalar placeholders in a single pass
  // so inserted values (including manual fields with token-like text) are never re-processed.
  output = output.replace(/\{\{\{\s*(\w+)\s*\}\}\}|\{\{\s*(\w+)\s*\}\}/g, (_match, tripleKey, doubleKey) => {
    const val = lookupToken(tokenMap, tripleKey || doubleKey)
    return val === undefined ? '' : escapeHtml(val)
  })

  // Ensure existing CGST/SGST-only templates still show IGST on inter-state invoices.
  if (data?.isInterState && !hasSurvivingIgstOrTaxToken) {
    const igstDisplay = escapeHtml(data?.igst || '₹0.00')
    let rawRate = String(data?.taxRate ?? '').trim()
    while (rawRate.endsWith('%')) rawRate = rawRate.slice(0, -1)
    const igstRateDisplay = rawRate ? escapeHtml(`${rawRate}%`) : ''
    const igstLabel = igstRateDisplay ? `IGST (${igstRateDisplay})` : 'IGST'
    const parseColspan = (cell) => {
      const raw = Number.parseInt(cell.getAttribute('colspan') || '1', 10)
      return Number.isFinite(raw) && raw > 0 ? raw : 1
    }
    const TOTAL_LABELS = ['sub total', 'subtotal', 'taxable amount', 'taxable value', 'total amount', 'grand total', 'total']
    const isAmountSuffix = (rest) => !rest || /^[₹$€£@\d.,%()\-–:\s/]+$/.test(rest)
    const isTotalCellLabel = (text) => {
      const norm = text.trim().toLowerCase()
      return TOTAL_LABELS.some(lbl => {
        if (!norm.startsWith(lbl)) return false
        return isAmountSuffix(norm.slice(lbl.length).trim())
      })
    }
    const isTaxCellLabel = (text, prefix) => {
      let norm = text.trim().toLowerCase()
      if (norm.startsWith('add:') || norm.startsWith('add ')) norm = norm.slice(4).trim()
      if (!norm.startsWith(prefix)) return false
      let rest = norm.slice(prefix.length).trim()
      if (rest.startsWith('amount')) rest = rest.slice(6).trim()
      else if (rest.startsWith('amt')) rest = rest.slice(3).trim()
      return isAmountSuffix(rest)
    }
    const isWholeDocForAnchor = /<html[\s>]/i.test(output)
    const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null
    if (parser) {
      const doc = parser.parseFromString(output, 'text/html')
      const rows = Array.from(doc.querySelectorAll('tr'))
      const rowMatches = (tr, matcher) => {
        const cells = Array.from(tr.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH')
        return cells.some(c => matcher((c.textContent || '').replace(/\s+/g, ' ').trim()))
      }
      const pickInnermostLast = (predicate) => {
        const matched = rows.filter(predicate)
        const innermost = matched.filter(r => !matched.some(other => other !== r && r.contains(other)))
        return innermost.length > 0 ? innermost[innermost.length - 1] : null
      }
      const sgstRow = pickInnermostLast(r => rowMatches(r, t => isTaxCellLabel(t, 'sgst')))
      const cgstRow = sgstRow ? null : pickInnermostLast(r => rowMatches(r, t => isTaxCellLabel(t, 'cgst')))
      const totalRow = (sgstRow || cgstRow) ? null : pickInnermostLast(r => rowMatches(r, isTotalCellLabel))
      const anchorRow = sgstRow || cgstRow || totalRow
      if (anchorRow && anchorRow.parentNode) {
        const directCells = Array.from(anchorRow.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH')
        const totalCols = directCells.reduce((sum, cell) => sum + parseColspan(cell), 0)
        const labelColspan = Math.max(1, totalCols - 1)
        const igstTr = doc.createElement('tr')
        const labelTd = doc.createElement('td')
        labelTd.setAttribute('colspan', String(labelColspan))
        labelTd.setAttribute('style', 'padding:4px 8px;font-weight:600;')
        labelTd.textContent = igstLabel
        const valTd = doc.createElement('td')
        valTd.setAttribute('style', 'padding:4px 8px;text-align:right;font-weight:600;')
        valTd.textContent = data?.igst || '₹0.00'
        igstTr.appendChild(labelTd)
        igstTr.appendChild(valTd)
        const insertBefore = Boolean(totalRow) && /\b(?:Total\s*Amount|Grand\s*Total|Total)\b/i.test(anchorRow.textContent || '')
        if (insertBefore) {
          anchorRow.parentNode.insertBefore(igstTr, anchorRow)
        } else {
          anchorRow.parentNode.insertBefore(igstTr, anchorRow.nextSibling)
        }
        output = isWholeDocForAnchor
          ? `<!doctype html>${doc.documentElement.outerHTML}`
          : `${doc.head ? doc.head.innerHTML : ''}${doc.body.innerHTML}`
      }
    } else {
      const stripTags = (html) => html.replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ').trim()
      const findLastRowByCell = (matcher) => {
        const rows = []
        const lower = output.toLowerCase()
        let pos = 0
        while (pos < lower.length) {
          const start = lower.indexOf('<tr', pos)
          if (start < 0) break
          const end = lower.indexOf('</tr>', start)
          if (end < 0) break
          const rowHtml = output.slice(start, end + 5)
          const nestedStart = rowHtml.toLowerCase().indexOf('<tr', 3)
          if (nestedStart < 0) {
            rows.push(rowHtml)
          }
          pos = nestedStart >= 0 ? start + nestedStart : end + 5
        }
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          const row = rows[i]
          const cells = row.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || []
          if (cells.some(c => matcher(stripTags(c)))) return row
        }
        return null
      }
      const anchorRowHtml =
        findLastRowByCell(t => isTaxCellLabel(t, 'sgst')) ||
        findLastRowByCell(t => isTaxCellLabel(t, 'cgst')) ||
        findLastRowByCell(isTotalCellLabel)
      if (anchorRowHtml) {
        const cellMatches = Array.from(anchorRowHtml.matchAll(/<t[dh]\b([^>]*)>/gi))
        const totalCols = cellMatches.reduce((sum, m) => {
          const cs = /colspan\s*=\s*["']?(\d+)/i.exec(m[1])
          return sum + (cs ? Number(cs[1]) : 1)
        }, 0)
        const labelColspan = Math.max(1, totalCols - 1)
        const igstRow = `<tr><td colspan="${labelColspan}" style="padding:4px 8px;font-weight:600;">${igstLabel}</td><td style="padding:4px 8px;text-align:right;font-weight:600;">${igstDisplay}</td></tr>`
        const insertBefore = /\b(?:Total\s*Amount|Grand\s*Total|Total)\b/i.test(anchorRowHtml)
        const idx = output.lastIndexOf(anchorRowHtml)
        if (idx >= 0) {
          const replacement = insertBefore ? `${igstRow}${anchorRowHtml}` : `${anchorRowHtml}${igstRow}`
          output = output.slice(0, idx) + replacement + output.slice(idx + anchorRowHtml.length)
        }
      }
    }
  }

  const isWholeDocument = /<html[\s>]/i.test(output)
  const sanitized = DOMPurify.sanitize(output, {
    WHOLE_DOCUMENT: isWholeDocument,
    FORCE_BODY: !isWholeDocument,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
  })

  if (isWholeDocument || /<html[\s>]/i.test(sanitized)) {
    return sanitized
  }
  return `<!doctype html><html><head><meta charset="utf-8" /><style>body{margin:0;padding:24px;font-family:'Inter','Segoe UI',Arial,sans-serif;color:#0f172a;background:#fff;}@media print{@page{margin:12mm;}body{padding:0;}}</style></head><body>${sanitized}</body></html>`
}
