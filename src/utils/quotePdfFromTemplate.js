import api from '../api/client'
import { applyAutoDiscountRow, renderCustomBillTemplate } from './billTemplateRenderer'
import { resolveInvoiceTaxSplit, extractCodeFromGstin } from './gstTaxSplit'

const A4_WIDTH_PX = 794
const JPEG_QUALITY = 0.72
const MAX_PDF_BASE64_LEN = 1_600_000

const INR = (v) =>
  '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtDate = (d) => {
  if (!d) return '—'
  let s = String(d).trim()
  if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z'
  }
  const parsed = new Date(s)
  const valid = Number.isNaN(parsed.getTime()) ? new Date(d) : parsed
  return valid.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function parseArray(value) {
  if (Array.isArray(value)) return value
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function buildProductsMap(products) {
  const pMap = {}
    ; (Array.isArray(products) ? products : []).forEach((p) => {
      if (!p) return
      if (p.id) pMap[String(p.id)] = p
      if (p.name) {
        const clean = p.name.toLowerCase().trim()
        pMap[clean] = p
        pMap[clean.replace(/[-_]/g, ' ')] = p
      }
    })
  return pMap
}

function resolveUnit(rawUnit, packageQuantity, dbUnit, customUnitName = '') {
  const bw = Number.parseFloat(packageQuantity || 1)
  let uRaw = String(rawUnit || '').trim()
  if (uRaw.includes(':') || uRaw.includes('/')) {
    uRaw = uRaw.split(':')[0].trim()
  }
  const dbUnitStr = typeof dbUnit === 'string' && dbUnit.trim() ? dbUnit.trim() : ''
  const cleanUnitName = String(customUnitName || '').trim()
  const unitCode = dbUnitStr || uRaw
  const unitName = cleanUnitName || uRaw || unitCode
  const innerUnit = dbUnitStr && dbUnitStr.toLowerCase() !== unitName.toLowerCase() ? dbUnitStr : ''
  let subtext = ''
  if (bw > 0 && innerUnit) {
    subtext = `${unitName} (${bw} ${innerUnit})`
  } else if (unitName) {
    subtext = unitName
  }
  return { displayUnit: unitName, subtext }
}

function parseObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch { /* ignore */ }
  }
  return {}
}

