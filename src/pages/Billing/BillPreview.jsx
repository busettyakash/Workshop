import React, { useRef, useState, useEffect } from 'react'
import { X, Printer } from 'lucide-react'
import api from '../../api/client'
import { getBulkUnitDetails, resolveProductUnitDisplay, UOM_ALIASES } from '../../utils/unitHelpers'
import { renderCustomBillTemplate, getTemplateFields } from '../../utils/billTemplateRenderer'
import './BillPreview.css'

const INR = (v) => '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDate = (d) => {
  if (!d) return '—'
  let s = String(d).trim()
  if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z'
  }
  const parsed = new Date(s)
  const valid = Number.isNaN(parsed.getTime()) ? new Date(d) : parsed
  return valid.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' })
}

// Picks the singular or plural unit name by quantity (keeps ternaries un-nested).
function pickUnitName(qty, unitDisplay) {
  return Number.parseFloat(qty) === 1 ? unitDisplay.name : unitDisplay.pluralName
}

function resolvePackDisplay(rawUnit, qty, bagWeight, dbUnit, isQuoteFlow = false, customUnitName = '') {
  let bw = Number.parseFloat(bagWeight || 1)
  let uRaw = String(rawUnit || '').trim()

  const lower = uRaw.toLowerCase()
  const matchedAlias = Object.values(UOM_ALIASES).flat().find(alias => lower.includes(alias))
  if (matchedAlias) {
    uRaw = matchedAlias
  } else if (uRaw.includes(':') || uRaw.includes('/')) {
    uRaw = uRaw.split(':')[0].trim()
  }

  const dbUnitStr = (typeof dbUnit === 'string' && dbUnit.trim()) ? dbUnit.trim() : ''
  const cleanUnitName = String(customUnitName || '').trim()

  if (cleanUnitName) {
    const uRawLow = uRaw.toLowerCase()
    const dbLow = dbUnitStr.toLowerCase()
    const isLengthAlias = UOM_ALIASES.length.includes(uRawLow) && UOM_ALIASES.length.includes(dbLow)
    const isWeightAlias = UOM_ALIASES.weight.includes(uRawLow) && UOM_ALIASES.weight.includes(dbLow)
    const codeLabel = (isLengthAlias || isWeightAlias || !uRaw || (bw <= 1 && dbUnitStr))
      ? (dbUnitStr || uRaw || cleanUnitName)
      : uRaw
    const unitCode = dbUnitStr || codeLabel
    const sub = bw > 1 ? `${cleanUnitName} (${bw} ${unitCode})` : cleanUnitName
    const unitDisplay = resolveProductUnitDisplay({ unit: dbUnitStr || uRaw, unit_name: cleanUnitName })
    let displayUnit = codeLabel
    if (isQuoteFlow) displayUnit = pickUnitName(qty, unitDisplay)
    return { displayQty: qty, displayUnit, subtext: sub }
  }

  const unitCode = uRaw || dbUnitStr || ''
  const unitDisplay = resolveProductUnitDisplay({ unit: unitCode, unit_name: cleanUnitName })
  let displayUnit = unitCode
  if (isQuoteFlow && cleanUnitName) displayUnit = pickUnitName(qty, unitDisplay)
  const sub = bw > 1 && unitCode
    ? `${displayUnit} (${bw} ${unitCode})`
    : displayUnit
  return { displayQty: qty, displayUnit, subtext: sub }
}

