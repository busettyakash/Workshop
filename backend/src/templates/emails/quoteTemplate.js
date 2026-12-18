import { resolveCustomUnitDisplay, resolveCustomUnitLabel } from '../../lib/documentUnitDisplay.js'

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

function getExplicitLineDiscount(li) {
  const explicit = Number.parseFloat(li.discount ?? li.discount_amount ?? li.discountAmount ?? li.disc ?? Number.NaN)
  if (!Number.isNaN(explicit) && explicit >= 0) return explicit
  const qty = Number.parseFloat(li.quantity || li.qty || 1)
  const rate = Number.parseFloat(li.rate || li.price || 0)
  const lineGross = qty * rate
  const lineAmt = Number.parseFloat(li.amount ?? li.line_total ?? Number.NaN)
  if (!Number.isNaN(lineAmt) && lineGross > lineAmt + 0.01) {
    return Math.round((lineGross - lineAmt) * 100) / 100
  }
  return 0
}

function normalizeUnitRaw(rawUnit) {
  let uRaw = String(rawUnit || '').trim()
  const lower = uRaw.toLowerCase()
  if (lower.includes('bag')) return 'bag'
  if (lower.includes('box') || lower.includes('carton')) return 'box'
  if (lower.includes('pack') || lower.includes('pkt')) return 'pack'
  if (uRaw.includes(':') || uRaw.includes('₹') || uRaw.includes('/')) {
    if (lower.includes('/ltr') || lower.includes('ltr')) return 'ltrs'
    if (lower.includes('/kg') || lower.includes('kg')) return 'kgs'
    if (lower.includes('/mtr') || lower.includes('mtr')) return 'mtrs'
    return uRaw.split(':')[0].trim()
  }
  return uRaw
}

function resolveBoxUnit(u, qty, bw) {
  if (!['box', 'boxes', 'carton', 'cartons', 'pkt', 'pack', 'packs'].includes(u)) return null
  let unitName = 'Pack'
  if (u === 'box' || u === 'boxes') {
    unitName = qty === 1 ? 'Box' : 'Boxes'
  }
  const sub = bw > 1 ? `${bw} pcs/${unitName}` : unitName
  return { displayQty: qty, displayUnit: unitName, subtext: sub }
}

function resolveCountUnit(u, qty) {
  if (['pcs', 'pc', 'piece', 'pieces'].includes(u)) return { displayQty: qty, displayUnit: 'pcs', subtext: 'pcs' }
  if (['doz', 'dozen'].includes(u)) return { displayQty: qty, displayUnit: 'doz', subtext: 'Dozen' }
  if (['set', 'sets'].includes(u)) return { displayQty: qty, displayUnit: 'set', subtext: 'Set' }
  return null
}

function resolveLengthUnit(u, qty, bw) {
  if (['meters', 'meter', 'mtr', 'mtrs', 'm'].includes(u)) return { displayQty: qty, displayUnit: 'mtrs', subtext: bw > 1 ? `${bw}m Roll` : 'mtrs' }
  if (['ft', 'feet', 'foot'].includes(u)) return { displayQty: qty, displayUnit: 'ft', subtext: bw > 1 ? `${bw}ft Bundle` : 'ft' }
  return null
}

function resolveVolumeUnit(u, qty, bw) {
  if (['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l'].includes(u)) return { displayQty: qty, displayUnit: 'ltrs', subtext: bw > 1 ? `${bw}L Drum` : 'ltrs' }
  if (['ml', 'milliliter', 'milliliters'].includes(u)) return { displayQty: qty, displayUnit: 'ml', subtext: 'ml' }
  return null
}

function resolveWeightUnit(u, qty, bw) {
  const isBag = ['bag', 'bags'].includes(u) || bw > 1
  if (isBag) {
    const bagUnit = Number.parseFloat(qty) === 1 ? 'Bag' : 'Bags'
    const sub = bw > 1 ? `Bag (${bw}kg)` : 'Bag'
    return { displayQty: qty, displayUnit: bagUnit, subtext: sub }
  }
  if (['kgs', 'kg', 'kilogram', 'kilograms'].includes(u)) {
    return { displayQty: qty, displayUnit: 'kgs', subtext: 'kgs' }
  }
  return null
}

