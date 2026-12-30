import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { QuotesIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast, setSidebarOpen, isPhoneScreen } from '../../redux/slices/uiSlice'
import { Plus, Filter, X, Trash2, Loader2, Search, Eye, CheckCircle2, AlertCircle, Send, ArrowRight, ArrowLeftRight } from 'lucide-react'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'
import { getAvatarColor, getSingleLetter } from '../../utils/tableHelpers'
import { getManualTemplateFields, formatTemplateFieldLabel } from '../../utils/billTemplateRenderer'
import InvoiceSummaryCard from '../../components/ui/InvoiceSummaryCard'
import api from '../../api/client'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'

function getPackageQuantity(item, fallback = 1) {
  const parsed = Number.parseFloat(item?.package_quantity ?? item?.packageQuantity)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
function isContainerUomName(unitName) {
  const clean = String(unitName || '').trim().toLowerCase()
  return Boolean(clean)
}
function resolveProductUnitDisplay(item) {
  const code = String(item?.unit || '').trim()
  const rawName = String(item?.unit_name || '').trim()
  const name = rawName || code
  const singular = rawName.length > 2 && rawName.toLowerCase().endsWith('s') ? rawName.slice(0, -1) : name
  const pluralName = rawName || name
  return { code, name: singular || name, pluralName, bulk: Boolean(rawName && isContainerUomName(rawName)), hasExplicitUnit: Boolean(code || rawName) }
}
function formatStockDisplay(stock, packageQuantity = 1, unit = '', looseKg = 0, unitName = '') {
  const packs = Number.parseFloat(stock || 0) || 0
  const loose = Number.parseFloat(looseKg || 0) || 0
  const pkgQty = Number.parseFloat(packageQuantity || 1) || 1
  const code = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (rawName && isContainerUomName(rawName) && pkgQty > 1) {
    if (packs > 0 && loose > 0) return `${packs} ${rawName} ${loose} ${code}`.trim()
    if (packs > 0) return `${packs} ${rawName}`.trim()
    if (loose > 0) return `${loose} ${code}`.trim()
    return `0 ${rawName}`.trim()
  }
  return `${packs} ${rawName || code}`.trim()
}
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import TablePagination from '../../components/ui/TablePagination'
import ConfirmModal from '../../components/ui/ConfirmModal'
import EditIconButton from '../../components/ui/EditIconButton'
import LogoLoader from '../../components/ui/LogoLoader'
import QuotePreviewModal from './QuotePreviewModal'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

function useCloseOnOutsideClick(containerRef, setOpen) {
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [containerRef, setOpen])
}

