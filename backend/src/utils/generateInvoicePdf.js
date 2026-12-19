import PDFDocument from 'pdfkit'
import { getProductHsnMap } from '../lib/productCache.js'
import {
  parseItemsArray,
  mergeLineItemMetadata,
  getExplicitLineDiscount,
  resolveInvoiceLinePresentation
} from '../lib/packDisplay.js'

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────
function escapeHtml(str) {
  if (str === null || str === undefined) return ''
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

const parseItems = parseItemsArray

function INR(v) {
  return '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDate(d) {
  if (!d) return '—'
  try {
    return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
  } catch { return String(d) }
}

function resolveDocumentNumber({ quote, bill, isQuote }) {
  let quoteNumFound = quote.quote_number || bill.quote_number || ''
  if (!quoteNumFound && (quote.quote_id || bill.quote_id)) {
    const qid = quote.quote_id || bill.quote_id
    quoteNumFound = String(qid).startsWith('QT-') ? String(qid) : `QT-${qid}`
  }
  if (!quoteNumFound && (quote.notes || bill.notes)) {
    const notesStr = String(quote.notes || bill.notes || '')
    const match = /QT-[A-Z0-9]+/i.exec(notesStr)
    if (match) quoteNumFound = match[0].toUpperCase()
  }
  if (!quoteNumFound && (quote.id || !bill.id)) {
    if (quote.id) {
      const qStr = String(quote.id)
      quoteNumFound = qStr.startsWith('QT-') ? qStr : `QT-${qStr}`
    } else {
      quoteNumFound = 'QT-820332'
    }
  }

  if (isQuote) {
    return quoteNumFound || `QT-${quote.id || '820332'}`
  }
  if (bill.bill_number) {
    return bill.bill_number
  }
  if (bill.id) {
    return `INV-${String(bill.id).padStart(5, '0')}`
  }
  return 'INV-10001'
}

function resolveExplicitTaxValues(doc, quote, bill) {
  const rawTaxAmt = doc.tax_amount ?? doc.taxAmount ?? quote?.tax_amount ?? bill?.tax_amount
  const hasExplicitTaxAmt = rawTaxAmt !== undefined && rawTaxAmt !== null && rawTaxAmt !== '' && !Number.isNaN(Number.parseFloat(rawTaxAmt))
  const explicitTaxAmt = hasExplicitTaxAmt ? Number.parseFloat(rawTaxAmt) : 0

  const rawTaxRate = doc.tax_rate ?? doc.taxRate ?? quote?.tax_rate ?? bill?.tax_rate
  const explicitTaxRate = (rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '' && !Number.isNaN(Number.parseFloat(rawTaxRate)))
    ? Number.parseFloat(rawTaxRate)
    : null

  return { explicitTaxAmt, explicitTaxRate }
}

function computeInvoiceTaxAmount(explicitTaxAmt, explicitTaxRate, tempTaxable, explicitTotalAmount) {
  if (explicitTaxAmt > 0) return explicitTaxAmt
  if (explicitTaxRate !== null && explicitTaxRate > 0) {
    return tempTaxable * (explicitTaxRate / 100)
  }
  if (explicitTotalAmount > 0 && explicitTotalAmount > tempTaxable) {
    return explicitTotalAmount - tempTaxable
  }
  return 0
}

function calculateInvoiceEffectiveTaxRate(explicitTaxRate, taxAmt, taxableSubtotal) {
  if (explicitTaxRate !== null && explicitTaxRate !== undefined && !Number.isNaN(explicitTaxRate) && explicitTaxRate >= 0) {
    return explicitTaxRate
  }
  if (taxAmt > 0 && taxableSubtotal > 0) {
    return Math.round((taxAmt / taxableSubtotal) * 100)
  }
  return 0
}

function calculateInvoiceTotals({ items, doc, quote, bill }) {
  const grossSubtotal = items.reduce((s, li) => {
    const q = Number.parseFloat(li.qty || li.quantity || 1)
    const p = Number.parseFloat(li.price || li.rate || 0)
    return s + (p * q)
  }, 0)

  const lineDiscounts = items.reduce((s, li) => s + getExplicitLineDiscount(li), 0)
  const explicitDiscount = Number.parseFloat(doc.discount || doc.discount_amount || quote?.discount || bill?.discount || 0)
  const explicitTotalAmount = Number.parseFloat(doc.amount || doc.total_amount || 0)

  const { explicitTaxAmt, explicitTaxRate } = resolveExplicitTaxValues(doc, quote, bill)

  const tempDiscount = Math.max(explicitDiscount, lineDiscounts)
  const tempTaxable = Math.max(0, grossSubtotal - tempDiscount)
  const taxAmt = computeInvoiceTaxAmount(explicitTaxAmt, explicitTaxRate, tempTaxable, explicitTotalAmount)

  const grossTotalWithTax = grossSubtotal + taxAmt
  const diffDiscount = (grossTotalWithTax > 0 && explicitTotalAmount > 0 && grossTotalWithTax > explicitTotalAmount + 0.01)
    ? (grossTotalWithTax - explicitTotalAmount)
    : 0
  const totalDiscount = Math.max(explicitDiscount, lineDiscounts, diffDiscount)
  const taxableSubtotal = Math.max(0, grossSubtotal - totalDiscount)
  const totalAmount = explicitTotalAmount > 0 ? explicitTotalAmount : (taxableSubtotal + taxAmt)

  const effectiveTaxRate = calculateInvoiceEffectiveTaxRate(explicitTaxRate, taxAmt, taxableSubtotal)
  const halfTaxRate = effectiveTaxRate > 0 ? (effectiveTaxRate / 2).toFixed(2).replace(/\.00$/, '') : '0'
  const cgst = taxAmt / 2
  const sgst = taxAmt / 2

  return {
    grossSubtotal,
    lineDiscounts,
    totalDiscount,
    taxableSubtotal,
    totalAmount,
    taxAmt,
    halfTaxRate,
    cgst,
    sgst
  }
}

function renderInvoiceItemRow(li, i, { items, grossSubtotal, lineDiscounts, totalDiscount, catalogMap, isQuote, halfTaxRate, taxAmt }) {
  const {
    hsnCode,
    prodName,
    subtext,
    displayQty,
    displayUnit,
    price,
    hasBenchmark,
    benchmarkRate,
    benchmarkLabel,
    lineTotalGross,
    itemDisc
  } = resolveInvoiceLinePresentation(li, i, {
    catalogMap,
    items,
    grossSubtotal,
    lineDiscounts,
    totalDiscount,
    isQuoteFlow: isQuote
  })

  const safeHsn = escapeHtml(hsnCode)
  const safeProdName = escapeHtml(prodName)
  const safeSubtext = escapeHtml(subtext)
  const safeDisplayUnit = escapeHtml(displayUnit)
  const safeBenchmarkLabel = escapeHtml(benchmarkLabel)

  return `<tr>
    <td style="font-weight:600;color:#475569;font-size:10.5px;font-family:monospace;padding:10px 12px;border:1px solid #cbd5e1;line-height:1.4">${safeHsn}</td>
    <td style="padding:10px 12px;border:1px solid #cbd5e1;line-height:1.4">
      <div style="font-weight:700;color:#0f172a;font-size:11.5px">${safeProdName}</div>
      ${safeSubtext ? `<div style="font-size:10.5px;color:#64748b;margin-top:2px">${safeSubtext}</div>` : ''}
    </td>
    <td style="text-align:center;font-weight:600;padding:10px 12px;border:1px solid #cbd5e1;font-size:11.5px;line-height:1.4">${displayQty} ${safeDisplayUnit}</td>
    <td style="text-align:right;padding:10px 12px;border:1px solid #cbd5e1;font-size:11.5px;line-height:1.4">
      <div style="font-weight:700;color:#0f172a;">${INR(hasBenchmark ? benchmarkRate : price)}</div>
      ${safeBenchmarkLabel ? `<div style="font-size:9px;color:#64748b;font-weight:500;">${safeBenchmarkLabel}</div>` : ''}
    </td>
    <td style="text-align:center;font-weight:700;padding:10px 12px;border:1px solid #cbd5e1;font-size:11.5px;line-height:1.4">${INR(lineTotalGross)}</td>
    <td style="text-align:right;font-weight:700;padding:10px 12px;border:1px solid #cbd5e1;font-size:11.5px;line-height:1.4;color:${itemDisc > 0.01 ? '#dc2626' : '#64748b'}">
      ${itemDisc > 0.01 ? `-${INR(itemDisc)}` : '—'}
    </td>
    <td style="text-align:right;font-size:10.5px;color:#475569;padding:10px 12px;border:1px solid #cbd5e1;line-height:1.4">
      ${taxAmt > 0 ? `CGST (${halfTaxRate}%) + SGST (${halfTaxRate}%)` : '-'}
    </td>
  </tr>`
}

// ─────────────────────────────────────────────
// HTML Builder  (mirrors BillPreview.jsx exactly)
// ─────────────────────────────────────────────
function buildInvoiceHtml({ quote = {}, bill = {}, billItems = [], shop = {}, catalogMap = {}, type = '' } = {}) {
  const notesStr = String(quote.notes || bill.notes || '')
  const hasQuoteRef = Boolean(
    type === 'quotation' ||
    quote.quote_number ||
    bill.quote_number ||
    quote.quote_id ||
    bill.quote_id ||
    /quotation|QT-[A-Z0-9]+/i.test(notesStr) ||
    (bill.order_number && /^ORD-/i.test(String(bill.order_number))) ||
    (quote.order_number && /^ORD-/i.test(String(quote.order_number)))
  )
  const isQuote = type === 'quotation' || (type !== 'invoice' && !bill.bill_number && !bill.id && Boolean(quote.id || quote.quote_number)) || (!bill.id && hasQuoteRef)
  const rawDocId = resolveDocumentNumber({ quote, bill, isQuote })
  const docId = escapeHtml(rawDocId)

  const orderId = escapeHtml(bill.order_number || quote.order_number || '')
  const bannerLabel = isQuote ? 'QUOTATION' : 'TAX INVOICE'
  const sectionTitle1 = isQuote ? '1. QUOTATION DETAILS' : '1. INVOICE DETAILS'
  const docTypeTitle = isQuote ? 'Commercial Quotation' : 'Tax Invoice'

  // Supplier
  const companyName = escapeHtml(shop.shop_name || shop.name || quote.shop_name || bill.shop_name || 'Workshop')
  const companyGstin = escapeHtml(shop.gstin || quote.shop_gstin || bill.shop_gstin || '')
  const companyPhone = escapeHtml(shop.phone || quote.shop_phone || bill.shop_phone || '')
  const companyAddress = escapeHtml(shop.address || quote.shop_address || bill.shop_address || '')

  // Customer
  const customerName = escapeHtml(quote.customer_name || bill.customer_name || '')
  const customerGstin = escapeHtml(quote.customer_gstin || bill.customer_gstin || '')
  const customerPhone = escapeHtml(quote.customer_phone || bill.customer_phone || '')
  const customerCompany = escapeHtml(quote.customer_company || bill.customer_company || '')
  const custStateStr = quote.customer_state ? `, ${quote.customer_state}` : ''
  const customerAddress = escapeHtml(quote.customer_address || bill.customer_address ||
    (quote.customer_city ? (quote.customer_city + custStateStr) : ''))

  const doc = { ...quote, ...bill }
  const rawItems = parseItems(billItems.length ? billItems : (bill.items || quote.line_items || []))
  const fallbackMetaItems = parseItems(bill.items || quote.line_items || [])
  const items = mergeLineItemMetadata(rawItems, fallbackMetaItems)

  const {
    grossSubtotal,
    lineDiscounts,
    totalDiscount,
    taxableSubtotal,
    totalAmount,
    taxAmt,
    halfTaxRate,
    cgst,
    sgst
  } = calculateInvoiceTotals({ items, doc, quote, bill })

  const issueDate = fmtDate(doc.issue_date || doc.created_at)
  const dueDate = fmtDate(doc.valid_until || doc.due_date)

  const rowsHtml = items.length > 0
    ? items.map((li, i) => renderInvoiceItemRow(li, i, {
        items,
        grossSubtotal,
        lineDiscounts,
        totalDiscount,
        catalogMap,
        isQuote: hasQuoteRef,
        halfTaxRate,
        taxAmt
      })).join('')
    : '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px">No line items found</td></tr>'

  const totalsHtml = `
    <div style="display:flex;border:1px solid #cbd5e1;background:#f8fafc;margin-bottom:20px;text-align:center;width:100%">
      ${totalDiscount > 0 ? `
      <div style="flex:1;padding:8px 3px;border-right:1px solid #cbd5e1;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#64748b;text-transform:uppercase;white-space:nowrap;overflow:hidden">Gross Subtotal</div>
        <div style="font-size:11px;font-weight:800;color:#0f172a;margin-top:2px;white-space:nowrap;overflow:hidden">${INR(grossSubtotal)}</div>
      </div>
      <div style="flex:1;padding:8px 3px;border-right:1px solid #cbd5e1;background:#fef2f2;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#991b1b;text-transform:uppercase;white-space:nowrap;overflow:hidden">Total Discount</div>
        <div style="font-size:11px;font-weight:800;color:#dc2626;margin-top:2px;white-space:nowrap;overflow:hidden">- ${INR(totalDiscount)}</div>
      </div>
      ` : ''}
      <div style="flex:1;padding:8px 3px;border-right:1px solid #cbd5e1;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#64748b;text-transform:uppercase;white-space:nowrap;overflow:hidden">Tot. Tax'ble Amt</div>
        <div style="font-size:11px;font-weight:800;color:#0f172a;margin-top:2px;white-space:nowrap;overflow:hidden">${INR(taxableSubtotal)}</div>
      </div>
      ${taxAmt > 0 ? `
      <div style="flex:1;padding:8px 3px;border-right:1px solid #cbd5e1;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#64748b;text-transform:uppercase;white-space:nowrap;overflow:hidden">CGST Amt</div>
        <div style="font-size:11px;font-weight:800;color:#0f172a;margin-top:2px;white-space:nowrap;overflow:hidden">${INR(cgst)}</div>
      </div>
      <div style="flex:1;padding:8px 3px;border-right:1px solid #cbd5e1;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#64748b;text-transform:uppercase;white-space:nowrap;overflow:hidden">SGST Amt</div>
        <div style="font-size:11px;font-weight:800;color:#0f172a;margin-top:2px;white-space:nowrap;overflow:hidden">${INR(sgst)}</div>
      </div>
      ` : ''}
      <div style="flex:1;padding:8px 3px;background:#0f172a;min-width:0">
        <div style="font-size:8.5px;font-weight:800;color:#94a3b8;text-transform:uppercase;white-space:nowrap;overflow:hidden">${isQuote ? 'Total Quote.Amt' : 'Total Inv.Amt'}</div>
        <div style="font-size:12px;font-weight:800;color:#ffffff;margin-top:2px;white-space:nowrap;overflow:hidden">${INR(totalAmount)}</div>
      </div>
    </div>
  `

  let gstinPart = ''
  if (companyGstin) {
    const dotStr = companyPhone ? '· ' : ''
    gstinPart = `${dotStr}GSTIN: ${companyGstin.toUpperCase()}`
  }

  let validUntilHtml = ''
  if (isQuote) {
    validUntilHtml = `Valid Until: <strong>${dueDate}</strong><br/>`
  } else if (doc.due_date) {
    validUntilHtml = `Due: <strong>${fmtDate(doc.due_date)}</strong><br/>`
  }

  let validOrGstinBox = ''
  if (isQuote) {
    validOrGstinBox = `<div><span class="meta-lbl">Valid Until</span><span class="meta-val">${dueDate}</span></div>`
  } else if (companyGstin) {
    validOrGstinBox = `<div><span class="meta-lbl">Company GSTIN</span><span class="meta-val">${companyGstin.toUpperCase()}</span></div>`
  }

  const barcodePart = String(docId).replace(/\D/g, '') || '112157195020'

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8"/>
  <meta name="format-detection" content="telephone=no, date=no, address=no, email=no" />
  <title>${docId}</title>
  <style>
    @page { margin: 0; size: A4; }
    * { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact!important; print-color-adjust:exact!important; color-adjust:exact!important; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    a[href^="tel"], a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; pointer-events: none !important; cursor: default !important; }
    body { font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background:#ffffff; color:#0f172a; padding:20px; -webkit-print-color-adjust:exact!important; print-color-adjust:exact!important; }
    .page { max-width:800px; margin:0 auto; border:1px solid #cbd5e1; border-radius:12px; overflow:hidden; background:#ffffff; }
    .banner { background:#1e3a8a!important; background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#3d68f5 100%)!important; padding:36px 44px 32px; display:flex; justify-content:space-between; align-items:flex-start; position:relative; overflow:hidden; color:#ffffff!important; -webkit-print-color-adjust:exact!important; print-color-adjust:exact!important; }
    .banner::before { content:''; position:absolute; top:-40px; right:-40px; width:180px; height:180px; background:rgba(255,255,255,0.12)!important; border-radius:50%; pointer-events:none; -webkit-print-color-adjust:exact!important; display:block!important; }
    .banner::after  { content:''; position:absolute; bottom:-60px; right:60px; width:130px; height:130px; background:rgba(255,255,255,0.08)!important; border-radius:50%; pointer-events:none; -webkit-print-color-adjust:exact!important; display:block!important; }
    .bl { position:relative; z-index:1; }
    .br { text-align:right; position:relative; z-index:1; }
    .co-name { font-size:24px; font-weight:800; color:#ffffff!important; margin-bottom:6px; letter-spacing:-0.03em; }
    .co-meta { font-size:12.5px; color:rgba(255,255,255,0.85)!important; line-height:1.6; }
    .inv-lbl { font-size:11px; font-weight:800; color:rgba(255,255,255,0.75)!important; letter-spacing:0.18em; text-transform:uppercase; margin-bottom:6px; }
    .inv-num { font-size:30px; font-weight:900; color:#ffffff!important; line-height:1.1; margin-bottom:8px; }
    .inv-meta { font-size:12px; color:rgba(255,255,255,0.9)!important; line-height:1.7; }
    .body { padding:28px 40px; }
    .sec { font-size:12px; font-weight:800; color:#334155; text-transform:uppercase; letter-spacing:0.05em; margin:20px 0 10px; border-bottom:1px solid #e2e8f0; padding-bottom:4px; }
    .meta-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; background:#f8fafc!important; border:1px solid #cbd5e1; border-radius:6px; padding:12px 16px; font-size:12px; margin-bottom:16px; -webkit-print-color-adjust:exact!important; }
    .meta-lbl { font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; display:block; margin-bottom:2px; }
    .meta-val { font-weight:700; color:#0f172a; }
    .addr-grid { display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:20px; }
    .addr-card { border:1px solid #cbd5e1; border-radius:6px; padding:14px; background:#ffffff; }
    .addr-hdr  { font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; border-bottom:1px solid #f1f5f9; padding-bottom:6px; margin-bottom:8px; }
    .addr-name { font-size:14px; font-weight:800; color:#0f172a; margin-bottom:4px; }
    .addr-txt  { font-size:12px; color:#475569; line-height:1.6; }
    table { width:100%; border-collapse:collapse; margin-bottom:16px; border:1px solid #cbd5e1; }
    th { background:#f8fafc!important; padding:8px 10px; font-size:10px; font-weight:800; color:#475569; border:1px solid #cbd5e1; text-align:left; -webkit-print-color-adjust:exact!important; }
    td { padding:7px 10px; font-size:11px; border:1px solid #cbd5e1; color:#0f172a; }
    .bc-wrap { text-align:center; margin:20px 0 10px; }
    .footer { border-top:1px solid #e2e8f0; padding-top:14px; text-align:center; font-size:11px; color:#94a3b8; }
  </style>
</head>
<body>
<div class="page">

  <!-- Banner -->
  <div class="banner">
    <div class="bl">
      <div class="co-name">${companyName}</div>
      <div class="co-meta">
        ${companyAddress ? companyAddress + '<br/>' : ''}
        ${companyPhone ? 'Phone: ' + companyPhone + ' ' : ''}
        ${gstinPart}
        ${!companyGstin ? 'Official Supplier &amp; Goods Provider' : ''}
      </div>
    </div>
    <div class="br">
      <div class="inv-lbl">${bannerLabel}</div>
      <div class="inv-num">${docId}</div>
      <div class="inv-meta">
        Date: <strong>${issueDate}</strong><br/>
        ${validUntilHtml}
      </div>
    </div>
  </div>

  <!-- Body -->
  <div class="body">

    <div class="sec">${sectionTitle1}</div>
    <div class="meta-grid">
      <div><span class="meta-lbl">${isQuote ? 'Quotation No' : 'Invoice No'}</span><span class="meta-val">${docId}</span></div>
      ${orderId ? `<div><span class="meta-lbl">Order No</span><span class="meta-val" style="color:#2563eb;font-weight:800">${orderId}</span></div>` : ''}
      <div><span class="meta-lbl">Generated Date</span><span class="meta-val">${issueDate}</span></div>
      ${validOrGstinBox}
      <div><span class="meta-lbl">Document Type</span><span class="meta-val">${docTypeTitle}</span></div>
    </div>

    <div class="sec">2. ADDRESS DETAILS</div>
    <div class="addr-grid">
      <div class="addr-card">
        <div class="addr-hdr">FROM (SUPPLIER)</div>
        <div class="addr-name">${companyName}</div>
        <div class="addr-txt">
          ${companyGstin ? `<div><strong>GSTIN:</strong> ${companyGstin.toUpperCase()}</div>` : ''}
          ${companyAddress ? `<div style="margin-top:4px"><strong style="color:#0f172a">:: Dispatch From ::</strong><br/>${companyAddress}</div>` : ''}
          ${companyPhone ? `<div style="margin-top:4px">Phone: ${companyPhone}</div>` : ''}
          ${!companyGstin && !companyAddress ? '<div style="color:#64748b">Official Registered Supplier</div>' : ''}
        </div>
      </div>
      <div class="addr-card">
        <div class="addr-hdr">TO (BUYER)</div>
        <div class="addr-name">${customerName || '—'}</div>
        <div class="addr-txt">
          ${customerGstin ? `<div><strong>GSTIN:</strong> ${customerGstin.toUpperCase()}</div>` : ''}
          ${customerCompany ? `<div style="margin-top:2px">${customerCompany}</div>` : ''}
          ${customerAddress ? `<div style="margin-top:4px"><strong style="color:#0f172a">:: Ship To ::</strong><br/>${customerAddress}</div>` : ''}
          ${customerPhone ? `<div style="margin-top:4px">Phone: ${customerPhone}</div>` : ''}
        </div>
      </div>
    </div>

    <div class="sec">3. GOODS DETAILS</div>
    <table>
      <thead>
        <tr>
          <th style="width:80px">HSN CODE</th>
          <th>PRODUCT NAME &amp; DESC.</th>
          <th style="width:85px;text-align:center">QUANTITY</th>
          <th style="width:110px;text-align:right">RATE</th>
          <th style="width:105px;text-align:right">GROSS SUBTOTAL</th>
          <th style="width:85px;text-align:right">DISCOUNT</th>
          <th style="width:125px;text-align:right">TAX RATE (C+S+I)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    ${totalsHtml}

    <!-- Barcode -->
    <div class="bc-wrap">
      <svg width="220" height="40" viewBox="0 0 220 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="0"   width="3" height="30" fill="black"/>
        <rect x="5"   width="1" height="30" fill="black"/>
        <rect x="8"   width="4" height="30" fill="black"/>
        <rect x="15"  width="2" height="30" fill="black"/>
        <rect x="20"  width="5" height="30" fill="black"/>
        <rect x="28"  width="1" height="30" fill="black"/>
        <rect x="32"  width="3" height="30" fill="black"/>
        <rect x="38"  width="2" height="30" fill="black"/>
        <rect x="44"  width="4" height="30" fill="black"/>
        <rect x="50"  width="1" height="30" fill="black"/>
        <rect x="54"  width="5" height="30" fill="black"/>
        <rect x="62"  width="2" height="30" fill="black"/>
        <rect x="68"  width="3" height="30" fill="black"/>
        <rect x="74"  width="1" height="30" fill="black"/>
        <rect x="78"  width="4" height="30" fill="black"/>
        <rect x="85"  width="2" height="30" fill="black"/>
        <rect x="90"  width="5" height="30" fill="black"/>
        <rect x="98"  width="1" height="30" fill="black"/>
        <rect x="102" width="3" height="30" fill="black"/>
        <rect x="108" width="2" height="30" fill="black"/>
        <rect x="114" width="4" height="30" fill="black"/>
        <rect x="120" width="1" height="30" fill="black"/>
        <rect x="124" width="5" height="30" fill="black"/>
        <rect x="132" width="2" height="30" fill="black"/>
        <rect x="138" width="3" height="30" fill="black"/>
        <rect x="144" width="1" height="30" fill="black"/>
        <rect x="148" width="4" height="30" fill="black"/>
        <rect x="155" width="2" height="30" fill="black"/>
        <rect x="160" width="5" height="30" fill="black"/>
        <rect x="168" width="1" height="30" fill="black"/>
        <rect x="172" width="3" height="30" fill="black"/>
        <rect x="178" width="2" height="30" fill="black"/>
        <rect x="184" width="4" height="30" fill="black"/>
        <rect x="190" width="1" height="30" fill="black"/>
        <rect x="194" width="5" height="30" fill="black"/>
        <rect x="202" width="2" height="30" fill="black"/>
        <rect x="208" width="3" height="30" fill="black"/>
        <rect x="214" width="2" height="30" fill="black"/>
        <text x="110" y="38" font-size="9" text-anchor="middle" fill="#475569" font-family="monospace">${barcodePart}</text>
      </svg>
    </div>

    <div class="footer">
      Official ${docTypeTitle} generated by <strong>Workshop</strong> · ${fmtDate(new Date())}
    </div>

  </div>
</div>
</body>
</html>`
}

function calculatePdfKitAmounts(items, quote, bill) {
  const grossSubtotal = items.reduce((s, li) => {
    const q = Number.parseFloat(li.qty || li.quantity || 1)
    const p = Number.parseFloat(li.price || li.rate || 0)
    return s + (p * q)
  }, 0)

  const lineDiscounts = items.reduce((s, li) => s + getExplicitLineDiscount(li), 0)
  const explicitDocDiscount = Number.parseFloat(quote.discount || bill.discount || quote.discount_amount || bill.discount_amount || 0)
  const totalDiscount = Math.max(lineDiscounts, explicitDocDiscount)
  const taxableSubtotal = Math.max(0, grossSubtotal - totalDiscount)

  const rawTaxRate = quote.tax_rate ?? bill.tax_rate
  const hasTaxRate = rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '' && !Number.isNaN(Number.parseFloat(rawTaxRate))
  const explicitTaxRate = hasTaxRate ? Number.parseFloat(rawTaxRate) : null

  const rawTaxAmt = quote.tax_amount ?? bill.tax_amount
  const hasTaxAmt = rawTaxAmt !== undefined && rawTaxAmt !== null && rawTaxAmt !== '' && !Number.isNaN(Number.parseFloat(rawTaxAmt))
  const explicitTotal = Number.parseFloat(bill.amount || quote.total_amount || 0)

  let taxAmt = 0
  if (hasTaxAmt && Number.parseFloat(rawTaxAmt) >= 0) {
    taxAmt = Number.parseFloat(rawTaxAmt)
  } else if (explicitTaxRate !== null && explicitTaxRate > 0) {
    taxAmt = taxableSubtotal * (explicitTaxRate / 100)
  } else if (explicitTotal > taxableSubtotal + 0.01) {
    taxAmt = explicitTotal - taxableSubtotal
  }

  const totalAmount = explicitTotal > 0 ? explicitTotal : (taxableSubtotal + taxAmt)
  const effectiveTaxRate = calculateInvoiceEffectiveTaxRate(explicitTaxRate, taxAmt, taxableSubtotal)
  const halfRate = effectiveTaxRate > 0 ? (effectiveTaxRate / 2).toFixed(2).replace(/\.00$/, '') : '0'
  const cgst = taxAmt / 2
  const sgst = taxAmt / 2

  return {
    grossSubtotal,
    lineDiscounts,
    totalDiscount,
    taxableSubtotal,
    explicitTaxRate: effectiveTaxRate,
    taxAmt,
    totalAmount,
    halfRate,
    cgst,
    sgst
  }
}

function formatPdfKitINR(v) {
  return 'Rs. ' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// ─────────────────────────────────────────────
// PDFKit Template Matching BillPreview.jsx
// ─────────────────────────────────────────────
export async function generatePdfKitFallback({ quote = {}, bill = {}, billItems = [], shop = {}, catalogMap = {}, type = '' } = {}) {
  return new Promise((resolve) => {
    try {
      const doc = new PDFDocument({ margin: 30, size: 'A4', bufferPages: true })
      const chunks = []
      doc.on('data', chunk => chunks.push(chunk))
      doc.on('end', () => resolve(Buffer.concat(chunks)))

      const notesStr = String(quote.notes || bill.notes || '')
      const hasQuoteRef = Boolean(
        type === 'quote' ||
        type === 'quotation' ||
        quote.quote_number ||
        bill.quote_number ||
        quote.quote_id ||
        bill.quote_id ||
        /quotation|QT-[A-Z0-9]+/i.test(notesStr) ||
        (bill.order_number && /^ORD-/i.test(String(bill.order_number))) ||
        (quote.order_number && /^ORD-/i.test(String(quote.order_number)))
      )
      const isQuote = type === 'quote' || type === 'quotation' || (!bill?.id && Boolean(quote?.quote_number))
      const bannerLabel = isQuote ? 'QUOTATION' : 'TAX INVOICE'
      const docId = resolveDocumentNumber({ quote, bill, isQuote })
      const orderId = quote.order_number || bill.order_number || ''
      const sectionTitle1 = isQuote ? '1. QUOTATION DETAILS' : '1. INVOICE DETAILS'
      const docTypeTitle = isQuote ? 'Commercial Quotation' : 'Tax Invoice'

      const companyName = shop.shop_name || shop.name || quote.shop_name || bill.shop_name || (shop.first_name ? `${shop.first_name}'s Store` : 'Workshop')
      const companyGstin = shop.gstin || quote.shop_gstin || bill.shop_gstin || ''
      const companyPhone = shop.phone || quote.shop_phone || bill.shop_phone || ''
      const companyAddress = shop.address || quote.shop_address || bill.shop_address || ''

      const customerName = quote.customer_name || bill.customer_name || 'Customer'
      const customerCompany = quote.customer_company || bill.customer_company || ''
      const customerGstin = quote.customer_gstin || bill.customer_gstin || ''
      const customerPhone = quote.customer_phone || bill.customer_phone || ''
      let custCityState = ''
      if (quote.customer_city) {
        custCityState = quote.customer_state ? `${quote.customer_city}, ${quote.customer_state}` : quote.customer_city
      }
      const customerAddress = quote.customer_address || bill.customer_address || custCityState || ''

      const rawItems = parseItems(billItems.length ? billItems : (bill.items || quote.line_items || []))
      const fallbackMetaItems = parseItems(bill.items || quote.line_items || [])
      const items = mergeLineItemMetadata(rawItems, fallbackMetaItems)

      const issueDate = fmtDate(quote.issue_date || bill.created_at || quote.created_at || new Date())
      const rawDue = quote.valid_until || bill.due_date || quote.due_date
      const validUntilDate = fmtDate(rawDue || new Date(Date.now() + 30 * 86400000))

      const {
        grossSubtotal,
        lineDiscounts,
        totalDiscount,
        taxableSubtotal,
        taxAmt,
        totalAmount,
        halfRate,
        cgst,
        sgst
      } = calculatePdfKitAmounts(items, quote, bill)

      const W = 535
      const X = 30
      const pageTopY = 30
      let curY = pageTopY

      // ── Measure Banner Content Dynamically (Prevents clipping/overflow on multi-line addresses) ──
      const leftX = X + 20
      const leftW = 300
      const rightW = 175
      const rightX = X + W - 20 - rightW

      doc.fontSize(16).font('Helvetica-Bold')
      const nameH = doc.heightOfString(companyName, { width: leftW })

      doc.fontSize(8.5).font('Helvetica')
      const addrH = companyAddress ? doc.heightOfString(companyAddress, { width: leftW, lineGap: 1.5 }) : 0

      const metaParts = [
        companyPhone && `Phone: ${companyPhone}`,
        companyGstin && `GSTIN: ${companyGstin.toUpperCase()}`
      ].filter(Boolean)
      let metaLine1 = metaParts.join('  ·  ')
      if (!companyGstin && isQuote) {
        metaLine1 = metaLine1 ? `${metaLine1}\nOfficial Supplier & Goods Provider` : 'Official Supplier & Goods Provider'
      }
      const metaH = metaLine1 ? doc.heightOfString(metaLine1, { width: leftW, lineGap: 1.5 }) : 0

      const leftBlockH = nameH + (addrH ? 5 + addrH : 0) + (metaH ? 4 + metaH : 0)

      doc.fontSize(9).font('Helvetica-Bold')
      const labelH = doc.heightOfString(bannerLabel, { width: rightW })
      doc.fontSize(17).font('Helvetica-Bold')
      const docIdH = doc.heightOfString(docId, { width: rightW })
      doc.fontSize(8.5).font('Helvetica')
      const dateStr = `Date: ${issueDate}`
      const dateH = doc.heightOfString(dateStr, { width: rightW })
      let extraRightStr = ''
      if (isQuote) {
        extraRightStr = `Valid Until: ${validUntilDate}`
      } else if (bill.due_date || quote.due_date) {
        extraRightStr = `Due: ${fmtDate(bill.due_date || quote.due_date)}`
      }
      const extraRightH = extraRightStr ? doc.heightOfString(extraRightStr, { width: rightW }) : 0
      const rightBlockH = labelH + 3 + docIdH + 5 + dateH + (extraRightH ? 3 + extraRightH : 0)

      const bannerPadY = 18
      const bannerH = Math.max(88, Math.ceil(Math.max(leftBlockH, rightBlockH) + bannerPadY * 2))

      // ── Banner Header (Blue Card Top, Clipped Cleanly to Outer Card Corners) ──
      doc.save()
      doc.roundedRect(X, pageTopY, W, 782, 8).clip()
      doc.rect(X, pageTopY, W, bannerH).fill('#2563eb')
      doc.fillOpacity(0.10).circle(X + W - 24, pageTopY + 18, 66).fill('#ffffff')
      doc.fillOpacity(0.07).circle(X + W - 92, pageTopY + bannerH + 8, 48).fill('#ffffff')
      doc.fillOpacity(1)

      // Banner Content - Left
      let leftY = pageTopY + bannerPadY
      doc.fontSize(16).fillColor('#ffffff').font('Helvetica-Bold')
        .text(companyName, leftX, leftY, { width: leftW })
      leftY += nameH

      if (companyAddress) {
        leftY += 5
        doc.fontSize(8.5).fillColor('#ffffff').fillOpacity(0.88).font('Helvetica')
          .text(companyAddress, leftX, leftY, { width: leftW, lineGap: 1.5 })
        leftY += addrH
      }
      if (metaLine1) {
        leftY += 4
        doc.fontSize(8.5).fillColor('#ffffff').fillOpacity(0.92).font('Helvetica')
          .text(metaLine1, leftX, leftY, { width: leftW, lineGap: 1.5 })
      }

      // Banner Content - Right
      let rightY = pageTopY + bannerPadY
      doc.fontSize(9).fillColor('#ffffff').fillOpacity(0.82).font('Helvetica-Bold')
        .text(bannerLabel, rightX, rightY, { width: rightW, align: 'right' })
      rightY += labelH + 3
      doc.fontSize(17).fillColor('#ffffff').fillOpacity(1).font('Helvetica-Bold')
        .text(docId, rightX, rightY, { width: rightW, align: 'right' })
      rightY += docIdH + 5
      doc.fontSize(8.5).fillColor('#ffffff').fillOpacity(0.92).font('Helvetica')
        .text(dateStr, rightX, rightY, { width: rightW, align: 'right' })
      if (extraRightStr) {
        rightY += dateH + 3
        doc.text(extraRightStr, rightX, rightY, { width: rightW, align: 'right' })
      }
      doc.restore()

      curY += bannerH + 14

      const drawSectionHeader = (title) => {
        doc.fontSize(8.5).fillColor('#334155').font('Helvetica-Bold').text(title, X + 14, curY)
        doc.strokeColor('#e2e8f0').lineWidth(0.75).moveTo(X + 14, curY + 12).lineTo(X + W - 14, curY + 12).stroke()
        curY += 17
      }

      // ── Section 1: Details ──
      drawSectionHeader(sectionTitle1)

      doc.roundedRect(X + 14, curY, W - 28, 48, 4).fillAndStroke('#f8fafc', '#e2e8f0')
      const colW4 = (W - 28) / 4

      // Col 1: Doc No
      doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text(isQuote ? 'QUOTATION NO' : 'INVOICE NO', X + 22, curY + 10, { width: colW4 - 12 })
      doc.fontSize(9).fillColor('#0f172a').font('Helvetica-Bold').text(docId, X + 22, curY + 22, { width: colW4 - 12 })

      // Col 2: Order No / Type
      if (orderId) {
        doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text('ORDER NO', X + 22 + colW4, curY + 10, { width: colW4 - 12 })
        doc.fontSize(9).fillColor('#2563eb').font('Helvetica-Bold').text(orderId, X + 22 + colW4, curY + 22, { width: colW4 - 12 })
      } else {
        doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text('DOCUMENT TYPE', X + 22 + colW4, curY + 10, { width: colW4 - 12 })
        doc.fontSize(9).fillColor('#0f172a').font('Helvetica-Bold').text(docTypeTitle, X + 22 + colW4, curY + 22, { width: colW4 - 12 })
      }

      // Col 3: Generated Date
      doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text('GENERATED DATE', X + 22 + colW4 * 2, curY + 10, { width: colW4 - 12 })
      doc.fontSize(9).fillColor('#0f172a').font('Helvetica-Bold').text(issueDate, X + 22 + colW4 * 2, curY + 22, { width: colW4 - 12 })

      // Col 4: Valid Until / Document Type
      if (isQuote) {
        doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text('VALID UNTIL', X + 22 + colW4 * 3, curY + 10, { width: colW4 - 12 })
        doc.fontSize(9).fillColor('#0f172a').font('Helvetica-Bold').text(validUntilDate, X + 22 + colW4 * 3, curY + 22, { width: colW4 - 12 })
      } else {
        doc.fontSize(7).fillColor('#64748b').font('Helvetica-Bold').text('DOCUMENT TYPE', X + 22 + colW4 * 3, curY + 10, { width: colW4 - 12 })
        doc.fontSize(9).fillColor('#0f172a').font('Helvetica-Bold').text(docTypeTitle, X + 22 + colW4 * 3, curY + 22, { width: colW4 - 12 })
      }

      curY += 60

      // ── Section 2: Address Details (Mirrors BillPreview.jsx / Image 2) ──
      drawSectionHeader('2. ADDRESS DETAILS')

      const cardW = (W - 38) / 2
      const addrTextW = cardW - 22
      const normalizedCompanyAddr = companyAddress
        ? companyAddress.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' ')
        : ''
      const normalizedCustomerAddr = customerAddress
        ? customerAddress.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' ')
        : ''

      doc.fontSize(10).font('Helvetica-Bold')
      const fromNameH = doc.heightOfString(companyName, { width: addrTextW })
      const toNameH = doc.heightOfString(customerName, { width: addrTextW })

      doc.fontSize(8).font('Helvetica')
      const fromGstinH = companyGstin ? doc.heightOfString(`GSTIN: ${companyGstin.toUpperCase()}`, { width: addrTextW }) + 4 : 0
      const fromAddrLblH = normalizedCompanyAddr ? 11 : 0
      const fromAddrH = normalizedCompanyAddr ? doc.heightOfString(normalizedCompanyAddr, { width: addrTextW, lineGap: 1.5 }) + 4 : 0
      const fromPhoneH = companyPhone ? doc.heightOfString(`Phone: ${companyPhone}`, { width: addrTextW }) + 4 : 0
      const fromTotalH = 27 + fromNameH + 4 + fromGstinH + fromAddrLblH + fromAddrH + fromPhoneH + 10

      const toGstinH = customerGstin ? doc.heightOfString(`GSTIN: ${customerGstin.toUpperCase()}`, { width: addrTextW }) + 4 : 0
      const toCompH = customerCompany ? doc.heightOfString(customerCompany, { width: addrTextW }) + 4 : 0
      const toAddrLblH = normalizedCustomerAddr ? 11 : 0
      const toAddrH = normalizedCustomerAddr ? doc.heightOfString(normalizedCustomerAddr, { width: addrTextW, lineGap: 1.5 }) + 4 : 0
      const toPhoneH = customerPhone ? doc.heightOfString(`Phone: ${customerPhone}`, { width: addrTextW }) + 4 : 0
      const toTotalH = 27 + toNameH + 4 + toGstinH + toCompH + toAddrLblH + toAddrH + toPhoneH + 10

      const cardH = Math.max(96, Math.ceil(Math.max(fromTotalH, toTotalH)))

      // Card 1: FROM (SUPPLIER)
      doc.roundedRect(X + 14, curY, cardW, cardH, 4).fillAndStroke('#ffffff', '#cbd5e1')
      doc.fontSize(7.5).fillColor('#475569').font('Helvetica-Bold').text('FROM (SUPPLIER)', X + 25, curY + 9)
      doc.strokeColor('#f1f5f9').lineWidth(0.5).moveTo(X + 25, curY + 21).lineTo(X + 14 + cardW - 11, curY + 21).stroke()
      doc.fontSize(10).fillColor('#0f172a').font('Helvetica-Bold').text(companyName, X + 25, curY + 26, { width: addrTextW })
      let fromY = curY + 26 + fromNameH + 4
      if (companyGstin) {
        doc.fontSize(8).fillColor('#475569').font('Helvetica-Bold')
          .text('GSTIN: ', X + 25, fromY, { width: addrTextW, continued: true })
          .font('Helvetica')
          .text(companyGstin.toUpperCase())
        fromY += fromGstinH
      }
      if (normalizedCompanyAddr) {
        doc.fontSize(8).fillColor('#0f172a').font('Helvetica-Bold')
          .text(':: Dispatch From ::', X + 25, fromY, { width: addrTextW })
        fromY += fromAddrLblH
        doc.fontSize(8).fillColor('#475569').font('Helvetica')
          .text(normalizedCompanyAddr, X + 25, fromY, { width: addrTextW, lineGap: 1.5 })
        fromY += fromAddrH
      }
      if (companyPhone) {
        doc.fontSize(8).fillColor('#475569').font('Helvetica')
          .text(`Phone: ${companyPhone}`, X + 25, fromY, { width: addrTextW })
      } else if (!companyGstin && !normalizedCompanyAddr) {
        doc.fontSize(8).fillColor('#64748b').font('Helvetica')
          .text('Official Registered Supplier', X + 25, fromY, { width: addrTextW })
      }

      // Card 2: TO (BUYER)
      const toBoxX = X + 24 + cardW
      doc.roundedRect(toBoxX, curY, cardW, cardH, 4).fillAndStroke('#ffffff', '#cbd5e1')
      doc.fontSize(7.5).fillColor('#475569').font('Helvetica-Bold').text('TO (BUYER)', toBoxX + 11, curY + 9)
      doc.strokeColor('#f1f5f9').lineWidth(0.5).moveTo(toBoxX + 11, curY + 21).lineTo(toBoxX + cardW - 11, curY + 21).stroke()
      doc.fontSize(10).fillColor('#0f172a').font('Helvetica-Bold').text(customerName, toBoxX + 11, curY + 26, { width: addrTextW })
      let toY = curY + 26 + toNameH + 4
      if (customerGstin) {
        doc.fontSize(8).fillColor('#475569').font('Helvetica-Bold')
          .text('GSTIN: ', toBoxX + 11, toY, { width: addrTextW, continued: true })
          .font('Helvetica')
          .text(customerGstin.toUpperCase())
        toY += toGstinH
      }
      if (customerCompany) {
        doc.fontSize(8).fillColor('#475569').font('Helvetica')
          .text(customerCompany, toBoxX + 11, toY, { width: addrTextW })
        toY += toCompH
      }
      if (normalizedCustomerAddr) {
        doc.fontSize(8).fillColor('#0f172a').font('Helvetica-Bold')
          .text(':: Ship To ::', toBoxX + 11, toY, { width: addrTextW })
        toY += toAddrLblH
        doc.fontSize(8).fillColor('#475569').font('Helvetica')
          .text(normalizedCustomerAddr, toBoxX + 11, toY, { width: addrTextW, lineGap: 1.5 })
        toY += toAddrH
      }
      if (customerPhone) {
        doc.fontSize(8).fillColor('#475569').font('Helvetica')
          .text(`Phone: ${customerPhone}`, toBoxX + 11, toY, { width: addrTextW })
      }

      curY += cardH + 16

      // ── Section 3: Goods Details ──
      drawSectionHeader('3. GOODS DETAILS')

      const tableX = X + 14
      const tableW = W - 28

      const tableCols = [
        { id: 'hsn', label: 'HSN CODE', width: 56, align: 'left', padL: 6, padR: 4 },
        { id: 'name', label: 'PRODUCT NAME & DESC.', width: 145, align: 'left', padL: 6, padR: 4 },
        { id: 'qty', label: 'QUANTITY', width: 54, align: 'center', padL: 2, padR: 2 },
        { id: 'rate', label: 'RATE', width: 68, align: 'right', padL: 2, padR: 6 },
        { id: 'gross', label: 'GROSS SUBTOTAL', width: 68, align: 'center', padL: 2, padR: 4 },
        { id: 'disc', label: 'DISCOUNT', width: 44, align: 'right', padL: 2, padR: 6 },
        { id: 'tax', label: 'TAX RATE (C+S+I)', width: 72, align: 'right', padL: 2, padR: 6 }
      ]

      let colAccX = tableX
      for (const col of tableCols) {
        col.x = colAccX
        colAccX += col.width
      }

      // Table Header Row (wraps multi-word headers cleanly)
      const headerH = 28
      doc.rect(tableX, curY, tableW, headerH).fill('#f8fafc')
      doc.strokeColor('#cbd5e1').lineWidth(0.75).rect(tableX, curY, tableW, headerH).stroke()

      doc.strokeColor('#cbd5e1').lineWidth(0.5)
      for (let i = 1; i < tableCols.length; i++) {
        doc.moveTo(tableCols[i].x, curY).lineTo(tableCols[i].x, curY + headerH).stroke()
      }

      doc.fontSize(6.6).fillColor('#475569').font('Helvetica-Bold')
      for (const col of tableCols) {
        const textX = col.x + col.padL
        const textW = col.width - col.padL - col.padR
        const lblH = doc.heightOfString(col.label, { width: textW, align: col.align })
        const lblY = curY + Math.max(4, Math.round((headerH - lblH) / 2))
        doc.text(col.label, textX, lblY, { width: textW, align: col.align })
      }

      curY += headerH

      // Table Item Rows (Mirrors BillPreview.jsx / Image 2 exactly)
      items.forEach((it, idx) => {
        const {
          hsnCode,
          prodName,
          subtext,
          displayQty,
          displayUnit,
          price,
          hasBenchmark,
          benchmarkRate,
          benchmarkLabel,
          lineTotalGross,
          itemDisc
        } = resolveInvoiceLinePresentation(it, idx, {
          catalogMap,
          items,
          grossSubtotal,
          lineDiscounts,
          totalDiscount,
          isQuoteFlow: hasQuoteRef
        })

        const nameColW = tableCols[1].width - tableCols[1].padL - tableCols[1].padR
        const rateColW = tableCols[3].width - tableCols[3].padL - tableCols[3].padR
        const taxColW = tableCols[6].width - tableCols[6].padL - tableCols[6].padR

        doc.fontSize(8.3).font('Helvetica-Bold')
        const nameH = doc.heightOfString(prodName, { width: nameColW, align: 'left' })
        doc.fontSize(7).font('Helvetica')
        const subH = subtext ? doc.heightOfString(subtext, { width: nameColW, align: 'left' }) + 2 : 0
        const rateBlockH = benchmarkLabel ? 21 : 10
        const taxText = taxAmt > 0 ? `CGST (${halfRate}%) + SGST (${halfRate}%)` : '—'
        doc.fontSize(7).font('Helvetica')
        const taxH = doc.heightOfString(taxText, { width: taxColW, align: 'right' })

        const rowH = Math.max(36, Math.ceil(Math.max(nameH + subH, rateBlockH, taxH) + 14))
        const topRowY = curY + 7

        doc.rect(tableX, curY, tableW, rowH).fill('#ffffff')
        doc.strokeColor('#cbd5e1').lineWidth(0.5).rect(tableX, curY, tableW, rowH).stroke()

        // Vertical column dividers
        doc.strokeColor('#cbd5e1').lineWidth(0.5)
        for (let i = 1; i < tableCols.length; i++) {
          doc.moveTo(tableCols[i].x, curY).lineTo(tableCols[i].x, curY + rowH).stroke()
        }

        // Col 0: HSN CODE
        doc.fontSize(7.5).fillColor('#475569').font('Helvetica')
          .text(hsnCode, tableCols[0].x + tableCols[0].padL, topRowY, {
            width: tableCols[0].width - tableCols[0].padL - tableCols[0].padR,
            align: 'left',
            lineBreak: false
          })

        // Col 1: PRODUCT NAME & DESC
        doc.fontSize(8.3).fillColor('#0f172a').font('Helvetica-Bold')
          .text(prodName, tableCols[1].x + tableCols[1].padL, topRowY, {
            width: nameColW,
            align: 'left'
          })
        if (subtext) {
          doc.fontSize(7).fillColor('#64748b').font('Helvetica')
            .text(subtext, tableCols[1].x + tableCols[1].padL, topRowY + nameH + 2, {
              width: nameColW,
              align: 'left'
            })
        }

        // Col 2: QUANTITY
        doc.fontSize(8).fillColor('#0f172a').font('Helvetica-Bold')
          .text(`${displayQty} ${displayUnit}`, tableCols[2].x + tableCols[2].padL, topRowY, {
            width: tableCols[2].width - tableCols[2].padL - tableCols[2].padR,
            align: 'center'
          })

        // Col 3: RATE (with benchmark price & label)
        doc.fontSize(8).fillColor('#0f172a').font('Helvetica-Bold')
          .text(formatPdfKitINR(hasBenchmark ? benchmarkRate : price), tableCols[3].x + tableCols[3].padL, topRowY, {
            width: rateColW,
            align: 'right',
            lineBreak: false
          })
        if (benchmarkLabel) {
          doc.fontSize(6.6).fillColor('#64748b').font('Helvetica')
            .text(benchmarkLabel, tableCols[3].x + tableCols[3].padL, topRowY + 11, {
              width: rateColW,
              align: 'right',
              lineBreak: false
            })
        }

        // Col 4: GROSS SUBTOTAL
        doc.fontSize(8).fillColor('#0f172a').font('Helvetica-Bold')
          .text(formatPdfKitINR(lineTotalGross), tableCols[4].x + tableCols[4].padL, topRowY, {
            width: tableCols[4].width - tableCols[4].padL - tableCols[4].padR,
            align: 'center',
            lineBreak: false
          })

        // Col 5: DISCOUNT
        if (itemDisc > 0.01) {
          doc.fontSize(8).fillColor('#dc2626').font('Helvetica-Bold')
            .text(`-${formatPdfKitINR(itemDisc)}`, tableCols[5].x + tableCols[5].padL, topRowY, {
              width: tableCols[5].width - tableCols[5].padL - tableCols[5].padR,
              align: 'right',
              lineBreak: false
            })
        } else {
          doc.fontSize(8).fillColor('#64748b').font('Helvetica-Bold')
            .text('—', tableCols[5].x + tableCols[5].padL, topRowY, {
              width: tableCols[5].width - tableCols[5].padL - tableCols[5].padR,
              align: 'right',
              lineBreak: false
            })
        }

        // Col 6: TAX RATE (C+S+I)
        doc.fontSize(7).fillColor('#475569').font('Helvetica')
          .text(taxText, tableCols[6].x + tableCols[6].padL, topRowY, {
            width: taxColW,
            align: 'right'
          })

        curY += rowH
      })

      curY += 8

      // ── 6-Box Summary Grid Row ──
      const hasTax = taxAmt > 0
      const hasDisc = totalDiscount > 0
      let sumBoxCount = 2
      if (hasDisc) sumBoxCount += 2
      if (hasTax) sumBoxCount += 2
      const sumBoxW = tableW / sumBoxCount
      const sumBoxH = 38

      doc.rect(tableX, curY, tableW, sumBoxH).fill('#f8fafc')
      doc.strokeColor('#cbd5e1').lineWidth(0.75).rect(tableX, curY, tableW, sumBoxH).stroke()

      let bX = tableX

      if (hasDisc) {
        // Gross Subtotal
        doc.fontSize(6.5).fillColor('#64748b').font('Helvetica-Bold').text('GROSS SUBTOTAL', bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        doc.fontSize(8.5).fillColor('#0f172a').font('Helvetica-Bold').text(formatPdfKitINR(grossSubtotal), bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        bX += sumBoxW
        doc.strokeColor('#cbd5e1').lineWidth(0.5).moveTo(bX, curY).lineTo(bX, curY + sumBoxH).stroke()

        // Total Discount
        doc.rect(bX, curY, sumBoxW, sumBoxH).fill('#fef2f2')
        doc.fontSize(6.5).fillColor('#991b1b').font('Helvetica-Bold').text('TOTAL DISCOUNT', bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        doc.fontSize(8.5).fillColor('#dc2626').font('Helvetica-Bold').text(`- ${formatPdfKitINR(totalDiscount)}`, bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        bX += sumBoxW
        doc.strokeColor('#cbd5e1').lineWidth(0.5).moveTo(bX, curY).lineTo(bX, curY + sumBoxH).stroke()
      }

      // Taxable Subtotal
      doc.fontSize(6.5).fillColor('#64748b').font('Helvetica-Bold').text("TOT. TAX'BLE AMT", bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
      doc.fontSize(8.5).fillColor('#0f172a').font('Helvetica-Bold').text(formatPdfKitINR(taxableSubtotal), bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })
      bX += sumBoxW
      doc.strokeColor('#cbd5e1').lineWidth(0.5).moveTo(bX, curY).lineTo(bX, curY + sumBoxH).stroke()

      if (hasTax) {
        // CGST
        doc.fontSize(6.5).fillColor('#64748b').font('Helvetica-Bold').text('CGST AMT', bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        doc.fontSize(8.5).fillColor('#0f172a').font('Helvetica-Bold').text(formatPdfKitINR(cgst), bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        bX += sumBoxW
        doc.strokeColor('#cbd5e1').lineWidth(0.5).moveTo(bX, curY).lineTo(bX, curY + sumBoxH).stroke()

        // SGST
        doc.fontSize(6.5).fillColor('#64748b').font('Helvetica-Bold').text('SGST AMT', bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        doc.fontSize(8.5).fillColor('#0f172a').font('Helvetica-Bold').text(formatPdfKitINR(sgst), bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })
        bX += sumBoxW
        doc.strokeColor('#cbd5e1').lineWidth(0.5).moveTo(bX, curY).lineTo(bX, curY + sumBoxH).stroke()
      }

      // Final Total Box (Solid Dark Navy)
      doc.rect(bX, curY, sumBoxW, sumBoxH).fill('#0f172a')
      doc.fontSize(6.5).fillColor('#94a3b8').font('Helvetica-Bold').text(isQuote ? 'TOTAL QUOTE.AMT' : 'TOTAL INV.AMT', bX + 2, curY + 7, { width: sumBoxW - 4, align: 'center', lineBreak: false })
      doc.fontSize(9.5).fillColor('#ffffff').font('Helvetica-Bold').text(formatPdfKitINR(totalAmount), bX + 2, curY + 20, { width: sumBoxW - 4, align: 'center', lineBreak: false })

      curY += sumBoxH + 18

      // ── Centered Barcode ──
      const barcodeX = X + (W - 160) / 2
      const barcodePart = String(docId).replace(/\D/g, '') || '793358'

      doc.rect(barcodeX, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 4, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 11, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 16, curY, 5, 22).fill('#000000')
      doc.rect(barcodeX + 24, curY, 1, 22).fill('#000000')
      doc.rect(barcodeX + 28, curY, 3, 22).fill('#000000')
      doc.rect(barcodeX + 34, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 41, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 46, curY, 5, 22).fill('#000000')
      doc.rect(barcodeX + 54, curY, 1, 22).fill('#000000')
      doc.rect(barcodeX + 58, curY, 3, 22).fill('#000000')
      doc.rect(barcodeX + 64, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 71, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 76, curY, 5, 22).fill('#000000')
      doc.rect(barcodeX + 84, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 89, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 96, curY, 1, 22).fill('#000000')
      doc.rect(barcodeX + 100, curY, 5, 22).fill('#000000')
      doc.rect(barcodeX + 108, curY, 3, 22).fill('#000000')
      doc.rect(barcodeX + 114, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 119, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 126, curY, 2, 22).fill('#000000')
      doc.rect(barcodeX + 131, curY, 5, 22).fill('#000000')
      doc.rect(barcodeX + 139, curY, 1, 22).fill('#000000')
      doc.rect(barcodeX + 143, curY, 3, 22).fill('#000000')
      doc.rect(barcodeX + 149, curY, 4, 22).fill('#000000')
      doc.rect(barcodeX + 156, curY, 2, 22).fill('#000000')

      doc.fontSize(7).fillColor('#64748b').font('Helvetica').text(barcodePart, barcodeX, curY + 25, { width: 160, align: 'center' })

      // ── Footer Line ──
      doc.strokeColor('#e2e8f0').lineWidth(0.5).moveTo(tableX, curY + 40).lineTo(tableX + tableW, curY + 40).stroke()
      doc.fontSize(7.5).fillColor('#94a3b8').font('Helvetica').text(`Official ${docTypeTitle} generated by Workshop · ${issueDate}`, tableX, curY + 48, { width: tableW, align: 'center' })

      // ── Outer Page Card Border drawn last so banner corners and card frame align cleanly ──
      doc.roundedRect(X, pageTopY, W, 782, 8).strokeColor('#cbd5e1').lineWidth(1).stroke()

      doc.end()
    } catch (err) {
      console.error('[PDFKit Fallback Error]', err.message)
      resolve(null)
    }
  })
}

// ─────────────────────────────────────────────
// Main Export: Direct Fast PDFKit Buffer (avoids multi-second Chromium launches)
// ─────────────────────────────────────────────
export async function generateInvoicePdfBuffer({ quote = {}, bill = {}, billItems = [], shop = {}, type = '' } = {}) {
  try {
    const workspaceId = quote?.user_id || bill?.user_id || shop?.user_id || null
    const catalogMap = workspaceId ? await getProductHsnMap(workspaceId).catch(() => ({})) : {}
    return await generatePdfKitFallback({ quote, bill, billItems, shop, catalogMap, type })
  } catch (err) {
    console.warn('[PDF Generator Warning]', err.message)
    return await generatePdfKitFallback({ quote, bill, billItems, shop, type })
  }
}

export { buildInvoiceHtml }
export default generateInvoicePdfBuffer