function resolvePackDisplay(rawUnit, qty, bagWeight, customUnitName = '') {
  const custom = resolveCustomUnitDisplay({ unitName: customUnitName, unitCode: rawUnit, qty, bagWeight, quoteFlow: true })
  if (custom) return custom
  const bw = Number.parseFloat(bagWeight || 1)
  const uRaw = normalizeUnitRaw(rawUnit)
  const u = uRaw.toLowerCase().trim()

  return resolveBoxUnit(u, qty, bw) ||
    resolveCountUnit(u, qty) ||
    resolveLengthUnit(u, qty, bw) ||
    resolveVolumeUnit(u, qty, bw) ||
    resolveWeightUnit(u, qty, bw) ||
    { displayQty: qty, displayUnit: uRaw || u || 'unit', subtext: uRaw || u || 'unit' }
}

function computeQuoteTotals(quote, items) {
  const grossSubtotal = items.reduce((s, li) => {
    const q = Number.parseFloat(li.quantity || li.qty || 1)
    const p = Number.parseFloat(li.rate || li.price || 0)
    return s + (p * q)
  }, 0)

  const lineDiscounts = items.reduce((s, li) => s + getExplicitLineDiscount(li), 0)
  const explicitDiscount = Number.parseFloat(quote.discount || quote.discount_amount) || 0
  const explicitTotalAmount = Number.parseFloat(quote.total_amount ?? quote.amount) || 0
  const explicitTaxAmt = Number.parseFloat(quote.tax_amount) || 0

  const rawTaxRate = quote?.tax_rate
  const parsedTaxRate = (rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '') ? Number.parseFloat(rawTaxRate) : NaN
  const hasTaxRate = !Number.isNaN(parsedTaxRate)
  const taxRate = hasTaxRate ? parsedTaxRate : 0
  const isZeroTaxRate = hasTaxRate && parsedTaxRate === 0

  const baseDiscount = Math.max(explicitDiscount, lineDiscounts)
  const baseTaxable = Math.max(0, grossSubtotal - baseDiscount)

  // GST = total with GST - total without GST when no tax amount is stored.
  let taxAmt = 0
  let rateFromTotal = false
  if (explicitTaxAmt > 0) {
    taxAmt = explicitTaxAmt
  } else if (!isZeroTaxRate && explicitTotalAmount > baseTaxable + 0.01) {
    taxAmt = explicitTotalAmount - baseTaxable
    rateFromTotal = true
  } else if (taxRate > 0) {
    taxAmt = baseTaxable * (taxRate / 100)
  }

  const grossTotalWithTax = grossSubtotal + taxAmt
  const diffDiscount = (grossTotalWithTax > 0 && explicitTotalAmount > 0 && grossTotalWithTax > explicitTotalAmount + 0.01) ? (grossTotalWithTax - explicitTotalAmount) : 0
  const totalDiscount = Math.max(baseDiscount, diffDiscount)
  const subtotal = Math.max(0, grossSubtotal - totalDiscount)
  const totalAmount = explicitTotalAmount > 0 ? explicitTotalAmount : (subtotal + taxAmt)

  let effectiveTaxRate = 0
  if (!rateFromTotal && taxRate > 0) {
    effectiveTaxRate = taxRate
  } else if (taxAmt > 0 && subtotal > 0) {
    effectiveTaxRate = Number(((taxAmt / subtotal) * 100).toFixed(2))
  }
  const halfTaxRate = effectiveTaxRate > 0 ? (effectiveTaxRate / 2).toFixed(2).replace(/\.00$/, '') : '0'
  const cgst = taxAmt / 2
  const sgst = taxAmt / 2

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

function buildQuoteItemRow(li, catalogMap, totalsContext = {}) {
  const { lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate, totalItems } = totalsContext
  const qty = Number.parseFloat(li.quantity || li.qty || 1)
  const rate = Number.parseFloat(li.rate || li.price || 0)
  const disc = getExplicitLineDiscount(li)
  const lineTotalGross = rate * qty
  let itemDisc = disc
  if (itemDisc === 0 && lineDiscounts === 0 && totalDiscount > 0) {
    itemDisc = totalItems === 1
      ? totalDiscount
      : Math.round(((lineTotalGross / (grossSubtotal || 1)) * totalDiscount) * 100) / 100
  }
  const prodName = li.name || li.product_name || li.productName || 'Product Item'
  const catMap = catalogMap || {}
  const catProd = (li.product_id && catMap[String(li.product_id)])
    || (li.id && catMap[String(li.id)])
    || (prodName && catMap[prodName.toLowerCase().trim()])
  const bw = Number.parseFloat(li.package_quantity ?? li.packageQuantity ?? li.bag_weight ?? li.bagWeight ?? li.pack_weight ?? catProd?.package_quantity ?? catProd?.bag_weight ?? 1)
  const unitCode = li.unit || catProd?.unit || ''
  const customUnitName = li.unit_name || catProd?.unit_name || ''
  const rawUnit = unitCode || li.unitLabel || ''
  const { displayQty, displayUnit, subtext } = resolvePackDisplay(rawUnit, qty, bw, customUnitName)

  const rawHsn = li.hsn_code || li.hsn || ''
  const hsnCode = (!rawHsn || rawHsn === '—' || rawHsn === '-') ? '—' : rawHsn

  const pc = Number.parseFloat(catProd?.price_covers ?? li.price_covers ?? 0)
  const rawP = rate
  let uomShort = String(catProd?.unit || li.unit || '').toLowerCase().replace(/s$/, '')
  if (!uomShort || ['bag', 'pack', 'unit'].includes(uomShort)) {
    uomShort = 'kg'
  }
  const rateUnitLabel = resolveCustomUnitLabel({ unitName: customUnitName, unitCode }) || uomShort

  let benchmarkRate = rate
  let benchmarkLabel = ''
  let hasBenchmark = false

  if (pc > 0 && bw > 0 && pc !== bw) {
    benchmarkRate = (rawP / bw) * pc
    benchmarkLabel = `${pc} ${rateUnitLabel} price`
    hasBenchmark = true
  } else if (pc > 0) {
    benchmarkRate = rawP
    benchmarkLabel = `${pc} ${rateUnitLabel} price`
    hasBenchmark = true
  }

  return `
    <tr>
      <td style="padding:8px 6px; font-size:10px; font-weight:600; color:#475569; border:1px solid #cbd5e1; font-family:monospace; line-height:1.35; vertical-align:top;">${escapeHtml(hsnCode)}</td>
      <td style="padding:8px 6px; font-size:11px; border:1px solid #cbd5e1; line-height:1.35; vertical-align:top; word-break:break-word;">
        <div style="font-weight:700; color:#0f172a;">${escapeHtml(prodName)}</div>
        ${subtext ? `<div style="font-size:10px; color:#64748b; margin-top:2px;">${escapeHtml(subtext)}</div>` : ''}
      </td>
      <td align="center" style="padding:8px 6px; font-size:11px; font-weight:600; color:#0f172a; border:1px solid #cbd5e1; text-align:center; line-height:1.35; vertical-align:top;">
        ${escapeHtml(displayQty ? `${displayQty} ${displayUnit}` : displayUnit)}
      </td>
      <td align="right" style="padding:8px 6px; font-size:11px; border:1px solid #cbd5e1; text-align:right; line-height:1.35; vertical-align:top;">
        <div style="font-weight:700; color:#0f172a;">₹${(hasBenchmark ? benchmarkRate : rate).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        ${benchmarkLabel ? `<div style="font-size:9.5px; color:#64748b; font-weight:500; margin-top:2px;">${escapeHtml(benchmarkLabel)}</div>` : ''}
      </td>
      <td align="center" style="padding:8px 6px; font-size:11px; font-weight:700; color:#0f172a; border:1px solid #cbd5e1; text-align:center; line-height:1.35; vertical-align:top;">₹${lineTotalGross.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      <td align="right" style="padding:8px 6px; font-size:11px; font-weight:700; color:${itemDisc > 0.01 ? '#dc2626' : '#64748b'}; border:1px solid #cbd5e1; text-align:right; line-height:1.35; vertical-align:top;">
        ${itemDisc > 0.01 ? `- ₹${itemDisc.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
      </td>
      <td align="right" style="padding:8px 6px; font-size:10px; color:#475569; border:1px solid #cbd5e1; text-align:right; line-height:1.35; vertical-align:top;">${taxAmt > 0 ? `CGST (${halfTaxRate}%) + SGST (${halfTaxRate}%)` : '-'}</td>
    </tr>
  `
}

function buildQuoteItemRows(items, catalogMap, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate) {
  if (items.length === 0) {
    return `
      <tr>
        <td colspan="7" align="center" style="padding:20px; text-align:center; color:#94a3b8; border:1px solid #cbd5e1;">No line items found</td>
      </tr>
    `
  }
  const totalsContext = { lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate, totalItems: items.length }
  return items.map(li => buildQuoteItemRow(li, catalogMap, totalsContext)).join('')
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
  const gstinDotPrefix = companyPhone ? '· ' : ''
  const supplierFallbackBreak = (companyPhone || companyAddress) ? '<br />' : ''

  // Generate table rows matching PDF layout
  const rowsHtml = buildQuoteItemRows(items, catalogMap, lineDiscounts, totalDiscount, grossSubtotal, taxAmt, halfTaxRate)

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
      <body style="margin:0; padding:0; background:#f1f5f9; font-family:'Inter','Segoe UI',Arial,sans-serif; color:#0f172a;">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background:#f1f5f9; padding:20px 10px;">
          <tr>
            <td align="center">
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:800px; margin:0 auto; background:#ffffff; border:1px solid #cbd5e1; border-radius:12px; overflow:hidden; text-align:left;">
                
                <!-- ── TOP BLUE BANNER (MATCHING PDF & IMAGE 3/4 DESIGN) ── -->
                <tr>
                  <td style="background-color:#2563eb; background: radial-gradient(circle at 100% 0%, rgba(255,255,255,0.16) 0, rgba(255,255,255,0.16) 130px, transparent 131px), radial-gradient(circle at 75% 100%, rgba(255,255,255,0.10) 0, rgba(255,255,255,0.10) 80px, transparent 81px), linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#3d68f5 100%); padding:32px 36px; color:#ffffff; position:relative; overflow:hidden;">
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="position:relative; z-index:2;">
                      <tr>
                        <td align="left" valign="top">
                          <div style="font-size:24px; font-weight:800; color:#ffffff; margin-bottom:6px; letter-spacing:-0.03em;">${escapeHtml(companyName)}</div>
                          <div style="font-size:12px; color:rgba(255,255,255,0.78); line-height:1.6;">
                            ${companyAddress ? `${escapeHtml(companyAddress)}<br />` : ''}
                            ${companyPhone ? `Phone: ${formatNonClickablePhone(companyPhone)} ` : ''}
                            ${companyGstin ? `${gstinDotPrefix}GSTIN: ${escapeHtml(companyGstin.toUpperCase())}` : ''}
                            ${companyGstin ? '' : `${supplierFallbackBreak}Official Supplier &amp; Goods Provider`}
                          </div>
                        </td>
                        <td align="right" valign="top" style="text-align:right;">
                          <div style="font-size:11px; font-weight:800; color:rgba(255,255,255,0.7); letter-spacing:0.18em; text-transform:uppercase; margin-bottom:4px;">QUOTATION</div>
                          <div style="font-size:28px; font-weight:900; color:#ffffff; line-height:1.1; margin-bottom:6px;">${escapeHtml(quoteId)}</div>
                          <div style="font-size:12px; color:rgba(255,255,255,0.85); line-height:1.6;">
                            Date: <strong>${escapeHtml(issueDateFmt)}</strong><br />
                            Valid Until: <strong>${escapeHtml(validUntilFmt)}</strong><br />
                            ${quote.status === 'Accepted' ? `
                              <span style="display:inline-block; padding:3px 10px; border-radius:12px; font-size:10px; font-weight:800; text-transform:uppercase; background:#dcfce7; color:#15803d; margin-top:4px;">ACCEPTED</span>
                            ` : ''}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <!-- ── DOCUMENT BODY ── -->
                <tr>
                  <td style="padding:28px 36px;">

                    <!-- 1. QUOTATION DETAILS -->
                    <div style="font-size:12px; font-weight:800; color:#334155; text-transform:uppercase; letter-spacing:0.05em; margin:0 0 10px; border-bottom:1px solid #e2e8f0; padding-bottom:4px;">1. QUOTATION DETAILS</div>
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px; margin-bottom:20px; border-collapse:collapse;">
                      <tr>
                        <td width="25%" style="padding:12px 14px; border-right:1px solid #e2e8f0;">
                          <div style="font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; margin-bottom:2px;">QUOTATION NO</div>
                          <div style="font-size:12px; font-weight:700; color:#0f172a;">${escapeHtml(quoteId)}</div>
                        </td>
                        <td width="25%" style="padding:12px 14px; border-right:1px solid #e2e8f0;">
                          <div style="font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; margin-bottom:2px;">GENERATED DATE</div>
                          <div style="font-size:12px; font-weight:700; color:#0f172a;">${escapeHtml(issueDateFmt)}</div>
                        </td>
                        <td width="25%" style="padding:12px 14px; border-right:1px solid #e2e8f0;">
                          <div style="font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; margin-bottom:2px;">VALID UNTIL</div>
                          <div style="font-size:12px; font-weight:700; color:#0f172a;">${escapeHtml(validUntilFmt)}</div>
                        </td>
                        <td width="25%" style="padding:12px 14px;">
                          <div style="font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; margin-bottom:2px;">DOCUMENT TYPE</div>
                          <div style="font-size:12px; font-weight:700; color:#0f172a;">Commercial Quotation</div>
                        </td>
                      </tr>
                    </table>

                    <!-- 2. ADDRESS DETAILS -->
                    <div style="font-size:12px; font-weight:800; color:#334155; text-transform:uppercase; letter-spacing:0.05em; margin:0 0 10px; border-bottom:1px solid #e2e8f0; padding-bottom:4px;">2. ADDRESS DETAILS</div>
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom:20px; border-collapse:collapse;">
                      <tr>
                        <td width="49%" valign="top" style="border:1px solid #cbd5e1; border-radius:6px; padding:14px; background:#ffffff;">
                          <div style="font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; border-bottom:1px solid #f1f5f9; padding-bottom:6px; margin-bottom:8px;">FROM (SUPPLIER)</div>
                          <div style="font-size:14px; font-weight:800; color:#0f172a; margin-bottom:4px;">${escapeHtml(companyName)}</div>
                          <div style="font-size:12px; color:#475569; line-height:1.6;">
                            ${companyGstin ? `<div><strong>GSTIN:</strong> ${escapeHtml(companyGstin.toUpperCase())}</div>` : ''}
                            ${companyAddress ? `<div style="margin-top:4px;"><strong style="color:#0f172a;">:: Dispatch From ::</strong><br />${escapeHtml(companyAddress)}</div>` : ''}
                            ${companyPhone ? `<div style="margin-top:4px;">Phone: ${formatNonClickablePhone(companyPhone)}</div>` : ''}
                            ${!companyGstin && !companyAddress && !companyPhone ? '<div style="color:#64748b;">Official Registered Supplier</div>' : ''}
                          </div>
                        </td>
                        <td width="2%">&nbsp;</td>
                        <td width="49%" valign="top" style="border:1px solid #cbd5e1; border-radius:6px; padding:14px; background:#ffffff;">
                          <div style="font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; border-bottom:1px solid #f1f5f9; padding-bottom:6px; margin-bottom:8px;">TO (BUYER)</div>
                          <div style="font-size:14px; font-weight:800; color:#0f172a; margin-bottom:4px;">${escapeHtml(customerName || '—')}</div>
                          <div style="font-size:12px; color:#475569; line-height:1.6;">
                            ${quote.customer_company ? `<div style="margin-top:2px;">${escapeHtml(quote.customer_company)}</div>` : ''}
                            ${customerAddress ? `<div style="margin-top:4px;"><strong style="color:#0f172a;">:: Ship To ::</strong><br />${escapeHtml(customerAddress)}</div>` : ''}
                            ${quote.customer_phone ? `<div style="margin-top:4px;">Phone: ${formatNonClickablePhone(quote.customer_phone)}</div>` : ''}
                          </div>
                        </td>
                      </tr>
                    </table>

                    <!-- 3. GOODS DETAILS TABLE -->
                    <div style="font-size:12px; font-weight:800; color:#334155; text-transform:uppercase; letter-spacing:0.05em; margin:0 0 10px; border-bottom:1px solid #e2e8f0; padding-bottom:4px;">3. GOODS DETAILS</div>
                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="width:100%; table-layout:fixed; border-collapse:collapse; border:1px solid #cbd5e1; margin-bottom:16px; background:#ffffff;">
                      <thead>
                        <tr style="background:#f8fafc;">
                          <th style="width:12%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:left;">HSN CODE</th>
                          <th style="width:22%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:left;">PRODUCT NAME &amp; DESC.</th>
                          <th style="width:12%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:center;">QUANTITY</th>
                          <th style="width:12%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:right;">RATE</th>
                          <th style="width:13%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:center;">GROSS SUBTOTAL</th>
                          <th style="width:12%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:right;">DISCOUNT</th>
                          <th style="width:17%; padding:8px 6px; font-size:9.5px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.03em; border:1px solid #cbd5e1; text-align:right;">TAX RATE (C+S+I)</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${rowsHtml}
                      </tbody>
                    </table>

                    <!-- ── TOTALS SUMMARY ROW GRID (EXACT) ── -->
                    ${(() => {
      const hasTax = taxAmt > 0
      const hasDisc = totalDiscount > 0
      let w = '50%'
      if (hasTax && hasDisc) w = '16.66%'
      else if (hasTax) w = '25%'
      else if (hasDisc) w = '33.33%'

      return `
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="border:1px solid #cbd5e1; background:#f8fafc; margin-bottom:24px; text-align:center; border-collapse:collapse; table-layout:fixed;">
                        <tr>
                          ${hasDisc ? `
                          <td width="${w}" style="padding:10px 4px; border-right:1px solid #cbd5e1;">
                            <div style="font-size:9px; font-weight:800; color:#64748b; text-transform:uppercase; white-space:nowrap; overflow:hidden;">GROSS SUBTOTAL</div>
                            <div style="font-size:11.5px; font-weight:800; color:#0f172a; margin-top:2px; white-space:nowrap; overflow:hidden;">₹${grossSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                          </td>
                          <td width="${w}" style="padding:10px 4px; border-right:1px solid #cbd5e1; background:#fef2f2;">
                            <div style="font-size:9px; font-weight:800; color:#991b1b; text-transform:uppercase; white-space:nowrap; overflow:hidden;">TOTAL DISCOUNT</div>
                            <div style="font-size:11.5px; font-weight:800; color:#dc2626; margin-top:2px; white-space:nowrap; overflow:hidden">- ₹${totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                          </td>
                          ` : ''}
                          <td width="${w}" style="padding:10px 4px; border-right:1px solid #cbd5e1;">
                            <div style="font-size:9px; font-weight:800; color:#64748b; text-transform:uppercase; white-space:nowrap; overflow:hidden;">TOT. TAX'BLE AMT</div>
                            <div style="font-size:11.5px; font-weight:800; color:#0f172a; margin-top:2px; white-space:nowrap; overflow:hidden;">₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                          </td>
                          ${hasTax ? `
                          <td width="${w}" style="padding:10px 4px; border-right:1px solid #cbd5e1;">
                            <div style="font-size:9px; font-weight:800; color:#64748b; text-transform:uppercase; white-space:nowrap; overflow:hidden;">CGST AMT</div>
                            <div style="font-size:11.5px; font-weight:800; color:#0f172a; margin-top:2px; white-space:nowrap; overflow:hidden;">₹${cgst.toFixed(2)}</div>
                          </td>
                          <td width="${w}" style="padding:10px 4px; border-right:1px solid #cbd5e1;">
                            <div style="font-size:9px; font-weight:800; color:#64748b; text-transform:uppercase; white-space:nowrap; overflow:hidden;">SGST AMT</div>
                            <div style="font-size:11.5px; font-weight:800; color:#0f172a; margin-top:2px; white-space:nowrap; overflow:hidden;">₹${sgst.toFixed(2)}</div>
                          </td>
                          ` : ''}
                          <td width="${w}" style="padding:10px 4px; background:#0f172a; color:#ffffff;">
                            <div style="font-size:9px; font-weight:800; color:#94a3b8; text-transform:uppercase; white-space:nowrap; overflow:hidden;">TOTAL QUOTE.AMT</div>
                            <div style="font-size:12.5px; font-weight:900; color:#ffffff; margin-top:2px; white-space:nowrap; overflow:hidden;">₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                          </td>
                        </tr>
                      </table>
                      `
    })()}

                    <!-- ── INTERACTIVE ACCEPT & REJECT BUTTONS ── -->
                    <div style="text-align:center; padding:16px 0; margin-bottom:20px;">
                      <p style="font-size:13.5px; font-weight:700; color:#0f172a; margin:0 0 14px; text-align:center;">Respond to this quotation with one click:</p>
                      <table border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto;">
                        <tr>
                          <td align="center" style="padding:0 8px;">
                            <a href="${escapeHtml(acceptUrl)}" target="_blank" style="background:#16a34a; color:#ffffff; text-decoration:none; padding:12px 26px; border-radius:6px; font-weight:800; font-size:13.5px; display:inline-block; line-height:20px; box-shadow:0 3px 10px rgba(22,163,74,0.25);">
                              ✓ Accept Quotation
                            </a>
                          </td>
                          <td align="center" style="padding:0 8px;">
                            <a href="${escapeHtml(declineUrl)}" target="_blank" style="background:#dc2626; color:#ffffff; text-decoration:none; padding:12px 26px; border-radius:6px; font-weight:800; font-size:13.5px; display:inline-block; line-height:20px; box-shadow:0 3px 10px rgba(220,38,38,0.25);">
                              ✕ Reject Quotation
                            </a>
                          </td>
                        </tr>
                      </table>
                    </div>

                    ${quote.notes ? `<div style="background:#fafafa; border-left:3px solid #2563eb; border-radius:6px; padding:12px 16px; font-size:12.5px; color:#475467; line-height:1.5; margin-bottom:20px;"><strong style="color:#1e293b;">Notes:</strong> ${escapeHtml(quote.notes)}</div>` : ''}

                    <!-- BARCODE AT BOTTOM (MATCHING IMAGE 2) -->
                    <div style="text-align:center; margin:20px 0 10px;">
                      <svg width="220" height="40" viewBox="0 0 220 40">
                        <rect x="0" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="5" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="10" y="0" width="4" height="30" fill="#0f172a" />
                        <rect x="17" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="21" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="27" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="32" y="0" width="5" height="30" fill="#0f172a" />
                        <rect x="40" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="45" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="51" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="55" y="0" width="4" height="30" fill="#0f172a" />
                        <rect x="62" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="67" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="73" y="0" width="5" height="30" fill="#0f172a" />
                        <rect x="81" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="85" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="91" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="96" y="0" width="4" height="30" fill="#0f172a" />
                        <rect x="103" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="107" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="113" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="118" y="0" width="5" height="30" fill="#0f172a" />
                        <rect x="126" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="131" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="137" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="141" y="0" width="4" height="30" fill="#0f172a" />
                        <rect x="148" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="153" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="159" y="0" width="5" height="30" fill="#0f172a" />
                        <rect x="167" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="171" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="177" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="182" y="0" width="4" height="30" fill="#0f172a" />
                        <rect x="189" y="0" width="1" height="30" fill="#0f172a" />
                        <rect x="193" y="0" width="3" height="30" fill="#0f172a" />
                        <rect x="199" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="204" y="0" width="5" height="30" fill="#0f172a" />
                        <rect x="212" y="0" width="2" height="30" fill="#0f172a" />
                        <rect x="217" y="0" width="3" height="30" fill="#0f172a" />
                      </svg>
                      <div style="font-size:10px; color:#64748b; font-family:monospace; margin-top:2px;">${escapeHtml(quoteId.replace(/\D/g, '') || '112157195020')}</div>
                    </div>

                    <!-- Disclaimer Footer -->
                    <div style="border-top:1px solid #e2e8f0; padding-top:14px; text-align:center; font-size:11px; color:#94a3b8;">
                      Official Commercial Quotation generated by <strong>Workshop</strong>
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