function SearchableCustomerSelect({ people, value, onSelect }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)

  // Filter ONLY Vendor details for the select vendor/customer dropdown
  const vendorsOnly = people.filter(p => {
    const persona = (p.persona || '').toLowerCase()
    return persona === 'vendor' || !p.persona
  })

  const selectedPerson = people.find(p => String(p.id) === String(value))

  useCloseOnOutsideClick(containerRef, setOpen)

  const filtered = vendorsOnly.filter(p => {
    const q = query.toLowerCase()
    return (
      p.name?.toLowerCase().includes(q) ||
      p.company?.toLowerCase().includes(q) ||
      p.company_name?.toLowerCase().includes(q) ||
      p.phone?.includes(q) ||
      p.email?.toLowerCase().includes(q)
    )
  })

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      {(() => {
        let selectedLabel = 'Search vendor from People...'
        if (selectedPerson) {
          const extra = selectedPerson.company || selectedPerson.company_name || selectedPerson.phone
          selectedLabel = extra ? `${selectedPerson.name} (${extra})` : selectedPerson.name
        }

        return (
          <button
            type="button"
            onClick={() => setOpen(prev => !prev)}
            style={{
              width: '100%', height: 32, padding: '0 8px', borderRadius: 5,
              border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.78rem',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer',
              textAlign: 'left'
            }}
          >
            <span style={{
              color: selectedPerson ? '#0f172a' : '#94a3b8', fontWeight: selectedPerson ? 600 : 400,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', maxWidth: 'calc(100% - 20px)'
            }}>
              {selectedLabel}
            </span>
            <Search size={12} style={{ color: '#64748b', flexShrink: 0 }} />
          </button>
        )
      })()}

      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100,
          background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6,
          boxShadow: '0 8px 16px rgba(0,0,0,0.1)', marginTop: 4, maxHeight: 200, overflowY: 'auto', padding: 4
        }}>
          <input
            type="text"
            placeholder="Type vendor name, company, phone or email..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: '100%', height: 30, padding: '0 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: '0.78rem', marginBottom: 4, outline: 'none' }}
          />
          {filtered.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: '0.78rem', color: '#94a3b8' }}>No vendors found</div>
          ) : (
            filtered.map(p => (
              <button
                type="button"
                key={p.id}
                onClick={() => {
                  onSelect(p.id)
                  setOpen(false)
                  setQuery('')
                }}
                style={{
                  width: '100%', background: 'transparent', border: 'none', textAlign: 'left',
                  padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontSize: '0.78rem',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                }}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={(e) => e.currentTarget.style.background = '#f1f5f9'}
                onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontWeight: 600, color: '#1e293b' }}>{p.name}</span>
                  {(p.company || p.company_name) && (
                    <span style={{ fontSize: '0.72rem', color: '#2563eb', fontWeight: 600 }}>{p.company || p.company_name}</span>
                  )}
                </div>
                <span style={{ fontSize: '0.72rem', color: '#64748b' }}>{p.phone || p.email || ''}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

function SearchableProductSelect({ products = [], value, onSelect, subtext }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)

  const productList = Array.isArray(products) ? products : []
  const selectedProd = productList.find(p => String(p?.id) === String(value))

  useCloseOnOutsideClick(containerRef, setOpen)

  const q = (query || '').toLowerCase().trim()
  const filtered = productList.filter(p => {
    if (!p) return false
    if (!q) return true
    const nameMatch = (p.name || '').toLowerCase().includes(q)
    const skuMatch = (p.sku || '').toLowerCase().includes(q)
    const catMatch = (p.category || '').toLowerCase().includes(q)
    return nameMatch || skuMatch || catMatch
  })

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', maxWidth: 240 }}>
      {selectedProd && !open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: 0, textAlign: 'left' }}
            title="Click to change product"
          >
            <span>{selectedProd.name}</span>
          </button>
          {subtext && (
            <span style={{ fontSize: '0.68rem', color: '#0d9488', fontWeight: 600 }}>
              {subtext}
            </span>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(prev => !prev)}
          style={{
            width: '100%', height: 28, padding: '0 8px', borderRadius: 5,
            border: '1px solid #cbd5e1', background: '#fff', fontSize: '0.75rem',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer',
            textAlign: 'left'
          }}
        >
          <span style={{ color: selectedProd ? '#0f172a' : '#94a3b8', fontWeight: selectedProd ? 600 : 400, fontSize: '0.75rem' }}>
            {selectedProd ? selectedProd.name : 'Type to search product...'}
          </span>
          <Search size={12} style={{ color: '#64748b' }} />
        </button>
      )}

      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, width: 320, zIndex: 100,
          background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6,
          boxShadow: '0 8px 20px rgba(0,0,0,0.12)', marginTop: 4, maxHeight: 220, overflowY: 'auto', padding: 6
        }}>
          <input
            type="text"
            placeholder="Search by product name or SKU..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: '100%', height: 28, padding: '0 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: '0.75rem', marginBottom: 4, outline: 'none' }}
          />
          {filtered.length === 0 ? (
            <div style={{ padding: '6px 8px', fontSize: '0.75rem', color: '#94a3b8' }}>No products found</div>
          ) : (
            filtered.map(p => (
              <button
                type="button"
                key={p.id}
                onClick={() => {
                  onSelect(p.id)
                  setOpen(false)
                  setQuery('')
                }}
                style={{
                  width: '100%', background: 'transparent', border: 'none', textAlign: 'left',
                  padding: '6px 8px', borderRadius: 4, cursor: 'pointer', fontSize: '0.75rem',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8
                }}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={(e) => e.currentTarget.style.background = '#f1f5f9'}
                onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontWeight: 700, color: '#0f172a' }}>{p.name}</span>
                  <span style={{ fontSize: '0.68rem', color: '#64748b' }}>Stock: {formatStockDisplay(p.stock, getPackageQuantity(p, 1), p.unit, p.loose_kg, p.unit_name)}</span>
                </div>
                <span style={{ fontWeight: 700, color: '#059669', fontSize: '0.78rem', flexShrink: 0 }}>
                  ₹{Number.parseFloat(p.updated_price || p.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

const calcMaxStock = (prod, itemUnit) => {
  if (prod?.stock === undefined || prod?.stock === null) return null
  const stockBags = Number.parseFloat(prod.stock) || 0
  const looseKg = Number.parseFloat(prod.loose_kg) || 0
  const bw = getPackageQuantity(prod, 1)
  const effectiveBw = (isContainerUomName(prod?.unit_name) && bw > 1) ? bw : 1
  const unitDisplay = resolveProductUnitDisplay(prod)
  const prodUnitLower = String(prod?.unit || '').toLowerCase().trim()
  const unitStr = String(itemUnit || prod?.unit || '').toLowerCase().trim()

  const isBaseUnit = (unitDisplay.bulk || prodUnitLower) && (
    (prodUnitLower && unitStr === prodUnitLower) ||
    unitStr === unitDisplay.code?.toLowerCase() ||
    unitStr === 'kgs' || unitStr === 'kg' || unitStr === 'ltr' || unitStr === 'mtr' || unitStr === 'meter'
  )

  if (isBaseUnit && effectiveBw > 1) {
    const maxBase = (stockBags * effectiveBw) + looseKg
    return {
      maxStock: maxBase,
      displayLabel: `${maxBase} ${unitDisplay.code} (${stockBags} ${unitDisplay.pluralName})`
    }
  } else {
    const label = effectiveBw > 1
      ? `${unitDisplay.name} (${effectiveBw} ${unitDisplay.code})`
      : unitDisplay.code
    return {
      maxStock: stockBags,
      displayLabel: looseKg > 0 ? `${stockBags} ${unitDisplay.pluralName} ${looseKg} ${unitDisplay.code}` : `${stockBags} ${label}`
    }
  }
}

function FullPageQuoteStepper({ quote, onSaved, savedDraft, onDraftChange, draftKey, sessionId }) {
  const draft = savedDraft || null
  const [currentQuoteId, setCurrentQuoteId] = useState(() => draft?.currentQuoteId ?? quote?.id ?? null)
  const isEdit = Boolean(quote?.id || currentQuoteId)
  const dispatch = useAppDispatch()

  const [step, setStep] = useState(() => draft?.step ?? 1) // Step 1: Customer, Step 2: Line Items, Step 3: Review & Send

  const [formData, setFormData] = useState(() => draft?.formData ?? ({
    quote_number: quote?.quote_number || `QT-${Date.now().toString().slice(-6)}`,
    shop_name: quote?.shop_name || 'Workshop Store',
    customer_company: quote?.customer_company || '',
    person_id: quote?.person_id || '',
    customer_name: quote?.customer_name || '',
    customer_phone: quote?.customer_phone || '',
    customer_email: quote?.customer_email || '',
    customer_address: quote?.customer_address || '',
    customer_gstin: quote?.customer_gstin || '',
    total_amount: quote?.total_amount || 0,
    tax_amount: quote?.tax_amount || 0,
    status: quote?.status || 'Draft',
    issue_date: quote?.issue_date ? String(quote.issue_date).split('T')[0] : new Date().toISOString().split('T')[0],
    valid_until: quote?.valid_until ? String(quote.valid_until).split('T')[0] : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    notes: quote?.notes || 'Validity: 30 days. Payment terms: Net 15 days.'
  }))

  // Line items state
  const [lineItems, setLineItems] = useState(() => {
    if (draft?.lineItems && Array.isArray(draft.lineItems) && draft.lineItems.length > 0) {
      return draft.lineItems
    }
    if (quote?.line_items && Array.isArray(quote.line_items) && quote.line_items.length > 0) {
      return quote.line_items
    }
    return [{ id: 1, product_id: '', name: '', quantity: 1, rate: 0, amount: 0 }]
  })

  const [templateFields, setTemplateFields] = useState(() => {
    const raw = draft?.templateFields ?? quote?.template_fields
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
      } catch { /* ignore */ }
    }
    return {}
  })
  const [defaultTemplateHtml, setDefaultTemplateHtml] = useState('')
  const [templateLoading, setTemplateLoading] = useState(true)
  const [templateError, setTemplateError] = useState('')
  const manualTemplateFields = useMemo(
    () => (defaultTemplateHtml ? getManualTemplateFields(defaultTemplateHtml, { isQuote: true }) : []),
    [defaultTemplateHtml]
  )

  const loadDefaultTemplate = useCallback(async () => {
    setTemplateLoading(true)
    setTemplateError('')
    try {
      const resTpl = await api.get('/bill-templates/default/active')
      setDefaultTemplateHtml(resTpl?.data?.html || '')
    } catch (err) {
      if (err?.response?.status === 404) {
        setDefaultTemplateHtml('')
        return
      }
      setTemplateError('Failed to load bill template fields. Please retry before sending.')
    } finally {
      setTemplateLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDefaultTemplate()
  }, [loadDefaultTemplate])

  useEffect(() => {
    if (!onDraftChange) return
    onDraftChange({ formData, lineItems, step, currentQuoteId, templateFields })
  }, [formData, lineItems, step, currentQuoteId, templateFields, onDraftChange])

  const [people, setPeople] = useState([])
  const [products, setProducts] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [sendError, setSendError] = useState(() => (
    String(quote?.status || '').trim().toLowerCase() === 'send failed'
      ? 'Previous email delivery failed. Please retry sending.'
      : null
  ))
  const statusRef = useRef(formData.status)

  useEffect(() => {
    statusRef.current = formData.status
  }, [formData.status])

  useEffect(() => {
    if (!quote?.id) return
    setCurrentQuoteId(quote.id)
    if (quote.status && quote.status !== statusRef.current) {
      setFormData(prev => ({
        ...prev,
        status: quote.status,
        order_number: quote.order_number || prev.order_number
      }))
      if (String(quote.status).trim().toLowerCase() !== 'send failed') {
        setSendError(null)
      }
    }
  }, [quote?.id, quote?.status, quote?.order_number])

  useEffect(() => {
    if (!currentQuoteId) return undefined
    const currentNorm = String(statusRef.current || '').trim().toLowerCase()
    if (currentNorm === 'accepted') return undefined

    let active = true
    const syncLatestQuote = async () => {
      if (!active || document.hidden) return
      try {
        const res = await api.get(`/quotes/${currentQuoteId}?_t=${Date.now()}`)
        if (!active || !res.data) return
        const latest = res.data
        const latestStatus = latest.status || 'Draft'
        const prevNorm = String(statusRef.current || '').trim().toLowerCase()
        const nextNorm = String(latestStatus).trim().toLowerCase()
        if (nextNorm !== prevNorm) {
          setFormData(prev => ({
            ...prev,
            status: latestStatus,
            order_number: latest.order_number || prev.order_number
          }))
          if (nextNorm !== 'send failed') {
            setSendError(null)
          }
          if (nextNorm === 'accepted') {
            dispatch(addToast({ message: `Quotation #${latest.quote_number || formData.quote_number} was Accepted by customer!`, type: 'success' }))
          } else if (nextNorm === 'declined') {
            dispatch(addToast({ message: `Quotation #${latest.quote_number || formData.quote_number} was Declined by customer.`, type: 'info' }))
          }
        }
      } catch {
        // Ignore transient background poll errors
      }
    }

    void syncLatestQuote()
    const timer = setInterval(syncLatestQuote, 5000)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void syncLatestQuote()
    }
    window.addEventListener('focus', syncLatestQuote)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', syncLatestQuote)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [currentQuoteId, dispatch, formData.quote_number])

  useEffect(() => {
    api.get('/people?limit=20')
      .then(res => setPeople(res.data?.data || []))
      .catch(() => { })

    api.get('/products?limit=20')
      .then(res => {
        let raw = res.data
        if (typeof raw === 'string') {
          try { raw = JSON.parse(raw.startsWith('local:') ? raw.slice(6) : raw) } catch { }
        }
        let prods = []
        if (Array.isArray(raw)) {
          prods = raw
        } else if (Array.isArray(raw?.data)) {
          prods = raw.data
        } else if (Array.isArray(raw?.products)) {
          prods = raw.products
        }
        setProducts(prods)
      })
      .catch(() => { })

    if (!quote?.shop_name || quote.shop_name === 'Workshop Store') {
      api.get('/auth/workspaces')
        .then(res => {
          const workspaces = Array.isArray(res.data) ? res.data : res.data?.workspaces || []
          const ownWs = workspaces.find(w => w.isOwner) || workspaces[0]
          if (ownWs?.shopName) {
            setFormData(prev => ({ ...prev, shop_name: ownWs.shopName }))
          }
        })
        .catch(() => { })
    }
  }, [])

  const [gstRate, setGstRate] = useState(() => {
    const draftRate = draft?.formData?.tax_rate
    if (draftRate !== undefined && draftRate !== null && draftRate !== '' && !Number.isNaN(Number.parseFloat(draftRate))) {
      return Number.parseFloat(draftRate)
    }
    if (quote?.tax_rate !== undefined && quote?.tax_rate !== null && !Number.isNaN(Number.parseFloat(quote.tax_rate))) {
      return Number.parseFloat(quote.tax_rate)
    }
    const taxAmt = Number.parseFloat(quote?.tax_amount || 0)
    const subtotal = (quote?.line_items && Array.isArray(quote.line_items))
      ? quote.line_items.reduce((s, it) => s + (Number.parseFloat(it.amount) || 0), 0)
      : 0
    if (taxAmt > 0 && subtotal > 0) {
      return Math.round((taxAmt / subtotal) * 100)
    }
    return 18 // Default 18% GST as requested
  })

  // Calculate totals whenever items or GST rate change
  useEffect(() => {
    const subtotal = lineItems.reduce((acc, item) => acc + (Number.parseFloat(item.amount) || 0), 0)
    let tax = 0
    if (gstRate > 0) {
      tax = subtotal * (gstRate / 100)
    }
    const finalTotal = subtotal + tax
    setFormData(prev => ({
      ...prev,
      tax_rate: gstRate,
      tax_amount: tax.toFixed(2),
      total_amount: finalTotal.toFixed(2)
    }))
  }, [lineItems, gstRate])

  const handlePersonSelect = (personId) => {
    if (!personId) return
    const p = people.find(item => String(item.id) === String(personId))
    if (p) {
      const companyVal = p.company || p.company_name || p.shop_name || ''
      setFormData(prev => ({
        ...prev,
        person_id: p.id,
        customer_name: p.name,
        customer_company: companyVal,
        customer_phone: p.phone || '',
        customer_email: p.email || '',
        customer_address: p.address || '',
        customer_gstin: p.gstin || ''
      }))
    }
  }

  function calcProductPrices(prod) {
    if (!prod) return { perUnitRate: 0, perKgRate: 0, perPackPrice: 0 }

    const bw = getPackageQuantity(prod, 1)
    const rawP = Number.parseFloat(prod?.price || 0)
    const rawUP = Number.parseFloat(prod?.updated_price || 0)

    // updated_price and price are both stored as 1-bag price (per bag_weight kg)
    // So to get per-kg rate: divide by bag_weight
    let perKgRate = 0
    if (rawUP > 0) {
      perKgRate = rawUP / bw
    } else if (rawP > 0) {
      perKgRate = rawP / bw
    }

    const perPackPrice = perKgRate * bw
    const perUnitRate = perKgRate

    return {
      perUnitRate: Number.parseFloat(perUnitRate.toFixed(2)),
      perKgRate: Number.parseFloat(perKgRate.toFixed(2)),
      perPackPrice: Number.parseFloat(perPackPrice.toFixed(2))
    }
  }

  const handleProductSelect = (index, productId) => {
    const prod = products.find(p => String(p.id) === String(productId))
    if (!prod) return

    const prices = calcProductPrices(prod)
    const unitDisplay = resolveProductUnitDisplay(prod)
    const pkgQty = getPackageQuantity(prod, 1)
    const isContainer = isContainerUomName(prod.unit_name)

    const isPack = isContainer && unitDisplay.bulk && pkgQty > 1
    const baseUnitLabel = isPack ? (unitDisplay.name || prod.unit || '') : (prod.unit || '')
    let itemRate = prod.price || 0
    if (isPack) {
      itemRate = prices.perPackPrice
    } else if (prices.perUnitRate > 0) {
      itemRate = prices.perUnitRate
    }

    let subtext = ''
    if (isContainer && pkgQty > 1) {
      subtext = `${unitDisplay.name}: ₹${prices.perPackPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${pkgQty} ${unitDisplay.code})`
    } else if (prod.unit || prod.unit_name) {
      subtext = `${unitDisplay.name}: ₹${prices.perUnitRate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/${unitDisplay.code}`
    }

    setLineItems(prev => prev.map((item, i) => {
      if (i === index) {
        const stockInfo = calcMaxStock(prod, baseUnitLabel)
        let qty = Number.parseFloat(item.quantity) || 1
        if (stockInfo && stockInfo.maxStock >= 0 && qty > stockInfo.maxStock) {
          qty = stockInfo.maxStock || 1
          dispatch(addToast({
            message: `We have only ${stockInfo.displayLabel} available in stock for ${prod.name}.`,
            type: 'warning'
          }))
        }
        let unitLabel = baseUnitLabel
        if (isPack) {
          const picked = Number.parseFloat(qty) === 1 ? unitDisplay.name : unitDisplay.pluralName
          unitLabel = picked || baseUnitLabel
        }
        const amt = qty * itemRate
        return {
          ...item,
          product_id: prod.id,
          name: prod.name,
          unit: unitLabel,
          unit_name: prod.unit_name || '',
          package_quantity: pkgQty,
          subtext: subtext,
          quantity: qty,
          rate: itemRate,
          amount: amt
        }
      }
      return item
    }))
  }

  const handleQtyChange = (index, qty) => {
    const numQty = Number.parseFloat(qty) || 0
    const targetItem = lineItems[index]
    const selectedProd = products.find(p => String(p.id) === String(targetItem?.product_id))
    const stockInfo = calcMaxStock(selectedProd, targetItem?.unit)

    if (stockInfo && stockInfo.maxStock >= 0 && numQty > stockInfo.maxStock) {
      dispatch(addToast({
        message: `We have only ${stockInfo.displayLabel} available in stock for ${selectedProd?.name || 'this product'}.`,
        type: 'warning'
      }))

      setLineItems(prev => prev.map((item, i) => {
        if (i === index) {
          const rate = Number.parseFloat(item.rate) || 0
          const disc = Number.parseFloat(item.discount) || 0
          return { ...item, quantity: stockInfo.maxStock, amount: Math.max(0, (stockInfo.maxStock * rate) - disc) }
        }
        return item
      }))
      return
    }

    setLineItems(prev => prev.map((item, i) => {
      if (i === index) {
        const rate = Number.parseFloat(item.rate) || 0
        const disc = Number.parseFloat(item.discount) || 0
        return { ...item, quantity: qty, amount: Math.max(0, (numQty * rate) - disc) }
      }
      return item
    }))
  }

  const handleDiscountChange = (index, disc) => {
    const numDisc = Number.parseFloat(disc) || 0
    setLineItems(prev => prev.map((item, i) => {
      if (i === index) {
        const qty = Number.parseFloat(item.quantity) || 0
        const rate = Number.parseFloat(item.rate) || 0
        return { ...item, discount: disc, discount_amount: numDisc, amount: Math.max(0, (qty * rate) - numDisc) }
      }
      return item
    }))
  }

  const addLineItem = () => {
    setLineItems(prev => [...prev, { id: Date.now(), product_id: '', name: '', quantity: 1, rate: 0, discount: 0, discount_amount: 0, amount: 0 }])
  }

  const removeLineItem = (index) => {
    if (lineItems.length > 1) {
      setLineItems(prev => prev.filter((_, i) => i !== index))
    } else {
      setLineItems([{ id: Date.now(), product_id: '', name: '', quantity: 1, rate: 0, discount: 0, discount_amount: 0, amount: 0 }])
      dispatch(addToast({ message: 'Line item cleared', type: 'info' }))
    }
  }

  const saveQuoteAsync = async (overrideStatus = null) => {
    const custName = formData.customer_name?.trim() || 'Draft Customer'
    const newStatus = overrideStatus || formData.status || 'Draft'
    const hasTemplateFieldsReady = !templateLoading && !templateError
    const activeKeys = hasTemplateFieldsReady && Array.isArray(manualTemplateFields)
      ? new Set(manualTemplateFields.map(f => (typeof f === 'string' ? f : f?.key)).filter(Boolean))
      : null
    const cleanedTemplateFields = {}
    for (const [fieldKey, rawVal] of Object.entries(templateFields || {})) {
      if (activeKeys && activeKeys.size > 0 && !activeKeys.has(fieldKey)) continue
      const val = String(rawVal ?? '').trim()
      if (val) cleanedTemplateFields[fieldKey] = val
    }
    const shouldIncludeTemplateFields = hasTemplateFieldsReady || Object.keys(cleanedTemplateFields).length > 0
    const payload = {
      ...formData,
      customer_name: custName,
      status: newStatus,
      ...(shouldIncludeTemplateFields ? { template_fields: cleanedTemplateFields } : {}),
      line_items: lineItems.map(it => ({
        ...it,
        discount: Number.parseFloat(it.discount || 0),
        discount_amount: Number.parseFloat(it.discount || 0)
      }))
    }
    const targetId = currentQuoteId || quote?.id
    if (targetId) {
      try {
        const res = await api.put(`/quotes/${targetId}`, payload)
        if (res.data?.id) setCurrentQuoteId(res.data.id)
        setFormData(prev => ({ ...prev, status: newStatus }))
        return res.data
      } catch (err) {
        // If a saved draft references a deleted quote ID, recover by creating a fresh quote
        if (err?.response?.status === 404 && !quote?.id) {
          setCurrentQuoteId(null)
          const res = await api.post('/quotes', payload)
          if (res.data?.id) setCurrentQuoteId(res.data.id)
          setFormData(prev => ({ ...prev, status: newStatus }))
          return res.data
        }
        throw err
      }
    } else {
      const res = await api.post('/quotes', payload)
      if (res.data?.id) setCurrentQuoteId(res.data.id)
      setFormData(prev => ({ ...prev, status: newStatus }))
      return res.data
    }
  }

  const handleSaveDraft = async () => {
    const originMeta = { draftKey, sessionId }
    setSubmitting(true)
    try {
      const targetStatus = isEdit ? (formData.status || 'Draft') : 'Draft'
      const saved = await saveQuoteAsync(targetStatus)
      onSaved(saved, originMeta)
    } catch {
      dispatch(addToast({ message: 'Failed to save quote', type: 'error' }))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSendEmail = async () => {
    if (templateLoading || templateError) {
      dispatch(addToast({ message: templateError || 'Please wait for template fields to finish loading.', type: 'error' }))
      setStep(4)
      return
    }
    if (!formData.customer_name?.trim() || !formData.customer_email?.trim()) {
      dispatch(addToast({ message: 'Please provide customer email in Step 1 to send quotation', type: 'error' }))
      setStep(1)
      return
    }
    const cleanTemplateFields = {}
    let fieldCount = 0
    for (const fieldKey of manualTemplateFields) {
      const val = String(templateFields[fieldKey] ?? '').trim()
      if (val.length > 500) {
        dispatch(addToast({ message: `${formatTemplateFieldLabel(fieldKey)} cannot exceed 500 characters.`, type: 'error' }))
        setStep(4)
        return
      }
      if (val) {
        fieldCount += 1
        if (fieldCount > 40) {
          dispatch(addToast({ message: 'A maximum of 40 template fields is allowed per quotation email.', type: 'error' }))
          setStep(4)
          return
        }
        cleanTemplateFields[fieldKey] = val
      }
    }
    const originMeta = { draftKey, sessionId }
    setSendingEmail(true)
    setSendError(null)
    try {
      const preSendStatus = (formData.status === 'Accepted' || formData.status === 'Declined')
        ? formData.status
        : 'Draft'
      const saved = await saveQuoteAsync(preSendStatus)
      const { generateQuoteTemplatePdfBase64 } = await import('../../utils/quotePdfFromTemplate')
      const pdfAttachment = await generateQuoteTemplatePdfBase64({
        quote: saved,
        products,
        customFields: cleanTemplateFields,
      })
      await api.post(`/quotes/${saved.id}/send-email`, {
        ...pdfAttachment,
        templateFields: cleanTemplateFields,
      })
      const sentQuote = { ...saved, status: 'Sent' }
      setFormData(prev => ({ ...prev, status: 'Sent' }))
      setSendError(null)
      dispatch(addToast({ message: `Quotation email sent to ${formData.customer_email} with Accept/Reject links!`, type: 'success' }))
      onSaved(sentQuote, originMeta)
    } catch (err) {
      const errMsg = err.response?.data?.error || err.response?.data?.message || 'Failed to send email'
      setSendError(errMsg)
      if (formData.status !== 'Accepted' && formData.status !== 'Declined') {
        setFormData(prev => ({ ...prev, status: 'Send Failed' }))
      }
      dispatch(addToast({ message: errMsg, type: 'error' }))
    } finally {
      setSendingEmail(false)
    }
  }

  const normalizedStatus = String(formData.status || 'Draft').trim().toLowerCase()
  const isQuoteSendFailed = Boolean(sendError) || normalizedStatus === 'send failed' || normalizedStatus === 'failed'
  const isQuoteSent = normalizedStatus === 'sent' && !isQuoteSendFailed
  const isQuoteAccepted = normalizedStatus === 'accepted'
  const isQuoteDeclined = normalizedStatus === 'declined' || normalizedStatus === 'rejected'
  const isQuoteSentOrAccepted = isQuoteSent || isQuoteAccepted || isQuoteDeclined
  const areDraftStepsDone = isQuoteSentOrAccepted || isQuoteSendFailed
  const draftOrEditLabel = isEdit ? 'Save Changes' : 'Save Draft'
  const quoteSaveLabel = submitting ? 'Saving…' : draftOrEditLabel
  const todayFormatted = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <WorkflowJourneyHeader
        eyebrow={isEdit ? 'QUOTE · EDIT QUOTATION' : 'QUOTE · NEW QUOTATION'}
        title={formData.customer_company?.trim() || formData.customer_name?.trim() || (isEdit ? formData.quote_number : 'New Quotation')}
        status={formData.status || 'Draft'}
        chips={[
          {
            badge: (formData.customer_company || formData.customer_name || 'C').charAt(0).toUpperCase(),
            label: formData.customer_company || formData.customer_name || 'Select customer'
          },
          { label: formData.quote_number || 'QT-NEW' },
          { label: `Valid until ${formData.valid_until || '30 days'}` },
          { label: `₹${(Number.parseFloat(formData.total_amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }
        ]}
        journeyLabel={`Quote journey · ${formData.issue_date || todayFormatted} – ${formData.valid_until || '30 days'}`}
        rightDateLabel={`Today · ${todayFormatted}`}
        activeStep={step}
        onStepSelect={setStep}
        milestones={[
          {
            id: 'customer',
            stepNumber: 1,
            label: 'Customer Details',
            done: step > 1 || areDraftStepsDone,
            current: step === 1 && !areDraftStepsDone
          },
          {
            id: 'items',
            stepNumber: 2,
            label: 'Products & Items',
            done: step > 2 || areDraftStepsDone,
            current: step === 2 && !areDraftStepsDone
          },
          {
            id: 'review',
            stepNumber: 3,
            label: 'Review & Pricing',
            done: step > 3 || areDraftStepsDone,
            current: step === 3 && !areDraftStepsDone
          },
          {
            id: 'template_send',
            stepNumber: 4,
            label: 'Template & Send',
            done: areDraftStepsDone,
            current: step === 4 && !areDraftStepsDone
          },
          {
            id: 'sent',
            label: 'Sent to Customer',
            done: isQuoteSent || isQuoteAccepted || isQuoteDeclined,
            error: isQuoteSendFailed,
            current: false,
            stateLabel: isQuoteSendFailed ? 'Failed · Not sent' : undefined
          },
          {
            id: 'accepted',
            label: isQuoteDeclined ? 'Declined' : 'Accepted & Billed',
            done: isQuoteAccepted,
            error: isQuoteDeclined,
            current: isQuoteSent,
            stateLabel: (() => {
              if (isQuoteDeclined) return 'Declined by customer'
              if (isQuoteSent) return 'Awaiting reply'
              return undefined
            })()
          }
        ]}
        tabs={[
          { stepNumber: 1, label: 'Customer Details' },
          { stepNumber: 2, label: 'Products & Line Items' },
          { stepNumber: 3, label: 'Review & Pricing' },
          { stepNumber: 4, label: 'Template & Send' }
        ]}
        primaryAction={isQuoteAccepted ? undefined : {
          label: quoteSaveLabel,
          onClick: handleSaveDraft,
          disabled: submitting || sendingEmail
        }}
      />

      {/* STEP 1: Customer Details */}
      {step === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                My Shop / Company Name (Sender) <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="text"
                placeholder="Shop / Company Name"
                value={formData.shop_name}
                onChange={(e) => setFormData(p => ({ ...p, shop_name: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: 600 }}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                Search & Select Vendor / Customer
              </label>
              <SearchableCustomerSelect
                people={people}
                value={formData.person_id}
                onSelect={handlePersonSelect}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                Customer Shop / Company Name
              </label>
              <input
                type="text"
                placeholder="Customer Shop / Company Name"
                value={formData.customer_company}
                onChange={(e) => setFormData(p => ({ ...p, customer_company: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Customer Name <span style={{ color: '#dc2626' }}>*</span></label>
              <input
                type="text"
                placeholder="Customer Name"
                value={formData.customer_name}
                onChange={(e) => setFormData(p => ({ ...p, customer_name: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Phone Number</label>
              <input
                type="text"
                placeholder="Phone Number"
                value={formData.customer_phone}
                onChange={(e) => setFormData(p => ({ ...p, customer_phone: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Email Address <span style={{ color: '#dc2626' }}>*</span></label>
              <input
                type="email"
                placeholder="Email Address"
                value={formData.customer_email}
                onChange={(e) => setFormData(p => ({ ...p, customer_email: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Customer Address</label>
              <input
                type="text"
                placeholder="Customer street, city, state, pincode"
                value={formData.customer_address}
                onChange={(e) => setFormData(p => ({ ...p, customer_address: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
              />
            </div>

            <div>
              <label htmlFor="qt-customer-gstin" style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Customer GST Number (GSTIN)</label>
              <input
                id="qt-customer-gstin"
                type="text"
                placeholder="e.g. 22AAAAA0000A1Z5"
                value={formData.customer_gstin || ''}
                onChange={(e) => setFormData(p => ({ ...p, customer_gstin: e.target.value.trim().toUpperCase().slice(0, 15) }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem', textTransform: 'uppercase' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Quote #</label>
              <input
                type="text"
                value={formData.quote_number}
                onChange={(e) => setFormData(p => ({ ...p, quote_number: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem', fontFamily: 'monospace', fontWeight: 600 }}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Issue Date</label>
              <input
                type="date"
                value={formData.issue_date}
                onChange={(e) => setFormData(p => ({ ...p, issue_date: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Valid Until</label>
              <input
                type="date"
                value={formData.valid_until}
                onChange={(e) => setFormData(p => ({ ...p, valid_until: e.target.value }))}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Quote Status</label>
              <select
                value={formData.status}
                disabled={isQuoteAccepted}
                onChange={(e) => {
                  const val = e.target.value
                  if (val !== 'Send Failed') setSendError(null)
                  setFormData(p => ({ ...p, status: val }))
                }}
                style={{ width: '100%', height: 32, padding: '0 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: '0.78rem', background: isQuoteAccepted ? '#f8fafc' : '#fff', cursor: isQuoteAccepted ? 'not-allowed' : 'pointer' }}
              >
                <option value="Draft">Draft</option>
                <option value="Sent">Sent</option>
                <option value="Send Failed">Send Failed</option>
                <option value="Accepted">Accepted</option>
                <option value="Declined">Declined</option>
              </select>
            </div>
          </div>

          <div className="ws-quote-step-actions" style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button
              type="button"
              className="attio-btn attio-btn-primary"
              onClick={() => {
                if (!formData.customer_name?.trim()) {
                  dispatch(addToast({ message: 'Please enter customer name', type: 'error' }))
                  return
                }
                setStep(2)
              }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                padding: '8px 20px', fontSize: '0.8125rem', fontWeight: 600, borderRadius: 6, height: 34
              }}
            >
              Next: Products & Line Items <ArrowRight size={15} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Products & Line Items */}
      {step === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            flexWrap: 'wrap', gap: 8
          }}>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#0f172a', letterSpacing: '-0.01em' }}>
                Line Items
              </div>
              <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: 2 }}>
                Select products and set quantities — prices pull automatically from your catalog.
              </div>
            </div>
            <button
              type="button"
              className="attio-btn attio-btn-secondary"
              onClick={addLineItem}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                fontSize: '0.78rem', fontWeight: 500, height: 32, padding: '0 12px',
                borderRadius: 7, borderColor: '#cbd5e1', background: '#ffffff', color: '#0f172a'
              }}
            >
              <Plus size={14} /> Add Line Item
            </button>
          </div>

          <div className="ws-quote-items-wrap" style={{ background: 'transparent', overflow: 'visible' }}>
            <div className="ws-quote-items-scroll" style={{ overflow: 'visible' }}>
              <table className="ws-quote-items-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 680 }}>
                <thead>
                  <tr style={{
                    background: 'transparent', color: '#64748b', fontSize: '0.75rem',
                    letterSpacing: '0.01em', borderBottom: '1px solid #e2e8f0'
                  }}>
                    <th style={{ textAlign: 'left', padding: '10px 12px 10px 0', width: '44%', fontWeight: 500 }}>Product</th>
                    <th style={{ textAlign: 'center', padding: '10px 12px', width: '24%', fontWeight: 500 }}>Qty / Unit</th>
                    <th style={{ textAlign: 'right', padding: '10px 12px', width: '15%', fontWeight: 500 }}>Unit Price</th>
                    <th style={{ textAlign: 'right', padding: '10px 0 10px 12px', width: '17%', fontWeight: 500 }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {lineItems.map((item, index) => {
                    const selectedProd = products.find(p => String(p.id) === String(item.product_id))
                    const bw = getPackageQuantity(selectedProd || item, 1)
                    const rawUnit = item.unit || selectedProd?.unit || ''
                    const unitDisplay = resolveProductUnitDisplay(selectedProd || { unit: rawUnit, unit_name: item.unit_name })
                    const unitLabel = bw > 1
                      ? `${unitDisplay.name} (${bw} ${unitDisplay.code})`
                      : unitDisplay.name

                    const maxStock = selectedProd?.stock != null ? Number.parseFloat(selectedProd.stock) : null
                    const isExceeded = maxStock !== null && maxStock >= 0 && (Number.parseFloat(item.quantity) || 0) > maxStock

                    let baseSubtext = item.subtext || ''
                    if (!baseSubtext && selectedProd) {
                      const prodPrice = Number.parseFloat(selectedProd.updated_price || selectedProd.price || 0)
                      const formattedPrice = prodPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                      if (bw > 1) {
                        baseSubtext = `${unitDisplay.name}: ₹${formattedPrice} (${bw} ${unitDisplay.code})`
                      } else {
                        baseSubtext = `${unitDisplay.name}: ₹${formattedPrice}/${unitDisplay.code}`
                      }
                    }

                    const stockSubtext = selectedProd ? `Stock: ${formatStockDisplay(selectedProd.stock, getPackageQuantity(selectedProd, 1), selectedProd.unit, selectedProd.loose_kg, selectedProd.unit_name)}` : ''
                    const fullSubtext = [baseSubtext, stockSubtext].filter(Boolean).join(' · ')

                    return (
                      <tr
                        key={item.id || index}
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          background: 'transparent'
                        }}
                      >
                        <td className="ws-quote-item-td ws-quote-item-td--product" style={{ padding: '14px 12px 14px 0', verticalAlign: 'middle' }}>
                          <SearchableProductSelect
                            products={products}
                            value={item.product_id}
                            onSelect={(prodId) => handleProductSelect(index, prodId)}
                            subtext={fullSubtext}
                          />
                        </td>

                        <td className="ws-quote-item-td ws-quote-item-td--qty" style={{ padding: '14px 12px', verticalAlign: 'middle' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                            <input
                              type="number"
                              min="1"
                              max={maxStock !== null ? maxStock : undefined}
                              value={item.quantity}
                              onChange={(e) => handleQtyChange(index, e.target.value)}
                              style={{
                                width: 64, height: 32, padding: '0 8px', borderRadius: 6,
                                border: `1px solid ${isExceeded ? '#dc2626' : '#cbd5e1'}`,
                                fontSize: '0.84rem', textAlign: 'center', fontWeight: 600,
                                fontFamily: 'inherit', color: isExceeded ? '#dc2626' : '#0f172a',
                                background: isExceeded ? '#fef2f2' : '#ffffff',
                                fontVariantNumeric: 'tabular-nums'
                              }}
                            />
                            <span style={{
                              fontSize: '0.78rem', color: '#475569', fontWeight: 500,
                              whiteSpace: 'nowrap', userSelect: 'none'
                            }}>
                              {unitLabel}
                            </span>
                          </div>
                        </td>

                        <td className="ws-quote-item-td ws-quote-item-td--price" style={{ padding: '14px 12px', verticalAlign: 'middle', textAlign: 'right' }}>
                          <span style={{
                            fontSize: '0.84rem', fontWeight: 500,
                            color: '#475569', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap'
                          }} title="Price is fixed from catalog">
                            {item.rate ? `₹${(Number.parseFloat(item.rate) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '₹0.00'}
                          </span>
                        </td>

                        <td className="ws-quote-item-td ws-quote-item-td--total" style={{ padding: '14px 0 14px 12px', verticalAlign: 'middle', textAlign: 'right' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
                            <span style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.88rem', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              ₹{(Number.parseFloat(item.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeLineItem(index)}
                              style={{
                                background: 'transparent', border: 'none', borderRadius: 6,
                                color: '#94a3b8', cursor: 'pointer', width: 28, height: 28,
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                transition: 'color 0.15s, background 0.15s'
                              }}
                              title="Remove item"
                              onMouseEnter={(e) => { e.currentTarget.style.color = '#dc2626'; e.currentTarget.style.background = '#fef2f2' }}
                              onMouseLeave={(e) => { e.currentTarget.style.color = '#94a3b8'; e.currentTarget.style.background = 'transparent' }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Flat Footer Summary */}
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '16px 0 4px', marginTop: 4, borderTop: '1px solid #e2e8f0',
              flexWrap: 'wrap', gap: 12
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                  {lineItems.length} item{lineItems.length === 1 ? '' : 's'}
                </span>
                <span aria-hidden="true" style={{ color: '#cbd5e1' }}>·</span>
                <div style={{ fontSize: '0.84rem', color: '#475569' }}>
                  Subtotal:{' '}
                  <strong style={{ color: '#0f172a', fontSize: '0.96rem', fontVariantNumeric: 'tabular-nums' }}>
                    ₹{lineItems.reduce((acc, it) => acc + (Number.parseFloat(it.amount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </div>
              </div>
              <button
                type="button"
                className="attio-btn attio-btn-primary"
                onClick={() => {
                  for (const item of lineItems) {
                    const selectedProd = products.find(p => String(p.id) === String(item.product_id))
                    const maxStock = selectedProd?.stock != null ? Number.parseFloat(selectedProd.stock) : null
                    const qty = Number.parseFloat(item.quantity) || 0
                    if (maxStock !== null && maxStock >= 0 && qty > maxStock) {
                      const unitDisplay = resolveProductUnitDisplay(selectedProd || { unit: item.unit, unit_name: item.unit_name })
                      const bw = getPackageQuantity(selectedProd || item, 1)
                      const unitLabel = (selectedProd && bw > 1)
                        ? `${unitDisplay.name} (${bw} ${unitDisplay.code})`
                        : unitDisplay.name

                      dispatch(addToast({
                        message: `Cannot proceed: We have only ${maxStock} ${unitLabel} available in stock for ${selectedProd?.name || 'this product'}.`,
                        type: 'error'
                      }))
                      return
                    }
                  }
                  setStep(3)
                }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '8px 20px', fontSize: '0.82rem', fontWeight: 600,
                  borderRadius: 7, height: 36, cursor: 'pointer'
                }}
              >
                Next: Review & Pricing <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Review, Send & Bill */}
      {step === 3 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Summary */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
            <div className="ws-quote-summary" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, background: '#f8fafc', padding: '10px 12px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
              <div>
                <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600 }}>Customer</span>
                <p style={{ margin: '1px 0 0', fontWeight: 700, color: '#0f172a', fontSize: '0.85rem' }}>{formData.customer_name}</p>
                <p style={{ margin: '1px 0 0', fontSize: '0.75rem', color: '#475467' }}>{formData.customer_phone || 'No phone'} • {formData.customer_email || 'No email'}</p>
              </div>

              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600 }}>Total Quotation Amount</span>
                <p style={{ margin: '1px 0 0', fontWeight: 800, color: '#15803d', fontSize: '1.1rem' }}>
                  ₹{(Number.parseFloat(formData.total_amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p style={{ margin: '1px 0 0', fontSize: '0.72rem', color: '#64748b' }}>Quote #{formData.quote_number} • Valid till {formData.valid_until}</p>
              </div>
            </div>

            {/* GST Calculation Selection Panel in Step 3 */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#f8fafc', padding: '8px 12px', borderRadius: 6, border: '1px solid #e2e8f0', marginTop: 2, flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#334155' }}>Tax / GST Selection:</span>
                {[
                  { rate: 18, label: '18% GST' },
                  { rate: 12, label: '12% GST' },
                  { rate: 5, label: '5% GST' },
                  { rate: 0, label: 'Without GST (0%)' }
                ].map(opt => (
                  <label key={opt.rate} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', cursor: 'pointer', fontWeight: 600, color: gstRate === opt.rate ? '#15803d' : '#475467' }}>
                    <input
                      type="radio"
                      name="gstRateOption"
                      value={opt.rate}
                      checked={gstRate === opt.rate}
                      onChange={() => setGstRate(opt.rate)}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>

              <div style={{ textAlign: 'right', fontSize: '0.78rem' }}>
                <span style={{ color: '#64748b' }}>Subtotal: ₹{lineItems.reduce((acc, item) => acc + (Number.parseFloat(item.amount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                <span style={{ margin: '0 5px', color: '#cbd5e1' }}>|</span>
                <span style={{ color: gstRate > 0 ? '#15803d' : '#94a3b8', fontWeight: 600 }}>GST ({gstRate}%): ₹{(Number.parseFloat(formData.tax_amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                <span style={{ margin: '0 5px', color: '#cbd5e1' }}>|</span>
                <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.82rem' }}>
                  Final Total: ₹{(Number.parseFloat(formData.total_amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Line Items Summary List */}
            <div>
              <h4 style={{ margin: '0 0 5px', fontSize: '0.75rem', fontWeight: 600, color: '#334155' }}>Items Breakdown</h4>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, overflow: 'hidden' }}>
                {lineItems.map((item, idx) => {
                  const selectedProd = products.find(p => String(p.id) === String(item.product_id))
                  const unitDisplay = resolveProductUnitDisplay(selectedProd || item)
                  return (
                    <div key={item.id || item.product_id || idx} style={{ padding: '8px 12px', borderBottom: idx < lineItems.length - 1 ? '1px solid #f1f5f9' : 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.8rem' }}>{item.name || 'Selected Item'}</span>
                        <span style={{ fontSize: '0.72rem', color: '#64748b', background: '#f8fafc', padding: '2px 6px', borderRadius: 4, border: '1px solid #e2e8f0' }}>Qty: {item.quantity} {Number.parseFloat(item.quantity) === 1 ? unitDisplay.name : unitDisplay.pluralName}</span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>DISCOUNT (₹):</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0"
                            value={item.discount === 0 ? '' : item.discount}
                            onChange={(e) => handleDiscountChange(idx, e.target.value === '' ? 0 : e.target.value)}
                            style={{
                              width: 65, height: 26, padding: '0 5px', borderRadius: 4,
                              border: '1px solid #cbd5e1', fontSize: '0.75rem', fontWeight: 600,
                              color: '#0f172a', textAlign: 'center', fontFamily: 'inherit', background: '#fff'
                            }}
                          />
                        </div>

                        <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.82rem', minWidth: 80, textAlign: 'right' }}>
                          ₹{(Number.parseFloat(item.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
              <button
                type="button"
                onClick={() => setStep(2)}
                style={{ height: 32, padding: '0 14px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '0.78rem', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                ← Back
              </button>
              <button
                type="button"
                className="btn-blue"
                onClick={() => setStep(4)}
                style={{ height: 32, padding: '0 16px', borderRadius: 7, fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                Next: Template & Send <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 4: Invoice Summary, Template Fields & Send Email ── */}
      {step === 4 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: "var(--font-body, 'Inter', sans-serif)" }}>
          <InvoiceSummaryCard
            total={Number.parseFloat(formData.total_amount || 0)}
            subtotal={Number.parseFloat(formData.subtotal || 0)}
            discount={Number.parseFloat(formData.discount || 0)}
            taxRate={Number.parseFloat(formData.tax_rate || 0)}
            taxAmount={Number.parseFloat(formData.tax_amount || 0)}
            statusLabel={formData.status || 'Draft'}
            invoiceNumber={formData.quote_number || quote?.quote_number || ''}
            dueDate={formData.valid_until || ''}
            fromName={formData.shop_name || ''}
            fromDetails={[formData.shop_phone, formData.shop_email, formData.shop_address].filter(Boolean)}
            toName={formData.customer_name || 'Customer'}
            toDetails={[
              formData.customer_gstin ? `GSTIN: ${formData.customer_gstin}` : '',
              formData.customer_phone,
              formData.customer_email,
              formData.customer_address,
            ].filter(Boolean)}
            extraTerms={manualTemplateFields
              .filter((k) => String(templateFields[k] ?? '').trim())
              .map((k) => ({ label: formatTemplateFieldLabel(k), value: String(templateFields[k]).trim() }))}
            items={lineItems}
            notes={formData.notes || ''}
          />

          {/* Template Fields from default bill template (included in generated email PDF) */}
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a' }}>
                  Template Fields <span style={{ color: '#64748b', fontWeight: 400, fontSize: '0.74rem' }}>(included in generated email PDF)</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep(3)}
                style={{ height: 28, padding: '0 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '0.74rem', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                ← Back to Review
              </button>
            </div>

            {templateLoading && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', color: '#64748b' }}>
                <Loader2 size={14} className="ws-chat-loader-spin" />
                <span>Loading template fields…</span>
              </div>
            )}
            {!templateLoading && templateError && (
              <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 12px', borderRadius: 7, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.78rem' }}>
                <span>{templateError}</span>
                <button
                  type="button"
                  onClick={() => void loadDefaultTemplate()}
                  style={{ border: '1px solid #fca5a5', background: '#fff', color: '#b91c1c', borderRadius: 6, padding: '3px 10px', fontSize: '0.74rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Retry
                </button>
              </div>
            )}
            {!templateLoading && !templateError && manualTemplateFields.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '8px 10px' }}>
                {manualTemplateFields.map((fieldKey) => {
                  const label = formatTemplateFieldLabel(fieldKey)
                  return (
                    <div key={fieldKey}>
                      <label htmlFor={`qt-tpl-field-${fieldKey}`} style={{ display: 'block', fontSize: '0.72rem', fontWeight: 500, color: '#475569', marginBottom: 2 }}>
                        {label}
                      </label>
                      <input
                        id={`qt-tpl-field-${fieldKey}`}
                        type="text"
                        maxLength={500}
                        value={templateFields[fieldKey] ?? ''}
                        onChange={(e) => setTemplateFields((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                        placeholder={`Enter ${label.toLowerCase()}...`}
                        style={{
                          width: '100%',
                          height: 30,
                          padding: '0 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: '0.75rem',
                          color: '#0f172a',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                  )
                })}
              </div>
            )}
            {!templateLoading && !templateError && manualTemplateFields.length === 0 && (
              <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b' }}>
                No extra template fields configured on the default bill template.
              </p>
            )}

            {/* Live summary of filled fields */}
            {manualTemplateFields.some((k) => String(templateFields[k] ?? '').trim()) && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>
                  Filled Details Preview
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '6px 14px' }}>
                  {manualTemplateFields
                    .filter((k) => String(templateFields[k] ?? '').trim())
                    .map((k) => (
                      <div key={k} style={{ fontSize: '0.76rem', color: '#475569' }}>
                        <span>{formatTemplateFieldLabel(k)}:</span>{' '}
                        <strong style={{ color: '#0f172a', fontWeight: 600 }}>{String(templateFields[k]).trim()}</strong>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>

          {/* Workflow Action Panel */}
          <div style={{ padding: 16, borderRadius: 10, background: '#faf5ff', border: '1px solid #e9d5ff' }}>
            <h4 style={{ margin: '0 0 6px', fontSize: '0.9rem', fontWeight: 700, color: '#6b21a8' }}>Quotation Workflow & Billing Automation</h4>

            {/* Status Banner — shown after email action or customer response */}
            {isQuoteSendFailed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, marginBottom: 14, background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b' }}>
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                  Email delivery failed — quotation was <strong>not sent</strong> to {formData.customer_email || 'customer'}.
                  {sendError ? ` (${sendError})` : ''}
                </span>
              </div>
            )}
            {isQuoteAccepted && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, marginBottom: 14, background: '#dcfce7', border: '1px solid #86efac', color: '#166534' }}>
                <CheckCircle2 size={16} />
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                  Customer <strong>Accepted</strong> via email. Invoice auto-generated in Billing. ✅
                </span>
              </div>
            )}
            {isQuoteDeclined && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, marginBottom: 14, background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b' }}>
                <X size={16} />
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                  Customer <strong>Declined</strong> this quotation via email.
                </span>
              </div>
            )}
            {isQuoteSent && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, marginBottom: 14, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af' }}>
                <Send size={15} />
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                  Quotation sent to <strong>{formData.customer_email}</strong>. Waiting for customer response…
                </span>
              </div>
            )}

            {!isQuoteAccepted && !isQuoteDeclined && (
              <p style={{ margin: '0 0 14px', fontSize: '0.78rem', color: '#7e22ce', lineHeight: 1.5 }}>
                Send this quotation to <strong>{formData.customer_email || 'customer'}</strong> via email. The customer will receive Accept / Reject links. When they <strong>Accept</strong>, the system automatically updates the status and generates a billing invoice — no manual action needed.
              </p>
            )}

            {!isQuoteAccepted && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {/* Save Draft / Save Quote */}
                  {(() => {
                    let saveButtonLabel = 'Save Draft'
                    if (submitting) {
                      saveButtonLabel = 'Saving…'
                    } else if (isEdit) {
                      saveButtonLabel = 'Save Changes'
                    }

                    let sendButtonLabel = 'Save & Send Email'
                    if (sendingEmail) {
                      sendButtonLabel = 'Sending…'
                    } else if (isQuoteSendFailed) {
                      sendButtonLabel = 'Retry Send Email'
                    } else if (isEdit || isQuoteSent || isQuoteDeclined) {
                      sendButtonLabel = 'Resend Quotation to Customer'
                    }

                    return (
                      <>
                        <button
                          type="button"
                          className="attio-btn attio-btn-secondary"
                          onClick={handleSaveDraft}
                          disabled={submitting || sendingEmail}
                          title="Save Quote Changes"
                          style={{
                            height: 32, fontSize: '0.78rem', padding: '0 12px', cursor: 'pointer'
                          }}
                        >
                          {saveButtonLabel}
                        </button>

                        {/* Send / Resend Email */}
                        <button
                          type="button"
                          className="attio-btn"
                          onClick={handleSendEmail}
                          disabled={submitting || sendingEmail || templateLoading || Boolean(templateError)}
                          style={{
                            height: 32, fontSize: '0.78rem', padding: '0 14px',
                            background: (templateLoading || templateError) ? '#94a3b8' : '#2563eb',
                            color: '#fff',
                            borderColor: (templateLoading || templateError) ? '#94a3b8' : '#2563eb',
                            fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5,
                            cursor: (submitting || sendingEmail || templateLoading || templateError) ? 'not-allowed' : 'pointer'
                          }}
                        >
                          {sendingEmail ? <Loader2 size={14} className="ws-chat-loader-spin" /> : <Send size={14} />}
                          {sendButtonLabel}
                        </button>
                      </>
                    )
                  })()}

                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function parseQuoteLineItems(value) {
  if (Array.isArray(value)) return value
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function QuoteComparisonModal({ quotes, onClose, onRemoveQuote, onClearAll }) {
  if (!quotes || quotes.length === 0) return null

  const quoteData = quotes.map(q => {
    const items = parseQuoteLineItems(q.line_items)
    const totalAmount = Number.parseFloat(q.total_amount || 0)
    const taxAmount = Number.parseFloat(q.tax_amount || 0)
    const subtotal = totalAmount - taxAmount
    return {
      ...q,
      items,
      totalAmount,
      taxAmount,
      subtotal
    }
  })

  const amounts = quoteData.map(q => q.totalAmount)
  const minAmount = Math.min(...amounts)
  const maxAmount = Math.max(...amounts)
  const hasAmountVariance = minAmount !== maxAmount

  return (
    <div
      className="ws-modal-backdrop"
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      <div
        className="ws-modal-card compare-modal-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="ws-modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ background: '#eff6ff', color: '#2563eb', padding: '6px', borderRadius: 8, display: 'flex', alignItems: 'center' }}>
                <ArrowLeftRight size={18} />
              </div>
              <div>
                <h3 className="ws-modal-title" style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>
                  Quotation Comparison
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                  Comparing {quotes.length} quotation{quotes.length > 1 ? 's' : ''} side-by-side
                </p>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {quotes.length > 0 && (
              <button
                onClick={onClearAll}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#64748b',
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                  textDecoration: 'underline'
                }}
              >
                Clear all
              </button>
            )}
            <button className="ws-modal-close-x" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="ws-modal-body" style={{ padding: 0, overflowX: 'auto', overflowY: 'auto', flex: 1 }}>
          {quotes.length < 2 ? (
            <div style={{ padding: '48px 24px', textAlign: 'center', color: '#64748b' }}>
              <div style={{ background: '#f1f5f9', width: 44, height: 44, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12, color: '#475467' }}>
                <ArrowLeftRight size={22} />
              </div>
              <h4 style={{ margin: '0 0 6px', fontSize: '0.95rem', color: '#1e293b' }}>Select at least 2 quotes</h4>
              <p style={{ margin: 0, fontSize: '0.82rem', maxWidth: 360, marginInline: 'auto' }}>
                Please select at least 2 quotations from the list to compare their pricing, terms, line items, and validity side-by-side.
              </p>
            </div>
          ) : (
            <table className="compare-matrix-table">
              <thead>
                <tr>
                  <th className="attr-col">Quote Details</th>
                  {quoteData.map(q => (
                    <th key={q.id} className="product-col" style={{ background: '#ffffff', position: 'relative' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div className="attio-avatar" style={{ background: getAvatarColor(q.customer_name), width: 26, height: 26, minWidth: 26, fontSize: '0.82rem' }}>
                            {getSingleLetter(q.customer_name)}
                          </div>
                          <div style={{ textAlign: 'left' }}>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem', fontFamily: 'monospace', color: '#0f172a' }}>
                              {q.quote_number || `#${q.id}`}
                            </div>
                            <span style={{ fontSize: '0.75rem', color: '#1e293b', fontWeight: 600 }}>
                              {q.customer_name}
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => onRemoveQuote(q.id)}
                          style={{
                            background: '#f1f5f9',
                            border: 'none',
                            borderRadius: '50%',
                            width: 22,
                            height: 22,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: '#64748b',
                            cursor: 'pointer',
                            flexShrink: 0
                          }}
                          title="Remove from comparison"
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <div style={{ marginTop: 8, textAlign: 'left' }}>
                        {(() => {
                          const st = (q.status || 'Draft').toLowerCase()
                          let bg = '#f1f5f9', color = '#475569', border = '#e2e8f0'
                          if (st === 'accepted') { bg = '#dcfce7'; color = '#15803d'; border = '#bbf7d0' }
                          else if (st === 'declined' || st === 'rejected' || st === 'send failed' || st === 'failed') { bg = '#fee2e2'; color = '#b91c1c'; border = '#fecaca' }
                          else if (st === 'sent' || st === 'pending') { bg = '#eff6ff'; color = '#2563eb'; border = '#bfdbfe' }
                          return (
                            <span style={{ background: bg, color, border: `1px solid ${border}`, borderRadius: 5, padding: '2px 8px', fontSize: '0.7rem', fontWeight: 600, display: 'inline-block' }}>
                              {q.status || 'Draft'}
                            </span>
                          )
                        })()}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* Total Value */}
                <tr>
                  <td className="attr-cell">Total Amount</td>
                  {quoteData.map(q => {
                    const isLowest = hasAmountVariance && q.totalAmount === minAmount
                    return (
                      <td key={q.id} className="product-col">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, fontSize: '1.05rem', color: isLowest ? '#15803d' : '#0f172a' }}>
                            ₹{q.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          {isLowest && (
                            <span style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 4, padding: '1px 6px', fontSize: '0.68rem', fontWeight: 700 }}>
                              Lowest Total
                            </span>
                          )}
                        </div>
                        {q.taxAmount > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 2 }}>
                            Tax: ₹{q.taxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        )}
                      </td>
                    )
                  })}
                </tr>

                {/* Customer Details */}
                <tr>
                  <td className="attr-cell">Customer & Contact</td>
                  {quoteData.map(q => (
                    <td key={q.id} className="product-col">
                      <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.84rem' }}>{q.customer_name || '—'}</div>
                      {q.customer_company && <div style={{ fontSize: '0.75rem', color: '#475467' }}>{q.customer_company}</div>}
                      {q.customer_phone && <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: 2 }}>📞 {q.customer_phone}</div>}
                      {q.customer_email && <div style={{ fontSize: '0.73rem', color: '#64748b' }}>✉️ {q.customer_email}</div>}
                    </td>
                  ))}
                </tr>

                {/* Timeline */}
                <tr>
                  <td className="attr-cell">Issue & Validity</td>
                  {quoteData.map(q => {
                    const issueStr = q.issue_date ? String(q.issue_date).split('T')[0] : '—'
                    const validStr = q.valid_until ? String(q.valid_until).split('T')[0] : '—'
                    return (
                      <td key={q.id} className="product-col">
                        <div style={{ fontSize: '0.78rem', color: '#1e293b' }}>
                          <span style={{ color: '#64748b' }}>Issued:</span> <strong>{issueStr}</strong>
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#1e293b', marginTop: 3 }}>
                          <span style={{ color: '#64748b' }}>Valid Till:</span> <strong>{validStr}</strong>
                        </div>
                      </td>
                    )
                  })}
                </tr>

                {/* Converted Order */}
                <tr>
                  <td className="attr-cell">Order Conversion</td>
                  {quoteData.map(q => {
                    let orderNum = null
                    if (q.status === 'Accepted') {
                      const quoteSuffix = q.quote_number ? q.quote_number.replace(/^QT-?/i, '') : q.id
                      orderNum = q.order_number || `ORD-${quoteSuffix}`
                    }
                    return (
                      <td key={q.id} className="product-col">
                        {orderNum ? (
                          <span style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: 4, padding: '2px 8px', fontSize: '0.75rem', fontWeight: 700, fontFamily: 'monospace' }}>
                            {orderNum}
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>Not Converted</span>
                        )}
                      </td>
                    )
                  })}
                </tr>

                {/* Line Items Overview */}
                <tr>
                  <td className="attr-cell">Line Items</td>
                  {quoteData.map(q => (
                    <td key={q.id} className="product-col">
                      <div style={{ fontWeight: 600, fontSize: '0.8rem', color: '#0f172a', marginBottom: 6 }}>
                        {q.items.length} item{q.items.length === 1 ? '' : 's'} included
                      </div>
                      {q.items.length === 0 ? (
                        <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>No items detailed</span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                          {q.items.map((it, idx) => {
                            const qty = Number.parseFloat(it.quantity ?? it.qty ?? 1)
                            const rate = Number.parseFloat(it.rate ?? it.unit_price ?? it.price ?? 0)
                            const lineTotal = Number.parseFloat(it.amount ?? it.total ?? it.total_price ?? it.line_total ?? (qty * rate)) || 0
                            const unitLabel = it.unit_name || it.unit || ''

                            return (
                              <div key={it.id || it.product_id || idx} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 5, padding: '6px 10px', fontSize: '0.74rem' }}>
                                <div style={{ fontWeight: 600, color: '#1e293b' }}>{it.name || it.product_name || `Item ${idx + 1}`}</div>
                                <div style={{ color: '#64748b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                                  <span>{qty} {unitLabel} × ₹{rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                  <strong style={{ color: '#0f172a', fontWeight: 700 }}>₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </td>
                  ))}
                </tr>

                {/* Notes */}
                <tr>
                  <td className="attr-cell">Notes & Terms</td>
                  {quoteData.map(q => (
                    <td key={q.id} className="product-col">
                      <div style={{ fontSize: '0.75rem', color: q.notes ? '#334155' : '#94a3b8', maxHeight: 80, overflowY: 'auto' }}>
                        {q.notes || '—'}
                      </div>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="ws-modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px', borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}>
          <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
            Tip: Click the <strong style={{ color: '#0f172a' }}>✕</strong> next to any quote to remove it from comparison.
          </span>
          <button className="ws-modal-btn ws-modal-btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Quotes() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const { canRead, canCreate, canEdit, canDelete } = usePermissions('quotes')

  const quoteColumns = React.useMemo(() => [
    { key: 'quote_number', label: 'Quote #', dragLabel: 'Quote #' },
    { key: 'customer', label: 'Customer', dragLabel: 'Customer' },
    { key: 'shop_company', label: 'Shop / Company', dragLabel: 'Shop / Company' },
    { key: 'total_amount', label: 'Total Amount', dragLabel: 'Total Amount' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
    { key: 'issue_date', label: 'Issue Date', dragLabel: 'Issue Date' },
    { key: 'valid_until', label: 'Valid Until', dragLabel: 'Valid Until' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
    { key: 'deal_closed', label: 'Deal Closed', dragLabel: 'Deal Closed' },
  ], [])
  const { orderedColumns: orderedQuoteCols, getHeaderDragProps } = useColumnReorder('quotes', quoteColumns)

  const [quotes, setQuotes] = useState([])
  const [loading, setLoading] = useState(true)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingQuote, setEditingQuote] = useState(null)
  const [formSession, setFormSession] = useState(0)
  const formSessionRef = useRef(0)
  const [quoteDrafts, setQuoteDrafts] = useState({})
  const quoteDraftsRef = useRef({})
  const workspaceKey = (() => {
    try { return sessionStorage.getItem('ws_active_workspace_id') || 'default' } catch { return 'default' }
  })()
  const draftSuffix = editingQuote?.id ? `edit:${editingQuote.id}` : 'new'
  const activeDraftKey = `${workspaceKey}:${draftSuffix}`
  const newDraftKey = `${workspaceKey}:new`
  const activeDraftKeyRef = useRef(activeDraftKey)
  useEffect(() => {
    activeDraftKeyRef.current = activeDraftKey
  }, [activeDraftKey])
  const handleDraftChange = useCallback((snapshot) => {
    quoteDraftsRef.current[activeDraftKey] = snapshot
  }, [activeDraftKey])
  const closeQuoteForm = useCallback(() => {
    formSessionRef.current += 1
    setFormSession(formSessionRef.current)
    setQuoteDrafts({ ...quoteDraftsRef.current })
    setIsFormOpen(false)
    setEditingQuote(null)
  }, [])
  const [viewingQuote, setViewingQuote] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, number: '' })

  const [selectedQuotes, setSelectedQuotes] = useState([])
  const [showCompareModal, setShowCompareModal] = useState(false)

  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [filterStatus, setFilterStatus] = useState('')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const quotesFilterFields = useMemo(() => {
    const getters = {
      quote_id: (row) => row.quote_number || '',
      quote_number: (row) => row.quote_number || '',
      order_number: (row) => row.order_number || '',
      shop_company: (row) => [row.shop_name, row.company_name, row.customer_company, row.customer_name].filter(Boolean).join(' '),
      customer: (row) => row.customer_name || '',
      customer_email: (row) => row.customer_email || '',
      status: (row) => row.status || 'Draft',
      total_amount: (row) => row.total_amount ?? row.total ?? '',
      issue_date: (row) => (row.issue_date ? String(row.issue_date).split('T')[0] : ''),
      valid_until: (row) => (row.valid_until ? String(row.valid_until).split('T')[0] : ''),
      deal_closed: (row) => {
        const isClosed = row.status === 'Accepted' || row.status === 'Declined' || row.status === 'Rejected'
        return isClosed ? 'Closed' : 'Open'
      },
      created_by: (row) => row.created_by_name || 'Admin',
    }
    return deriveFilterFields(
      quotes,
      orderedQuoteCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [quotes, orderedQuoteCols])
  const isQuotesFiltered = hasActiveFilterRules(filterRules, quotesFilterFields)
  const displayedQuotes = useMemo(
    () => applyFilterRules(quotes, filterRules, quotesFilterFields),
    [quotes, filterRules, quotesFilterFields],
  )
  const fetchRequestRef = useRef(0)

  const totalPages = Math.ceil(total / limit) || 1
  const getPageNumbers = () => {
    const pages = []
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else if (page <= 2) {
      pages.push(1, 2, 3, '...', totalPages)
    } else if (page >= totalPages - 1) {
      pages.push(1, '...', totalPages - 2, totalPages - 1, totalPages)
    } else {
      pages.push(1, '...', page - 1, page, page + 1, '...', totalPages)
    }
    return pages
  }

  const fetchQuotes = async (currentPage = page, isBackground = false, searchQuery = debouncedSearch, signal = null) => {
    const requestId = fetchRequestRef.current + 1
    fetchRequestRef.current = requestId
    if (!isBackground) setLoading(true)
    try {
      const res = await api.get(
        `/quotes?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&status=${filterStatus}&_t=${Date.now()}`,
        signal ? { signal } : {}
      )
      if (requestId !== fetchRequestRef.current) return
      const rows = res.data?.data || []
      setQuotes(rows)
      setTotal(res.data?.total || 0)
      setEditingQuote(prev => (prev ? (rows.find(r => r.id === prev.id) || prev) : prev))
      setViewingQuote(prev => (prev ? (rows.find(r => r.id === prev.id) || prev) : prev))
      setSelectedQuotes(prev => {
        if (!prev.length) return prev
        const byId = new Map(rows.map(r => [r.id, r]))
        return prev.map(q => byId.get(q.id) || q)
      })
    } catch (err) {
      if (isRequestCanceled(err) || requestId !== fetchRequestRef.current) return
      console.error(err)
      if (!isBackground) {
        dispatch(addToast({ message: 'Failed to load quotes', type: 'error' }))
      }
    } finally {
      if (requestId === fetchRequestRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return undefined
    }
    dispatch(setActiveNav('Quotes'))
    // Keep the menu closed on phones so it does not cover the page.
    if (!isPhoneScreen()) dispatch(setSidebarOpen(true))
    const controller = new AbortController()
    void fetchQuotes(page, false, debouncedSearch, controller.signal)

    // Poll for quote acceptance/rejection from customer emails (only when tab is visible)
    const pollTimer = setInterval(() => {
      if (!document.hidden) {
        void fetchQuotes(page, true, debouncedSearch)
      }
    }, 5000)

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchQuotes(page, true, debouncedSearch)
      }
    }
    const handleFocus = () => {
      if (!document.hidden) void fetchQuotes(page, true, debouncedSearch)
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      controller.abort()
      clearInterval(pollTimer)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [dispatch, page, debouncedSearch, filterStatus, canRead])

  const handleUpdateStatus = async (quoteId, newStatus) => {
    const prevQuotes = quotes
    const prevViewingQuote = viewingQuote
    // Optimistic UI state update
    setQuotes(prev => prev.map(q => q.id === quoteId ? { ...q, status: newStatus } : q))
    if (viewingQuote && viewingQuote.id === quoteId) {
      setViewingQuote(prev => prev ? { ...prev, status: newStatus } : null)
    }
    try {
      await api.patch(`/quotes/${quoteId}/status`, { status: newStatus })
      dispatch(addToast({ message: `Quote #${quoteId} marked as ${newStatus}`, type: 'success' }))
      void fetchQuotes(page, true)
    } catch (err) {
      console.error(err)
      setQuotes(prevQuotes)
      setViewingQuote(prevViewingQuote)
      dispatch(addToast({ message: 'Failed to update quote status', type: 'error' }))
      void fetchQuotes(page)
    }
  }

  const handleSaveQuote = (savedQuote, meta) => {
    const isSameSession = !meta || meta.sessionId === formSessionRef.current
    const savedKey = meta?.draftKey || activeDraftKeyRef.current
    if (isSameSession) {
      delete quoteDraftsRef.current[savedKey]
      if (savedQuote?.id) {
        delete quoteDraftsRef.current[`${workspaceKey}:edit:${savedQuote.id}`]
        if (String(quoteDraftsRef.current[newDraftKey]?.currentQuoteId ?? '') === String(savedQuote.id)) {
          delete quoteDraftsRef.current[newDraftKey]
        }
      }
      setQuoteDrafts({ ...quoteDraftsRef.current })
      formSessionRef.current += 1
      setFormSession(formSessionRef.current)
      setIsFormOpen(false)
      setEditingQuote(null)
    } else if (savedQuote?.id && savedKey && quoteDraftsRef.current[savedKey]) {
      // Record the created quote ID on the originating retained draft without
      // overwriting any newer edits or closing the currently active session.
      quoteDraftsRef.current[savedKey] = {
        ...quoteDraftsRef.current[savedKey],
        currentQuoteId: savedQuote.id,
      }
      setQuoteDrafts({ ...quoteDraftsRef.current })
    }
    if (savedQuote?.id) {
      setSelectedQuotes(prev => prev.map(q => q.id === savedQuote.id ? { ...q, ...savedQuote } : q))
    }
    void fetchQuotes(page)
  }

  const handleDelete = async () => {
    const { id, number } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, number: '' })
    try {
      await api.delete(`/quotes/${id}`)
      setSelectedQuotes(prev => prev.filter(q => q.id !== id))
      dispatch(addToast({ message: `Quote ${number} deleted`, type: 'success' }))
      void fetchQuotes(page)
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete quote', type: 'error' }))
    }
  }

  const getStatusBadge = (status = 'Draft') => {
    const st = status.toLowerCase()
    if (st === 'accepted') {
      return { bg: '#dcfce7', text: '#15803d', border: '#bbf7d0', label: 'Accepted' }
    }
    if (st === 'sent') {
      return { bg: '#dbeafe', text: '#1e40af', border: '#bfdbfe', label: 'Sent' }
    }
    if (st === 'declined') {
      return { bg: '#fee2e2', text: '#b91c1c', border: '#fecaca', label: 'Declined' }
    }
    if (st === 'send failed' || st === 'failed') {
      return { bg: '#fee2e2', text: '#b91c1c', border: '#fecaca', label: 'Send Failed' }
    }
    return { bg: '#f1f5f9', text: '#475467', border: '#cbd5e1', label: 'Draft' }
  }

  const allSelectedOnPage = displayedQuotes.length > 0 && displayedQuotes.every(q => selectedQuotes.some(sq => sq.id === q.id))

  const handleToggleSelectAll = () => {
    if (allSelectedOnPage) {
      const pageIds = new Set(displayedQuotes.map(q => q.id))
      setSelectedQuotes(prev => prev.filter(q => !pageIds.has(q.id)))
    } else {
      setSelectedQuotes(prev => {
        const map = new Map(prev.map(q => [q.id, q]))
        displayedQuotes.forEach(q => map.set(q.id, q))
        return Array.from(map.values())
      })
    }
  }

  const handleToggleSelectRow = (quote) => {
    setSelectedQuotes(prev => {
      const exists = prev.some(q => q.id === quote.id)
      if (exists) return prev.filter(q => q.id !== quote.id)
      return [...prev, quote]
    })
  }

  const handleRemoveFromCompare = (quoteId) => {
    setSelectedQuotes(prev => prev.filter(q => q.id !== quoteId))
  }

  const handleClearSelection = () => {
    setSelectedQuotes([])
    setShowCompareModal(false)
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={
            isFormOpen || editingQuote
              ? [
                {
                  label: 'Quotes',
                  icon: <QuotesIcon size={15} />,
                  onClick: closeQuoteForm,
                },
                { label: editingQuote?.quote_number || (editingQuote ? 'Edit Quote' : 'New Quote') },
              ]
              : null
          }
        />
        <main className="ws-dash-body">
          <div className="attio-products-container">
            {isFormOpen || editingQuote ? (
              <FullPageQuoteStepper
                key={`${activeDraftKey}:${formSession}`}
                quote={editingQuote}
                draftKey={activeDraftKey}
                sessionId={formSession}
                savedDraft={quoteDrafts[activeDraftKey]}
                onDraftChange={handleDraftChange}
                onBack={() => { closeQuoteForm(); void fetchQuotes(page, true) }}
                onSaved={handleSaveQuote}
              />
            ) : (
              <>
                {/* Top Toolbar */}
                <div className="ws-unified-page-header">
                  <div className="ws-unified-header-left">
                    <span className="ws-unified-header-title">Quotes</span>
                    <span className="ws-unified-header-badge">{total} quotes</span>
                  </div>
                  <div className="ws-unified-header-actions">
                    <ExpandableSearch
                      placeholder="Search quote # or customer..."
                      value={search}
                      onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />

                    <ViewSettingsButton ref={viewSettingsRef} active={Boolean(showFilterBar || filterStatus)}>
                      <div className="ws-vs-title">View settings</div>
                      <div className="ws-vs-row">
                        <span className="ws-vs-label">Filters</span>
                        <button
                          type="button"
                          className="ws-vs-action-btn"
                          onClick={() => setShowFilterBar(prev => !prev)}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Filter size={13} /> {showFilterBar ? 'Hide filters' : 'Show filters'}
                          </span>
                        </button>
                      </div>
                    </ViewSettingsButton>

                    <ListLayoutToggle />

                    {canCreate && (
                      <button
                        className="attio-btn attio-btn-primary"
                        onClick={() => {
                          formSessionRef.current += 1
                          setFormSession(formSessionRef.current)
                          setIsFormOpen(true)
                        }}
                      >
                        <Plus size={14} /> Create Quote
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Filter Box */}
                {showFilterBar && (
                  <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <FilterRuleBar
                      fields={quotesFilterFields}
                      rules={filterRules}
                      onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                      onChange={(next) => {
                        const sRule = Array.isArray(next) ? next.find(r => r?.field === 'status' && r.operator === 'is' && String(r.value ?? '').trim()) : null
                        const nextStatus = sRule ? String(sRule.value).trim() : ''
                        setFilterRules(next)
                        if (nextStatus !== filterStatus) { setFilterStatus(nextStatus); setPage(1) }
                      }}
                      searchPlaceholder="Search quote fields..."
                      valuePlaceholder="enter value..."
                    />
                  </div>
                )}

                {/* CRM Table Card Box */}
                <div className="attio-table-card">
                  <div className="attio-table-wrap">
                    {loading && (
                      <LogoLoader className="ws-logo-loader-section" size={36} label="Loading quotes..." showLabel />
                    )}
                    {!loading && quotes.length === 0 && (
                      <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                        No quotes found. Click "+ Create Quote" to create your first quote.
                      </div>
                    )}
                    {!loading && quotes.length > 0 && isQuotesFiltered && displayedQuotes.length === 0 && (
                      <NoFilterMatches
                        entity="quotes"
                        onClear={() => {
                          setFilterRules([])
                          if (filterStatus !== '') setFilterStatus('')
                          setPage(1)
                        }}
                      />
                    )}
                    {!loading && quotes.length > 0 && (!isQuotesFiltered || displayedQuotes.length > 0) && (
                      <table className="attio-table ws-mobile-cards">
                        <thead>
                          <tr>
                            <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                              <input
                                type="checkbox"
                                className="attio-chk"
                                checked={allSelectedOnPage}
                                onChange={handleToggleSelectAll}
                                title="Select all on this page"
                              />
                            </th>
                            {orderedQuoteCols.map(col => (
                              <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                            ))}
                            <th style={{ textAlign: 'right' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayedQuotes.map(row => {
                            const stBadge = getStatusBadge(row.status)
                            const issueStr = row.issue_date ? String(row.issue_date).split('T')[0] : '—'
                            const validStr = row.valid_until ? String(row.valid_until).split('T')[0] : '—'
                            const isClosed = row.status === 'Accepted' || row.status === 'Declined' || row.status === 'Rejected'
                            const isSelected = selectedQuotes.some(sq => sq.id === row.id)

                            const renderQuoteCell = (colKey) => {
                              switch (colKey) {
                                case 'quote_number':
                                  return (
                                    <td key={colKey}>
                                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: '#1e293b', fontSize: '0.84rem', letterSpacing: '-0.01em' }}>
                                          {row.quote_number}
                                        </span>
                                        {row.status === 'Accepted' && (
                                          <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#2563eb' }}>
                                            {row.order_number || `ORD-${row.quote_number ? row.quote_number.replace(/^QT-?/i, '') : row.id}`}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                  )
                                case 'customer':
                                  return (
                                    <td key={colKey}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <div className="attio-avatar" style={{ background: getAvatarColor(row.customer_name) }}>
                                          {getSingleLetter(row.customer_name)}
                                        </div>
                                        <div>
                                          <div style={{ fontWeight: 600, color: '#1e293b' }}>{row.customer_name}</div>
                                          {row.customer_phone && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{row.customer_phone}</div>}
                                        </div>
                                      </div>
                                    </td>
                                  )
                                case 'shop_company':
                                  return (
                                    <td key={colKey}>
                                      <div style={{ fontSize: '0.8125rem' }}>
                                        <div style={{ fontWeight: 600, color: '#1e40af' }}>
                                          From: {row.shop_name || 'Workshop Store'}
                                        </div>
                                        <div style={{ fontSize: '0.75rem', color: '#475467' }}>
                                          To: {row.customer_company || row.customer_name}
                                        </div>
                                      </div>
                                    </td>
                                  )
                                case 'total_amount':
                                  return (
                                    <td key={colKey}>
                                      <span style={{ fontWeight: 700, color: '#0f172a' }}>
                                        ₹{Number.parseFloat(row.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    </td>
                                  )
                                case 'created_by':
                                  return (
                                    <td key={colKey}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                                        <span style={{ fontWeight: 600, fontSize: '0.80rem', color: '#1e293b' }}>
                                          {row.created_by_name || 'Admin'}
                                        </span>
                                        {(row.created_by_name || 'Admin').toLowerCase().trim() !== (row.created_by_role || 'Admin').toLowerCase().trim() && (
                                          <span style={{
                                            fontSize: '0.70rem',
                                            fontWeight: 500,
                                            color: (row.created_by_role || 'Admin').toLowerCase() === 'member' ? '#2563eb' : '#64748b'
                                          }}>
                                            ({(row.created_by_role || '').toLowerCase() === 'member' ? 'Member' : 'Admin'})
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                  )
                                case 'issue_date':
                                  return (
                                    <td key={colKey}>
                                      <span style={{ fontSize: '0.8125rem', color: '#475467' }}>
                                        {issueStr}
                                      </span>
                                    </td>
                                  )
                                case 'valid_until':
                                  return (
                                    <td key={colKey}>
                                      <span style={{ fontSize: '0.8125rem', color: '#475467' }}>
                                        {validStr}
                                      </span>
                                    </td>
                                  )
                                case 'status':
                                  return (
                                    <td key={colKey}>
                                      <span style={{
                                        background: stBadge.bg,
                                        color: stBadge.text,
                                        border: `1px solid ${stBadge.border}`,
                                        padding: '3px 10px',
                                        borderRadius: '6px',
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        display: 'inline-block'
                                      }}>
                                        {stBadge.label}
                                      </span>
                                    </td>
                                  )
                                case 'deal_closed':
                                  return (
                                    <td key={colKey}>
                                      {isClosed ? (
                                        <span style={{
                                          background: '#fee2e2',
                                          color: '#dc2626',
                                          border: '1px solid #fecaca',
                                          padding: '3px 10px',
                                          borderRadius: '6px',
                                          fontSize: '0.75rem',
                                          fontWeight: 700,
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: 4
                                        }}>
                                          ✓ Deal Closed
                                        </span>
                                      ) : (
                                        <span style={{ color: '#94a3b8', fontSize: '0.78rem', fontWeight: 500 }}>
                                          Open
                                        </span>
                                      )}
                                    </td>
                                  )
                                default:
                                  return null
                              }
                            }

                            return (
                              <tr key={row.id} style={{ background: isSelected ? '#f0f5ff' : undefined }}>
                                <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                                  <input
                                    type="checkbox"
                                    className="attio-chk"
                                    checked={isSelected}
                                    onChange={() => handleToggleSelectRow(row)}
                                    title="Select quote"
                                  />
                                </td>
                                {orderedQuoteCols.map(col => renderQuoteCell(col.key))}
                                <td style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>

                                    <button
                                      className="ws-table-btn ws-table-btn--secondary"
                                      style={{ padding: '3px 8px', gap: 4, display: 'inline-flex', alignItems: 'center' }}
                                      onClick={() => setViewingQuote(row)}
                                      title="View Quote Details"
                                    >
                                      <Eye size={12} /> View
                                    </button>
                                    {canEdit && row.status !== 'Accepted' && (
                                      <EditIconButton
                                        onClick={() => {
                                          formSessionRef.current += 1
                                          setFormSession(formSessionRef.current)
                                          setEditingQuote(row)
                                        }}
                                        title="Edit & Resend Quote"
                                      />
                                    )}
                                    {canDelete && (
                                      <button
                                        className="ws-table-btn ws-table-btn--danger"
                                        style={{ padding: '3px 8px', color: '#dc2626' }}
                                        onClick={() => setConfirmDelete({ isOpen: true, id: row.id, number: row.quote_number })}
                                        title="Delete Quote"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Table Footer */}
                  <TablePagination
                    page={page}
                    setPage={setPage}
                    total={total}
                    limit={limit}
                    getPageNumbers={getPageNumbers}
                    totalPages={totalPages}
                  />
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      {/* View Quote Modal — Dedicated Quotation Summary */}
      {viewingQuote && (
        <QuotePreviewModal
          quote={viewingQuote}
          onClose={() => setViewingQuote(null)}
          onEdit={canEdit ? () => {
            const q = viewingQuote
            setViewingQuote(null)
            setEditingQuote(q)
          } : undefined}
          onStatusChange={canEdit ? handleUpdateStatus : undefined}
        />
      )}

      {showCompareModal && (
        <QuoteComparisonModal
          quotes={selectedQuotes}
          onClose={() => setShowCompareModal(false)}
          onRemoveQuote={handleRemoveFromCompare}
          onClearAll={handleClearSelection}
        />
      )}

      {/* Floating Action Pill when quotes are selected */}
      {selectedQuotes.length > 0 && (
        <div className="product-compare-floating-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{
              background: '#2563eb',
              color: '#ffffff',
              borderRadius: '50%',
              width: 22,
              height: 22,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.75rem',
              fontWeight: 700
            }}>
              {selectedQuotes.length}
            </span>
            <span style={{ fontWeight: 500 }}>
              quote{selectedQuotes.length > 1 ? 's' : ''} selected
            </span>
          </div>

          <div style={{ width: 1, height: 18, background: '#334155' }} />

          {selectedQuotes.length >= 2 ? (
            <button
              onClick={() => setShowCompareModal(true)}
              style={{
                background: '#2563eb',
                color: '#ffffff',
                border: 'none',
                padding: '6px 16px',
                borderRadius: 20,
                fontWeight: 600,
                fontSize: '0.82rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: '0 2px 6px rgba(37, 99, 235, 0.4)',
                transition: 'all 0.15s'
              }}
            >
              <ArrowLeftRight size={14} /> Compare Quotes
            </button>
          ) : (
            <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>
              Select 1 more quote to compare
            </span>
          )}

          <button
            onClick={handleClearSelection}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              fontSize: '0.8rem',
              cursor: 'pointer',
              padding: '2px 6px',
              textDecoration: 'underline'
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#ffffff' }}
            onMouseLeave={(e) => { e.currentTarget.style.color = '#94a3b8' }}
          >
            Deselect all
          </button>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Quote"
        message={`Are you sure you want to delete quote ${confirmDelete.number}? This action cannot be undone.`}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, number: '' })}
      />
    </div>
  )
}