function buildQuoteTemplateData(quote, productsMap, shopProfile, customFields = null) {
  const items = parseArray(quote?.line_items || quote?.items)
  const storedUser = (() => {
    try { return JSON.parse(sessionStorage.getItem('ws_user') || '{}') } catch { return {} }
  })()

  const grossSubtotal = items.reduce((sum, li) => {
    if (!li) return sum
    return sum + Number.parseFloat(li.price || li.rate || 0) * Number.parseFloat(li.qty || li.quantity || 1)
  }, 0)

  const lineDiscounts = items.reduce((sum, li) => {
    if (!li) return sum
    const d = Number.parseFloat(li.discount ?? li.discount_amount ?? li.discountAmount ?? li.disc ?? 0)
    return sum + (Number.isNaN(d) ? 0 : d)
  }, 0)

  const explicitDiscount = Number.parseFloat(quote?.discount || quote?.discount_amount || 0)
  const explicitTotalAmount = Number.parseFloat(quote?.amount || quote?.total_amount || 0)

  const rawTaxAmt = (Number(quote?.tax_amount) > 0 ? quote.tax_amount : null)
    ?? (Number(quote?.taxAmount) > 0 ? quote.taxAmount : null)
    ?? quote?.effective_tax_amount
  const explicitTaxAmt = rawTaxAmt !== undefined && rawTaxAmt !== null && rawTaxAmt !== '' && !Number.isNaN(Number.parseFloat(rawTaxAmt))
    ? Number.parseFloat(rawTaxAmt)
    : 0

  const rawTaxRate = (Number(quote?.tax_rate) > 0 ? quote.tax_rate : null)
    ?? (Number(quote?.taxRate) > 0 ? quote.taxRate : null)
    ?? quote?.effective_tax_rate
  const explicitTaxRate = rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '' && !Number.isNaN(Number.parseFloat(rawTaxRate))
    ? Number.parseFloat(rawTaxRate)
    : null

  const tempDiscount = Math.max(explicitDiscount, lineDiscounts)
  const tempTaxable = Math.max(0, grossSubtotal - tempDiscount)

  let taxAmt = 0
  if (explicitTaxAmt > 0) {
    taxAmt = explicitTaxAmt
  } else if (explicitTaxRate !== null && explicitTaxRate > 0) {
    taxAmt = tempTaxable * (explicitTaxRate / 100)
  } else if (explicitTaxRate === null && explicitTotalAmount > 0 && explicitTotalAmount > tempTaxable) {
    taxAmt = explicitTotalAmount - tempTaxable
  }

  const grossTotalWithTax = grossSubtotal + taxAmt
  const diffDiscount = grossTotalWithTax > 0 && explicitTotalAmount > 0 && grossTotalWithTax > explicitTotalAmount + 0.01
    ? grossTotalWithTax - explicitTotalAmount
    : 0
  const totalDiscount = Math.max(explicitDiscount, lineDiscounts, diffDiscount)
  const subtotal = Math.max(0, grossSubtotal - totalDiscount)
  const totalAmount = explicitTotalAmount > 0 ? explicitTotalAmount : subtotal + taxAmt

  let effectiveTaxRate = 0
  if (explicitTaxRate !== null && !Number.isNaN(explicitTaxRate) && explicitTaxRate > 0) {
    effectiveTaxRate = explicitTaxRate
  } else if (taxAmt > 0 && subtotal > 0) {
    effectiveTaxRate = Math.round((taxAmt / subtotal) * 100)
  }

  const sellerGstinForSplit = quote?.shop_gstin || shopProfile?.gstin || storedUser.gstin || ''
  const taxSplit = resolveInvoiceTaxSplit({
    taxAmount: taxAmt,
    taxRate: effectiveTaxRate,
    sellerGstin: sellerGstinForSplit,
    sellerState: quote?.shop_state || shopProfile?.state || '',
    buyerGstin: quote?.customer_gstin || '',
    buyerState: quote?.customer_state || quote?.customer_state_code || '',
    templateFields: { ...parseObject(quote?.template_fields), ...parseObject(customFields) },
  })
  const halfTaxRate = taxSplit.halfTaxRate
  const cgst = taxSplit.cgst
  const sgst = taxSplit.sgst
  const igst = taxSplit.igst

  const quoteNumber = quote?.quote_number || (quote?.id ? `QT-${quote.id}` : 'QT-QUOTE')
  let cityState = ''
  if (quote?.customer_city) {
    cityState = quote.customer_state ? `${quote.customer_city}, ${quote.customer_state}` : quote.customer_city
  }
  const customerAddress = quote?.customer_address || cityState

  let itemDiscountTotal = 0
  const resolvedItems = items
    .map((li) => {
      if (!li) return null
      const qty = Number.parseFloat(li.qty || li.quantity || 1)
      const price = Number.parseFloat(li.price || li.rate || 0)
      const pId = li.product_id || li.productId || li.id
      const prodNameRaw = typeof li === 'string' && li.trim()
        ? li
        : (li.name || li.product_name || li.productName || li.product || li.item_name || li.title || li.description || '')
      const normSearch = prodNameRaw ? prodNameRaw.toLowerCase().replace(/[-_]/g, ' ').trim() : ''
      const dbProd = (pId && productsMap[String(pId)])
        || (prodNameRaw && productsMap[prodNameRaw.toLowerCase().trim()])
        || (normSearch && productsMap[normSearch])
        || Object.values(productsMap).find((p) => {
          if (!p?.name || !normSearch) return false
          const pNorm = p.name.toLowerCase().replace(/[-_]/g, ' ').trim()
          return pNorm === normSearch || pNorm.includes(normSearch) || normSearch.includes(pNorm)
        })
        || null

      const prodName = prodNameRaw || dbProd?.name || 'Product Item'
      const rawPkgQty = Number.parseFloat(
        li.package_quantity ?? li.packageQuantity ??
        dbProd?.package_quantity ?? dbProd?.packageQuantity ?? 0
      )
      const pkgQty = !Number.isNaN(rawPkgQty) && rawPkgQty > 0 ? rawPkgQty : 1
      const { displayUnit, subtext } = resolveUnit(
        li.unit || li.unitLabel || dbProd?.unit || '',
        pkgQty,
        dbProd?.unit || '',
        dbProd?.unit_name || li.unit_name || ''
      )

      const pc = Number.parseFloat(dbProd?.price_covers ?? li.price_covers ?? 0)
      const rawP = Number.parseFloat(dbProd?.updated_price || dbProd?.price || price || 0)
      let rateVal = price
      if (pc > 0 && pkgQty > 0 && pc !== pkgQty) {
        rateVal = (rawP / pkgQty) * pc
      } else if (pc > 0) {
        rateVal = rawP
      }
      const lineTotalGross = qty * price
      const explicitItemDisc = Number.parseFloat(li.discount ?? li.discount_amount ?? li.discountAmount ?? li.disc ?? 0) || 0
      let itemDisc = explicitItemDisc
      if (explicitItemDisc <= 0.01 && lineDiscounts === 0 && totalDiscount > 0) {
        itemDisc = items.length === 1
          ? totalDiscount
          : Math.round(((lineTotalGross / (grossSubtotal || 1)) * totalDiscount) * 100) / 100
      }
      itemDiscountTotal += itemDisc
      const finalTotal = Math.max(0, lineTotalGross - itemDisc)

      const rawPlatformHsn = li.sku || dbProd?.sku || ''
      const platformHsn = rawPlatformHsn && rawPlatformHsn !== '—' && rawPlatformHsn !== '-' ? String(rawPlatformHsn).trim() : '—'
      const rawOfficialHsn = li.official_hsn || dbProd?.official_hsn || ''
      const officialHsn = rawOfficialHsn && rawOfficialHsn !== '—' && rawOfficialHsn !== '-' ? String(rawOfficialHsn).trim() : '—'
      const hsnCode = officialHsn

      return {
        hsn: hsnCode,
        platformHsn,
        platform_hsn: platformHsn,
        officialHsn,
        official_hsn: officialHsn,
        name: prodName,
        description: prodName,
        subtext,
        qty,
        unit: displayUnit,
        qtyDisplay: `${qty} ${displayUnit}`.trim(),
        rateFormatted: INR(rateVal),
        unitPrice: INR(rateVal),
        grossAmount: INR(lineTotalGross),
        discountFormatted: itemDisc > 0.01 ? INR(itemDisc) : '',
        totalFormatted: INR(finalTotal),
        lineTotal: INR(finalTotal),
        price,
        rate: INR(rateVal),
        amount: INR(finalTotal),
        discount: itemDisc > 0.01 ? INR(itemDisc) : '',
      }
    })
    .filter(Boolean)

  const mergedTemplateFields = { ...parseObject(quote?.template_fields), ...parseObject(customFields) }
  const derivedShopStateCode = extractCodeFromGstin(sellerGstinForSplit) || ''
  const derivedCustomerStateCode = extractCodeFromGstin(quote?.customer_gstin || mergedTemplateFields.customer_gstin || '') || ''
  const explicitShopStateCode = String(mergedTemplateFields.shop_state_code || mergedTemplateFields.shopStateCode || '').trim()
  const resolvedShopStateCode = explicitShopStateCode || derivedShopStateCode
  if (!String(mergedTemplateFields.shop_state_code || '').trim() && resolvedShopStateCode) {
    mergedTemplateFields.shop_state_code = resolvedShopStateCode
  }
  if (!String(mergedTemplateFields.shopStateCode || '').trim() && resolvedShopStateCode) {
    mergedTemplateFields.shopStateCode = resolvedShopStateCode
  }
  const explicitCustomerStateCode = String(mergedTemplateFields.customer_state_code || mergedTemplateFields.customerStateCode || '').trim()
  const resolvedCustomerStateCode = explicitCustomerStateCode || derivedCustomerStateCode
  if (!String(mergedTemplateFields.customer_state_code || '').trim() && resolvedCustomerStateCode) {
    mergedTemplateFields.customer_state_code = resolvedCustomerStateCode
  }
  if (!String(mergedTemplateFields.customerStateCode || '').trim() && resolvedCustomerStateCode) {
    mergedTemplateFields.customerStateCode = resolvedCustomerStateCode
  }

  return {
    quoteNumber,
    totalDiscount,
    data: {
      shopName: quote?.shop_name || shopProfile?.shopName || storedUser.shopName || 'Workshop',
      shopGstin: quote?.shop_gstin || shopProfile?.gstin || storedUser.gstin || '',
      shopStateCode: resolvedShopStateCode,
      shopPhone: quote?.shop_phone || shopProfile?.phone || storedUser.phone || '',
      shopEmail: quote?.shop_email || shopProfile?.email || '',
      shopAddress: quote?.shop_address || shopProfile?.address || storedUser.address || '',
      invoiceId: quoteNumber,
      orderNumber: quote?.order_number || '',
      quoteNumber,
      isQuote: true,
      date: fmtDate(quote?.issue_date || quote?.created_at),
      dueDate: fmtDate(quote?.valid_until),
      terms: quote?.valid_until ? `Valid until ${fmtDate(quote.valid_until)}` : 'Net 30 Days',
      status: String(quote?.status || 'DRAFT').toUpperCase(),
      customerId: quote?.customer_id ? String(quote.customer_id) : quoteNumber,
      customerName: quote?.customer_name || '',
      customerCompany: quote?.customer_company || '',
      customerPhone: quote?.customer_phone || '',
      customerEmail: quote?.customer_email || '',
      customerAddress,
      customerCity: quote?.customer_city || '',
      customerState: quote?.customer_state || '',
      customerPincode: quote?.customer_pincode || '',
      customerGstin: quote?.customer_gstin || '',
      customerStateCode: resolvedCustomerStateCode,
      subtotal: INR(subtotal),
      grossSubtotal: INR(grossSubtotal),
      discount: totalDiscount > 0.01 ? INR(totalDiscount) : INR(0),
      totalDiscount: itemDiscountTotal > 0.01 ? INR(itemDiscountTotal) : '',
      otherAmount: totalDiscount > 0.01 ? `- ${INR(totalDiscount)}` : INR(0),
      taxRate: `${effectiveTaxRate}%`,
      halfTaxRate: `${halfTaxRate}%`,
      isInterState: taxSplit.isInterState,
      isIntraState: !taxSplit.isInterState,
      cgst: INR(cgst),
      sgst: INR(sgst),
      igst: INR(igst),
      cess: INR(0),
      cessNonAdvol: INR(0),
      taxAmount: INR(taxAmt),
      total: INR(totalAmount),
      notes: quote?.notes || '',
      billType: taxAmt > 0 ? 'gst' : 'non_gst',
      customFields: mergedTemplateFields,
      items: resolvedItems,
    },
  }
}

