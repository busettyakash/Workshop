import { getExplicitLineDiscount, resolveInvoiceLinePresentation } from '../../lib/packDisplay.js'

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function formatNonClickablePhone(phone) {
  if (!phone) return ''
  const escaped = escapeHtml(phone)
  const unlinked = escaped.split('').join('&#8204;')
  return `<span class="no-phone-link" style="color:inherit; text-decoration:none !important; pointer-events:none; cursor:default;">${unlinked}</span>`
}

function computeQuoteTotals(quote, items) {
  const grossSubtotal = items.reduce((s, li) => {
    const q = Number.parseFloat(li.quantity || li.qty || 1)
    const p = Number.parseFloat(li.rate || li.price || 0)
    return s + (p * q)
  }, 0)

  const lineDiscounts = items.reduce((s, li) => s + getExplicitLineDiscount(li), 0)
  const subtotal = Math.max(0, grossSubtotal - lineDiscounts)
  const totalAmount = Number.parseFloat(quote.total_amount || grossSubtotal || 0)
  const taxAmt = Number.parseFloat(quote.tax_amount || 0)
  const cgst = taxAmt / 2
  const sgst = taxAmt / 2

  const grossTotalWithTax = subtotal + taxAmt
  const explicitDiscount = Number.parseFloat(quote.discount || quote.discount_amount || 0)
  const diffDiscount = (grossTotalWithTax > 0 && totalAmount > 0 && grossTotalWithTax > totalAmount + 0.01) ? (grossTotalWithTax - totalAmount) : 0
  const totalDiscount = Math.max(explicitDiscount, lineDiscounts, diffDiscount)

  const explicitTaxRate = (quote?.tax_rate !== undefined && quote?.tax_rate !== null && quote?.tax_rate !== '')
    ? Number.parseFloat(quote.tax_rate)
    : null

  let effectiveTaxRate = 0
  if (explicitTaxRate !== null && !Number.isNaN(explicitTaxRate) && explicitTaxRate > 0) {
    effectiveTaxRate = explicitTaxRate
  } else if (taxAmt > 0 && subtotal > 0) {
    effectiveTaxRate = Math.round((taxAmt / subtotal) * 100)
  }

  const halfTaxRate = effectiveTaxRate > 0 ? (effectiveTaxRate / 2).toFixed(2).replace(/\.00$/, '') : '0'

  return {
    grossSubtotal,
    lineDiscounts,
    subtotal,
    totalAmount,
    taxAmt,
    totalDiscount,
    halfTaxRate,
    cgst,
    sgst
  }
}

