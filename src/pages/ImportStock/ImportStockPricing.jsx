import React, { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { ImportStockIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'
import PriceHistoryLogTable from '../../components/ui/PriceHistoryLogTable'
import { Edit3 } from 'lucide-react'
import LogoLoader from '../../components/ui/LogoLoader'
import ImportCalculatorButton from '../../components/ui/ImportCalculator'
import { getSingleLetter } from '../../utils/tableHelpers'
import api from '../../api/client'

function isContainerUomName(unitName) {
  const clean = String(unitName || '').trim().toLowerCase()
  return Boolean(clean)
}
function getBulkUnitDetails(unit, unitName = '') {
  const short = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (!short && !rawName) return null
  const name = rawName || short
  return { isBulk: Boolean(rawName && isContainerUomName(rawName)), short: short || name, name, pluralName: rawName || name, unitName: name }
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

const formatINR = (val) => {
  if (val === null || val === undefined || val === '') return '—'
  const num = Number.parseFloat(val)
  if (Number.isNaN(num)) return '—'
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

const formatIndianDateTime = (raw) => {
  if (!raw) return 'N/A'
  try {
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return String(raw)
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    })
  } catch {
    return String(raw)
  }
}

function computeBuyRatePerUnit(rawBP, pc, bagWeight) {
  if (rawBP <= 0) return '0.00'
  if (pc > 0) return (rawBP / pc).toFixed(2)
  if (bagWeight > 0) return (rawBP / bagWeight).toFixed(2)
  return '0.00'
}

function computeSellRatePerUnit(sellingPriceVal, pc, bagWeight) {
  if (pc > 0) return (sellingPriceVal / pc).toFixed(2)
  if (bagWeight > 0) return (sellingPriceVal / bagWeight).toFixed(2)
  return sellingPriceVal.toFixed(2)
}

function getBuyingPriceSubtext(rawBP, pc, buyRatePerUnit, uomShort) {
  if (rawBP <= 0) return 'Purchase price from supplier'
  if (pc > 0) return `₹${buyRatePerUnit} / ${uomShort} cost (${pc} ${uomShort} batch)`
  return `₹${buyRatePerUnit} / ${uomShort} cost`
}

export default function ImportStockPricing() {
  const { id } = useParams()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const [item, setItem] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingHistory, setLoadingHistory] = useState(true)

  useEffect(() => {
    dispatch(setActiveNav('Import Stock'))
    void fetchItem()
  }, [id, dispatch])

  const fetchItem = async () => {
    setLoading(true)
    try {
      const res = await api.get(`/import-stock/${id}`)
      const stockItem = res.data?.data
      if (stockItem) {
        setItem(stockItem)
        void fetchHistory(stockItem)
      } else {
        dispatch(addToast({ message: 'Stock product not found', type: 'error' }))
        navigate('/import-stock')
      }
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Error loading stock'
      dispatch(addToast({ message: `Failed to load stock details: ${msg}`, type: 'error' }))
      navigate('/import-stock')
    } finally {
      setLoading(false)
    }
  }

  const fetchHistory = async (stockItem) => {
    setLoadingHistory(true)
    const targetId = stockItem?.product_id || stockItem?.id
    try {
      const res = await api.get(`/products/${targetId}/price-history`)
      if (Array.isArray(res.data) && res.data.length > 0) {
        const sorted = [...res.data].sort((a, b) => new Date(b.created_at || b.effective_date || 0) - new Date(a.created_at || a.effective_date || 0))
        setHistory(sorted)
      } else {
        createDefaultHistory(stockItem)
      }
    } catch {
      createDefaultHistory(stockItem)
    } finally {
      setLoadingHistory(false)
    }
  }

  const createDefaultHistory = (stockItem) => {
    const defaultItems = []
    const updatedDate = stockItem?.updated_price_date || stockItem?.updated_at || new Date().toISOString()
    const createdDate = stockItem?.created_at || new Date().toISOString()

    if (stockItem?.updated_price) {
      defaultItems.push({
        id: 'h2',
        old_price: stockItem.price,
        new_price: stockItem.updated_price,
        effective_date: updatedDate,
        created_at: updatedDate,
        notes: 'Active Updated Price'
      })
    }
    if (stockItem?.price) {
      defaultItems.push({
        id: 'h1',
        old_price: null,
        new_price: stockItem.price,
        effective_date: createdDate,
        created_at: createdDate,
        notes: 'Initial Base Price'
      })
    }
    setHistory(defaultItems)
  }

  if (loading) {
    return (
      <div className="ws-dash-layout">
        <Sidebar />
        <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
          <Topbar
          breadcrumbs={[
            { label: 'Import Stock', icon: <ImportStockIcon size={15} />, to: '/import-stock' },
            { label: item?.name || 'Pricing View' },
          ]}
        />
          <main className="ws-dash-body">
            <LogoLoader className="ws-logo-loader-section" size={36} label="Loading pricing view..." showLabel />
          </main>
        </div>
      </div>
    )
  }

  if (!item) return null

  // Unit and weight calculations
  const bulkUnit = getBulkUnitDetails(item.unit, item.unit_name)
  const uomShort = item.unit || bulkUnit?.short || 'unit'
  const bagWeight = Number.parseFloat(item.package_quantity ?? 1)
  const pc = Number.parseFloat(item.price_covers || 0)

  // A "sub-pack" is any pack that differs from the base unit (0.5 liter, 50 kg...).
  // If the pack name is the same as the unit (e.g. "Liter"), call it "Pack" so the
  // card never says "Per Liter Price" for a 0.5 liter pack.
  const isSubPack = bagWeight > 0 && bagWeight !== 1
  const rawPackName = bulkUnit?.name || ''
  const packName = rawPackName && rawPackName.toLowerCase() !== String(uomShort).toLowerCase()
    ? rawPackName
    : 'Pack'

  // Prices
  const rawBP = Number.parseFloat(item.buying_price || 0)
  const rawP = Number.parseFloat(item.price || 0)
  const rawUP = Number.parseFloat(item.updated_price || 0)

  // Selling rate (per price_covers, e.g. 100 kg)
  let sellingPriceVal = rawP
  if (pc > 0 && bagWeight > 0 && pc !== bagWeight) {
    sellingPriceVal = (rawP / bagWeight) * pc
  }

  // Updated rate (per price_covers, e.g. 100 kg)
  let updatedPriceVal = rawUP
  if (pc > 0 && bagWeight > 0 && pc !== bagWeight && rawUP > 0) {
    updatedPriceVal = (rawUP / bagWeight) * pc
  }

  // Rates per 1 unit (e.g. per 1 kg)
  const buyRatePerUnit = computeBuyRatePerUnit(rawBP, pc, bagWeight)
  const sellRatePerUnit = computeSellRatePerUnit(sellingPriceVal, pc, bagWeight)
  const activeRatePerUnit = rawUP > 0 ? computeSellRatePerUnit(updatedPriceVal, pc, bagWeight) : sellRatePerUnit
  const activePackPrice = rawUP > 0 ? rawUP : rawP
  const stockDisplay = formatStockDisplay(item.stock, bagWeight, item.unit, item.loose_kg, item.unit_name)

  // Package quantity card: "package quantity x unit rate = pack price"
  const packQtyLabel = `${bagWeight} ${uomShort}`
  const packCalcText = `${bagWeight} ${uomShort} × ₹${activeRatePerUnit} = ${formatINR(activePackPrice)}`

  const renderHistoryTable = () => {
    if (loadingHistory) {
      return (
        <LogoLoader className="ws-logo-loader-section" size={36} label="Loading price history..." showLabel />
      )
    }
    if (history.length === 0) {
      return (
        <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
          No historical price records found.
        </div>
      )
    }
    return (
      <PriceHistoryLogTable
        history={history}
        product={item}
        flushEdges
      />
    )
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Import Stock', icon: <ImportStockIcon size={15} />, to: '/import-stock' },
            { label: item?.name || 'Pricing View' },
          ]}
        />
        <main className="ws-dash-body">

          <WorkflowJourneyHeader
            compact
            eyebrow="IMPORT STOCK · PRICING VIEW"
            title={item.name}
            status={item.status ? (item.status.charAt(0).toUpperCase() + item.status.slice(1)) : 'Pending'}
            chips={[
              { badge: getSingleLetter(item.name), label: item.category || 'General' },
              { label: `HSN: ${item.hsn_code || item.sku || '—'}` },
              { label: stockDisplay },
              { label: `Active: ₹${activeRatePerUnit}/${uomShort}` }
            ]}
            journeyLabel={`Pricing journey · ${history.length} price revision${history.length === 1 ? '' : 's'}`}
            rightDateLabel={`Updated ${formatIndianDateTime(item.updated_at || item.created_at)}`}
            milestones={[
              { id: 'base', label: 'Base Cost Set', done: rawBP > 0 || rawP > 0, current: !(rawBP > 0 || rawP > 0) },
              { id: 'selling', label: 'Selling Rate Set', done: rawP > 0, current: false },
              { id: 'market', label: 'Market Rate Updated', done: rawUP > 0, current: rawUP <= 0 },
              { id: 'synced', label: 'Synced to Inventory', done: item.status === 'active' || item.status === 'added', current: false }
            ]}
            extraActions={<ImportCalculatorButton variant="journey" />}
            primaryAction={{
              label: 'Edit Product',
              icon: <Edit3 size={13} aria-hidden="true" />,
              onClick: () => navigate(`/import-stock/edit/${item.id}`)
            }}
          />

          {/* 4 Pricing KPI Overview Cards */}
          <div className="ws-form-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14, marginBottom: 18 }}>

            {/* 1. Buying Price Card */}
            <div style={{
              background: '#fffdf5',
              border: '1px solid #fef08a',
              borderRadius: 10,
              padding: '16px 18px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
            }}>
              <div style={{ marginBottom: 6 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#854d0e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Buying Price (Cost)
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: '#713f12' }}>
                {rawBP > 0 ? formatINR(rawBP) : '—'}
              </p>
              <span style={{ display: 'block', fontSize: '0.75rem', color: '#a16207', marginTop: 4, fontWeight: 500 }}>
                {getBuyingPriceSubtext(rawBP, pc, buyRatePerUnit, uomShort)}
              </span>
            </div>

            {/* 2. Selling Price Card */}
            <div style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              padding: '16px 18px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
            }}>
              <div style={{ marginBottom: 6 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Selling Price
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: '#0f172a' }}>
                {sellingPriceVal > 0 ? formatINR(sellingPriceVal) : '—'}
              </p>
              <span style={{ display: 'block', fontSize: '0.75rem', color: '#64748b', marginTop: 4, fontWeight: 500 }}>
                {pc > 0 ? `${pc} ${uomShort} rate (₹${sellRatePerUnit} / ${uomShort})` : `Per ${uomShort} market price`}
              </span>
            </div>

            {/* 3. Per Pack / Bag Price Card */}
            <div style={{
              background: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderRadius: 10,
              padding: '16px 18px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
            }}>
              <div style={{ marginBottom: 6 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Package Quantity
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: '#15803d' }}>
                {bagWeight > 0 ? packQtyLabel : '—'}
              </p>
              <span style={{ display: 'block', fontSize: '0.75rem', color: '#15803d', marginTop: 4, fontWeight: 500 }}>
                {activePackPrice > 0 ? packCalcText : 'No selling price set'}
              </span>
            </div>

            {/* 4. Updated Price Card */}
            <div style={{
              background: rawUP > 0 ? '#f0fdfa' : '#f8fafc',
              border: `1px solid ${rawUP > 0 ? '#99f6e4' : '#e2e8f0'}`,
              borderRadius: 10,
              padding: '16px 18px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
            }}>
              <div style={{ marginBottom: 6 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: rawUP > 0 ? '#0f766e' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Active Updated Price
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: rawUP > 0 ? '#0f766e' : '#94a3b8' }}>
                {rawUP > 0 ? formatINR(updatedPriceVal) : '—'}
              </p>
              <span style={{ display: 'block', fontSize: '0.75rem', color: rawUP > 0 ? '#115e59' : '#94a3b8', marginTop: 4, fontWeight: 500 }}>
                {rawUP > 0 ? `Effective rate: ₹${activeRatePerUnit} / ${uomShort}` : 'No price revision'}
              </span>
            </div>

          </div>

          {/* Package Breakdown & Margin Banner */}
          <div className="ws-form-grid-2" style={{
            display: 'grid',
            gridTemplateColumns: rawBP > 0 ? '1.5fr 1fr' : '1fr',
            gap: 14,
            marginBottom: 20
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: 8,
              padding: '12px 18px'
            }}>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#1e40af', fontWeight: 600, display: 'block' }}>
                  Package Breakdown & Specifications
                </span>
                <span style={{ fontSize: '0.85rem', color: '#1e293b', fontWeight: 600 }}>
                  {isSubPack ? packName : (bulkUnit?.name || 'Standard Unit')}: <strong>{bagWeight} {uomShort}</strong> per pack • Current Stock: <strong style={{ color: '#16a34a' }}>{stockDisplay}</strong>
                </span>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '0.7rem', color: '#64748b', display: 'block' }}>Base Unit Rate</span>
                <span style={{ fontSize: '1rem', fontWeight: 700, color: '#2563eb' }}>
                  ₹{sellRatePerUnit} / {uomShort}
                </span>
              </div>
            </div>

            {rawBP > 0 && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: '#fdf4ff',
                border: '1px solid #f0abfc',
                borderRadius: 8,
                padding: '12px 18px'
              }}>
                <div>
                  <span style={{ fontSize: '0.75rem', color: '#86198f', fontWeight: 600, display: 'block' }}>
                    Profit Margin per {pc > 0 ? `${pc} ${uomShort}` : 'Pack'}
                  </span>
                  <span style={{ fontSize: '0.85rem', color: '#701a75', fontWeight: 700 }}>
                    {sellingPriceVal > rawBP ? `+${formatINR(sellingPriceVal - rawBP)} gross margin` : `${formatINR(sellingPriceVal - rawBP)} margin`}
                  </span>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span style={{ fontSize: '0.7rem', color: '#86198f', display: 'block' }}>Markup %</span>
                  <span style={{ fontSize: '1rem', fontWeight: 800, color: '#a21caf' }}>
                    {rawBP > 0 ? `${(((sellingPriceVal - rawBP) / rawBP) * 100).toFixed(1)}%` : '0%'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Price History Log Table */}
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: '#0f172a' }}>
                  Price History Log
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                  Complete chronological timeline of price changes and market revisions for {item.name}.
                </p>
              </div>
              <span className="ws-unified-header-badge">
                {history.length} record{history.length === 1 ? '' : 's'}
              </span>
            </div>

            <div style={{ width: '100%', overflowX: 'auto' }}>
              {renderHistoryTable()}
            </div>
          </div>

        </main>
      </div>
    </div>
  )
}