async function renderHtmlToPdfBase64(renderedHtml) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ])

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.setAttribute('sandbox', 'allow-same-origin')
  iframe.style.position = 'fixed'
  iframe.style.left = '-10000px'
  iframe.style.top = '0'
  iframe.style.width = `${A4_WIDTH_PX}px`
  iframe.style.height = '1123px'
  iframe.style.border = '0'
  iframe.style.opacity = '0'
  iframe.style.pointerEvents = 'none'
  iframe.style.background = '#ffffff'
  document.body.appendChild(iframe)

  try {
    await new Promise((resolve) => {
      iframe.addEventListener('load', resolve, { once: true })
      iframe.srcdoc = renderedHtml
    })

    const doc = iframe.contentDocument
    if (!doc) return null

    if (doc.head) {
      const captureFixStyle = doc.createElement('style')
      captureFixStyle.textContent = `
        html, body { margin: 0; padding: 0; background: #ffffff; }
        body { box-sizing: border-box; }
      `
      doc.head.appendChild(captureFixStyle)
    }

    await doc.fonts?.ready?.catch(() => { })
    await new Promise((resolve) => setTimeout(resolve, 150))
    const target = doc.body
    if (!target) return null

    // Hide broken/empty images (e.g. missing logo placeholder) so no broken icon renders in PDF
    doc.querySelectorAll('img').forEach((img) => {
      const src = (img.getAttribute('src') || '').trim()
      if (!src || !img.complete || img.naturalWidth === 0) {
        img.style.display = 'none'
      }
    })

    const captureWidth = Math.max(A4_WIDTH_PX, target.scrollWidth, doc.documentElement?.scrollWidth || 0)
    iframe.style.width = `${captureWidth}px`
    const contentHeight = Math.max(target.scrollHeight, target.offsetHeight, doc.documentElement?.scrollHeight || 0, 1)
    iframe.style.height = `${contentHeight}px`

    const renderOpts = {
      scale: 1.5,
      useCORS: true,
      backgroundColor: '#ffffff',
      width: captureWidth,
      windowWidth: captureWidth,
    }

    let canvas
    try {
      canvas = await html2canvas(target, { ...renderOpts, foreignObjectRendering: true })
      if (!canvas || canvas.width === 0 || canvas.height === 0) {
        canvas = await html2canvas(target, renderOpts)
      }
    } catch {
      canvas = await html2canvas(target, renderOpts)
    }

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const pageWidthMm = pdf.internal.pageSize.getWidth()
    const pageHeightMm = pdf.internal.pageSize.getHeight()
    const imgHeightMm = (canvas.height * pageWidthMm) / canvas.width
    const imgData = canvas.toDataURL('image/jpeg', JPEG_QUALITY)

    let heightLeft = imgHeightMm
    let position = 0
    pdf.addImage(imgData, 'JPEG', 0, position, pageWidthMm, imgHeightMm, undefined, 'FAST')
    heightLeft -= pageHeightMm

    while (heightLeft > 2) {
      position -= pageHeightMm
      pdf.addPage()
      pdf.addImage(imgData, 'JPEG', 0, position, pageWidthMm, imgHeightMm, undefined, 'FAST')
      heightLeft -= pageHeightMm
    }

    const dataUri = pdf.output('datauristring')
    const commaIdx = dataUri.indexOf(',')
    const base64 = commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri
    if (!base64 || base64.length > MAX_PDF_BASE64_LEN) return null
    return base64
  } finally {
    iframe.remove()
  }
}

