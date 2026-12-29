import React, { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { BillingIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Loader2, Plus, Minus, Trash2, Search, UserPlus, X, ChevronDown, ArrowRight, User } from 'lucide-react'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'
import LogoLoader from '../../components/ui/LogoLoader'
import api from '../../api/client'
import { getBillingPreferences, clearBillingViewCache, syncBillingPreferencesFromServer } from '../../utils/billingPreferences'
import { clearCache } from '../../utils/apiCache'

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
function getBulkUnitDetails(unit, unitName = '') {
  const short = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (!short && !rawName) return null
  const name = rawName || short
  return { isBulk: Boolean(rawName && isContainerUomName(rawName)), short: short || name, name, pluralName: rawName || name, unitName: name }
}
function formatStockDisplayFromBase(totalBaseQty, packageQuantity = 1, unit = '', unitName = '') {
  const total = Number.parseFloat(totalBaseQty || 0) || 0
  const pkgQty = Number.parseFloat(packageQuantity || 1) || 1
  const code = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (rawName && isContainerUomName(rawName) && pkgQty > 1) {
    const packs = Math.floor(total / pkgQty)
    const loose = Math.round((total - packs * pkgQty) * 100) / 100
    if (packs > 0 && loose > 0) return `${packs} ${rawName} ${loose} ${code}`.trim()
    if (packs > 0) return `${packs} ${rawName}`.trim()
    if (loose > 0) return `${loose} ${code}`.trim()
    return `0 ${rawName}`.trim()
  }
  return `${total} ${rawName || code}`.trim()
}
import '../Dashboard/Dashboard.css'

const S = {
  input: {
    width: '100%', boxSizing: 'border-box', height: '40px', padding: '0 12px',
    border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '0.875rem',
    color: '#111827', background: '#fff', outline: 'none', fontFamily: 'inherit',
    transition: 'border-color 0.15s, box-shadow 0.15s',
  },
  inputFocus: { borderColor: '#3d68f5', boxShadow: '0 0 0 3px rgba(61,104,245,0.1)' },
  inputError: { borderColor: '#dc2626', boxShadow: '0 0 0 3px rgba(220,38,38,0.08)' },
  label: { display: 'block', fontSize: '0.8125rem', fontWeight: 600, color: '#374151', marginBottom: '6px' },
  error: { color: '#dc2626', fontSize: '0.75rem', marginTop: '4px', display: 'block' },
}

const INR = (amount) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount)

function QuickAddPersonModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', phone: '', address: '', persona: 'customer' })
  const [saving, setSaving] = useState(false)
  const dispatch = useAppDispatch()
  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.name.trim() || !form.address.trim()) return
    setSaving(true)
    try {
      const res = await api.post('/people', form)
      dispatch(addToast({ message: 'Person added', type: 'success' }))
      onSaved(res.data)
      onClose()
    } catch {
      dispatch(addToast({ message: 'Failed to add person', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.4)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="ws-quickadd-modal" style={{ background: '#fff', borderRadius: '12px', width: '100%', maxWidth: 400, padding: 24, boxShadow: '0 10px 25px rgba(0,0,0,0.1)' }}>
        <h3 style={{ margin: '0 0 16px', fontSize: '1.125rem', fontWeight: 600 }}>Quick Add Person</h3>
        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 16 }}>
            <label style={S.label}>Name <span style={{ color: '#dc2626' }}>*</span></label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} style={S.input} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={S.label}>Phone</label>
            <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} style={S.input} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={S.label}>Address <span style={{ color: '#dc2626' }}>*</span></label>
            <textarea rows={2} value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="Customer street, city, state, pincode" style={{ ...S.input, height: 'auto', padding: '8px 12px', resize: 'vertical' }} />
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
            <button type="button" onClick={onClose} style={{ flex: 1, height: 36, background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.8125rem', fontWeight: 500, cursor: 'pointer' }}>Cancel</button>
            <button type="submit" disabled={saving || !form.name.trim() || !form.address.trim()} className="btn-blue" style={{ flex: 1, height: 36, justifyContent: 'center', background: saving || !form.name.trim() || !form.address.trim() ? '#9ca3af' : undefined, cursor: saving || !form.name.trim() || !form.address.trim() ? 'not-allowed' : 'pointer' }}>{saving ? 'Saving...' : 'Save Person'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function QuickAddProductModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', sku: '', category: '', price: '', stock: 0, unit: 'pcs', unit_name: '', description: '', package_quantity: 1, bag_weight: 1 })
  const [saving, setSaving] = useState(false)
  const [uomOptions, setUomOptions] = useState([])
  const [selectedUomKey, setSelectedUomKey] = useState('')
  const dispatch = useAppDispatch()

  useEffect(() => {
    api.get('/uoms', { params: { _t: Date.now() } }).then(res => {
      if (Array.isArray(res.data) && res.data.length > 0) {
        const activeUnits = res.data.filter(u => u.status !== 'Inactive')
        const opts = activeUnits.map(u => ({
          value: String(u.id ?? `${u.code}::${u.name}`),
          code: u.code,
          name: u.name,
          label: `${u.name} (${u.code})`,
          category: u.category
        }))
        setUomOptions(opts)
        if (opts.length > 0) {
          const matched = opts.find(o => o.code === form.unit) || opts[0]
          setSelectedUomKey(matched.value)
          setForm(prev => ({
            ...prev,
            unit: matched.code,
            unit_name: matched.name || ''
          }))
        }
      }
    }).catch(() => { })
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.name.trim() || !form.price) return
    setSaving(true)
    try {
      const pkgQty = Number.parseFloat(form.package_quantity ?? form.bag_weight ?? 1) || 1
      const res = await api.post('/products', { ...form, package_quantity: pkgQty, bag_weight: pkgQty })
      dispatch(addToast({ message: 'Product added', type: 'success' }))
      onSaved(res.data)
      onClose()
    } catch {
      dispatch(addToast({ message: 'Failed to add product', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const bulkUnit = getBulkUnitDetails(form.unit, form.unit_name)

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.4)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="ws-quickadd-modal" style={{ background: '#fff', borderRadius: '12px', width: '100%', maxWidth: 480, padding: 24, boxShadow: '0 10px 25px rgba(0,0,0,0.1)', maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 16px', fontSize: '1.125rem', fontWeight: 600 }}>Quick Add Product</h3>
        <form onSubmit={handleSubmit}>
          <div className="ws-quickadd-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div style={{ gridColumn: 'span 2' }}>
              <label style={S.label}>Product Name <span style={{ color: '#dc2626' }}>*</span></label>
              <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} style={S.input} />
            </div>
            <div>
              <label style={S.label}>HSN Code</label>
              <input
                value={form.hsn_code || form.sku || ''}
                onChange={e => setForm({ ...form, hsn_code: e.target.value, sku: e.target.value })}
                style={{ ...S.input, fontFamily: 'monospace', color: '#1e293b', fontWeight: 600 }}
                placeholder="HSN Code / SKU"
              />
            </div>
            <div>
              <label style={S.label}>Category</label>
              <input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} style={S.input} placeholder="Category" />
            </div>
            <div>
              <label style={S.label}>Unit of Measure</label>
              <select
                value={selectedUomKey}
                onChange={e => {
                  const nextKey = e.target.value
                  const matched = uomOptions.find(o => o.value === nextKey)
                  setSelectedUomKey(nextKey)
                  if (matched) setForm({ ...form, unit: matched.code, unit_name: matched.name || '' })
                }}
                style={S.input}
              >
                {uomOptions.length === 0 ? (
                  <option value="">-- No UOM found (Create in Settings) --</option>
                ) : (
                  uomOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)
                )}
              </select>
            </div>
            {bulkUnit ? (
              <div>
                <label style={S.label}>100{bulkUnit.short} Benchmark Rate (₹)</label>
                <input
                  type="number"
                  step="any"
                  value={form.price_100 ?? ''}
                  onChange={e => {
                    const val = e.target.value
                    const bw = getPackageQuantity(form, 100)
                    const packPrice = val ? ((Number.parseFloat(val) / 100) * bw).toFixed(2) : ''
                    setForm(prev => ({ ...prev, price_100: val, price: packPrice }))
                  }}
                  placeholder={`Rate for 100${bulkUnit.short}`}
                  style={S.input}
                />
              </div>
            ) : (
              <div>
                <label style={S.label}>Price (₹) <span style={{ color: '#dc2626' }}>*</span></label>
                <input type="number" step="any" value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} style={S.input} />
              </div>
            )}
            {bulkUnit && (
              <div style={{ gridColumn: 'span 2' }}>
                <label style={S.label}>Package Quantity ({bulkUnit.short})</label>
                <input
                  type="number"
                  step="any"
                  value={form.package_quantity ?? form.bag_weight}
                  onChange={e => {
                    const bw = Number.parseFloat(e.target.value || 1)
                    const curBw = getPackageQuantity(form, 100)
                    const p100 = Number.parseFloat(form.price_100 || (form.price ? ((Number.parseFloat(form.price) / curBw) * 100).toFixed(2) : 0))
                    const packPrice = p100 ? ((p100 / 100) * bw).toFixed(2) : form.price
                    setForm(prev => ({ ...prev, package_quantity: e.target.value, bag_weight: e.target.value, price: packPrice }))
                  }}
                  placeholder="Package Quantity (e.g. 50 for roll, 25 for bag, 1 for box)"
                  style={S.input}
                />
                {bulkUnit.quickSizes && (
                  <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                    {bulkUnit.quickSizes.map(size => {
                      const isSelected = Number(form.package_quantity ?? form.bag_weight) === size
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() => {
                            const curBw = getPackageQuantity(form, 100)
                            const p100 = Number.parseFloat(form.price_100 || (form.price ? ((Number.parseFloat(form.price) / curBw) * 100).toFixed(2) : 0))
                            const calculatedPrice = p100 ? ((p100 / 100) * size).toFixed(2) : form.price
                            setForm(prev => ({ ...prev, package_quantity: size, bag_weight: size, price: calculatedPrice }))
                          }}
                          style={{
                            padding: '2px 7px',
                            borderRadius: 5,
                            border: isSelected ? '1px solid #3d68f5' : '1px solid #e5e7eb',
                            background: isSelected ? '#eff6ff' : '#f9fafb',
                            color: isSelected ? '#3d68f5' : '#4b5563',
                            fontSize: '0.72rem',
                            fontWeight: isSelected ? 600 : 500,
                            cursor: 'pointer',
                            transition: 'all 0.12s'
                          }}
                        >
                          {size} {bulkUnit.short}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {bulkUnit && (
              <div>
                <label style={S.label}>Calculated Pack Price (₹)</label>
                <input
                  type="text"
                  readOnly
                  value={
                    (() => {
                      const curBw = getPackageQuantity(form, 100)
                      const p100 = Number.parseFloat(form.price_100 || (form.price ? ((Number.parseFloat(form.price) / curBw) * 100).toFixed(2) : 0))
                      return p100 > 0 ? `₹${((p100 / 100) * curBw).toFixed(2)}` : '₹0.00'
                    })()
                  }
                  style={{ ...S.input, background: '#f8fafc', color: '#10b981', fontWeight: 700 }}
                />
              </div>
            )}
            <div>
              <label style={S.label}>
                {bulkUnit && getPackageQuantity(form, 1) > 1
                  ? `Stock Quantity (${bulkUnit.pluralName})`
                  : `Stock Quantity (${bulkUnit?.short || form.unit || ''})`}
              </label>
              <input type="number" value={form.stock} onChange={e => setForm({ ...form, stock: e.target.value })} style={S.input} />
            </div>
          </div>
          {bulkUnit && (form.price_100 || form.price) && getPackageQuantity(form, 0) > 0 && (
            <div style={{ marginTop: 12, fontSize: '0.8125rem', color: '#10b981', fontWeight: 600 }}>
              Calculated Unit Rate: ₹{(Number.parseFloat(form.price_100 || (form.price ? ((Number.parseFloat(form.price) / getPackageQuantity(form, 100)) * 100) : 0)) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {bulkUnit.short}
              • {getPackageQuantity(form, 1)}{bulkUnit.short} {bulkUnit.name} Price: ₹{(((Number.parseFloat(form.price_100 || (form.price ? ((Number.parseFloat(form.price) / getPackageQuantity(form, 100)) * 100) : 0)) / 100) * getPackageQuantity(form, 1))).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          )}
        </form>

        <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
          <button type="button" onClick={onClose} style={{ flex: 1, height: 36, background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.8125rem', fontWeight: 500, cursor: 'pointer' }}>Cancel</button>
          <button type="submit" disabled={saving || !form.name.trim() || !form.price} className="btn-blue" style={{ flex: 1, height: 36, justifyContent: 'center', background: saving || !form.name.trim() || !form.price ? '#9ca3af' : undefined, cursor: saving || !form.name.trim() || !form.price ? 'not-allowed' : 'pointer' }}>{saving ? 'Saving...' : 'Save Product'}</button>
        </div>
      </div>
    </div>
  )
}

export default function BillForm() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const createdPersonId = searchParams.get('createdPersonId')
  const initialProductId = searchParams.get('productId')
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const [step, setStep] = useState(1) // 1: Cart & Products, 2: Checkout Details & Summary

  const billingPrefs = getBillingPreferences()
  const [form, setForm] = useState(() => ({
    bill_number: '',
    customer_id: createdPersonId || '',
    status: 'unpaid',
    due_date: '',
    discount: 0,
    tax_rate: 0,
    notes: billingPrefs.footerNote
  }))
  const [lineItems, setLineItems] = useState([])

  const [customers, setCustomers] = useState([])
  const [loadingCusts, setLoadingCusts] = useState(true)
  const [showCustDropdown, setShowCustDropdown] = useState(false)
  const [custSearch, setCustSearch] = useState('')
  const [showQuickAdd, setShowQuickAdd] = useState(false)
  const [showQuickAddProduct, setShowQuickAddProduct] = useState(false)

  const [products, setProducts] = useState([])
  const [loadingProds, setLoadingProds] = useState(true)
  const [productSearch, setProductSearch] = useState('')

  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState({})
  const [focus, setFocus] = useState(null)

  const custSearchInputRef = useRef(null)
  const custDropdownRef = useRef(null)
  const editedPrefFieldsRef = useRef({ tax_rate: false, notes: false })
  const billingSyncPromiseRef = useRef(null)

  useEffect(() => {
    if (showCustDropdown) {
      custSearchInputRef.current?.focus({ preventScroll: true })
    }
  }, [showCustDropdown])

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (custDropdownRef.current && !custDropdownRef.current.contains(e.target)) {
        setShowCustDropdown(false)
        setCustSearch('')
      }
    }
    if (showCustDropdown) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showCustDropdown])

  useEffect(() => {
    let active = true
    dispatch(setActiveNav('Billing'))
    void fetchData()
    // syncBillingPreferencesFromServer() catches all errors and resolves to null, so this promise never rejects.
    const syncPromise = syncBillingPreferencesFromServer().then((prefs) => {
      if (active && prefs) {
        setForm(prev => ({
          ...prev,
          notes: editedPrefFieldsRef.current.notes ? prev.notes : prefs.footerNote
        }))
      }
      return prefs
    })
    billingSyncPromiseRef.current = syncPromise
    return () => { active = false }
  }, [dispatch])

  const fetchData = async () => {
    try {
      const [resCust, resProd] = await Promise.all([
        api.get('/people?persona=Customer&limit=20'),
        api.get('/products?status=active&limit=20')
      ])
      const custs = resCust.data?.data || []
      const prods = resProd.data?.data || []
      setCustomers(custs)
      setProducts(prods)

      if (createdPersonId) {
        const found = custs.find(c => String(c.id) === String(createdPersonId))
        if (found) {
          setForm(prev => ({ ...prev, customer_id: found.id }))
        }
      }

      if (initialProductId && prods.length > 0) {
        const foundProd = prods.find(p => String(p.id) === String(initialProductId))
        if (foundProd) {
          const prices = calcProductPrices(foundProd)
          const priceToUse = prices.perKgRate > 0 ? prices.perKgRate : (foundProd.price || 0)
          setLineItems([{
            product_id: foundProd.id,
            name: foundProd.name,
            product_name: foundProd.name,
            productName: foundProd.name,
            hsn_code: foundProd.hsn_code || foundProd.sku || '10064000',
            hsn: foundProd.hsn_code || foundProd.sku || '10064000',
            price: priceToUse,
            qty: 1,
            discount: 0,
            unit: foundProd.unit || ''
          }])
        }
      }

      const defaultDate = new Date()
      defaultDate.setDate(defaultDate.getDate() + 7)
      setForm(prev => ({ ...prev, due_date: defaultDate.toISOString().split('T')[0] }))
    } catch {
      dispatch(addToast({ message: 'Failed to load data', type: 'error' }))
    } finally {
      setLoadingCusts(false)
      setLoadingProds(false)
    }
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    if (name === 'tax_rate' || name === 'notes') {
      editedPrefFieldsRef.current[name] = true
    }
    setForm(prev => ({ ...prev, [name]: value }))
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: '' }))
  }

  const updateTaxRate = (nextOrUpdater) => {
    editedPrefFieldsRef.current.tax_rate = true
    setForm(prev => ({
      ...prev,
      tax_rate: typeof nextOrUpdater === 'function' ? nextOrUpdater(prev.tax_rate) : nextOrUpdater
    }))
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

  const addLineItem = (prod) => {
    const prices = calcProductPrices(prod)
    const priceToUse = prices.perUnitRate > 0 ? prices.perUnitRate : (prod.price || 0)
    const unitDisplay = resolveProductUnitDisplay(prod)
    const baseUnitStr = prod.unit || unitDisplay.code || ''

    const existingIdx = lineItems.findIndex(item => String(item.product_id) === String(prod.id))
    if (existingIdx >= 0) {
      const existingItem = lineItems[existingIdx]
      const currentQty = Number.parseFloat(existingItem.qty || 1)
      const nextQty = currentQty + 1
      const stockInfo = calcMaxStock(prod, existingItem.unit)
      if (stockInfo && stockInfo.maxStock >= 0 && nextQty > stockInfo.maxStock) {
        dispatch(addToast({
          message: `Cannot add more: Max available stock is ${stockInfo.displayLabel} for ${prod.name}.`,
          type: 'warning'
        }))
        return
      }

      setLineItems(prev => {
        const idx = prev.findIndex(item => String(item.product_id) === String(prod.id))
        if (idx === -1) return prev
        const updated = [...prev]
        updated[idx] = { ...updated[idx], qty: nextQty }
        return updated
      })

      dispatch(addToast({
        message: `Updated ${prod.name} quantity to ${nextQty} ${existingItem.unit || ''}`,
        type: 'info'
      }))
    } else {
      setLineItems(prev => [
        ...prev,
        {
          product_id: prod.id,
          name: prod.name,
          product_name: prod.name,
          productName: prod.name,
          hsn_code: prod.hsn_code || prod.sku || '10064000',
          hsn: prod.hsn_code || prod.sku || '10064000',
          price: priceToUse,
          qty: 1,
          discount: 0,
          unit: baseUnitStr,
          unit_name: prod.unit_name || ''
        }
      ])

      dispatch(addToast({
        message: `Added ${prod.name} to bill`,
        type: 'success'
      }))
    }

    if (errors.items) setErrors(prev => ({ ...prev, items: '' }))
  }

  const decrementLineItem = (productId) => {
    setLineItems(prev => {
      const existingIdx = prev.findIndex(item => String(item.product_id) === String(productId))
      if (existingIdx === -1) return prev
      const currentQty = Number.parseFloat(prev[existingIdx].qty || 1)
      if (currentQty <= 1) {
        return prev.filter((_, i) => i !== existingIdx)
      }
      const updated = [...prev]
      updated[existingIdx] = { ...updated[existingIdx], qty: currentQty - 1 }
      return updated
    })
  }

  const removeLineItem = (index) => {
    setLineItems(prev => prev.filter((_, i) => i !== index))
  }

  const calcMaxStock = (prod, itemUnit) => {
    if (prod?.stock === undefined || prod?.stock === null) return null
    const stockBags = Number.parseFloat(prod.stock) || 0
    const bw = getPackageQuantity(prod, 1)
    const isContainer = isContainerUomName(prod.unit_name)
    const effectiveBw = (isContainer && bw > 1) ? bw : 1
    const unitDisplay = resolveProductUnitDisplay(prod)
    const prodUnitLower = String(prod.unit || '').toLowerCase().trim()
    const unitStr = String(itemUnit || prod.unit || '').toLowerCase().trim()

    const isBaseUnit = (unitDisplay.bulk || prodUnitLower) && (
      (prodUnitLower && unitStr === prodUnitLower) ||
      unitStr === unitDisplay.code?.toLowerCase() ||
      unitStr === 'kgs' || unitStr === 'kg' || unitStr === 'ltr' || unitStr === 'mtr' || unitStr === 'meter'
    )

    if (isBaseUnit && effectiveBw > 1) {
      const maxBase = (stockBags * effectiveBw) + Number.parseFloat(prod.loose_kg || 0)
      return {
        maxStock: maxBase,
        displayLabel: `${maxBase} ${unitDisplay.code} (${stockBags} ${unitDisplay.pluralName})`
      }
    } else {
      const maxBags = stockBags + (effectiveBw > 1 ? (Number.parseFloat(prod.loose_kg || 0) / effectiveBw) : 0)
      const label = effectiveBw > 1
        ? `${unitDisplay.name} (${effectiveBw} ${unitDisplay.code})`
        : unitDisplay.code
      return {
        maxStock: maxBags,
        displayLabel: `${stockBags} ${label}`
      }
    }
  }

  const updateLineItem = (index, field, value) => {
    if (field === 'qty') {
      const numQty = Number.parseFloat(value) || 0
      const targetItem = lineItems[index]
      const selectedProd = products.find(p => String(p.id) === String(targetItem?.product_id))
      const stockInfo = calcMaxStock(selectedProd, targetItem?.unit)

      if (stockInfo && stockInfo.maxStock >= 0 && numQty > stockInfo.maxStock) {
        dispatch(addToast({
          message: `We have only ${stockInfo.displayLabel} available in stock for ${selectedProd?.name || 'this product'}.`,
          type: 'warning'
        }))

        setLineItems(prev => {
          const newItems = [...prev]
          newItems[index] = { ...newItems[index], qty: stockInfo.maxStock }
          return newItems
        })
        return
      }
    }
    setLineItems(prev => {
      const newItems = [...prev]
      newItems[index] = { ...newItems[index], [field]: value }
      return newItems
    })
  }

  const handleQuickAddSaved = (person) => {
    setCustomers(prev => [person, ...prev])
    setForm(prev => ({ ...prev, customer_id: person.id }))
  }

  const handleQuickAddProductSaved = (product) => {
    setProducts(prev => [product, ...prev])
    addLineItem(product)
  }

  const handleNextStep = () => {
    const err = {}
    if (lineItems.length === 0) err.items = 'Add at least one product'
    for (const item of lineItems) {
      const selectedProd = products.find(p => String(p.id) === String(item.product_id))
      const stockInfo = calcMaxStock(selectedProd, item?.unit)
      const qty = Number.parseFloat(item.qty) || 0
      if (stockInfo && stockInfo.maxStock >= 0 && qty > stockInfo.maxStock) {
        dispatch(addToast({
          message: `Cannot proceed: We have only ${stockInfo.displayLabel} available in stock for ${selectedProd?.name || 'this product'}.`,
          type: 'error'
        }))
        return
      }
    }
    if (Object.keys(err).length) {
      setErrors(err)
      return
    }
    setStep(2)
  }

  // Calculations
  const grossSubtotal = lineItems.reduce((sum, li) => sum + (Number.parseFloat(li.price || 0) * Number.parseFloat(li.qty || 1)), 0)
  const lineDiscounts = lineItems.reduce((sum, li) => sum + Number.parseFloat(li.discount || 0), 0)
  const discountAmt = Number.parseFloat(form.discount || 0)
  const netSubtotal = Math.max(0, grossSubtotal - lineDiscounts - discountAmt)

  const taxRate = Number.parseFloat(form.tax_rate || 0)
  const taxAmount = netSubtotal * (taxRate / 100)
  const cgst = taxAmount / 2
  const sgst = taxAmount / 2

  const total = netSubtotal + taxAmount

  const handleSubmit = async (e) => {
    e.preventDefault()
    const err = {}
    const parsedDiscount = form.discount === '' ? 0 : Number(form.discount)
    if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0) {
      err.discount = 'Discount cannot be negative'
      setStep(2)
      setErrors(err)
      return
    }
    if (form.status === 'unpaid' && !form.due_date) err.due_date = 'Due date is required'
    if (lineItems.length === 0) err.items = 'Add at least one product'
    if (Object.keys(err).length) { setErrors(err); return }

    setSaving(true)
    try {
      const formSnapshot = { ...form }
      const itemsSnapshot = lineItems.map(li => ({ ...li }))
      const editedSnapshot = { ...editedPrefFieldsRef.current }
      const subtotalSnapshot = itemsSnapshot.reduce(
        (sum, li) => sum + Number.parseFloat(li.qty || 1) * Number.parseFloat(li.price || 0),
        0
      )
      const lineDiscountsSnapshot = itemsSnapshot.reduce(
        (sum, li) => sum + Number.parseFloat(li.discount || 0),
        0
      )
      const orderDiscountSnapshot = Number.parseFloat(formSnapshot.discount || 0)
      const netSubtotalSnapshot = Math.max(0, subtotalSnapshot - lineDiscountsSnapshot - orderDiscountSnapshot)
      let resolvedTaxRate = Number.parseFloat(formSnapshot.tax_rate || 0)
      let resolvedNotes = formSnapshot.notes
      if (!editedSnapshot.notes && billingSyncPromiseRef.current) {
        const syncedPrefs = await billingSyncPromiseRef.current
        if (syncedPrefs && !editedSnapshot.notes) {
          resolvedNotes = syncedPrefs.footerNote
        }
      }
      const resolvedTaxAmount = netSubtotalSnapshot * (resolvedTaxRate / 100)
      const resolvedTotal = netSubtotalSnapshot + resolvedTaxAmount
      const totalDiscount = lineDiscountsSnapshot + orderDiscountSnapshot
      const payload = {
        bill_number: formSnapshot.bill_number ? formSnapshot.bill_number.trim() : undefined,
        customer_id: formSnapshot.customer_id || null,
        amount: resolvedTotal,
        status: formSnapshot.status,
        due_date: formSnapshot.status === 'unpaid' ? formSnapshot.due_date : null,
        discount: Number.parseFloat(totalDiscount || 0),
        tax_rate: resolvedTaxRate,
        tax_amount: Number(resolvedTaxAmount.toFixed(2)),
        notes: resolvedNotes,
        items: itemsSnapshot.map(li => ({
          product_id: li.product_id,
          name: li.name || li.product_name || li.productName || 'Product',
          product_name: li.name || li.product_name || li.productName || 'Product',
          productName: li.name || li.product_name || li.productName || 'Product',
          hsn_code: li.hsn_code || li.hsn || '10064000',
          hsn: li.hsn_code || li.hsn || '10064000',
          qty: Number.parseFloat(li.qty || 1),
          price: Number.parseFloat(li.price || 0),
          discount: Number.parseFloat(li.discount || 0),
          unit: li.unit || ''
        }))
      }
      await api.post('/billing', payload)
      clearCache('/billing')
      clearBillingViewCache()
      dispatch(addToast({ message: 'Invoice created successfully!', type: 'success' }))
      navigate('/billing', { state: { refresh: Date.now() } })
    } catch {
      dispatch(addToast({ message: 'Failed to create invoice', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const inp = (field) => ({
    ...S.input,
    ...(focus === field ? S.inputFocus : {}),
    ...(errors[field] ? S.inputError : {}),
  })

  const selectedCustomer = form.customer_id === null
    ? { name: 'Walk-in Customer', phone: '' }
    : customers.find(c => String(c.id) === String(form.customer_id))

  let customerDisplay = 'Search & select customer...'
  if (form.customer_id === null) {
    customerDisplay = (
      <>
        <User size={13} style={{ flexShrink: 0 }} />
        <span>Walk-in Customer Selected</span>
      </>
    )
  } else if (selectedCustomer) {
    const phoneSuffix = selectedCustomer.phone ? ` (${selectedCustomer.phone})` : ''
    customerDisplay = `✓ ${selectedCustomer.name}${phoneSuffix}`
  }

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    Boolean(p.sku?.toLowerCase().includes(productSearch.toLowerCase()))
  )

  const todayFormatted = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  const billCustLabel = form.customer_id === null ? 'Walk-in Customer' : (selectedCustomer?.name || 'Select customer')

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Billing', icon: <BillingIcon size={15} />, to: '/billing' },
            { label: billCustLabel || 'New Bill' },
          ]}
        />
        <main className="ws-dash-body">
          <h1 className="ws-sr-only">Create a new bill</h1>
          <WorkflowJourneyHeader
            eyebrow="INVOICE · NEW BILL"
            title={billCustLabel}
            status="Draft"
            chips={[
              { badge: billCustLabel.charAt(0).toUpperCase(), label: billCustLabel },
              { label: `${lineItems.length} item${lineItems.length === 1 ? '' : 's'}` },
              { label: `Due ${form.due_date || 'in 7 days'}` },
              { label: INR(total) }
            ]}
            journeyLabel={`Invoice journey · Due ${form.due_date || 'in 7 days'}`}
            rightDateLabel={`Today · ${todayFormatted}`}
            activeStep={step}
            onStepSelect={(nextStep) => {
              if (nextStep === 1) setStep(1)
              else if (nextStep === 2 && lineItems.length > 0) setStep(2)
              else if (nextStep === 3 && lineItems.length > 0) setStep(3)
            }}
            milestones={[
              { id: 'cart', stepNumber: 1, label: 'Products', done: step > 1, current: step === 1 },
              { id: 'payment', stepNumber: 2, label: 'Customer & Payment', done: step > 2, current: step === 2 },
              { id: 'summary', stepNumber: 3, label: 'Invoice Summary', done: false, current: step === 3 }
            ]}
            tabs={[
              { stepNumber: 1, label: 'Add Products & Customer' },
              { stepNumber: 2, label: 'Payment, Tax & Finalize' }
            ]}
          />

          {step === 1 && (
            <div className="ws-bill-layout" style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 16, alignItems: 'start' }}>
              {/* ── LEFT COLUMN (Cart) ── */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ background: '#fff', overflow: 'hidden' }}>
                  <div style={{ padding: '6px 0 10px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <p style={{ fontWeight: 600, color: '#111827', fontSize: '0.9rem', margin: 0 }}>Current Cart</p>
                      <p style={{ fontSize: '0.73rem', color: '#9ca3af', margin: '1px 0 0' }}>Add items from the product catalog on the right</p>
                    </div>
                    {errors.items && <span style={{ ...S.error, margin: 0 }}>{errors.items}</span>}
                  </div>

                  {lineItems.length === 0 ? (
                    <div style={{ padding: '36px 16px', textAlign: 'center', color: '#9ca3af', fontSize: '0.8125rem' }}>
                      <div style={{ background: '#f9fafb', width: 52, height: 52, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                        <Search size={20} color="#d1d5db" />
                      </div>
                      No products added yet. Select items from the catalog.
                    </div>
                  ) : (
                    <div style={{ padding: '0' }}>
                      <div className="ws-bill-cart-head" style={{ display: 'grid', gridTemplateColumns: '1fr 100px 90px 75px 90px 28px', gap: 8, padding: '8px 0', borderBottom: '1px solid #f3f4f6', fontSize: '0.68rem', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        <span>Product</span>
                        <span>Qty / Unit</span>
                        <span>Unit Price</span>
                        <span>Discount (₹)</span>
                        <span style={{ textAlign: 'right' }}>Total</span>
                        <span></span>
                      </div>
                      {lineItems.map((li, idx) => {
                        const productObj = products.find(p => p.id === li.product_id)
                        const unitDisplay = resolveProductUnitDisplay(productObj || li)
                        const cartIsContainer = isContainerUomName(productObj?.unit_name ?? li.unit_name)
                        const cartBw = getPackageQuantity(productObj, 1)

                        return (
                          <div key={li.product_id || `line-${idx}`} className="ws-bill-cart-row" style={{ display: 'grid', gridTemplateColumns: '1fr 110px 100px 80px 100px 32px', gap: 10, padding: '10px 0', borderBottom: '1px solid #f9fafb', alignItems: 'center' }}>
                            <div className="ws-bill-cell-name">
                              <span style={{ fontSize: '0.84rem', fontWeight: 500, color: '#111827', display: 'block' }}>{li.name}</span>
                              {productObj && unitDisplay.hasExplicitUnit && (
                                <span style={{ fontSize: '0.69rem', color: '#059669', display: 'block', marginTop: 2, fontWeight: 500 }}>
                                  {cartIsContainer && cartBw > 1
                                    ? `${unitDisplay.name}: ₹${calcProductPrices(productObj).perPackPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${cartBw} ${unitDisplay.code})`
                                    : `${unitDisplay.name}: ₹${calcProductPrices(productObj).perUnitRate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/${unitDisplay.code}`
                                  }
                                </span>
                              )}
                            </div>
                            <div className="ws-bill-cell-qty" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                type="number"
                                step="any"
                                value={li.qty ?? ''}
                                onChange={e => updateLineItem(idx, 'qty', e.target.value)}
                                onFocus={e => e.target.select()}
                                style={{ ...S.input, width: 65, height: 28, padding: '0 6px', fontSize: '0.8125rem' }}
                              />
                              <span style={{ fontSize: '0.78rem', color: '#6b7280', whiteSpace: 'nowrap' }}>{li.unit}</span>
                            </div>
                            <div className="ws-bill-cell-price">
                              <input
                                type="text"
                                readOnly
                                value={`₹${Number.parseFloat(li.price || 0).toFixed(2)}`}
                                style={{ ...S.input, height: 28, padding: '0 6px', fontSize: '0.8125rem', fontWeight: 600, color: '#4b5563', background: '#f8fafc', cursor: 'not-allowed' }}
                              />
                            </div>
                            <div className="ws-bill-cell-disc">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={li.discount === 0 ? '' : li.discount}
                                onChange={e => updateLineItem(idx, 'discount', e.target.value === '' ? 0 : Number.parseFloat(e.target.value))}
                                style={{ ...S.input, height: 28, padding: '0 6px', fontSize: '0.8125rem' }}
                                placeholder="0"
                              />
                            </div>
                            <div className="ws-bill-cell-total" style={{ textAlign: 'right', fontSize: '0.875rem', fontWeight: 600, color: '#111827' }}>
                              {INR(Math.max(0, (Number.parseFloat(li.price || 0) * Number.parseFloat(li.qty || 0)) - Number.parseFloat(li.discount || 0)))}
                            </div>
                            <button
                              type="button"
                              onClick={() => removeLineItem(idx)}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', padding: 4, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                              onMouseEnter={e => e.currentTarget.style.color = '#dc2626'}
                              onMouseLeave={e => e.currentTarget.style.color = '#9ca3af'}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )
                      })}

                      <div className="ws-bill-cart-foot" style={{ padding: '12px 0 12px', borderTop: '1px solid #e5e7eb', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
                        <div style={{ fontSize: '0.875rem', color: '#4b5563' }}>
                          Cart Subtotal: <span style={{ fontWeight: 700, color: '#111827' }}>{INR(Math.max(0, grossSubtotal - lineDiscounts))}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleNextStep}
                          className="btn-blue"
                        >
                          Next: Payment & GST <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ── RIGHT COLUMN (Product Catalog) ── */}
              <div className="ws-bill-side" style={{ display: 'flex', flexDirection: 'column', gap: 14, borderLeft: '1px solid #f1f5f9', paddingLeft: 16 }}>
                {/* Product Catalog */}
                <div style={{
                  background: '#ffffff',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  height: 'calc(100vh - 180px)',
                  minHeight: 540
                }}>
                  {/* Header */}
                  <div style={{
                    padding: '6px 0 10px',
                    borderBottom: '1px solid #f1f5f9',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    background: '#ffffff',
                    flexShrink: 0
                  }}>
                    <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.875rem' }}>Product Catalog</span>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      background: '#eff6ff',
                      color: '#2563eb',
                      padding: '2px 8px',
                      borderRadius: 10,
                      border: '1px solid #dbeafe'
                    }}>
                      {filteredProducts.length} Items
                    </span>
                  </div>

                  {/* Search */}
                  <div style={{
                    position: 'relative',
                    padding: '8px 0',
                    borderBottom: '1px solid #f1f5f9',
                    flexShrink: 0
                  }}>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 10px',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 8
                    }}>
                      <Search size={14} color="#94a3b8" style={{ flexShrink: 0 }} />
                      <input
                        type="text"
                        placeholder="Search by name, SKU..."
                        value={productSearch}
                        onChange={e => setProductSearch(e.target.value)}
                        style={{
                          border: 'none',
                          background: 'none',
                          outline: 'none',
                          fontSize: '0.8125rem',
                          color: '#0f172a',
                          width: '100%',
                          padding: '1px 22px 1px 0',
                          fontFamily: 'inherit'
                        }}
                      />
                    </div>
                    {productSearch && (
                      <button
                        type="button"
                        onClick={() => setProductSearch('')}
                        aria-label="Clear product search"
                        style={{
                          position: 'absolute',
                          right: 10,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          border: 'none',
                          background: 'none',
                          cursor: 'pointer',
                          padding: 2,
                          color: '#94a3b8',
                          display: 'flex',
                          alignItems: 'center'
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {/* Product List */}
                  <div style={{ overflowY: 'auto', flex: 1 }}>
                    {loadingProds && (
                      <div style={{ padding: '35px 16px', display: 'flex', justifyContent: 'center' }}>
                        <LogoLoader size={32} label="Loading products" />
                      </div>
                    )}
                    {!loadingProds && filteredProducts.length === 0 && (
                      <div style={{ padding: '35px 16px', fontSize: '0.8125rem', color: '#94a3b8', textAlign: 'center' }}>
                        {productSearch ? 'No matching products' : 'No active products found'}
                      </div>
                    )}
                    {!loadingProds && filteredProducts.length > 0 && (
                      filteredProducts.map(p => {
                        const lineItem = lineItems.find(li => li.product_id === p.id)
                        const qtyAdded = lineItem ? Number.parseFloat(lineItem.qty || 0) : 0
                        const alreadyAdded = qtyAdded > 0
                        const unitDisplay = resolveProductUnitDisplay(p)
                        const bw = getPackageQuantity(p, 1)
                        const isContainer = isContainerUomName(p.unit_name)
                        const effectiveBw = (isContainer && bw > 1) ? bw : 1
                        const prodUnitLower = String(p.unit || '').toLowerCase().trim()
                        const unitStr = String(lineItem?.unit || p.unit || '').toLowerCase().trim()

                        const isBaseUnit = (unitDisplay.bulk || prodUnitLower) && (
                          (prodUnitLower && unitStr === prodUnitLower) ||
                          unitStr === unitDisplay.code?.toLowerCase() ||
                          unitStr === 'kgs' || unitStr === 'kg' || unitStr === 'ltr' || unitStr === 'mtr' || unitStr === 'meter'
                        )

                        const totalAvailableBase = ((Number.parseFloat(p.stock || 0)) * effectiveBw) + Number.parseFloat(p.loose_kg || 0)
                        const qtyAddedBase = isBaseUnit ? qtyAdded : (qtyAdded * effectiveBw)
                        const remainingBaseQty = Math.max(0, totalAvailableBase - qtyAddedBase)

                        const hasNoStock = totalAvailableBase <= 0
                        const isStockDepleted = remainingBaseQty <= 0
                        const prices = calcProductPrices(p)

                        return (
                          <div
                            key={p.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              width: '100%',
                              padding: '9px 6px',
                              borderBottom: '1px solid #f1f5f9',
                              background: alreadyAdded ? '#f0fdf4' : '#ffffff',
                              transition: 'background-color 0.15s ease',
                              gap: 10,
                              boxSizing: 'border-box'
                            }}
                          >
                            {/* Product Info */}
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                minWidth: 0
                              }}>
                                <span
                                  title={p.name}
                                  style={{
                                    fontSize: '0.82rem',
                                    fontWeight: 600,
                                    color: '#0f172a',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    minWidth: 0
                                  }}
                                >
                                  {p.name}
                                </span>
                                {hasNoStock || isStockDepleted ? (
                                  <span style={{
                                    color: '#b91c1c',
                                    fontWeight: 600,
                                    background: '#fee2e2',
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    fontSize: '0.66rem',
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0
                                  }}>
                                    Out
                                  </span>
                                ) : (
                                  <span style={{
                                    color: '#047857',
                                    background: '#ecfdf5',
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    fontSize: '0.66rem',
                                    fontWeight: 600,
                                    border: '1px solid #d1fae5',
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0
                                  }}>
                                    {formatStockDisplayFromBase(remainingBaseQty, bw, p.unit, p.unit_name)}
                                  </span>
                                )}
                              </div>

                              <div style={{
                                display: 'flex',
                                alignItems: 'baseline',
                                flexWrap: 'wrap',
                                columnGap: 6,
                                rowGap: 1,
                                fontSize: '0.72rem',
                                color: '#64748b',
                                marginTop: 3
                              }}>
                                <span style={{ fontWeight: 600, color: '#1e293b', fontVariantNumeric: 'tabular-nums' }}>
                                  {INR(prices.perUnitRate)}/{unitDisplay.code}
                                </span>
                                {isContainer && bw > 1 && (
                                  <span style={{ color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                                    {unitDisplay.name} {INR(prices.perPackPrice)} ({bw} {unitDisplay.code})
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Action Button / Quantity Controls */}
                            <div style={{ flexShrink: 0 }}>
                              {alreadyAdded ? (
                                <div style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  background: '#dcfce7',
                                  border: '1px solid #bbf7d0',
                                  borderRadius: 8,
                                  padding: '2px 4px'
                                }}>
                                  <button
                                    type="button"
                                    onClick={() => decrementLineItem(p.id)}
                                    title="Decrease quantity"
                                    style={{
                                      width: 24,
                                      height: 24,
                                      borderRadius: 6,
                                      border: 'none',
                                      background: '#ffffff',
                                      color: '#15803d',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      cursor: 'pointer',
                                      fontWeight: 700,
                                      boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                                    }}
                                  >
                                    <Minus size={12} />
                                  </button>

                                  <span style={{
                                    fontSize: '0.78rem',
                                    fontWeight: 700,
                                    color: '#15803d',
                                    minWidth: 24,
                                    textAlign: 'center'
                                  }}>
                                    {qtyAdded}
                                  </span>

                                  <button
                                    type="button"
                                    onClick={() => addLineItem(p)}
                                    disabled={hasNoStock || isStockDepleted}
                                    title="Increase quantity"
                                    style={{
                                      width: 24,
                                      height: 24,
                                      borderRadius: 6,
                                      border: 'none',
                                      background: (hasNoStock || isStockDepleted) ? '#e2e8f0' : '#ffffff',
                                      color: (hasNoStock || isStockDepleted) ? '#94a3b8' : '#15803d',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      cursor: (hasNoStock || isStockDepleted) ? 'not-allowed' : 'pointer',
                                      fontWeight: 700,
                                      boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                                    }}
                                  >
                                    <Plus size={12} />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => addLineItem(p)}
                                  disabled={hasNoStock || isStockDepleted}
                                  style={{
                                    height: 28,
                                    padding: '0 10px',
                                    borderRadius: 6,
                                    border: '1px solid #cbd5e1',
                                    background: (hasNoStock || isStockDepleted) ? '#f1f5f9' : '#ffffff',
                                    color: (hasNoStock || isStockDepleted) ? '#94a3b8' : '#2563eb',
                                    cursor: (hasNoStock || isStockDepleted) ? 'not-allowed' : 'pointer',
                                    fontSize: '0.75rem',
                                    fontWeight: 600,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    transition: 'all 0.15s ease'
                                  }}
                                  onMouseEnter={e => {
                                    if (!(hasNoStock || isStockDepleted)) {
                                      e.currentTarget.style.background = '#2563eb'
                                      e.currentTarget.style.color = '#ffffff'
                                      e.currentTarget.style.borderColor = '#2563eb'
                                    }
                                  }}
                                  onMouseLeave={e => {
                                    if (!(hasNoStock || isStockDepleted)) {
                                      e.currentTarget.style.background = '#ffffff'
                                      e.currentTarget.style.color = '#2563eb'
                                      e.currentTarget.style.borderColor = '#cbd5e1'
                                    }
                                  }}
                                >
                                  <Plus size={12} /> Add
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="ws-bill-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: 28, alignItems: 'start', width: '100%' }}>
              <div style={{ background: '#fff', overflow: 'hidden' }}>
                <div style={{ padding: '6px 0 10px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <p style={{ fontWeight: 600, color: '#111827', fontSize: '0.875rem', margin: 0 }}>Payment & Tax Details</p>
                </div>
                <div className="ws-bill-pay-grid" style={{ padding: '16px 0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>

                  {/* Customer Selection (compact, no outer gray box) */}
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <label style={{ ...S.label, fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', margin: 0 }}>Select Customer</label>
                      <button
                        type="button"
                        onClick={() => navigate('/people/add?persona=Customer&returnUrl=/billing/add')}
                        style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, padding: 0 }}
                      >
                        <UserPlus size={13} /> Add Customer
                      </button>
                    </div>

                    {loadingCusts ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 34, color: '#9ca3af', fontSize: '0.8125rem' }}>
                        <LogoLoader size={18} label="Loading customers..." />
                        <span aria-hidden="true">Loading customers...</span>
                      </div>
                    ) : (
                      <>
                        <div className="ws-bill-cust-row" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
                          <div ref={custDropdownRef} style={{ position: 'relative', width: '100%' }}>
                            {(() => {
                              let triggerBorder = '#cbd5e1'
                              let triggerBg = '#fff'
                              let triggerColor = '#64748b'
                              if (errors.customer_id) {
                                triggerBorder = '#dc2626'
                              } else if (form.customer_id === null) {
                                triggerBorder = '#2563eb'
                                triggerBg = '#eff6ff'
                                triggerColor = '#1d4ed8'
                              } else if (selectedCustomer) {
                                triggerBorder = '#10b981'
                                triggerBg = '#f0fdf4'
                                triggerColor = '#15803d'
                              }
                              return (
                                <button
                                  type="button"
                                  onClick={() => setShowCustDropdown(v => !v)}
                                  style={{
                                    width: '100%', boxSizing: 'border-box',
                                    height: 36, padding: '0 12px',
                                    border: `1px solid ${triggerBorder}`,
                                    borderRadius: '8px', outline: 'none',
                                    cursor: 'pointer', display: 'flex',
                                    justifyContent: 'space-between', alignItems: 'center',
                                    background: triggerBg,
                                    fontFamily: 'inherit',
                                  }}
                                >
                                  <span style={{
                                    flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                    fontSize: '0.8125rem',
                                    fontWeight: (selectedCustomer || form.customer_id === null) ? 600 : 400,
                                    color: triggerColor,
                                    textAlign: 'left',
                                    display: 'flex', alignItems: 'center', gap: 6
                                  }}>
                                    {customerDisplay}
                                  </span>
                                  {(form.customer_id !== '' && form.customer_id !== undefined) ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setForm(prev => ({ ...prev, customer_id: '' }))
                                      }}
                                      aria-label="Clear selected customer"
                                      style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.7, padding: 2, display: 'flex', color: 'inherit' }}
                                    >
                                      <X size={13} />
                                    </button>
                                  ) : (
                                    <ChevronDown size={14} color="#9ca3af" style={{ flexShrink: 0, marginLeft: 8 }} />
                                  )}
                                </button>
                              )
                            })()}

                            {showCustDropdown && (
                              <div style={{
                                position: 'absolute',
                                top: 'calc(100% + 4px)',
                                left: 0,
                                width: '100%',
                                background: '#fff',
                                border: '1px solid #cbd5e1',
                                borderRadius: '8px',
                                boxShadow: '0 10px 25px rgba(0,0,0,0.12)',
                                zIndex: 9999,
                                padding: '6px',
                                boxSizing: 'border-box',
                              }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', background: '#f8fafc', borderRadius: '6px', marginBottom: 6, border: '1px solid #e2e8f0' }}>
                                  <Search size={13} color="#9ca3af" />
                                  <input
                                    ref={custSearchInputRef}
                                    type="text"
                                    placeholder="Search name or phone..."
                                    value={custSearch}
                                    onChange={e => setCustSearch(e.target.value)}
                                    style={{ border: 'none', background: 'none', outline: 'none', fontSize: '0.8125rem', width: '100%', fontFamily: 'inherit', color: '#111827' }}
                                    onClick={e => e.stopPropagation()}
                                  />
                                  {custSearch && (
                                    <button type="button" onClick={() => setCustSearch('')} aria-label="Clear search" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9ca3af', padding: 2 }}>
                                      <X size={12} />
                                    </button>
                                  )}
                                </div>

                                <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                                  {customers.filter(c =>
                                    (c?.name || '').toLowerCase().includes(custSearch.toLowerCase()) ||
                                    (c?.phone && String(c.phone).includes(custSearch))
                                  ).length === 0 ? (
                                    <div style={{ padding: '12px 8px', fontSize: '0.8125rem', color: '#9ca3af', textAlign: 'center' }}>No matches found</div>
                                  ) : (
                                    customers
                                      .filter(c =>
                                        (c?.name || '').toLowerCase().includes(custSearch.toLowerCase()) ||
                                        (c?.phone && String(c.phone).includes(custSearch))
                                      )
                                      .map(c => {
                                        const isSelected = String(c.id) === String(form.customer_id)
                                        return (
                                          <button
                                            key={c.id}
                                            type="button"
                                            onClick={() => {
                                              setForm(prev => ({ ...prev, customer_id: c.id }))
                                              setShowCustDropdown(false)
                                              setCustSearch('')
                                            }}
                                            style={{
                                              width: '100%', padding: '8px 10px', border: 'none',
                                              background: isSelected ? '#eff6ff' : 'transparent',
                                              textAlign: 'left', cursor: 'pointer', borderRadius: '6px',
                                              display: 'flex', flexDirection: 'column', gap: 2,
                                              fontFamily: 'inherit',
                                            }}
                                            onMouseEnter={e => !isSelected && (e.currentTarget.style.background = '#f8fafc')}
                                            onMouseLeave={e => !isSelected && (e.currentTarget.style.background = 'transparent')}
                                          >
                                            <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#111827' }}>{c.name}</span>
                                            {c.phone && <span style={{ fontSize: '0.72rem', color: '#64748b' }}>{c.phone}</span>}
                                          </button>
                                        )
                                      })
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setForm(prev => ({ ...prev, customer_id: prev.customer_id === null ? '' : null }))
                              setShowCustDropdown(false)
                            }}
                            style={{
                              height: 36, padding: '0 14px', borderRadius: '8px', fontSize: '0.8125rem', fontWeight: 600,
                              cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                              whiteSpace: 'nowrap',
                              background: form.customer_id === null ? '#2563eb' : '#ffffff',
                              color: form.customer_id === null ? '#fff' : '#334155',
                              border: `1px solid ${form.customer_id === null ? '#2563eb' : '#cbd5e1'}`,
                              transition: 'all 0.15s ease'
                            }}
                          >
                            <User size={13} /> Walk-in Customer
                          </button>
                        </div>
                        {errors.customer_id && <span style={{ ...S.error, display: 'block', marginTop: 6 }}>{errors.customer_id}</span>}
                      </>
                    )}
                  </div>

                  {/* Status toggle */}
                  <div>
                    <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>Payment Status</label>
                    <div style={{ display: 'flex', gap: 0, border: '1px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden' }}>
                      {['unpaid', 'paid'].map(s => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setForm(prev => ({ ...prev, status: s }))}
                          style={{
                            flex: 1, height: 36, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                            fontSize: '0.8125rem', fontWeight: 600, transition: 'all 0.15s',
                            background: form.status === s ? (s === 'paid' ? '#dcfce7' : '#fef3c7') : '#fff',
                            color: form.status === s ? (s === 'paid' ? '#15803d' : '#92400e') : '#6b7280',
                          }}
                        >
                          {s === 'paid' ? 'Paid' : 'Unpaid / Pending'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Bill Type (GST vs Non-GST) */}
                  <div>
                    <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>Bill Type</label>
                    <div style={{ display: 'flex', gap: 0, border: '1px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden' }}>
                      {[
                        { key: 'non_gst', label: 'Non-GST Bill' },
                        { key: 'gst', label: 'GST Bill' }
                      ].map(opt => {
                        const active = opt.key === 'gst' ? Number(form.tax_rate) > 0 : Number(form.tax_rate) === 0
                        const activeBg = opt.key === 'gst' ? '#eff6ff' : '#f1f5f9'
                        const activeColor = opt.key === 'gst' ? '#1d4ed8' : '#0f172a'
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              if (opt.key === 'non_gst') {
                                updateTaxRate(0)
                              } else {
                                updateTaxRate(prevTax => (Number(prevTax) > 0 ? prevTax : 18))
                              }
                            }}
                            style={{
                              flex: 1, height: 36, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                              fontSize: '0.8125rem', fontWeight: 600, transition: 'all 0.15s',
                              background: active ? activeBg : '#fff',
                              color: active ? activeColor : '#6b7280',
                            }}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* GST Selector */}
                  <div>
                    <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>GST Tax Rate</label>
                    <select
                      name="tax_rate"
                      value={form.tax_rate}
                      disabled={Number(form.tax_rate) === 0}
                      onChange={e => updateTaxRate(Number.parseInt(e.target.value, 10))}
                      style={{
                        ...S.input,
                        height: 36,
                        padding: '0 10px',
                        borderRadius: '8px',
                        fontSize: '0.8125rem',
                        background: Number(form.tax_rate) === 0 ? '#f8fafc' : '#fff',
                        color: Number(form.tax_rate) === 0 ? '#64748b' : '#111827',
                        cursor: Number(form.tax_rate) === 0 ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <option value="0">0% (Non-GST Bill)</option>
                      <option value="5">5% GST (CGST 2.5%, SGST 2.5%)</option>
                      <option value="12">12% GST (CGST 6%, SGST 6%)</option>
                      <option value="18">18% GST (CGST 9%, SGST 9%)</option>
                      <option value="28">28% GST (CGST 14%, SGST 14%)</option>
                    </select>
                  </div>

                  {/* Discount */}
                  <div>
                    <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>Global Discount (₹)</label>
                    <input name="discount" type="number" min="0" value={form.discount === 0 ? '' : form.discount} onChange={handleChange} placeholder="0" style={{ ...inp('discount'), height: 36, padding: '0 10px', borderRadius: '8px', fontSize: '0.8125rem' }} onFocus={() => setFocus('discount')} onBlur={() => setFocus(null)} />
                    {errors.discount && <p style={{ color: '#dc2626', fontSize: '0.72rem', margin: '4px 0 0' }}>{errors.discount}</p>}
                  </div>

                  {/* Due date */}
                  {form.status === 'unpaid' && (
                    <div style={{ gridColumn: '1 / -1', maxWidth: 280 }}>
                      <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>Due Date <span style={{ color: '#dc2626' }}>*</span></label>
                      <input name="due_date" type="date" value={form.due_date} onChange={handleChange} style={{ ...inp('due_date'), height: 36, padding: '0 10px', borderRadius: '8px', fontSize: '0.8125rem' }} onFocus={() => setFocus('due_date')} onBlur={() => setFocus(null)} />
                      {errors.due_date && <span style={S.error}>{errors.due_date}</span>}
                    </div>
                  )}

                  {/* Notes */}
                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={{ ...S.label, fontSize: '0.78rem', marginBottom: 6 }}>Invoice Notes / Terms</label>
                    <textarea name="notes" value={form.notes} onChange={handleChange} placeholder="Payment instructions, terms, etc." rows={2} style={{ ...inp('notes'), height: 'auto', padding: '8px 10px', borderRadius: '8px', fontSize: '0.8125rem', resize: 'vertical' }} onFocus={() => setFocus('notes')} onBlur={() => setFocus(null)} />
                  </div>

                </div>

                <div className="ws-bill-step-actions" style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 12, borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    className="btn-blue"
                    onClick={() => setStep(3)}
                    disabled={lineItems.length === 0}
                  >
                    Review Invoice Summary <ArrowRight size={14} />
                  </button>
                </div>
              </div>

              <aside className="ws-bill-side" style={{ borderLeft: '1px solid #f1f5f9', paddingLeft: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ padding: '6px 0 10px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <p style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.875rem', margin: 0 }}>Live Snapshot</p>
                  <span style={{
                    fontSize: '0.68rem', fontWeight: 600, padding: '2px 8px', borderRadius: 999,
                    background: Number(form.tax_rate) > 0 ? '#eff6ff' : '#f1f5f9',
                    color: Number(form.tax_rate) > 0 ? '#1d4ed8' : '#475569',
                    border: `1px solid ${Number(form.tax_rate) > 0 ? '#bfdbfe' : '#e2e8f0'}`
                  }}>
                    {Number(form.tax_rate) > 0 ? `GST (${form.tax_rate}%)` : 'Non-GST'}
                  </span>
                </div>
                <div>
                  <p style={{ fontSize: '0.68rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, margin: '0 0 3px' }}>Customer</p>
                  <p style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a', margin: 0 }}>{selectedCustomer?.name || 'Walk-in Customer'}</p>
                  {selectedCustomer?.phone && <p style={{ fontSize: '0.75rem', color: '#64748b', margin: '2px 0 0' }}>{selectedCustomer.phone}</p>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 10, borderTop: '1px solid #f1f5f9', fontSize: '0.8rem', color: '#475569' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Items</span>
                    <span style={{ fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{lineItems.length}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Subtotal</span>
                    <span style={{ fontWeight: 500, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{INR(grossSubtotal)}</span>
                  </div>
                  {discountAmt > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669' }}>
                      <span>Discount</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>- {INR(discountAmt)}</span>
                    </div>
                  )}
                  {form.tax_rate > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>GST ({form.tax_rate}%)</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{INR(cgst + sgst)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, marginTop: 4, borderTop: '1px solid #e2e8f0', fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                    <span>Total</span>
                    <span style={{ color: '#2563eb', fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>{INR(total)}</span>
                  </div>
                </div>
              </aside>
            </div>
          )}

          {step === 3 && (
            <form onSubmit={handleSubmit} style={{ width: '100%' }}>
              <div style={{ background: '#fff', overflow: 'hidden' }}>
                <div style={{ padding: '6px 0 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <p style={{ fontWeight: 600, color: '#0f172a', fontSize: '1rem', margin: 0 }}>Invoice Summary</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      padding: '3px 10px',
                      borderRadius: 999,
                      background: form.status === 'paid' ? '#dcfce7' : '#fef3c7',
                      color: form.status === 'paid' ? '#15803d' : '#92400e',
                      border: `1px solid ${form.status === 'paid' ? '#bbf7d0' : '#fde68a'}`
                    }}>
                      {form.status === 'paid' ? 'Paid' : 'Unpaid / Pending'}
                    </span>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      padding: '3px 10px',
                      borderRadius: 999,
                      background: Number(form.tax_rate) > 0 ? '#eff6ff' : '#f1f5f9',
                      color: Number(form.tax_rate) > 0 ? '#1d4ed8' : '#475569',
                      border: `1px solid ${Number(form.tax_rate) > 0 ? '#bfdbfe' : '#e2e8f0'}`
                    }}>
                      {Number(form.tax_rate) > 0 ? `GST Bill (${form.tax_rate}%)` : 'Non-GST Bill'}
                    </span>
                  </div>
                </div>

                {/* Details Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, padding: '16px 0', borderBottom: '1px solid #f1f5f9' }}>
                  <div>
                    <p style={{ fontSize: '0.68rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, margin: '0 0 4px' }}>Customer</p>
                    <p style={{ fontSize: '0.88rem', fontWeight: 600, color: '#0f172a', margin: 0 }}>{selectedCustomer?.name || 'Walk-in Customer'}</p>
                    {selectedCustomer?.phone && <p style={{ fontSize: '0.78rem', color: '#475569', margin: '2px 0 0' }}>{selectedCustomer.phone}</p>}
                    {selectedCustomer?.address && <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '2px 0 0' }}>{selectedCustomer.address}</p>}
                  </div>
                  <div>
                    <p style={{ fontSize: '0.68rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, margin: '0 0 4px' }}>Billing Details</p>
                    <p style={{ fontSize: '0.82rem', color: '#0f172a', margin: 0 }}>Items: <strong>{lineItems.length}</strong></p>
                    {form.status === 'unpaid' && form.due_date && (
                      <p style={{ fontSize: '0.8rem', color: '#475569', margin: '2px 0 0' }}>Due Date: <strong>{form.due_date}</strong></p>
                    )}
                  </div>
                  {form.notes && (
                    <div>
                      <p style={{ fontSize: '0.68rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, margin: '0 0 4px' }}>Notes / Terms</p>
                      <p style={{ fontSize: '0.78rem', color: '#475569', margin: 0, lineHeight: 1.45 }}>{form.notes}</p>
                    </div>
                  )}
                </div>

                {/* Full Itemized Table */}
                <div style={{ overflowX: 'auto', padding: '12px 0' }}>
                  <table className="attio-table">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th style={{ textAlign: 'right' }}>Qty</th>
                        <th style={{ textAlign: 'right' }}>Rate</th>
                        <th style={{ textAlign: 'right' }}>Discount</th>
                        <th style={{ textAlign: 'right' }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lineItems.map((li, i) => {
                        const qty = Number.parseFloat(li.qty || 1)
                        const price = Number.parseFloat(li.price || 0)
                        const disc = Number.parseFloat(li.discount || 0)
                        const lineTotal = Math.max(0, (price * qty) - disc)
                        return (
                          <tr key={li.product_id || `sum-${i}`}>
                            <td style={{ fontWeight: 600, color: '#0f172a' }}>{li.name}</td>
                            <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{qty} {li.unit}</td>
                            <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{INR(price)}</td>
                            <td style={{ textAlign: 'right', color: disc > 0 ? '#059669' : '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>{disc > 0 ? `- ${INR(disc)}` : '—'}</td>
                            <td style={{ textAlign: 'right', fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{INR(lineTotal)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Totals */}
                <div className="ws-bill-summary-totals" style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 340, marginLeft: 'auto', padding: '14px 0', borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', color: '#475569' }}>
                    <span>Subtotal</span>
                    <span style={{ fontWeight: 500, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{INR(grossSubtotal)}</span>
                  </div>
                  {lineDiscounts > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', color: '#059669' }}>
                      <span>Product Discounts</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>- {INR(lineDiscounts)}</span>
                    </div>
                  )}
                  {discountAmt > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', color: '#059669' }}>
                      <span>Global Discount</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>- {INR(discountAmt)}</span>
                    </div>
                  )}
                  {form.tax_rate > 0 && (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#64748b' }}>
                        <span>CGST ({form.tax_rate / 2}%)</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{INR(cgst)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#64748b' }}>
                        <span>SGST ({form.tax_rate / 2}%)</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{INR(sgst)}</span>
                      </div>
                    </>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '1.05rem', fontWeight: 700, color: '#0f172a', paddingTop: 10, borderTop: '1px solid #e2e8f0', marginTop: 4 }}>
                    <span>Total Amount</span>
                    <span style={{ fontSize: '1.25rem', color: '#2563eb', fontVariantNumeric: 'tabular-nums' }}>{INR(total)}</span>
                  </div>
                </div>

                <div className="ws-bill-step-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 14, borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    style={{ height: 38, padding: '0 16px', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff', color: '#475569', fontSize: '0.84rem', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Edit Details
                  </button>
                  <button
                    type="submit"
                    disabled={saving || lineItems.length === 0}
                    className="btn-blue"
                    style={{ height: 38, padding: '0 22px', justifyContent: 'center', background: (saving || lineItems.length === 0) ? '#9ca3af' : undefined, cursor: (saving || lineItems.length === 0) ? 'not-allowed' : 'pointer' }}
                  >
                    {saving && <Loader2 size={15} className="ws-chat-loader-spin" />}
                    {saving ? 'Creating Invoice...' : 'Create Invoice'}
                  </button>
                </div>
              </div>
            </form>
          )}

        </main>
      </div>

      {showQuickAdd && (
        <QuickAddPersonModal
          onClose={() => setShowQuickAdd(false)}
          onSaved={handleQuickAddSaved}
        />
      )}

      {showQuickAddProduct && (
        <QuickAddProductModal
          onClose={() => setShowQuickAddProduct(false)}
          onSaved={handleQuickAddProductSaved}
        />
      )}
    </div>
  )
}