export default function BillPreview({ bill, quote, type, shopName, shopGstin, shopPhone, shopAddress, onClose }) {
  const printRef = useRef(null)

  const doc = bill || quote || {}
  const notesStr = String(doc.notes || bill?.notes || quote?.notes || '')
  const hasQuoteRef = Boolean(
    doc.quote_number ||
    bill?.quote_number ||
    quote?.quote_number ||
    doc.quote_id ||
    bill?.quote_id ||
    quote?.quote_id ||
    /quotation|QT-[A-Z0-9]+/i.test(notesStr) ||
    (doc.order_number && /^ORD-/i.test(String(doc.order_number)))
  )
  const isQuote = type === 'quotation' || (type !== 'invoice' && !bill && Boolean(quote || hasQuoteRef)) || (!bill?.id && hasQuoteRef)
  const isQuoteFlow = type === 'quotation' || hasQuoteRef

  const storedUser = (() => {
    try { return JSON.parse(sessionStorage.getItem('ws_user') || '{}') } catch { return {} }
  })()
  const [fetchedProfile, setFetchedProfile] = useState({
    shopName: '',
    shopGstin: '',
    shopPhone: '',
    shopAddress: ''
  })
  const [productsMap, setProductsMap] = useState({})
  const [activeTemplate, setActiveTemplate] = useState(null)
  const [templateLoading, setTemplateLoading] = useState(!isQuote)
  const [customFields, setCustomFields] = useState(() => {
    const raw = doc.template_fields ?? bill?.template_fields
    if (!raw) return {}
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw)
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {}
      } catch { return {} }
    }
    return (typeof raw === 'object' && !Array.isArray(raw)) ? raw : {}
  })
  const [showFieldsModal, setShowFieldsModal] = useState(false)
  const [fieldValues, setFieldValues] = useState({})
  const [savingFields, setSavingFields] = useState(false)
  const [fieldsError, setFieldsError] = useState('')

  useEffect(() => {
    let active = true
    const hasShopAddr = Boolean(shopAddress || doc.shop_address || storedUser.address)
    const fetchData = async () => {
      try {
        const [resProds, resTpl, resProf] = await Promise.all([
          api.get('/products?limit=500').catch(() => null),
          isQuote ? Promise.resolve(null) : api.get('/bill-templates/default/active').catch(() => null),
          hasShopAddr ? Promise.resolve(null) : api.get('/auth/profile').catch(() => null),
        ])
        if (!active) return
        if (resProf?.data) {
          setFetchedProfile({
            shopName: resProf.data.shopName || '',
            shopGstin: resProf.data.gstin || '',
            shopPhone: resProf.data.phone || '',
            shopAddress: resProf.data.address || '',
          })
        }
        if (resProds?.data) {
          const prods = Array.isArray(resProds.data) ? resProds.data : (resProds.data.data || [])
          const pMap = {}
          prods.forEach(p => {
            if (p.id) pMap[String(p.id)] = p
            if (p.name) {
              const clean = p.name.toLowerCase().trim()
              const norm = clean.replace(/[-_]/g, ' ')
              pMap[clean] = p
              pMap[norm] = p
            }
          })
          setProductsMap(pMap)
        }
        setActiveTemplate(resTpl?.data?.html ? resTpl.data : null)
      } catch {
        if (active) setActiveTemplate(null)
      } finally {
        if (active) setTemplateLoading(false)
      }
    }

    void fetchData()
    return () => { active = false }
  }, [isQuote])

  if (!bill && !quote) return null

  let items = []
  try {
    const rawItems = doc.line_items || doc.items || []
    items = typeof rawItems === 'string' ? JSON.parse(rawItems) : (rawItems || [])
    if (!Array.isArray(items)) items = []
  } catch { items = [] }

  const grossSubtotal = items.reduce((s, li) => {
    if (!li) return s
    const q = Number.parseFloat(li.qty || li.quantity || 1)
    const p = Number.parseFloat(li.price || li.rate || 0)
    return s + (p * q)
  }, 0)

  const lineDiscounts = items.reduce((s, li) => {
    if (!li) return s
    const d = Number.parseFloat(li.discount ?? li.discount_amount ?? li.discountAmount ?? li.disc ?? 0)
    return s + (Number.isNaN(d) ? 0 : d)
  }, 0)
  const explicitDiscount = Number.parseFloat(doc.discount || doc.discount_amount || quote?.discount || bill?.discount || 0)
  const explicitTotalAmount = Number.parseFloat(doc.amount || doc.total_amount || 0)

  const rawTaxAmt = (Number(doc.tax_amount) > 0 ? doc.tax_amount : null)
    ?? (Number(doc.taxAmount) > 0 ? doc.taxAmount : null)
    ?? quote?.tax_amount
    ?? bill?.tax_amount
    ?? doc.effective_tax_amount
  const hasExplicitTaxAmt = rawTaxAmt !== undefined && rawTaxAmt !== null && rawTaxAmt !== '' && !Number.isNaN(Number.parseFloat(rawTaxAmt))
  const explicitTaxAmt = hasExplicitTaxAmt ? Number.parseFloat(rawTaxAmt) : 0

  const rawTaxRate = (Number(doc.tax_rate) > 0 ? doc.tax_rate : null)
    ?? (Number(doc.taxRate) > 0 ? doc.taxRate : null)
    ?? quote?.tax_rate
    ?? bill?.tax_rate
    ?? doc.effective_tax_rate
  const explicitTaxRate = (rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '' && !Number.isNaN(Number.parseFloat(rawTaxRate)))
    ? Number.parseFloat(rawTaxRate)
    : null

  const tempDiscount = Math.max(explicitDiscount, lineDiscounts)
  const tempTaxable = Math.max(0, grossSubtotal - tempDiscount)

  let taxAmt = 0
  if (explicitTaxAmt > 0) {
    taxAmt = explicitTaxAmt
  } else if (explicitTaxRate !== null && explicitTaxRate > 0) {
    taxAmt = tempTaxable * (explicitTaxRate / 100)
  } else if (explicitTotalAmount > 0 && explicitTotalAmount > tempTaxable) {
    taxAmt = explicitTotalAmount - tempTaxable
  }

  const grossTotalWithTax = grossSubtotal + taxAmt
  const diffDiscount = (grossTotalWithTax > 0 && explicitTotalAmount > 0 && grossTotalWithTax > explicitTotalAmount + 0.01)
    ? (grossTotalWithTax - explicitTotalAmount)
    : 0
  const totalDiscount = Math.max(explicitDiscount, lineDiscounts, diffDiscount)
  const subtotal = Math.max(0, grossSubtotal - totalDiscount)
  const totalAmount = explicitTotalAmount > 0 ? explicitTotalAmount : (subtotal + taxAmt)

  let effectiveTaxRate = 0
  if (explicitTaxRate !== null && explicitTaxRate !== undefined && !Number.isNaN(explicitTaxRate) && explicitTaxRate >= 0) {
    effectiveTaxRate = explicitTaxRate
  } else if (taxAmt > 0 && subtotal > 0) {
    effectiveTaxRate = Math.round((taxAmt / subtotal) * 100)
  }

  const halfTaxRate = effectiveTaxRate > 0 ? (effectiveTaxRate / 2).toFixed(2).replace(/\.00$/, '') : '0'
  const cgst = taxAmt / 2
  const sgst = taxAmt / 2

  let quoteNumFound = quote?.quote_number || bill?.quote_number || doc.quote_number || ''
  if (!quoteNumFound && (doc.quote_id || quote?.quote_id || bill?.quote_id)) {
    const qid = doc.quote_id || quote?.quote_id || bill?.quote_id
    quoteNumFound = String(qid).startsWith('QT-') ? String(qid) : `QT-${qid}`
  }
  if (!quoteNumFound && (doc.notes || quote?.notes || bill?.notes)) {
    const notesStr = String(doc.notes || quote?.notes || bill?.notes || '')
    const match = /QT-[A-Z0-9]+/i.exec(notesStr)
    if (match) quoteNumFound = match[0].toUpperCase()
  }
  if (!quoteNumFound && isQuote) {
    if (doc.id) {
      const dStr = String(doc.id)
      quoteNumFound = dStr.startsWith('QT-') ? dStr : `QT-${dStr}`
    } else {
      quoteNumFound = 'QT-820332'
    }
  }

  let invNumFound = bill?.bill_number || doc.bill_number || ''
  if (!invNumFound && (bill?.id || doc.id) && !isQuote) {
    const bId = bill?.id || doc.id
    invNumFound = `INV-${String(bId).padStart(5, '0')}`
  }

  const docId = isQuote
    ? (quoteNumFound || `QT-${doc.id || '820332'}`)
    : (invNumFound || `INV-${Math.floor(100000 + Math.abs(Math.sin(doc.id || 1) * 899999))}`)
  const orderId = doc.order_number || quote?.order_number || bill?.order_number || ''

  const bannerLabel = isQuote ? 'QUOTATION' : 'TAX INVOICE'
  const sectionTitle1 = isQuote ? '1. QUOTATION DETAILS' : '1. INVOICE DETAILS'
  const docTypeTitle = isQuote ? 'Commercial Quotation' : 'Tax Invoice'

  // Company details dynamically retrieved from DB for all companies
  const companyName = shopName || doc.shop_name || fetchedProfile.shopName || storedUser.shopName || localStorage.getItem('company_name') || 'Capabel'
  const companyGstin = shopGstin || doc.shop_gstin || fetchedProfile.shopGstin || storedUser.gstin || localStorage.getItem('company_gstin') || ''
  const companyPhone = shopPhone || doc.shop_phone || fetchedProfile.shopPhone || storedUser.phone || ''
  const companyAddress = shopAddress || doc.shop_address || fetchedProfile.shopAddress || storedUser.address || ''

  // Customer details
  const customerName = doc.customer_name || ''
  const customerGstin = doc.customer_gstin || ''
  let customerCityState = ''
  if (doc.customer_city) {
    customerCityState = doc.customer_state
      ? `${doc.customer_city}, ${doc.customer_state}`
      : doc.customer_city
  }
  const customerAddress = doc.customer_address || customerCityState
  const customerPhone = doc.customer_phone || ''
  const customerCompany = doc.customer_company || ''

  const resolveBillItems = () => items
    .map((li, i) => {
      if (!li) return null
      const qty = Number.parseFloat(li.qty || li.quantity || 1)
      const price = Number.parseFloat(li.price || li.rate || 0)
      const pId = li.product_id || li.productId || li.id
      const prodNameRaw = (typeof li === 'string' && li.trim())
        ? li
        : (li.name || li.product_name || li.productName || li.product || li.item_name || li.title || li.description || '')

      const normSearch = prodNameRaw ? prodNameRaw.toLowerCase().replace(/[-_]/g, ' ').trim() : ''

      const dbProd = (pId && productsMap[String(pId)])
        || (prodNameRaw && productsMap[prodNameRaw.toLowerCase().trim()])
        || (normSearch && productsMap[normSearch])
        || Object.values(productsMap).find(p => {
          if (!p.name) return false
          const pNorm = p.name.toLowerCase().replace(/[-_]/g, ' ').trim()
          return pNorm === normSearch || pNorm.includes(normSearch) || normSearch.includes(pNorm)
        })

      const prodName = prodNameRaw || dbProd?.name || 'Product Item'
      const unitRaw = li.unit || li.unitLabel || (dbProd?.unit || '')

      let bagWeight = Number.parseFloat(
        li.package_quantity ?? li.packageQuantity ?? li.bag_weight ?? li.bagWeight ?? li.pack_weight ?? li.packWeight ??
        dbProd?.package_quantity ?? dbProd?.packageQuantity ?? dbProd?.bag_weight ?? dbProd?.bagWeight ?? dbProd?.pack_weight ?? dbProd?.packWeight ?? 0
      )

      if (Number.isNaN(bagWeight) || bagWeight <= 0) {
        bagWeight = 1
      }

      const { displayQty, displayUnit, subtext } = resolvePackDisplay(unitRaw, qty, bagWeight, dbProd?.unit, isQuoteFlow, dbProd?.unit_name || li.unit_name)
      const bulkUnit = getBulkUnitDetails(dbProd?.unit || unitRaw, dbProd?.unit_name || li.unit_name)
      const uomShort = dbProd?.unit || unitRaw || bulkUnit?.short || dbProd?.unit_name || li.unit_name || ''
      const pc = Number.parseFloat(dbProd?.price_covers ?? li.price_covers ?? 0)
      const bw = bagWeight
      const rawP = Number.parseFloat(dbProd?.updated_price || dbProd?.price || price || 0)

      let benchmarkRate = price
      let benchmarkLabel = ''
      let hasBenchmark = false

      if (pc > 0 && bw > 0 && pc !== bw) {
        benchmarkRate = (rawP / bw) * pc
        benchmarkLabel = `${pc} ${uomShort} price`
        hasBenchmark = true
      } else if (pc > 0) {
        benchmarkRate = rawP
        benchmarkLabel = `${pc} ${uomShort} price`
        hasBenchmark = true
      }

      const rawHsn = li.hsn_code || li.hsn || li.sku || dbProd?.hsn_code || dbProd?.sku || ''
      const hsnCode = (!rawHsn || rawHsn === '—' || rawHsn === '-')
        ? `1006${String(pId || (i + 1001)).padStart(4, '0')}`
        : rawHsn

      const explicitDisc = Number.parseFloat(li.discount ?? li.discount_amount ?? li.discountAmount ?? li.disc ?? 0)
      const lineTotalGross = price * qty
      let itemDisc = 0
      if (explicitDisc > 0) {
        itemDisc = explicitDisc
      } else if (lineDiscounts === 0 && totalDiscount > 0) {
        itemDisc = items.length === 1
          ? totalDiscount
          : Math.round(((lineTotalGross / (grossSubtotal || 1)) * totalDiscount) * 100) / 100
      }

      return {
        key: li.id || `${li.product_id || 'item'}-${i}`,
        hsnCode,
        prodName,
        subtext,
        displayQty,
        displayUnit,
        qty,
        price,
        hasBenchmark,
        benchmarkRate,
        benchmarkLabel,
        lineTotalGross,
        itemDisc,
      }
    })
    .filter(Boolean)

  const resolvedItems = resolveBillItems()

  const useCustomTemplate = !isQuote && Boolean(activeTemplate?.html)
  const templateFields = useCustomTemplate ? getTemplateFields(activeTemplate.html) : []

  const prettifyField = (key) => String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, c => c.toUpperCase())

  const handleOpenFieldsModal = () => {
    const values = {}
    for (const key of templateFields) {
      values[key] = customFields[key] ?? ''
    }
    setFieldValues(values)
    setFieldsError('')
    setShowFieldsModal(true)
  }

  const handleSaveFields = async () => {
    setSavingFields(true)
    setFieldsError('')
    try {
      const billId = bill?.id || doc.id
      if (billId) {
        await api.patch(`/billing/${billId}/template-fields`, { template_fields: fieldValues })
      }
      setCustomFields(fieldValues)
      setShowFieldsModal(false)
    } catch {
      setFieldsError('Failed to save template fields')
    } finally {
      setSavingFields(false)
    }
  }

  const renderedCustomHtml = useCustomTemplate
    ? renderCustomBillTemplate(activeTemplate.html, {
      shopName: companyName,
      shopGstin: companyGstin,
      shopPhone: companyPhone,
      shopEmail: doc.shop_email || '',
      shopAddress: companyAddress,
      invoiceId: docId,
      orderNumber: orderId,
      quoteNumber: quoteNumFound,
      date: fmtDate(doc.issue_date || doc.created_at),
      dueDate: fmtDate(doc.due_date),
      terms: doc.due_date ? `Due ${fmtDate(doc.due_date)}` : 'Net 30 Days',
      status: String(doc.status || 'issued').toUpperCase(),
      customerId: doc.customer_id ? String(doc.customer_id) : (orderId || quoteNumFound || '—'),
      customerName,
      customerCompany,
      customerPhone,
      customerEmail: doc.customer_email || '',
      customerAddress,
      customerCity: doc.customer_city || '',
      customerState: doc.customer_state || '',
      customerPincode: doc.customer_pincode || '',
      customerGstin,
      subtotal: INR(subtotal),
      grossSubtotal: INR(grossSubtotal),
      discount: totalDiscount > 0.01 ? INR(totalDiscount) : INR(0),
      otherAmount: totalDiscount > 0.01 ? `- ${INR(totalDiscount)}` : INR(0),
      taxRate: `${effectiveTaxRate}%`,
      halfTaxRate: `${halfTaxRate}%`,
      cgst: INR(cgst),
      sgst: INR(sgst),
      igst: INR(0),
      cess: INR(0),
      cessNonAdvol: INR(0),
      taxAmount: INR(taxAmt),
      total: INR(totalAmount),
      notes: doc.notes || '',
      billType: doc.bill_type || (taxAmt > 0 ? 'gst' : 'non_gst'),
      customFields,
      items: resolvedItems.map(it => ({
        hsn: it.hsnCode,
        name: it.prodName,
        description: it.prodName,
        subtext: it.subtext,
        qty: it.displayQty,
        unit: it.displayUnit,
        qtyDisplay: `${it.displayQty} ${it.displayUnit}`,
        rateFormatted: INR(it.hasBenchmark ? it.benchmarkRate : it.price),
        unitPrice: INR(it.hasBenchmark ? it.benchmarkRate : it.price),
        discountFormatted: it.itemDisc > 0.01 ? `- ${INR(it.itemDisc)}` : '—',
        totalFormatted: INR(Math.max(0, it.lineTotalGross - it.itemDisc)),
        lineTotal: INR(Math.max(0, it.lineTotalGross - it.itemDisc)),
        price: it.price,
        rate: INR(it.hasBenchmark ? it.benchmarkRate : it.price),
        amount: INR(Math.max(0, it.lineTotalGross - it.itemDisc)),
        discount: it.itemDisc > 0.01 ? `- ${INR(it.itemDisc)}` : '—',
      })),
    })
    : ''

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=850,height=950')
    if (!win) return

    if (renderedCustomHtml) {
      const parsed = new DOMParser().parseFromString(renderedCustomHtml, 'text/html')
      win.document.head.innerHTML = parsed.head?.innerHTML || ''
      win.document.body.innerHTML = parsed.body?.innerHTML || renderedCustomHtml
      win.document.title = String(docId || 'Document')
      setTimeout(() => { win.focus(); win.print() }, 300)
      return
    }

    if (!printRef.current) return
    const content = printRef.current.innerHTML
    win.document.documentElement.innerHTML = `<head><meta charset="UTF-8"/>
    <style>
      @page { size: A4; margin: 10mm; }
      *{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;color-adjust:exact!important}
      body{font-family:'Inter','Segoe UI',Arial,sans-serif;background:#fff;color:#0f172a;padding:16px;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
      .bill-preview-page{max-width:800px;margin:0 auto;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}
      .bill-banner{background:#1e3a8a!important;background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#3d68f5 100%)!important;padding:32px 36px 28px;display:flex;justify-content:space-between;align-items:flex-start;position:relative;overflow:hidden;color:#fff!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
      .bill-banner::before{content:'';position:absolute;top:-40px;right:-40px;width:180px;height:180px;background:rgba(255,255,255,0.12)!important;border-radius:50%;pointer-events:none;-webkit-print-color-adjust:exact!important;display:block!important}
      .bill-banner::after{content:'';position:absolute;bottom:-60px;right:60px;width:130px;height:130px;background:rgba(255,255,255,0.08)!important;border-radius:50%;pointer-events:none;-webkit-print-color-adjust:exact!important;display:block!important}
      .bill-banner-left{position:relative;z-index:1}
      .bill-banner-right{text-align:right;position:relative;z-index:1}
      .bill-company-name{font-size:24px;font-weight:800;color:#fff!important;margin-bottom:6px;letter-spacing:-0.03em}
      .bill-company-meta{font-size:12.5px;color:rgba(255,255,255,0.85)!important;line-height:1.6}
      .bill-inv-label{font-size:11px;font-weight:800;color:rgba(255,255,255,0.75)!important;letter-spacing:0.18em;text-transform:uppercase;margin-bottom:6px}
      .bill-inv-number{font-size:30px;font-weight:900;color:#fff!important;line-height:1.1;margin-bottom:8px}
      .bill-inv-meta{font-size:12px;color:rgba(255,255,255,0.9)!important;line-height:1.7}
      .status-badge{display:inline-block;padding:4px 12px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;-webkit-print-color-adjust:exact!important}
      .status-paid{background:rgba(220,252,231,0.95)!important;color:#15803d!important}
      .bill-body{padding:24px 30px}
      .section-title{font-size:12px;font-weight:800;color:#334155;text-transform:uppercase;letter-spacing:0.05em;margin:18px 0 10px;border-bottom:1px solid #e2e8f0;padding-bottom:4px}
      .eway-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;background:#f8fafc!important;border:1px solid #cbd5e1;border-radius:6px;padding:12px 16px;font-size:12px;margin-bottom:16px;-webkit-print-color-adjust:exact!important}
      .eway-meta-item label{font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;display:block;margin-bottom:2px}
      .eway-meta-item span{font-weight:700;color:#0f172a}
      .address-parties-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px}
      .address-card{border:1px solid #cbd5e1;border-radius:6px;padding:14px;background:#fff}
      .address-card-header{font-size:11px;font-weight:800;color:#475569;text-transform:uppercase;border-bottom:1px solid #f1f5f9;padding-bottom:6px;margin-bottom:8px}
      .address-card-name{font-size:14px;font-weight:800;color:#0f172a;margin-bottom:4px}
      .address-card-text{font-size:12px;color:#475569;line-height:1.6}
      .bill-items-table{width:100%;table-layout:fixed;border-collapse:collapse;margin-bottom:16px;border:1px solid #cbd5e1}
      .bill-items-table th{background:#f8fafc!important;padding:8px 6px;font-size:9.5px;font-weight:800;color:#475569;border:1px solid #cbd5e1;text-align:left;vertical-align:middle;word-break:normal;overflow-wrap:normal;-webkit-print-color-adjust:exact!important}
      .bill-items-table td{padding:8px 6px;font-size:11px;border:1px solid #cbd5e1;color:#0f172a;vertical-align:top;overflow-wrap:anywhere}
      .text-right{text-align:right}
      .totals-summary-grid{display:flex;width:100%;border:1px solid #cbd5e1;background:#f8fafc!important;margin-bottom:20px;text-align:center;-webkit-print-color-adjust:exact!important}
      .summary-cell{flex:1;min-width:0;padding:8px 6px;border-right:1px solid #cbd5e1}
      .summary-cell:last-child{border-right:none}
      .summary-cell label{font-size:9px;font-weight:800;color:#64748b;text-transform:uppercase;display:block}
      .summary-cell span{font-size:11.5px;font-weight:800;color:#0f172a;display:block;margin-top:2px}
      .barcode-wrapper{display:flex;justify-content:center;text-align:center;margin:20px 0 10px}
      .barcode-wrapper svg{display:block;margin:0 auto}
      .bill-footer{border-top:1px solid #e2e8f0;padding-top:14px;text-align:center;font-size:11px;color:#94a3b8}
      @media print{
        @page { size: A4; margin: 10mm; }
        body{padding:0;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
        .bill-preview-page{max-width:100%;border:1px solid #cbd5e1;border-radius:10px}
        .bill-banner{background:#1e3a8a!important;background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#3d68f5 100%)!important;color:#ffffff!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
        .totals-summary-grid .summary-cell:last-child{background:#0f172a!important;color:#ffffff!important;-webkit-print-color-adjust:exact!important}
      }
    </style></head><body><div class="bill-preview-page">${content}</div></body>`
    win.document.title = String(docId || 'Document')
    setTimeout(() => { win.focus(); win.print() }, 300)
  }

  return (
    <div className="bp-overlay" aria-hidden="true" onClick={onClose}>
      <div className="bp-modal" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>

        {/* Top Controls Bar */}
        <div className="bp-toolbar">
          <div className="bp-toolbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>{bannerLabel} Preview</span>
            <span style={{ background: '#e2e8f0', color: '#334155', padding: '2px 8px', borderRadius: 6, fontSize: '0.78rem', fontWeight: 700 }}>{docId}</span>
          </div>
          <div className="bp-toolbar-actions">
            {useCustomTemplate && templateFields.length > 0 && (
              <button type="button" className="bp-btn" onClick={handleOpenFieldsModal}>
                Fill Template Fields
              </button>
            )}
            <button type="button" className="bp-btn" onClick={handlePrint}>
              <Printer size={15} /> Print / Save PDF
            </button>
            <button type="button" className="bp-close" onClick={onClose} title="Close Preview">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Container */}
        <div className="bp-scroll">
          {templateLoading && (
            <div className="bill-preview-page" style={{ minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: 13 }}>
              Loading invoice preview...
            </div>
          )}
          {!templateLoading && renderedCustomHtml && (
            <div className="bill-preview-page">
              <iframe
                title="Custom Invoice Template Preview"
                sandbox="allow-same-origin"
                srcDoc={renderedCustomHtml}
                className="bill-custom-frame"
                onLoad={(e) => {
                  try {
                    const docEl = e.currentTarget.contentDocument?.documentElement
                    if (docEl?.scrollHeight) {
                      e.currentTarget.style.height = `${Math.max(docEl.scrollHeight + 24, 540)}px`
                    }
                  } catch {
                    // ignore sizing error
                  }
                }}
              />
            </div>
          )}
          {!templateLoading && !renderedCustomHtml && (
            <div className="bill-preview-page" ref={printRef}>

              {/* Top Blue Header Banner with Decorative Design Bubbles (Matching Image Shape) */}
              <div className="bill-banner">
                <div className="bill-banner-left">
                  <div className="bill-company-name">{companyName}</div>
                  <div className="bill-company-meta">
                    {companyAddress && <>{companyAddress}<br /></>}
                    {companyPhone && <>Phone: {companyPhone} </>}
                    {companyGstin && <>{companyPhone ? '· ' : ''}GSTIN: {companyGstin.toUpperCase()}</>}
                    {isQuote && !companyGstin && <>Official Supplier & Goods Provider</>}
                  </div>
                </div>
                <div className="bill-banner-right">
                  <div className="bill-inv-label">{bannerLabel}</div>
                  <div className="bill-inv-number">{docId}</div>
                  <div className="bill-inv-meta">
                    Date: <strong>{fmtDate(doc.issue_date || doc.created_at)}</strong><br />
                    {isQuote ? (
                      <>Valid Until: <strong>{fmtDate(doc.valid_until || doc.due_date)}</strong><br /></>
                    ) : (
                      doc.due_date && <>Due: <strong>{fmtDate(doc.due_date)}</strong><br /></>
                    )}
                  </div>
                </div>
              </div>

              {/* Document Body */}
              <div className="bill-body">

                {/* 1. Details Grid */}
                <div className="section-title">{sectionTitle1}</div>
                <div className="eway-meta-grid">
                  <div className="eway-meta-item"><label>{isQuote ? 'Quotation No' : 'Invoice No'}</label><span>{docId}</span></div>
                  {orderId && <div className="eway-meta-item"><label>Order No</label><span style={{ color: '#2563eb', fontWeight: 800 }}>{orderId}</span></div>}
                  <div className="eway-meta-item"><label>Generated Date</label><span>{fmtDate(doc.issue_date || doc.created_at)}</span></div>
                  {isQuote ? (
                    <div className="eway-meta-item"><label>Valid Until</label><span>{fmtDate(doc.valid_until || doc.due_date)}</span></div>
                  ) : (
                    companyGstin && <div className="eway-meta-item"><label>Company GSTIN</label><span>{companyGstin.toUpperCase()}</span></div>
                  )}
                  <div className="eway-meta-item"><label>Document Type</label><span>{docTypeTitle}</span></div>
                </div>

                {/* 2. Address Details (From & To Boxes) */}
                <div className="section-title">2. ADDRESS DETAILS</div>
                <div className="address-parties-grid">

                  {/* FROM BOX */}
                  <div className="address-card">
                    <div className="address-card-header">FROM (SUPPLIER)</div>
                    <div className="address-card-name">{companyName}</div>
                    <div className="address-card-text">
                      {companyGstin && <div><strong>GSTIN:</strong> {companyGstin.toUpperCase()}</div>}
                      {companyAddress && <div style={{ marginTop: 4 }}><strong style={{ color: '#0f172a' }}>:: Dispatch From ::</strong><br />{companyAddress}</div>}
                      {companyPhone && <div style={{ marginTop: 4 }}>Phone: <span style={{ color: 'inherit', textDecoration: 'none', pointerEvents: 'none' }}>{companyPhone}</span></div>}
                      {!companyGstin && !companyAddress && <div style={{ color: '#64748b' }}>Official Registered Supplier</div>}
                    </div>
                  </div>

                  {/* TO BOX */}
                  <div className="address-card">
                    <div className="address-card-header">TO (BUYER)</div>
                    <div className="address-card-name">{customerName || '—'}</div>
                    <div className="address-card-text">
                      {customerGstin && <div><strong>GSTIN:</strong> {customerGstin.toUpperCase()}</div>}
                      {customerCompany && <div style={{ marginTop: 2 }}>{customerCompany}</div>}
                      {customerAddress && <div style={{ marginTop: 4 }}><strong style={{ color: '#0f172a' }}>:: Ship To ::</strong><br />{customerAddress}</div>}
                      {customerPhone && <div style={{ marginTop: 4 }}>Phone: <span style={{ color: 'inherit', textDecoration: 'none', pointerEvents: 'none' }}>{customerPhone}</span></div>}
                    </div>
                  </div>

                </div>

                {/* 3. Goods Details Table */}
                <div className="section-title">3. GOODS DETAILS</div>
                <table className="bill-items-table">
                  <thead>
                    <tr>
                      <th style={{ width: '12%', textAlign: 'center' }}>HSN CODE</th>
                      <th style={{ width: '22%', textAlign: 'center' }}>PRODUCT NAME & DESC.</th>
                      <th style={{ width: '12%', textAlign: 'center' }}>QUANTITY</th>
                      <th style={{ width: '12%', textAlign: 'right' }}>RATE</th>
                      <th style={{ width: '13%', textAlign: 'center' }}>GROSS SUBTOTAL</th>
                      <th style={{ width: '12%', textAlign: 'right' }}>DISCOUNT</th>
                      <th style={{ width: '17%', textAlign: 'right' }}>TAX RATE (C+S+I)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resolvedItems.length > 0 ? resolvedItems.map((it) => (
                      <tr key={it.key}>
                        <td style={{ verticalAlign: 'top', textAlign: 'center', fontWeight: 600, color: '#475569', fontSize: 10, fontFamily: 'monospace' }}>{it.hsnCode}</td>
                        <td style={{ verticalAlign: 'top', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' }}>
                          <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 11, lineHeight: 1.35 }}>{it.prodName}</div>
                          {it.subtext && <div style={{ fontSize: 10, color: '#64748b', lineHeight: 1.35, marginTop: 2 }}>{it.subtext}</div>}
                        </td>
                        <td style={{ verticalAlign: 'top', textAlign: 'center', fontWeight: 600, fontSize: 11 }}>{it.displayQty} {it.displayUnit}</td>
                        <td className="text-right" style={{ verticalAlign: 'top' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                            <span style={{ fontWeight: 700, color: '#0f172a', fontSize: 11 }}>
                              {it.hasBenchmark ? INR(it.benchmarkRate) : INR(it.price)}
                            </span>
                            {it.benchmarkLabel && (
                              <span style={{ fontSize: 9.5, color: '#64748b', fontWeight: 500 }}>
                                {it.benchmarkLabel}
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ verticalAlign: 'top', textAlign: 'center', fontWeight: 700, fontSize: 11 }}>{INR(it.lineTotalGross)}</td>
                        <td className="text-right" style={{ verticalAlign: 'top', textAlign: 'right', fontSize: 11, fontWeight: 700, color: it.itemDisc > 0.01 ? '#dc2626' : '#64748b' }}>
                          {it.itemDisc > 0.01 ? `- ${INR(it.itemDisc)}` : '—'}
                        </td>
                        <td className="text-right" style={{ verticalAlign: 'top', textAlign: 'right', fontSize: 10, color: '#475569', lineHeight: 1.35 }}>
                          {taxAmt > 0 ? `CGST (${halfTaxRate}%) + SGST (${halfTaxRate}%)` : '-'}
                        </td>
                      </tr>
                    )) : (
                      <tr>
                        <td colSpan="7" style={{ textAlign: 'center', color: '#94a3b8', padding: '24px' }}>No line items found</td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Totals Summary Row Box */}
                <div className="totals-summary-grid">
                  {totalDiscount > 0 && (
                    <>
                      <div className="summary-cell">
                        <label>Gross Subtotal</label>
                        <span>{INR(grossSubtotal)}</span>
                      </div>
                      <div className="summary-cell" style={{ background: '#fef2f2', borderColor: '#fecaca' }}>
                        <label style={{ color: '#991b1b' }}>Total Discount</label>
                        <span style={{ color: '#dc2626', fontWeight: 800 }}>- {INR(totalDiscount)}</span>
                      </div>
                    </>
                  )}
                  <div className="summary-cell">
                    <label>Tot. Tax'ble Amt</label>
                    <span>{INR(subtotal)}</span>
                  </div>
                  {taxAmt > 0 && (
                    <>
                      <div className="summary-cell">
                        <label>CGST Amt</label>
                        <span>{INR(cgst)}</span>
                      </div>
                      <div className="summary-cell">
                        <label>SGST Amt</label>
                        <span>{INR(sgst)}</span>
                      </div>
                    </>
                  )}
                  <div className="summary-cell" style={{ background: '#0f172a', color: '#fff' }}>
                    <label style={{ color: '#94a3b8' }}>{isQuote ? 'Total Quote.Amt' : 'Total Inv.Amt'}</label>
                    <span style={{ color: '#ffffff', fontSize: 13 }}>{INR(totalAmount)}</span>
                  </div>
                </div>

                {/* Barcode Graphic */}
                <div className="barcode-wrapper">
                  <svg width="220" height="40" viewBox="0 0 220 40" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <rect x="0" width="3" height="30" fill="black" />
                    <rect x="5" width="1" height="30" fill="black" />
                    <rect x="8" width="4" height="30" fill="black" />
                    <rect x="15" width="2" height="30" fill="black" />
                    <rect x="20" width="5" height="30" fill="black" />
                    <rect x="28" width="1" height="30" fill="black" />
                    <rect x="32" width="3" height="30" fill="black" />
                    <rect x="38" width="2" height="30" fill="black" />
                    <rect x="44" width="4" height="30" fill="black" />
                    <rect x="50" width="1" height="30" fill="black" />
                    <rect x="54" width="5" height="30" fill="black" />
                    <rect x="62" width="2" height="30" fill="black" />
                    <rect x="68" width="3" height="30" fill="black" />
                    <rect x="74" width="1" height="30" fill="black" />
                    <rect x="78" width="4" height="30" fill="black" />
                    <rect x="85" width="2" height="30" fill="black" />
                    <rect x="90" width="5" height="30" fill="black" />
                    <rect x="98" width="1" height="30" fill="black" />
                    <rect x="102" width="3" height="30" fill="black" />
                    <rect x="108" width="2" height="30" fill="black" />
                    <rect x="114" width="4" height="30" fill="black" />
                    <rect x="120" width="1" height="30" fill="black" />
                    <rect x="124" width="5" height="30" fill="black" />
                    <rect x="132" width="2" height="30" fill="black" />
                    <rect x="138" width="3" height="30" fill="black" />
                    <rect x="144" width="1" height="30" fill="black" />
                    <rect x="148" width="4" height="30" fill="black" />
                    <rect x="155" width="2" height="30" fill="black" />
                    <rect x="160" width="5" height="30" fill="black" />
                    <rect x="168" width="1" height="30" fill="black" />
                    <rect x="172" width="3" height="30" fill="black" />
                    <rect x="178" width="2" height="30" fill="black" />
                    <rect x="184" width="4" height="30" fill="black" />
                    <rect x="190" width="1" height="30" fill="black" />
                    <rect x="194" width="5" height="30" fill="black" />
                    <rect x="202" width="2" height="30" fill="black" />
                    <rect x="208" width="3" height="30" fill="black" />
                    <rect x="214" width="2" height="30" fill="black" />
                    <text x="110" y="38" fontSize="9" textAnchor="middle" fill="#475569" fontFamily="monospace">{String(docId).replace(/\D/g, '') || '112157195020'}</text>
                  </svg>
                </div>

                {/* Disclaimer Footer */}
                <div className="bill-footer">
                  Official {docTypeTitle} generated by <strong>Workshop</strong> · {fmtDate(new Date())}
                </div>

              </div>
            </div>
          )}
        </div>

        {showFieldsModal && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 20, padding: 16 }} onClick={() => setShowFieldsModal(false)}>
            <div style={{ background: '#fff', borderRadius: 12, padding: 18, width: '100%', maxWidth: 460, maxHeight: '85%', overflowY: 'auto', boxShadow: '0 20px 50px rgba(15,23,42,0.25)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: 14, color: '#0f172a' }}>Template Fields</strong>
                <button type="button" onClick={() => setShowFieldsModal(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b', display: 'flex' }}><X size={16} /></button>
              </div>
              <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 12px' }}>
                These fields come from your active template. They apply to this bill only.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {templateFields.map(key => (
                  <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: '#334155' }}>
                    {prettifyField(key)}
                    <input
                      type="text"
                      value={fieldValues[key] ?? ''}
                      onChange={(e) => setFieldValues(prev => ({ ...prev, [key]: e.target.value }))}
                      placeholder={`Enter ${prettifyField(key).toLowerCase()}`}
                      style={{ height: 32, padding: '0 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', outline: 'none' }}
                    />
                  </label>
                ))}
              </div>
              {fieldsError && <div style={{ color: '#dc2626', fontSize: 12, marginTop: 8 }}>{fieldsError}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" onClick={() => setShowFieldsModal(false)} style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  Cancel
                </button>
                <button type="button" onClick={handleSaveFields} disabled={savingFields} style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#3d68f5', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: savingFields ? 'not-allowed' : 'pointer', opacity: savingFields ? 0.7 : 1 }}>
                  {savingFields ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}