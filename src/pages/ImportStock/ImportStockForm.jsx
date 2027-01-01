import React, { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { ImportStockIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { ArrowRight } from 'lucide-react'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'
import LogoLoader from '../../components/ui/LogoLoader'
import ImportCalculatorButton from '../../components/ui/ImportCalculator'
import ImportStockGuideButton from '../../components/ui/ImportStockGuideButton'
import HsnSearchModal from '../../components/ui/HsnSearchModal'
import { getOfficialHsnInfo } from '../../utils/gstTaxSplit'
import api from '../../api/client'
import { getPackageQuantity, isContainerUomName } from '../Products/productUnitHelpers'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import '../Dashboard/Dashboard.css'

const REQUIRED_STAR = <span style={{ color: '#dc2626' }}>*</span>

function parsePackageNumeric(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN
  const str = String(raw ?? '').trim()
  if (!str) return Number.NaN
  const compact = str.replace(/\s+/g, '')
  if (/^\d{1,3}(,\d{2,3})+(\.\d+)?$/.test(compact)) {
    return Number.parseFloat(compact.replaceAll(',', ''))
  }
  const parts = str.split(',').map(s => Number.parseFloat(s.trim())).filter(n => Number.isFinite(n) && n > 0)
  if (parts.length > 0) return parts.at(-1)
  return Number.parseFloat(compact)
}

function getCommaPresetList(raw) {
  const str = String(raw ?? '').trim()
  if (!str.includes(',')) return []
  const compact = str.replace(/\s+/g, '')
  if (/^\d{1,3}(,\d{2,3})+(\.\d+)?$/.test(compact)) return []
  return str.split(',').map(s => Number.parseFloat(s.trim())).filter(n => Number.isFinite(n) && n > 0)
}

const S = {
  input: {
    width: '100%',
    boxSizing: 'border-box',
    height: '32px',
    padding: '0 8px',
    border: '1px solid #cbd5e1',
    borderRadius: '5px',
    fontSize: '0.78rem',
    color: '#111827',
    background: '#fff',
    outline: 'none',
    fontFamily: 'inherit',
    transition: 'border-color 0.15s, box-shadow 0.15s',
  },
  inputFocus: {
    borderColor: '#3d68f5',
    boxShadow: '0 0 0 3px rgba(61,104,245,0.1)',
  },
  inputError: {
    borderColor: '#dc2626',
    boxShadow: '0 0 0 3px rgba(220,38,38,0.08)',
  },
  label: {
    display: 'block',
    fontSize: '0.72rem',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '3px',
  },
  error: {
    color: '#dc2626',
    fontSize: '0.72rem',
    marginTop: '2px',
    display: 'block',
  },
  field: { marginBottom: '12px' },
}

export default function ImportStockForm() {
  const { id } = useParams()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const { canRead, canCreate, canEdit } = usePermissions('import_stock')

  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(!!id)
  const [saving, setSaving] = useState(false)
  const [savedStatus, setSavedStatus] = useState('')
  const [errors, setErrors] = useState({})
  const [focus, setFocus] = useState(null)
  const [hsnSearchOpen, setHsnSearchOpen] = useState(false)

  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

  const [form, setForm] = useState({
    buyer_name: '',
    buyer_phone: '',
    buyer_city: '',
    buyer_state: '',
    name: '',
    sku: '',
    hsn_code: '',
    category: '',
    buying_price: '',
    price_covers: '',
    price_100: '',
    price: '',
    updated_price: '',
    updated_price_date: todayStr,
    stock: 0,
    status: 'pending',
    unit: '',
    unit_name: '',
    description: '',
    package_quantity: ''
  })

  const [uomRecords, setUomRecords] = useState([])
  const [uomOptions, setUomOptions] = useState([])
  const [selectedUomId, setSelectedUomId] = useState('')

  useEffect(() => {
    if (!canRead || (id && !canEdit) || (!id && !canCreate)) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return
    }
    dispatch(setActiveNav('Import Stock'))
    if (id) fetchItem()

    const loadUoms = (forceFresh = false) => {
      api.get('/uoms', forceFresh ? { params: { _t: Date.now() } } : undefined).then(res => {
        if (Array.isArray(res.data)) {
          const activeUnits = res.data.filter(u => u.status !== 'Inactive')
          setUomRecords(activeUnits)
          const dbOptions = activeUnits.map(u => ({
            value: String(u.id ?? `${u.code}::${u.name}`),
            code: u.code,
            label: `${u.name} (${u.code})`,
            category: u.category
          }))
          setUomOptions(dbOptions)
        }
      }).catch(() => { })
    }

    loadUoms(true)
    const handleUomsUpdated = () => loadUoms(true)
    window.addEventListener('ws:uoms-updated', handleUomsUpdated)
    window.addEventListener('focus', handleUomsUpdated)
    return () => {
      window.removeEventListener('ws:uoms-updated', handleUomsUpdated)
      window.removeEventListener('focus', handleUomsUpdated)
    }
  }, [id, dispatch])

  const fetchItem = async () => {
    try {
      const res = await api.get(`/import-stock/${id}`)
      const item = res.data?.data
      if (item) {
        setSavedStatus(item.status || '')
        setForm({
          buyer_name: item.buyer_name || '',
          buyer_phone: item.buyer_phone || '',
          buyer_city: item.buyer_city || '',
          buyer_state: item.buyer_state || '',
          name: item.name || '',
          sku: item.sku || '',
          hsn_code: item.official_hsn || item.hsn_code || '',
          category: item.category || '',
          buying_price: item.buying_price || '',
          price_covers: item.price_covers !== undefined && item.price_covers !== null ? item.price_covers : '',
          price: item.price || '',
          price_100: (() => {
            const rawP = Number.parseFloat(item.price || 0)
            const bw = getPackageQuantity(item, 1)
            const pc = Number.parseFloat(item.price_covers || 0)
            if (rawP > 0 && pc > 0 && bw > 0 && pc !== bw) {
              return ((rawP / bw) * pc).toFixed(2)
            }
            return rawP > 0 ? rawP.toFixed(2) : ''
          })(),
          updated_price: item.updated_price || '',
          updated_price_100: (() => {
            const up = Number.parseFloat(item.updated_price || 0)
            const bw = getPackageQuantity(item, 1)
            const pc = Number.parseFloat(item.price_covers || 0)
            if (up > 0 && pc > 0 && bw > 0 && pc !== bw) {
              return ((up / bw) * pc).toFixed(2)
            }
            return up > 0 ? up.toFixed(2) : ''
          })(),
          updated_price_date: item.updated_price_date ? String(item.updated_price_date).split('T')[0] : todayStr,
          stock: item.stock || 0,
          initial_stock: item.stock || 0,
          status: item.status || 'pending',
          unit: item.unit || '',
          unit_name: item.unit_name || '',
          description: item.description || '',
          package_quantity: getPackageQuantity(item, 1)
        })
      } else {
        dispatch(addToast({ message: 'Pending product not found', type: 'error' }))
        navigate('/import-stock')
      }
    } catch {
      dispatch(addToast({ message: 'Failed to load pending product', type: 'error' }))
    } finally {
      setLoading(false)
    }
  }

  const currentUomObj = React.useMemo(() => {
    if (selectedUomId) {
      const byId = uomRecords.find(u => String(u.id ?? `${u.code}::${u.name}`) === String(selectedUomId))
      if (byId) return byId
    }
    if (!form.unit) return null
    const matches = uomRecords.filter(u => u.code?.toLowerCase() === String(form.unit || '').toLowerCase().trim())
    if (matches.length <= 1) return matches[0] || null
    if (form.unit_name) {
      const byName = matches.find(u => u.name?.toLowerCase().trim() === String(form.unit_name).toLowerCase().trim())
      if (byName) return byName
    }
    const pkgQty = Number.parseFloat(form.package_quantity || 1)
    return matches.find(u => Boolean(u.is_bulk) === (pkgQty > 1)) || matches[0]
  }, [uomRecords, selectedUomId, form.unit, form.unit_name, form.package_quantity])

  const uomPresets = React.useMemo(() => {
    const base = currentUomObj?.presets
      ? String(currentUomObj.presets)
        .split(',')
        .map(s => Number.parseFloat(s.trim()))
        .filter(n => !Number.isNaN(n) && n > 0)
      : []
    const typed = getCommaPresetList(form.package_quantity)
    return [...new Set([...base, ...typed])]
  }, [currentUomObj, form.package_quantity])

  const uomShort = currentUomObj?.code || form.unit || 'unit'
  const uomName = currentUomObj?.name || form.unit || 'Unit'
  const uomDisplayLabel = currentUomObj && uomName.toLowerCase() !== uomShort.toLowerCase()
    ? `${uomName} (${uomShort})`
    : uomShort
  const isBulkUom = Boolean(currentUomObj?.is_bulk)

  const getUnitSingular = (unit) => {
    const u = String(unit || '').toLowerCase().trim()
    if (['ltr', 'ltrs', 'liter', 'liters', 'l'].includes(u)) return 'liter'
    if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(u)) return 'kg'
    if (['box', 'boxes'].includes(u)) return 'box'
    if (['pcs', 'pc', 'piece', 'pieces'].includes(u)) return 'piece'
    if (['mtr', 'mtrs', 'meter', 'meters', 'm'].includes(u)) return 'meter'
    if (['doz', 'dozen'].includes(u)) return 'dozen'
    return u || 'unit'
  }

  const getUnitPlural = (unit) => {
    const u = String(unit || '').toLowerCase().trim()
    if (['ltr', 'ltrs', 'liter', 'liters', 'l'].includes(u)) return 'liters'
    if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(u)) return 'kg'
    if (['box', 'boxes'].includes(u)) return 'boxes'
    if (['pcs', 'pc', 'piece', 'pieces'].includes(u)) return 'pieces'
    if (['mtr', 'mtrs', 'meter', 'meters', 'm'].includes(u)) return 'meters'
    if (['doz', 'dozen'].includes(u)) return 'dozen'
    return u || 'unit'
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    if (name === 'unit' || name === 'uom_id') {
      const matchedUom = name === 'uom_id'
        ? uomRecords.find(u => String(u.id ?? `${u.code}::${u.name}`) === String(value))
        : uomRecords.find(u => u.code?.toLowerCase() === String(value).toLowerCase().trim())
      if (name === 'uom_id') setSelectedUomId(value)
      const nextUnitCode = matchedUom?.code || value
      const presets = matchedUom?.presets ? String(matchedUom.presets).split(',').map(s => Number.parseFloat(s.trim())).filter(n => !Number.isNaN(n) && n > 0) : []
      const defaultScalar = matchedUom?.is_bulk ? '' : 1
      const nextBw = presets.length > 0 ? presets[0] : defaultScalar
      const nextPc = presets.length > 0 ? presets[0] : defaultScalar

      setForm(prev => {
        const pc = Number.parseFloat(nextPc || prev.price_covers || 1)
        const bwVal = Number.parseFloat(nextBw || prev.package_quantity || 1)
        let calculatedPrice = prev.price
        if (prev.price_100 && !Number.isNaN(Number.parseFloat(prev.price_100))) {
          const p100 = Number.parseFloat(prev.price_100)
          calculatedPrice = pc > 0 ? ((p100 / pc) * bwVal).toFixed(2) : p100.toFixed(2)
        }
        return {
          ...prev,
          unit: nextUnitCode,
          unit_name: matchedUom?.name || prev.unit_name || '',
          package_quantity: nextBw || prev.package_quantity || 1,
          price_covers: nextPc || prev.price_covers || 1,
          price: calculatedPrice
        }
      })
      if (errors.unit) setErrors(prev => ({ ...prev, unit: '' }))
      return
    }

    setForm(prev => ({ ...prev, [name]: value }))
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: '' }))
  }

  const validateStep1 = () => {
    const err = {}
    if (form.buyer_phone && !/^[0-9+\-\s()]{7,15}$/.test(form.buyer_phone.trim())) {
      err.buyer_phone = 'Enter a valid phone number'
    }
    setErrors(err)
    return Object.keys(err).length === 0
  }

  const validateStep2 = () => {
    const err = {}
    if (!form.name.trim()) err.name = 'Product name is required'
    const rawHsn = String(form.hsn_code || '').trim()
    if (!rawHsn) err.hsn_code = 'HSN/SAC code is required'
    else if (!getOfficialHsnInfo(rawHsn)) err.hsn_code = 'Enter a valid 4, 6, or 8-digit HSN/SAC code'
    if (!form.unit) err.unit = 'Please select a Unit of Measure'
    if (!form.price || Number.isNaN(Number.parseFloat(form.price)) || Number.parseFloat(form.price) <= 0) err.price = 'Enter a valid selling price'
    const pkgVal = form.package_quantity
    const pkgNum = parsePackageNumeric(pkgVal)
    if (isBulkUom && (!pkgVal || Number.isNaN(pkgNum) || pkgNum <= 0)) {
      err.package_quantity = `Enter a valid package quantity (${uomShort})`
    }
    setErrors(err)
    return Object.keys(err).length === 0
  }

  const handleNextStep1 = () => {
    if (validateStep1()) {
      setStep(2)
    }
  }

  const handleNextStep2 = () => {
    if (validateStep2()) {
      setStep(3)
    }
  }

  const handleSubmit = async (e) => {
    if (e) e.preventDefault()
    if (!validateStep2()) {
      setStep(2)
      return
    }

    setSaving(true)
    try {
      const unitShort = uomShort
      const unitPlural = uomName

      const parsedPkg = parsePackageNumeric(form.package_quantity || 1)
      const pkgQtyValue = Number.isFinite(parsedPkg) && parsedPkg > 0 ? parsedPkg : 1
      const noteBody = `=== REVIEW IMPORT STOCK SUMMARY ===

SUPPLIER / BUYER DETAILS:
Name: ${form.buyer_name || 'Not provided'}
Phone: ${form.buyer_phone || 'Not provided'}
Location: ${[form.buyer_city, form.buyer_state].filter(Boolean).join(', ') || 'Not provided'}

PRODUCT SPECIFICATIONS:
Product Name: ${form.name}
HSN/SAC: ${form.hsn_code || 'N/A'}
Category: ${form.category || 'General'}
Package Quantity: ${pkgQtyValue} ${unitShort} per pack

PRICING & UNIT RATE ANALYSIS:
Buying Price (Supplier): ₹${form.buying_price ? Number.parseFloat(form.buying_price).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '—'} (₹${buyRatePerUnit} / ${unitShort} cost)
Updated Market Price: ${form.updated_price ? `₹${Number.parseFloat(form.updated_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}

TOTAL INVENTORY STOCK:
Total Quantity: ${form.stock} ${unitPlural}
Package Quantity: ${pkgQtyValue} ${unitShort} / pack
Total Quantity (Base Units): ${(Number.parseFloat(form.stock || 0) * (isContainerUomName(uomName) ? bw : 1)).toLocaleString('en-IN')} ${unitShort}`

      const payload = {
        ...form,
        unit_name: currentUomObj?.name || form.unit_name || '',
        package_quantity: pkgQtyValue,
        note: noteBody
      }
      if (id) {
        await api.put(`/import-stock/${id}`, payload)
        dispatch(addToast({ message: 'Stock product updated successfully!', type: 'success' }))
      } else {
        await api.post('/import-stock', payload)
        dispatch(addToast({ message: 'Stock product added successfully!', type: 'success' }))
      }

      navigate('/import-stock')
    } catch (err) {
      console.error('Failed to save import stock product:', err)
      dispatch(addToast({ message: 'Failed to save product', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const inp = (field) => ({
    ...S.input,
    ...(focus === field ? S.inputFocus : {}),
    ...(errors[field] ? S.inputError : {}),
  })

  // Unit rate and margin calculations
  const parsedBw = parsePackageNumeric(form.package_quantity || 1)
  const bw = Number.isFinite(parsedBw) && parsedBw > 0 ? parsedBw : 1
  const pc = Number.parseFloat(form.price_covers) || 0
  const rawPrice = Number.parseFloat(form.price || 0)

  // Calculate displaying Selling Price for the form input
  let sellPriceDisplay = ''
  if (form.price_100 !== undefined && form.price_100 !== '') {
    sellPriceDisplay = form.price_100
  } else if (rawPrice > 0) {
    if (pc > 0 && bw > 0 && pc !== bw) {
      sellPriceDisplay = ((rawPrice / bw) * pc).toFixed(2)
    } else {
      sellPriceDisplay = rawPrice.toFixed(2)
    }
  }

  const sell100 = Number.parseFloat(sellPriceDisplay) || 0

  let sellRatePerUnit = '0.00'
  if (sell100 > 0) {
    if (pc > 0) {
      sellRatePerUnit = (sell100 / pc).toFixed(2)
    } else if (bw > 0) {
      sellRatePerUnit = (sell100 / bw).toFixed(2)
    }
  } else if (rawPrice > 0) {
    if (bw > 0) {
      sellRatePerUnit = (rawPrice / bw).toFixed(2)
    } else {
      sellRatePerUnit = rawPrice.toFixed(2)
    }
  }

  const numericBuyingPrice = Number.parseFloat(form.buying_price || 0)
  let buyRatePerUnit = '0.00'
  if (numericBuyingPrice > 0) {
    if (pc > 0) {
      buyRatePerUnit = (numericBuyingPrice / pc).toFixed(2)
    } else if (bw > 0) {
      buyRatePerUnit = (numericBuyingPrice / bw).toFixed(2)
    }
  }

  let updatedPricePlaceholder = '3300'
  if (pc === 1) {
    updatedPricePlaceholder = `Price per ${getUnitSingular(uomShort)}`
  } else if (pc > 0) {
    updatedPricePlaceholder = `Price for ${pc} ${getUnitPlural(uomShort)}`
  }

  let submitButtonText = 'Save Product to Stock'
  if (saving) {
    submitButtonText = 'Saving Product...'
  } else if (id) {
    submitButtonText = 'Update Product'
  }

  const isStockSynced = Boolean(id) && savedStatus === 'added'
  const todayFormatted = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  const handleImportStepSelect = (nextStep) => {
    if (nextStep === 1) {
      setStep(1)
    } else if (nextStep === 2) {
      if (validateStep1()) setStep(2)
    } else if (nextStep === 3) {
      if (!validateStep1()) {
        dispatch(addToast({ message: 'Please fix supplier details on Step 1 before reviewing.', type: 'error' }))
        setStep(1)
        return
      }
      if (!validateStep2()) {
        dispatch(addToast({ message: 'Please enter required product name and selling price to continue to Step 3.', type: 'error' }))
        setStep(2)
        return
      }
      setStep(3)
    }
  }

  let secondaryAction
  if (step === 2) {
    secondaryAction = { label: 'Next: Review & Save →', onClick: handleNextStep2 }
  } else if (step === 3) {
    secondaryAction = { label: '← Back to Pricing', onClick: () => setStep(2) }
  }

  let priceChipLabel = 'Pricing pending'
  if (sellPriceDisplay) {
    priceChipLabel = form.unit
      ? `₹${sellPriceDisplay} / ${form.price_covers || form.package_quantity || 1} ${uomShort}`
      : `₹${sellPriceDisplay}`
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Import Stock', icon: <ImportStockIcon size={15} />, to: '/import-stock' },
            { label: id ? (form?.name || 'Edit Stock') : 'Add New Stock' },
          ]}
        />
        <main className="ws-dash-body">

          <WorkflowJourneyHeader
            eyebrow={id ? 'IMPORT STOCK · EDIT ITEM' : 'IMPORT STOCK · NEW ENTRY'}
            title={form.name?.trim() || (id ? 'Edit Import Stock Product' : 'Add Import Stock Product')}
            status={form.status ? (form.status.charAt(0).toUpperCase() + form.status.slice(1)) : 'Pending'}
            chips={[
              {
                badge: (form.buyer_name || 'S').charAt(0).toUpperCase(),
                label: form.buyer_name?.trim() || 'Supplier / Buyer'
              },
              { label: form.sku?.trim() || 'SKU Pending' },
              { label: form.unit ? `${form.stock || 0} ${uomDisplayLabel}` : 'Unit pending' },
              { label: priceChipLabel }
            ]}
            journeyLabel={`Stock import journey · Price date ${form.updated_price_date || todayStr}`}
            rightDateLabel={`Today · ${todayFormatted}`}
            activeStep={step}
            onStepSelect={handleImportStepSelect}
            milestones={[
              {
                id: 'supplier',
                stepNumber: 1,
                label: 'Supplier & Buyer',
                done: step > 1 || isStockSynced,
                current: step === 1 && !isStockSynced
              },
              {
                id: 'products',
                stepNumber: 2,
                label: 'Products & Pricing',
                done: step > 2 || isStockSynced,
                current: step === 2 && !isStockSynced
              },
              {
                id: 'review',
                stepNumber: 3,
                label: 'Review & Save',
                done: isStockSynced,
                current: step === 3 && !isStockSynced
              },
              {
                id: 'synced',
                label: 'Synced to Inventory',
                done: isStockSynced,
                current: false
              }
            ]}
            tabs={[
              { stepNumber: 1, label: 'Supplier & Buyer Details' },
              { stepNumber: 2, label: 'Products & Line Items' },
              { stepNumber: 3, label: 'Review & Save' }
            ]}
            primaryAction={{
              label: submitButtonText,
              onClick: handleSubmit,
              disabled: saving
            }}
            secondaryAction={secondaryAction}
            extraActions={(
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ImportStockGuideButton variant="journey" />
                <ImportCalculatorButton variant="journey" />
              </div>
            )}
          />

          {loading ? (
            <LogoLoader className="ws-logo-loader-section" size={36} label="Loading stock form..." showLabel />
          ) : (
            <div>

              {/* ── STEP 1: Supplier & Buyer Details (4-column row 1 + Stock Status bottom) ── */}
              {step === 1 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
                  <div className="ws-form-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Supplier / Buyer Name
                      </label>
                      <input
                        name="buyer_name"
                        value={form.buyer_name}
                        onChange={handleChange}
                        placeholder="Supplier / Buyer Name"
                        style={inp('buyer_name')}
                        onFocus={() => setFocus('buyer_name')}
                        onBlur={() => setFocus(null)}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Phone Number
                      </label>
                      <input
                        name="buyer_phone"
                        value={form.buyer_phone}
                        onChange={handleChange}
                        placeholder="Phone Number"
                        style={inp('buyer_phone')}
                        onFocus={() => setFocus('buyer_phone')}
                        onBlur={() => setFocus(null)}
                      />
                      {errors.buyer_phone && <span style={S.error}>{errors.buyer_phone}</span>}
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        City
                      </label>
                      <input
                        name="buyer_city"
                        value={form.buyer_city}
                        onChange={handleChange}
                        placeholder="City"
                        style={inp('buyer_city')}
                        onFocus={() => setFocus('buyer_city')}
                        onBlur={() => setFocus(null)}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        State
                      </label>
                      <input
                        name="buyer_state"
                        value={form.buyer_state}
                        onChange={handleChange}
                        placeholder="State"
                        style={inp('buyer_state')}
                        onFocus={() => setFocus('buyer_state')}
                        onBlur={() => setFocus(null)}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 4 }}>
                    <div style={{ width: 'calc(25% - 9px)' }}>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Stock Status
                      </label>
                      <select
                        name="status"
                        value={form.status}
                        onChange={handleChange}
                        style={{ ...inp('status'), cursor: 'pointer', background: '#fff' }}
                        onFocus={() => setFocus('status')}
                        onBlur={() => setFocus(null)}
                      >
                        <option value="pending">Pending</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="draft">Draft</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      className="attio-btn attio-btn-primary"
                      onClick={handleNextStep1}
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

              {/* ── STEP 2: Products & Line Items (Quotes Style) ── */}
              {step === 2 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 4 }}>
                  <div className="ws-form-grid-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Product Name {REQUIRED_STAR}</label>
                      <input name="name" value={form.name} onChange={handleChange} placeholder="Product Name" style={inp('name')} onFocus={() => setFocus('name')} onBlur={() => setFocus(null)} />
                      {errors.name && <span style={S.error}>{errors.name}</span>}
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                        <label htmlFor="hsn_code_input" style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 0 }}>HSN/SAC {REQUIRED_STAR}</label>
                        <button
                          type="button"
                          onClick={() => setHsnSearchOpen(true)}
                          style={{ background: 'none', border: 'none', color: '#3d68f5', fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                        >
                          Search HSN/SAC
                        </button>
                      </div>
                      <input
                        id="hsn_code_input"
                        name="hsn_code"
                        value={form.hsn_code || ''}
                        maxLength={8}
                        required
                        inputMode="numeric"
                        aria-invalid={Boolean(errors.hsn_code)}
                        aria-describedby={errors.hsn_code ? 'hsn_code_error' : undefined}
                        onChange={e => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 8)
                          setForm(prev => ({ ...prev, hsn_code: digits }))
                          if (errors.hsn_code) setErrors(prev => ({ ...prev, hsn_code: '' }))
                        }}
                        placeholder="Enter 4, 6, or 8-digit HSN/SAC"
                        style={{ ...inp('hsn_code'), fontFamily: 'monospace', color: '#15803d', fontWeight: 600 }}
                        onFocus={() => setFocus('hsn_code')}
                        onBlur={() => setFocus(null)}
                      />
                      {errors.hsn_code && <span id="hsn_code_error" style={S.error}>{errors.hsn_code}</span>}
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Category</label>
                      <input name="category" value={form.category} onChange={handleChange} placeholder="Category" style={inp('category')} onFocus={() => setFocus('category')} onBlur={() => setFocus(null)} />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Unit of Measure (UOM) {REQUIRED_STAR}</label>
                      <select
                        name="uom_id"
                        value={selectedUomId || (currentUomObj ? String(currentUomObj.id ?? `${currentUomObj.code}::${currentUomObj.name}`) : '')}
                        onChange={handleChange}
                        style={{ ...inp('unit'), cursor: 'pointer', background: '#fff' }}
                        onFocus={() => setFocus('unit')}
                        onBlur={() => setFocus(null)}
                      >
                        {uomOptions.length === 0 ? (
                          <option value="">-- No UOM found (Create in Settings &gt; UOM) --</option>
                        ) : (
                          <>
                            <option value="" disabled>-- Select Unit of Measure --</option>
                            {uomOptions.map(opt => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      {errors.unit && <span style={S.error}>{errors.unit}</span>}
                      {uomOptions.length === 0 && (
                        <span style={{ fontSize: '0.70rem', color: '#dc2626', marginTop: 3, display: 'block' }}>
                          ⚠️ No measurement units created yet. Please add your units in Settings &gt; UOM.
                        </span>
                      )}
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Buying Price (₹)</label>
                      <input
                        name="buying_price"
                        type="number"
                        step="0.01"
                        value={form.buying_price}
                        onChange={handleChange}
                        placeholder="Buying Price"
                        style={inp('buying_price')}
                        onFocus={() => setFocus('buying_price')}
                        onBlur={() => setFocus(null)}
                      />
                      <span style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 3, display: 'block' }}>
                        {form.buying_price ? `₹${(Number.parseFloat(form.buying_price) / Number.parseFloat(form.price_covers || 1)).toFixed(2)} / ${uomShort} cost` : 'Purchase cost paid to supplier'}
                      </span>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Price Covers ({uomShort})</label>
                      <input
                        name="price_covers"
                        type="number"
                        step="0.1"
                        value={form.price_covers}
                        onChange={(e) => {
                          const pcVal = e.target.value
                          const pcNum = Number.parseFloat(pcVal || 0)
                          const bwParsed = parsePackageNumeric(form.package_quantity || 1)
                          const bwVal = Number.isFinite(bwParsed) && bwParsed > 0 ? bwParsed : 1
                          const p100 = Number.parseFloat(form.price_100 || form.price || 0)
                          let calculatedPrice = form.price
                          if (p100 > 0) {
                            calculatedPrice = (pcNum > 0 && bwVal > 0 && pcNum !== bwVal) ? ((p100 / pcNum) * bwVal).toFixed(2) : p100.toFixed(2)
                          }
                          const up100 = Number.parseFloat(form.updated_price_100 || 0)
                          let calculatedUpPrice = form.updated_price
                          if (up100 > 0) {
                            calculatedUpPrice = (pcNum > 0 && bwVal > 0 && pcNum !== bwVal) ? ((up100 / pcNum) * bwVal).toFixed(2) : up100.toFixed(2)
                          }
                          setForm(prev => ({
                            ...prev,
                            price_covers: pcVal,
                            price: calculatedPrice,
                            updated_price: calculatedUpPrice
                          }))
                        }}
                        placeholder="Price Covers Qty"
                        style={inp('price_covers')}
                        onFocus={() => setFocus('price_covers')}
                        onBlur={() => setFocus(null)}
                      />
                      <span style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 3, display: 'block' }}>
                        Quantity covered by the price rate
                      </span>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>My Selling Price (₹) {REQUIRED_STAR}</label>
                      <input
                        name="price_100"
                        type="number"
                        step="0.01"
                        value={sellPriceDisplay}
                        onChange={(e) => {
                          const val = e.target.value
                          const bwParsed = parsePackageNumeric(form.package_quantity || 1)
                          const bwVal = Number.isFinite(bwParsed) && bwParsed > 0 ? bwParsed : 1
                          const pc = Number.parseFloat(form.price_covers || 0)
                          let calculatedPrice = ''
                          if (val) {
                            calculatedPrice = pc > 0
                              ? ((Number.parseFloat(val) / pc) * bwVal).toFixed(2)
                              : Number.parseFloat(val).toFixed(2)
                          }
                          setForm(prev => ({ ...prev, price_100: val, price: calculatedPrice }))
                          if (errors.price) setErrors(prev => ({ ...prev, price: '' }))
                        }}
                        placeholder="Selling Price"
                        style={inp('price_100')}
                        onFocus={() => setFocus('price_100')}
                        onBlur={() => setFocus(null)}
                      />
                      {errors.price && <span style={S.error}>{errors.price}</span>}
                      <span style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 3, display: 'block' }}>
                        {sellRatePerUnit > 0 ? `₹${sellRatePerUnit} / ${uomShort} rate` : 'Base market price'}
                      </span>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Package Quantity ({uomShort}) {REQUIRED_STAR}
                      </label>
                      <input
                        name="package_quantity"
                        type="text"
                        inputMode="decimal"
                        value={form.package_quantity}
                        onChange={(e) => {
                          const rawInput = e.target.value.replace(/[^0-9., ]/g, '')
                          const pc = Number.parseFloat(form.price_covers || 0)
                          const parsedBw = parsePackageNumeric(rawInput)
                          const bwVal = Number.isFinite(parsedBw) && parsedBw > 0 ? parsedBw : 1
                          const p100 = Number.parseFloat(form.price_100 || (form.price && pc > 0 && bwVal > 0 && pc !== bwVal ? ((Number.parseFloat(form.price) / bwVal) * pc).toFixed(2) : form.price) || 0)
                          let calculatedPrice = form.price
                          if (p100 > 0) {
                            calculatedPrice = (pc > 0 && bwVal > 0 && pc !== bwVal) ? ((p100 / pc) * bwVal).toFixed(2) : p100.toFixed(2)
                          }
                          const up100 = Number.parseFloat(form.updated_price_100 || 0)
                          let calculatedUpPrice = form.updated_price
                          if (up100 > 0) {
                            calculatedUpPrice = (pc > 0 && bwVal > 0 && pc !== bwVal) ? ((up100 / pc) * bwVal).toFixed(2) : up100.toFixed(2)
                          }
                          setForm(prev => ({
                            ...prev,
                            package_quantity: rawInput,
                            price_100: prev.price_100 || (p100 > 0 ? String(p100) : prev.price_100),
                            price: calculatedPrice,
                            updated_price: calculatedUpPrice
                          }))
                          if (errors.package_quantity) setErrors(prev => ({ ...prev, package_quantity: '' }))
                        }}
                        placeholder="Package Quantity (e.g. 50 for pipe roll, 25 for bolt bag, 1 for single)"
                        style={inp('package_quantity')}
                        onFocus={() => setFocus('package_quantity')}
                        onBlur={() => setFocus(null)}
                      />
                      {uomPresets.length > 0 && (
                        <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                          {uomPresets.map(size => {
                            const isSelected = parsePackageNumeric(form.package_quantity) === size
                            return (
                              <button
                                key={size}
                                type="button"
                                onClick={() => {
                                  const pc = Number.parseFloat(form.price_covers || 0)
                                  const p100 = Number.parseFloat(form.price_100 || form.price || 0)
                                  let calculatedPrice = form.price
                                  if (p100 > 0) {
                                    calculatedPrice = (pc > 0 && size > 0 && pc !== size) ? ((p100 / pc) * size).toFixed(2) : p100.toFixed(2)
                                  }
                                  const up100 = Number.parseFloat(form.updated_price_100 || 0)
                                  let calculatedUpPrice = form.updated_price
                                  if (up100 > 0) {
                                    calculatedUpPrice = (pc > 0 && size > 0 && pc !== size) ? ((up100 / pc) * size).toFixed(2) : up100.toFixed(2)
                                  }
                                  setForm(prev => ({
                                    ...prev,
                                    package_quantity: size,
                                    price_100: prev.price_100 || (p100 > 0 ? String(p100) : prev.price_100),
                                    price: calculatedPrice,
                                    updated_price: calculatedUpPrice
                                  }))
                                }}
                                style={{
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  border: isSelected ? '1px solid #3d68f5' : '1px solid #e5e7eb',
                                  background: isSelected ? '#eff6ff' : '#f9fafb',
                                  color: isSelected ? '#3d68f5' : '#4b5563',
                                  fontSize: '0.7rem',
                                  fontWeight: isSelected ? 600 : 500,
                                  cursor: 'pointer'
                                }}
                              >
                                {size} {uomShort}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {errors.package_quantity && <span style={S.error}>{errors.package_quantity}</span>}
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Initial Purchased Quantity ({uomName})
                      </label>
                      <input name="stock" type="number" value={form.stock} onChange={handleChange} placeholder="0" style={inp('stock')} onFocus={() => setFocus('stock')} onBlur={() => setFocus(null)} />
                      <span style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2, display: 'block' }}>
                        Total batch quantity imported from supplier
                      </span>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Updated Price (₹)</label>
                      <input
                        name="updated_price_100"
                        type="number"
                        step="0.01"
                        value={form.updated_price_100 ?? ''}
                        onChange={(e) => {
                          const val = e.target.value
                          const p100val = Number.parseFloat(val || 0)
                          const bwParsed = parsePackageNumeric(form.package_quantity || 1)
                          const bwVal = Number.isFinite(bwParsed) && bwParsed > 0 ? bwParsed : 1
                          const pcVal = Number.parseFloat(form.price_covers || 0)
                          // Convert price_covers rate → bag price for storage
                          const bagPrice = (p100val > 0 && pcVal > 0 && bwVal > 0 && pcVal !== bwVal)
                            ? ((p100val / pcVal) * bwVal).toFixed(2)
                            : val
                          setForm(prev => ({
                            ...prev,
                            updated_price_100: val,
                            updated_price: bagPrice,
                            updated_price_date: todayStr
                          }))
                        }}
                        placeholder={updatedPricePlaceholder}
                        style={inp('updated_price_100')}
                        onFocus={() => setFocus('updated_price_100')}
                        onBlur={() => setFocus(null)}
                      />
                      {form.updated_price_100 && Number.parseFloat(form.updated_price_100) > 0 && pc > 0 && (
                        <span style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2, display: 'block' }}>
                          ₹{(Number.parseFloat(form.updated_price_100) / pc).toFixed(2)} / {uomShort} rate
                        </span>
                      )}
                      <span style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 1, display: 'block' }}>
                        Auto-applies today's date ({todayStr})
                      </span>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>
                        Add New Stock to Inventory ({uomName})
                      </label>
                      <input
                        name="add_stock_qty"
                        type="number"
                        step="0.01"
                        value={form.add_stock_qty || ''}
                        onChange={(e) => {
                          const val = e.target.value
                          setForm(prev => ({
                            ...prev,
                            add_stock_qty: val
                          }))
                        }}
                        placeholder="Quantity to add to stock"
                        style={inp('add_stock_qty')}
                        onFocus={() => setFocus('add_stock_qty')}
                        onBlur={() => setFocus(null)}
                      />
                      <span style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2, display: 'block' }}>
                        Adds directly to total stock
                      </span>
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: '#475569', marginBottom: 3 }}>Description / Notes</label>
                    <textarea name="description" value={form.description} onChange={handleChange} placeholder="Add product notes or batch details..." rows={2} style={{ ...inp('description'), height: 'auto', padding: '6px 8px', resize: 'vertical' }} onFocus={() => setFocus('description')} onBlur={() => setFocus(null)} />
                  </div>

                </div>
              )}

              {/* ── STEP 3: Summary & Confirmation (Quotes Style) ── */}
              {step === 3 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 4 }}>
                  <div style={{ padding: '2px 0' }}>
                    <h2 style={{ fontSize: '0.98rem', fontWeight: 700, color: '#111827', margin: 0 }}>Review Import Stock Summary</h2>
                    <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '2px 0 0' }}>Confirm supplier details, unit pricing, profit margins, and stock quantities before saving.</p>
                  </div>

                  <div className="ws-form-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#334155', fontWeight: 600, fontSize: '0.8125rem', marginBottom: 8 }}>
                        Supplier / Buyer Details
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div><strong style={{ color: '#1e293b' }}>Name:</strong> {form.buyer_name || 'Not provided'}</div>
                        <div><strong style={{ color: '#1e293b' }}>Phone:</strong> {form.buyer_phone || 'Not provided'}</div>
                        <div><strong style={{ color: '#1e293b' }}>Location:</strong> {[form.buyer_city, form.buyer_state].filter(Boolean).join(', ') || 'Not provided'}</div>
                      </div>
                    </div>

                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#334155', fontWeight: 600, fontSize: '0.8125rem', marginBottom: 8 }}>
                        Product Specifications
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div><strong style={{ color: '#1e293b' }}>Product Name:</strong> {form.name}</div>
                        <div><strong style={{ color: '#1e293b' }}>HSN/SAC:</strong> {form.hsn_code || 'N/A'}</div>
                        <div><strong style={{ color: '#1e293b' }}>Category:</strong> {form.category || 'General'}</div>
                        <div><strong style={{ color: '#1e293b' }}>Package Quantity:</strong> {bw} {uomShort}{isBulkUom ? ' per pack' : ''}</div>
                      </div>
                    </div>
                  </div>

                  <div style={{ marginTop: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#166534', fontWeight: 700, fontSize: '0.85rem' }}>
                        Pricing & Unit Rate Analysis
                      </div>
                    </div>

                    <div className="ws-form-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                      <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: 10, borderRadius: 6 }}>
                        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Buying Price (Supplier)</div>
                        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1e293b' }}>
                          {form.buying_price ? `₹${Number.parseFloat(form.buying_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2 }}>
                          ₹{Number.parseFloat(buyRatePerUnit || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {uomShort} cost
                        </div>
                      </div>

                      <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: 10, borderRadius: 6 }}>
                        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Selling Price (My Rate)</div>
                        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#10b981' }}>
                          ₹{sell100 > 0 ? sell100.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2 }}>
                          ₹{Number.parseFloat(sellRatePerUnit || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {uomShort} selling
                        </div>
                      </div>

                      <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: 10, borderRadius: 6 }}>
                        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Price for Package Quantity</div>
                        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#0f766e' }}>
                          ₹{Number.parseFloat(form.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2 }}>
                          ₹{Number.parseFloat(form.price || 0).toFixed(2)} / {bw} {uomShort}
                        </div>
                      </div>

                      <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: 10, borderRadius: 6 }}>
                        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Updated Market Price</div>
                        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#059669' }}>
                          {form.updated_price ? `₹${Number.parseFloat(form.updated_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: 2 }}>
                          {form.updated_price_date ? `as of ${form.updated_price_date}` : 'No revision'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontSize: '0.75rem', color: '#1e40af', fontWeight: 600 }}>
                        Total Inventory Stock
                      </div>
                      <div style={{ fontSize: '1rem', fontWeight: 700, color: '#1e3a8a', marginTop: 2 }}>
                        {form.add_stock_qty && Number.parseFloat(form.add_stock_qty) > 0 ? (
                          <span>
                            Total After Addition: <strong style={{ color: '#15803d' }}>{(Number.parseFloat(form.initial_stock ?? form.stock ?? 0) + Number.parseFloat(form.add_stock_qty || 0))} {uomName}</strong>
                          </span>
                        ) : (
                          <span>{form.stock} {uomName}</span>
                        )}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '0.75rem', color: '#2563eb' }}>
                      <div>Initial Batch Qty: <strong>{form.initial_stock ?? form.stock} {uomName}</strong></div>
                      {form.add_stock_qty && Number.parseFloat(form.add_stock_qty) > 0 && (
                        <div style={{ color: '#15803d', fontWeight: 600 }}>Adding to Stock: <strong>+{form.add_stock_qty} {uomName}</strong></div>
                      )}
                      <div>Package Quantity: <strong>{bw} {uomName}</strong></div>
                    </div>
                  </div>

                </div>
              )}

            </div>
          )}

        </main>
      </div>
      <HsnSearchModal
        isOpen={hsnSearchOpen}
        initialQuery={form.name || ''}
        onClose={() => setHsnSearchOpen(false)}
        onSelect={(code, description) => {
          setForm(prev => ({
            ...prev,
            hsn_code: code,
            name: (prev.name && prev.name.trim()) ? prev.name : (description || ''),
          }))
          setErrors(prev => ({ ...prev, hsn_code: '', name: '' }))
        }}
      />
    </div>
  )
}