function buildQuoteItemRow(li, idx, catalogMap, totalsContext = {}) {
  const { items, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate } = totalsContext
  const {
    officialHsn,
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
  } = resolveInvoiceLinePresentation(li, idx, {
    catalogMap,
    items,
    grossSubtotal,
    lineDiscounts,
    totalDiscount,
    isQuoteFlow: true
  })

  return `
    <tr>
      <td style="padding:8px 6px; font-size:11px; color:${officialHsn && officialHsn !== '—' ? '#15803d' : '#94a3b8'}; font-weight:600; border-bottom:1px solid #e2e8f0; font-family:monospace; line-height:1.35; vertical-align:top;">${escapeHtml(officialHsn || '—')}</td>
      <td style="padding:8px 8px; font-size:12px; border-bottom:1px solid #e2e8f0; line-height:1.35; vertical-align:top; word-break:break-word;">
        <div style="font-weight:600; color:#0f172a;">${escapeHtml(prodName)}</div>
        ${subtext ? `<div style="font-size:11px; color:#64748b; margin-top:2px;">${escapeHtml(subtext)}</div>` : ''}
      </td>
      <td align="center" style="padding:8px 8px; font-size:12px; font-weight:500; color:#0f172a; border-bottom:1px solid #e2e8f0; text-align:center; line-height:1.35; vertical-align:top;">
        ${escapeHtml(displayQty ? `${displayQty} ${displayUnit}` : displayUnit)}
      </td>
      <td align="right" style="padding:8px 8px; font-size:12px; border-bottom:1px solid #e2e8f0; text-align:right; line-height:1.35; vertical-align:top;">
        <div style="font-weight:500; color:#0f172a;">₹${(hasBenchmark ? benchmarkRate : price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        ${benchmarkLabel ? `<div style="font-size:10px; color:#64748b; margin-top:2px;">${escapeHtml(benchmarkLabel)}</div>` : ''}
      </td>
      <td align="right" style="padding:8px 8px; font-size:12px; font-weight:500; color:#0f172a; border-bottom:1px solid #e2e8f0; text-align:right; line-height:1.35; vertical-align:top;">₹${lineTotalGross.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td align="right" style="padding:8px 8px; font-size:12px; font-weight:500; color:${itemDisc > 0.01 ? '#dc2626' : '#94a3b8'}; border-bottom:1px solid #e2e8f0; text-align:right; line-height:1.35; vertical-align:top;">
        ${itemDisc > 0.01 ? `- ₹${itemDisc.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
      </td>
      <td align="right" style="padding:8px 8px; font-size:11px; color:#475569; border-bottom:1px solid #e2e8f0; text-align:right; line-height:1.35; vertical-align:top;">${taxAmt > 0 ? `CGST ${halfTaxRate}% + SGST ${halfTaxRate}%` : '—'}</td>
    </tr>
  `
}

function buildQuoteItemRows(items, catalogMap, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate) {
  if (items.length === 0) {
    return `
      <tr>
        <td colspan="7" align="center" style="padding:20px; text-align:center; color:#94a3b8; border-bottom:1px solid #e2e8f0;">No line items found</td>
      </tr>
    `
  }
  const totalsContext = { items, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate }
  return items.map((li, idx) => buildQuoteItemRow(li, idx, catalogMap, totalsContext)).join('')
}

function parseTemplateFieldEntries(rawTemplateFields) {
  let tf = rawTemplateFields
  if (typeof tf === 'string') {
    try { tf = JSON.parse(tf) } catch { tf = null }
  }
  if (!tf || typeof tf !== 'object' || Array.isArray(tf)) return []
  return Object.entries(tf)
    .filter(([, v]) => String(v ?? '').trim())
    .map(([k, v]) => {
      const label = String(k)
        .replaceAll('_', ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim()
      return { label, value: String(v).trim() }
    })
}

export const getQuoteEmailTemplate = ({ quote, _itemsHtml, acceptUrl, declineUrl, issueDateFmt, validUntilFmt, catalogMap = {}, shop = {} }) => {
  let items = []
  if (Array.isArray(quote.line_items)) {
    items = quote.line_items
  } else if (typeof quote.line_items === 'string') {
    try { items = JSON.parse(quote.line_items) } catch { }
  }

  const {
    grossSubtotal,
    lineDiscounts,
    subtotal,
    totalAmount,
    taxAmt,
    totalDiscount,
    halfTaxRate,
    cgst,
    sgst
  } = computeQuoteTotals(quote, items)

  const quoteId = quote.quote_number || `QT-${quote.id}`
  const companyName = shop?.shop_name || quote.shop_name || ''
  const companyGstin = shop?.gstin || quote.shop_gstin || ''
  const companyPhone = shop?.phone || quote.shop_phone || ''
  const companyAddress = shop?.address || quote.shop_address || ''
  const customerName = quote.customer_name || ''
  const customerAddress = quote.customer_address || ''
  const customerGstin = quote.customer_gstin || ''
  const rowsHtml = buildQuoteItemRows(items, catalogMap, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate)
  const extraFieldEntries = parseTemplateFieldEntries(quote.template_fields)
  const hasTax = taxAmt > 0
  const hasDisc = totalDiscount > 0

  const addressExtraFieldsHtml = extraFieldEntries.length > 0
    ? `<div style="margin-top:12px; padding-top:10px; border-top:1px solid #f1f5f9; font-size:12px; color:#475569; line-height:1.6;">
        ${extraFieldEntries.map(({ label, value }) => (
      `<span style="display:inline-block; margin-right:18px; margin-bottom:2px;"><span style="color:#64748b;">${escapeHtml(label)}:</span> <strong style="color:#0f172a; font-weight:600;">${escapeHtml(value)}</strong></span>`
    )).join('')}
      </div>`
    : ''

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="format-detection" content="telephone=no, date=no, address=no, email=no" />
        <title>Quotation #${escapeHtml(quoteId)}</title>
        <style>
          a[href^="tel"], a[x-apple-data-detectors], .no-phone-link, .no-phone-link a {
            color: inherit !important;
            text-decoration: none !important;
            font-size: inherit !important;
            font-family: inherit !important;
            font-weight: inherit !important;
            line-height: inherit !important;
            pointer-events: none !important;
            cursor: default !important;
          }
        </style>
      </head>
      <body style="margin:0; padding:0; background:#f8fafc; font-family:'Inter','Segoe UI',Arial,sans-serif; color:#0f172a;">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background:#f8fafc; padding:24px 12px;">
          <tr>
            <td align="center">
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:760px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; text-align:left;">
                <tr>
                  <td style="padding:28px 32px;">

                    <!-- Simple Page Header -->
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="border-bottom:1px solid #e2e8f0; padding-bottom:18px; margin-bottom:20px;">
                      <tr>
                        <td align="left" valign="top">
                          <div style="font-size:20px; font-weight:700; color:#0f172a; margin-bottom:4px;">${escapeHtml(companyName)}</div>
                          <div style="font-size:12px; color:#64748b; line-height:1.55;">
                            ${companyAddress ? `${escapeHtml(companyAddress)}<br />` : ''}
                            ${companyPhone ? `Phone: ${formatNonClickablePhone(companyPhone)}` : ''}
                            ${companyPhone && companyGstin ? ' · ' : ''}
                            ${companyGstin ? `GSTIN: ${escapeHtml(companyGstin.toUpperCase())}` : ''}
                          </div>
                        </td>
                        <td align="right" valign="top" style="text-align:right;">
                          <div style="font-size:11px; font-weight:600; color:#64748b; letter-spacing:0.06em; text-transform:uppercase; margin-bottom:2px;">Quotation</div>
                          <div style="font-size:20px; font-weight:700; color:#0f172a; margin-bottom:4px;">${escapeHtml(quoteId)}</div>
                          <div style="font-size:12px; color:#64748b; line-height:1.55;">
                            Date: <strong style="color:#0f172a; font-weight:500;">${escapeHtml(issueDateFmt)}</strong><br />
                            Valid until: <strong style="color:#0f172a; font-weight:500;">${escapeHtml(validUntilFmt)}</strong>
                            ${quote.status === 'Accepted' ? '<br /><span style="display:inline-block; margin-top:4px; padding:2px 8px; border-radius:4px; font-size:10px; font-weight:600; background:#dcfce7; color:#15803d;">Accepted</span>' : ''}
                          </div>
                        </td>
                      </tr>
                    </table>

                    <!-- Address Details (includes template fields inline) -->
                    <div style="font-size:12px; font-weight:600; color:#334155; margin:0 0 10px;">Address Details</div>
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom:22px; border-collapse:collapse;">
                      <tr>
                        <td width="48%" valign="top" style="padding:0 16px 0 0; font-size:12px; color:#475569; line-height:1.6;">
                          <div style="font-size:11px; font-weight:600; color:#64748b; margin-bottom:4px;">From</div>
                          <div style="font-size:13.5px; font-weight:600; color:#0f172a; margin-bottom:2px;">${escapeHtml(companyName)}</div>
                          ${companyGstin ? `<div>GSTIN: ${escapeHtml(companyGstin.toUpperCase())}</div>` : ''}
                          ${companyAddress ? `<div>${escapeHtml(companyAddress)}</div>` : ''}
                          ${companyPhone ? `<div>Phone: ${formatNonClickablePhone(companyPhone)}</div>` : ''}
                        </td>
                        <td width="48%" valign="top" style="padding:0 0 0 16px; border-left:1px solid #e2e8f0; font-size:12px; color:#475569; line-height:1.6;">
                          <div style="font-size:11px; font-weight:600; color:#64748b; margin-bottom:4px;">To</div>
                          <div style="font-size:13.5px; font-weight:600; color:#0f172a; margin-bottom:2px;">${escapeHtml(customerName || '—')}</div>
                          ${quote.customer_company ? `<div>${escapeHtml(quote.customer_company)}</div>` : ''}
                          ${customerGstin ? `<div>GSTIN: ${escapeHtml(customerGstin.toUpperCase())}</div>` : ''}
                          ${customerAddress ? `<div>${escapeHtml(customerAddress)}</div>` : ''}
                          ${quote.customer_phone ? `<div>Phone: ${formatNonClickablePhone(quote.customer_phone)}</div>` : ''}
                        </td>
                      </tr>
                    </table>
                    ${addressExtraFieldsHtml}

                    <!-- Goods Table -->
                    <div style="font-size:12px; font-weight:600; color:#334155; margin:20px 0 8px;">Items</div>
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="width:100%; border-collapse:collapse; margin-bottom:18px; background:#ffffff;">
                      <thead>
                        <tr style="border-top:1px solid #cbd5e1; border-bottom:1px solid #cbd5e1; background:#f8fafc;">
                          <th style="width:12%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:left;">HSN/SAC</th>
                          <th style="width:24%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:left;">Item</th>
                          <th style="width:12%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:center;">Qty</th>
                          <th style="width:12%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:right;">Rate</th>
                          <th style="width:13%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:right;">Amount</th>
                          <th style="width:11%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:right;">Discount</th>
                          <th style="width:16%; padding:8px; font-size:11px; font-weight:600; color:#475569; text-align:right;">Tax</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${rowsHtml}
                      </tbody>
                    </table>

                    <!-- Simple Right-Aligned Totals -->
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom:24px;">
                      <tr>
                        <td width="55%">&nbsp;</td>
                        <td width="45%">
                          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="font-size:12.5px; color:#475569; border-collapse:collapse;">
                            ${hasDisc ? `
                            <tr>
                              <td style="padding:4px 0;">Gross Subtotal</td>
                              <td align="right" style="padding:4px 0; color:#0f172a;">₹${grossSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            <tr>
                              <td style="padding:4px 0; color:#dc2626;">Discount</td>
                              <td align="right" style="padding:4px 0; color:#dc2626;">- ₹${totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            <tr>
                              <td style="padding:4px 0;">Taxable Amount</td>
                              <td align="right" style="padding:4px 0; color:#0f172a;">₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ${hasTax ? `
                            <tr>
                              <td style="padding:4px 0;">CGST (${halfTaxRate}%)</td>
                              <td align="right" style="padding:4px 0; color:#0f172a;">₹${cgst.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            <tr>
                              <td style="padding:4px 0;">SGST (${halfTaxRate}%)</td>
                              <td align="right" style="padding:4px 0; color:#0f172a;">₹${sgst.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            <tr>
                              <td style="padding:10px 0 4px; border-top:1px solid #cbd5e1; font-size:14px; font-weight:700; color:#0f172a;">Total Amount</td>
                              <td align="right" style="padding:10px 0 4px; border-top:1px solid #cbd5e1; font-size:15px; font-weight:700; color:#0f172a;">₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- Accept & Reject Actions -->
                    <div style="text-align:center; padding:18px 0 12px; border-top:1px solid #e2e8f0; margin-bottom:12px;">
                      <p style="font-size:13px; color:#334155; margin:0 0 12px;">Please respond to this quotation:</p>
                      <table border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto;">
                        <tr>
                          <td align="center" style="padding:0 6px;">
                            <a href="${escapeHtml(acceptUrl)}" target="_blank" style="background:#16a34a; color:#ffffff; text-decoration:none; padding:10px 22px; border-radius:6px; font-weight:600; font-size:13px; display:inline-block;">
                              Accept Quotation
                            </a>
                          </td>
                          <td align="center" style="padding:0 6px;">
                            <a href="${escapeHtml(declineUrl)}" target="_blank" style="background:#ffffff; color:#dc2626; border:1px solid #dc2626; text-decoration:none; padding:9px 22px; border-radius:6px; font-weight:600; font-size:13px; display:inline-block;">
                              Decline Quotation
                            </a>
                          </td>
                        </tr>
                      </table>
                    </div>

                    ${quote.notes ? `<div style="margin-top:14px; padding-top:12px; border-top:1px solid #f1f5f9; font-size:12px; color:#64748b; line-height:1.5;"><strong style="color:#334155;">Notes:</strong> ${escapeHtml(quote.notes)}</div>` : ''}

                    <div style="margin-top:20px; padding-top:12px; border-top:1px solid #e2e8f0; text-align:center; font-size:11px; color:#94a3b8;">
                      Generated by Workshop
                    </div>

                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `
}