export async function generateQuoteTemplatePdfBase64({ quote, products = [], customFields = null }) {
  if (!quote) return null
  try {
    const [tplRes, profRes, prodsRes] = await Promise.all([
      api.get('/bill-templates/default/active').catch(() => null),
      quote.shop_address ? Promise.resolve(null) : api.get('/auth/profile').catch(() => null),
      api.get('/products?limit=500').catch(() => null),
    ])

    const activeTemplateHtml = tplRes?.data?.html
    if (!activeTemplateHtml) return null

    let fetchedProds = []
    if (prodsRes?.data) {
      fetchedProds = Array.isArray(prodsRes.data) ? prodsRes.data : (prodsRes.data.data || [])
    }
    const productsMap = buildProductsMap(fetchedProds.length > 0 ? fetchedProds : products)
    const { quoteNumber, totalDiscount, data } = buildQuoteTemplateData(quote, productsMap, profRes?.data || null, customFields)
    const renderedHtml = applyAutoDiscountRow(
      renderCustomBillTemplate(activeTemplateHtml, data),
      activeTemplateHtml,
      totalDiscount > 0.01 ? `- ${INR(totalDiscount)}` : '',
    )
    if (!renderedHtml) return null

    const pdfBase64 = await renderHtmlToPdfBase64(renderedHtml)
    if (!pdfBase64) return null

    const safeNumber = String(quoteNumber || 'quote').replace(/[^a-zA-Z0-9_-]/g, '_')
    return {
      pdfBase64,
      pdfFilename: `Quotation_${safeNumber}.pdf`,
    }
  } catch (err) {
    console.warn('[Quote Template PDF Generation Skipped]', err?.message || err)
    return null
  }
}
