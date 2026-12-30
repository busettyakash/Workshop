import React, { useState, useRef, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { X, Trash2, Eye, ArrowLeftRight } from 'lucide-react'
import { drawBarcode } from '../../utils/barcode'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
import api from '../../api/client'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ViewSettingsControls from '../../components/ui/ViewSettingsControls'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules, isRuleActive } from '../../components/ui/filterRuleUtils'
import { getPackageQuantity, isContainerUomName, getBulkUnitDetails, formatStockDisplay } from './productUnitHelpers'
import '../Dashboard/Dashboard.css'
import './Products.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import LogoLoader from '../../components/ui/LogoLoader'
import PricingPreviewModal from '../../components/ui/PricingPreviewModal'
import TablePagination from '../../components/ui/TablePagination'
import { hasModulePermission, getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'


const getStockBadgeClass = (stock, looseKg = 0, bagWeight = 1) => {
  const s = Number.parseFloat(stock || 0)
  const l = Number.parseFloat(looseKg || 0)
  const bw = Number.parseFloat(bagWeight || 1)
  const totalBase = (bw > 1 ? s * bw : s) + l
  if (totalBase > 10) return 'attio-stock-high'
  if (totalBase > 0) return 'attio-stock-low'
  return 'attio-stock-out'
}

const renderTrendBadge = (isUp, isDrop, absDiffFormatted, pct) => {
  if (isUp) {
    return (
      <span style={{
        fontSize: '0.72rem',
        fontWeight: 700,
        color: '#15803d',
        background: '#dcfce7',
        border: '1px solid #bbf7d0',
        padding: '2px 7px',
        borderRadius: 6,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        whiteSpace: 'nowrap'
      }}>
        Price Up +₹{absDiffFormatted} ({pct}%)
      </span>
    )
  }
  if (isDrop) {
    return (
      <span style={{
        fontSize: '0.72rem',
        fontWeight: 700,
        color: '#dc2626',
        background: '#fee2e2',
        border: '1px solid #fecaca',
        padding: '2px 7px',
        borderRadius: 6,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        whiteSpace: 'nowrap'
      }}>
        Price Drop -₹{absDiffFormatted} ({pct}%)
      </span>
    )
  }
  return (
    <span style={{
      fontSize: '0.72rem',
      fontWeight: 600,
      color: '#475467',
      background: '#f1f5f9',
      border: '1px solid #e2e8f0',
      padding: '2px 7px',
      borderRadius: 6,
      display: 'inline-flex',
      alignItems: 'center',
      gap: 3,
      whiteSpace: 'nowrap'
    }}>
      Stable (0.0%)
    </span>
  )
}

const renderPriceTrendGraph = (baseDisplayPrice, updatedDisplayPrice, rowId) => {
  const b = Number.parseFloat(baseDisplayPrice) || 0
  const u = updatedDisplayPrice != null && Number.parseFloat(updatedDisplayPrice) > 0 ? Number.parseFloat(updatedDisplayPrice) : null
  const diff = (u !== null && b > 0) ? (u - b) : 0
  const pct = b > 0 && u !== null ? ((diff / b) * 100).toFixed(1) : '0.0'
  const isUp = diff > 0
  const isDrop = diff < 0

  let color = '#6366f1'
  let pathD = 'M 4 15 Q 22 10, 42 15 T 80 15'
  let areaD = 'M 4 15 Q 22 10, 42 15 T 80 15 L 80 26 L 4 26 Z'
  let endY = 15

  if (isUp) {
    color = '#10b981'
    pathD = 'M 4 21 C 22 19, 32 13, 52 14 C 62 15, 70 7, 80 5'
    areaD = 'M 4 21 C 22 19, 32 13, 52 14 C 62 15, 70 7, 80 5 L 80 26 L 4 26 Z'
    endY = 5
  } else if (isDrop) {
    color = '#ef4444'
    pathD = 'M 4 5 C 22 7, 32 13, 52 12 C 62 11, 70 19, 80 21'
    areaD = 'M 4 5 C 22 7, 32 13, 52 12 C 62 11, 70 19, 80 21 L 80 26 L 4 26 Z'
    endY = 21
  }

  const gradId = `prod-spark-grad-${rowId}`
  const absDiffFormatted = Math.abs(diff).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ minWidth: 105 }}>
        {renderTrendBadge(isUp, isDrop, absDiffFormatted, pct)}
      </div>

      <svg aria-hidden="true" className="ws-ph-spark" width="84" height="26" viewBox="0 0 84 26" style={{ overflow: 'visible' }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={areaD} fill={`url(#${gradId})`} />
        <path d={pathD} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={80} cy={endY} r="3" fill={color} />
      </svg>
    </div>
  )
}

function ProductBarcode({ sku }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (canvasRef.current) {
      drawBarcode(canvasRef.current, sku)
    }
  }, [sku])

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: 76,
        height: 28,
        cursor: 'pointer',
        display: 'block',
        border: '1px solid var(--color-border)',
        borderRadius: 4,
        background: '#ffffff'
      }}
      title="Click to preview and download barcode"
    />
  )
}

function BarcodeModal({ sku, onClose }) {
  const canvasRef = useRef(null)
  const dispatch = useAppDispatch()

  useEffect(() => {
    if (canvasRef.current) {
      drawBarcode(canvasRef.current, sku)
    }
  }, [sku])

  const handleDownload = () => {
    if (!canvasRef.current) return
    const link = document.createElement('a')
    link.download = `barcode-${sku}.png`
    link.href = canvasRef.current.toDataURL('image/png')
    link.click()
    dispatch(addToast({ message: `Barcode for ${sku} downloaded successfully.`, type: 'success' }))
  }

  return (
    <div className="ws-modal-backdrop" onClick={onClose}>
      <div className="ws-modal-card" style={{ maxWidth: 360 }} onClick={(e) => e.stopPropagation()}>
        <div className="ws-modal-header">
          <h3 className="ws-modal-title">Product Barcode</h3>
          <button className="ws-modal-close-x" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ws-modal-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 24px' }}>
          <canvas
            ref={canvasRef}
            style={{
              maxWidth: '100%',
              height: 'auto',
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
            }}
          />
          <p style={{ marginTop: 12, fontSize: '0.8rem', color: 'var(--color-text-secondary)', fontWeight: 500, marginBottom: 0 }}>
            SKU: <code className="ws-td-mono" style={{ fontSize: '0.85rem' }}>{sku}</code>
          </p>
        </div>
        <div className="ws-modal-footer">
          <button className="ws-modal-btn" onClick={onClose}>Close</button>
          <button className="ws-modal-btn ws-modal-btn--primary" onClick={handleDownload}>Download PNG</button>
        </div>
      </div>
    </div>
  )
}

function PricingModal({ product, onClose }) {
  return <PricingPreviewModal product={product} onClose={onClose} titleLabel="Pricing & Price History" />
}

function ProductComparisonModal({ products, onClose, onRemoveProduct, onClearAll }) {
  if (!products || products.length === 0) return null

  const productData = products.map(p => {
    const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
    const uomShort = p.unit || bulkUnit?.short || 'unit'
    const pc = Number.parseFloat(p.price_covers || 0)
    const bw = getPackageQuantity(p, 1)
    const rawP = Number.parseFloat(p.price || 0)
    const rawUP = Number.parseFloat(p.updated_price || 0)

    let priceVal = rawP
    if (pc > 0 && bw > 0 && pc !== bw) {
      priceVal = (rawP / bw) * pc
    }

    let updatedPriceVal = rawUP
    if (rawUP > 0 && pc > 0 && bw > 0 && pc !== bw) {
      updatedPriceVal = (rawUP / bw) * pc
    }

    let priceSubtext = `1 ${uomShort}`
    if (pc > 0) {
      priceSubtext = `${pc} ${uomShort}`
    } else if (bw > 1) {
      priceSubtext = `${bw} ${uomShort}`
    }

    const effectiveUnitPrice = bw > 0 ? (rawP / bw) : rawP
    let effectiveUpdatedUnitPrice = null
    if (rawUP > 0) {
      effectiveUpdatedUnitPrice = bw > 0 ? (rawUP / bw) : rawUP
    }

    const stockQty = Number.parseFloat(p.stock || 0)
    const looseQty = Number.parseFloat(p.loose_kg || 0)
    const stockFactor = (isContainerUomName(p.unit_name) && bw > 1) ? bw : 1
    const totalBaseUnits = (stockQty * stockFactor) + looseQty
    const activeRate = effectiveUpdatedUnitPrice !== null ? effectiveUpdatedUnitPrice : effectiveUnitPrice
    const stockValuation = totalBaseUnits * activeRate

    return {
      ...p,
      bulkUnit,
      uomShort,
      bw,
      pc,
      priceVal,
      priceSubtext,
      effectiveUnitPrice,
      effectiveUpdatedUnitPrice,
      updatedPriceVal,
      totalBaseUnits,
      stockValuation
    }
  })

  const allSameUnit = productData.length > 1 && productData.every(p => p.uomShort === productData[0].uomShort)
  const minEffectiveRate = allSameUnit ? Math.min(...productData.map(p => (p.effectiveUpdatedUnitPrice || p.effectiveUnitPrice))) : null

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
                  Product Comparison
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                  Comparing {products.length} product{products.length > 1 ? 's' : ''} side-by-side
                </p>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {products.length > 0 && (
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
          {products.length < 2 ? (
            <div style={{ padding: '48px 24px', textAlign: 'center', color: '#64748b' }}>
              <div style={{ background: '#f1f5f9', width: 44, height: 44, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12, color: '#475467' }}>
                <ArrowLeftRight size={22} />
              </div>
              <h4 style={{ margin: '0 0 6px', fontSize: '0.95rem', color: '#1e293b' }}>Select at least 2 products</h4>
              <p style={{ margin: 0, fontSize: '0.82rem', maxWidth: 360, marginInline: 'auto' }}>
                You have removed products from comparison. Please select at least 2 products from the product table to compare them side-by-side.
              </p>
            </div>
          ) : (
            <table className="compare-matrix-table">
              <thead>
                <tr>
                  <th className="attr-col">Product Details</th>
                  {productData.map(p => {
                    const catStyle = getCategoryTagStyle(p.category)
                    return (
                      <th key={p.id} className="product-col" style={{ background: '#ffffff', position: 'relative' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div className="attio-avatar" style={{ background: getAvatarColor(p.name) }}>
                              {getSingleLetter(p.name)}
                            </div>
                            <div style={{ textAlign: 'left' }}>
                              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a', lineHeight: 1.2 }}>
                                {p.name}
                              </div>
                              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                HSN: {p.hsn_code || p.sku || '—'}
                              </span>
                            </div>
                          </div>
                          <button
                            onClick={() => onRemoveProduct(p.id)}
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
                          <span style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 5, padding: '2px 8px', fontSize: '0.7rem', fontWeight: 600, display: 'inline-block' }}>
                            {p.category || 'Unassigned'}
                          </span>
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {/* Row: Base Price */}
                <tr>
                  <td className="attr-cell">Base Price</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>
                        ₹{p.priceVal.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        per {p.priceSubtext}
                      </div>
                    </td>
                  ))}
                </tr>

                {/* Row: Updated Price */}
                <tr>
                  <td className="attr-cell">Updated Price</td>
                  {productData.map(p => {
                    if (!p.updated_price) {
                      return (
                        <td key={p.id} className="product-col" style={{ color: '#94a3b8' }}>
                          — (No update)
                        </td>
                      )
                    }
                    const diff = p.updatedPriceVal - p.priceVal
                    const isLower = diff < 0
                    return (
                      <td key={p.id} className="product-col">
                        <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#2563eb' }}>
                          ₹{p.updatedPriceVal.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: isLower ? '#16a34a' : '#dc2626', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                          {isLower ? `↓ Savings of ₹${Math.abs(diff).toFixed(2)}` : `↑ Higher by ₹${diff.toFixed(2)}`}
                        </div>
                      </td>
                    )
                  })}
                </tr>

                {/* Row: Effective Rate */}
                <tr>
                  <td className="attr-cell">Effective Rate</td>
                  {productData.map(p => {
                    const activeRate = p.effectiveUpdatedUnitPrice !== null ? p.effectiveUpdatedUnitPrice : p.effectiveUnitPrice
                    const isBest = minEffectiveRate !== null && activeRate === minEffectiveRate
                    return (
                      <td key={p.id} className="product-col">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: '0.9rem', color: isBest ? '#15803d' : '#334155' }}>
                            ₹{activeRate.toFixed(2)} / {p.uomShort}
                          </span>
                          {isBest && (
                            <span style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 4, padding: '1px 6px', fontSize: '0.68rem', fontWeight: 700 }}>
                              Best Value
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          Standard base unit rate
                        </div>
                      </td>
                    )
                  })}
                </tr>

                {/* Row: Stock Available */}
                <tr>
                  <td className="attr-cell">Stock on Hand</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <span className={`attio-stock-badge ${getStockBadgeClass(p.stock, p.loose_kg, p.package_quantity ?? p.bag_weight)}`}>
                        {formatStockDisplay(p.stock, p.package_quantity ?? p.bag_weight, p.unit, p.loose_kg, p.unit_name)}
                      </span>
                      <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 4 }}>
                        Total: {p.totalBaseUnits.toLocaleString('en-IN')} {p.uomShort}
                      </div>
                    </td>
                  ))}
                </tr>

                {/* Row: Estimated Stock Valuation */}
                <tr>
                  <td className="attr-cell">Stock Valuation</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <div style={{ fontWeight: 600, fontSize: '0.86rem', color: '#0f172a' }}>
                        ₹{p.stockValuation.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        Qty × Effective Rate
                      </div>
                    </td>
                  ))}
                </tr>

                {/* Row: Packaging & Unit */}
                <tr>
                  <td className="attr-cell">Packaging Specs</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <div style={{ fontSize: '0.82rem', color: '#1e293b', fontWeight: 500 }}>
                        {p.unit || 'Standard'} ({p.bw} {p.uomShort})
                      </div>
                      {p.pc > 0 && (
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          Price covers: {p.pc} {p.uomShort}
                        </div>
                      )}
                    </td>
                  ))}
                </tr>

                {/* Row: Status */}
                <tr>
                  <td className="attr-cell">Status</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <span className={`attio-status-badge ${p.status === 'active' ? 'attio-status-active' : 'attio-status-inactive'}`}>
                        {p.status || 'active'}
                      </span>
                    </td>
                  ))}
                </tr>

                {/* Row: Next Restock */}
                <tr>
                  <td className="attr-cell">Next Restock</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      <span style={{ fontSize: '0.82rem', color: p.next_restock_time ? '#0f172a' : '#94a3b8' }}>
                        {p.next_restock_time || '—'}
                      </span>
                    </td>
                  ))}
                </tr>

                {/* Row: Barcode / SKU */}
                <tr>
                  <td className="attr-cell">Barcode (SKU)</td>
                  {productData.map(p => (
                    <td key={p.id} className="product-col">
                      {p.sku ? (
                        <div style={{ display: 'inline-block' }}>
                          <ProductBarcode sku={p.sku} />
                          <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 4, fontFamily: 'monospace' }}>
                            {p.sku}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>—</span>
                      )}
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
            Tip: Click the <strong style={{ color: '#0f172a' }}>✕</strong> next to any product name to remove it from comparison.
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="ws-modal-btn ws-modal-btn--primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function Products() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()

  const { canRead, canDelete, hasModulePermission: checkModPerm } = usePermissions('products')
  const canAccessImportStock = checkModPerm ? checkModPerm('import_stock') : hasModulePermission('import_stock')
  const canViewPriceHistory = checkModPerm ? checkModPerm('products') : hasModulePermission('products')
  const openProductDetails = (row) => {
    if (canViewPriceHistory) {
      navigate('/price-history', { state: { product: row, tab: 'price' } })
    } else {
      setSelectedPricing(row)
    }
  }

  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedSku, setSelectedSku] = useState(null)
  const [selectedPricing, setSelectedPricing] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, name: '' })

  const [selectedProducts, setSelectedProducts] = useState([])
  const [showCompareModal, setShowCompareModal] = useState(false)

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'name_asc', 'name_desc'
  const [filterCategory, setFilterCategory] = useState('')
  const [filterStatus, setFilterStatus] = useState('active') // default active
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterDate, setFilterDate] = useState('')
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const fetchRequestRef = useRef(0)

  const totalPages = Math.ceil(total / limit) || 1
  const getPageNumbers = () => {
    const pages = []
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else {
      if (page <= 2) {
        pages.push(1, 2, 3, '...', totalPages)
      } else if (page >= totalPages - 1) {
        pages.push(1, '...', totalPages - 2, totalPages - 1, totalPages)
      } else {
        pages.push(1, '...', page - 1, page, page + 1, '...', totalPages)
      }
    }
    return pages
  }

  const hasActiveStatusRule = (rules) =>
    Array.isArray(rules) && rules.some((r) => r?.field === 'status' && isRuleActive(r))

  const handleFilterRulesChange = (next) => {
    const prevHasStatus = hasActiveStatusRule(filterRules)
    const nextHasStatus = hasActiveStatusRule(next)
    const catRule = Array.isArray(next)
      ? next.find(r => r?.field === 'category' && r.operator === 'is' && String(r.value ?? '').trim().length > 0)
      : null
    const nextCategory = catRule ? String(catRule.value).trim() : ''
    setFilterRules(next)
    if (prevHasStatus !== nextHasStatus) {
      setPage(1)
      setFilterStatus(nextHasStatus ? 'all' : 'active')
    }
    if (nextCategory !== filterCategory) {
      setPage(1)
      setFilterCategory(nextCategory)
    }
  }

  const fetchProducts = async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
    const requestId = fetchRequestRef.current + 1
    fetchRequestRef.current = requestId
    setLoading(true)
    try {
      const effectiveStatus = hasActiveStatusRule(filterRules) ? 'all' : filterStatus
      const dateParam = filterDate ? `&createdDate=${encodeURIComponent(filterDate)}` : ''
      const res = await api.get(
        `/products?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}&category=${filterCategory}&status=${effectiveStatus}${dateParam}`,
        signal ? { signal } : {}
      )
      if (requestId !== fetchRequestRef.current) return
      setProducts(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err) || requestId !== fetchRequestRef.current) return
      console.error(err)
      dispatch(addToast({ message: 'Failed to load products', type: 'error' }))
    } finally {
      if (requestId === fetchRequestRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return undefined
    }
    dispatch(setActiveNav('Products'))
    const controller = new AbortController()
    void fetchProducts(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, filterCategory, filterStatus, filterDate, canRead])

  const productColumns = React.useMemo(() => [
    { key: 'name', label: 'Product Name', dragLabel: 'Product Name' },
    { key: 'hsn', label: 'HSN Code', dragLabel: 'HSN Code' },
    { key: 'category', label: 'Category', dragLabel: 'Category' },
    { key: 'selling_price', label: 'Selling Price', dragLabel: 'Selling Price' },
    { key: 'updated_price', label: 'Updated Price', dragLabel: 'Updated Price' },
    { key: 'price_trend', label: 'Price Trend', dragLabel: 'Price Trend' },
    { key: 'stock', label: 'Stock', dragLabel: 'Stock' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
    { key: 'created_at', label: 'Created Date & Time', dragLabel: 'Created Date & Time' },
    { key: 'next_restock', label: 'Next Restock', dragLabel: 'Next Restock' },
    { key: 'barcode', label: 'Barcode', dragLabel: 'Barcode' },
  ], [])
  const { orderedColumns: orderedProductCols, getHeaderDragProps } = useColumnReorder('products', productColumns)
  const getCoveredPrice = (rawPrice, row) => {
    const pc = Number.parseFloat(row?.price_covers || 0)
    const bw = getPackageQuantity(row, 1)
    const raw = Number.parseFloat(rawPrice || 0)
    return (pc > 0 && bw > 0 && pc !== bw) ? (raw / bw) * pc : raw
  }

  const productFilterFields = useMemo(() => {
    const getters = {
      name: (row) => row.name || '',
      hsn: (row) => row.hsn_code || row.sku || '',
      category: (row) => row.category || 'Unassigned',
      selling_price: (row) => {
        const val = getCoveredPrice(row.price, row)
        return Number.isFinite(val) ? val.toFixed(2) : ''
      },
      updated_price: (row) => {
        if (!row.updated_price) return ''
        const val = getCoveredPrice(row.updated_price, row)
        return Number.isFinite(val) ? val.toFixed(2) : ''
      },
      price_trend: (row) => {
        const cur = Number.parseFloat(row.price || 0)
        const upd = Number.parseFloat(row.updated_price || 0)
        if (!upd || !cur) return 'Stable'
        if (upd > cur) return 'Price Up'
        if (upd < cur) return 'Price Drop'
        return 'Stable'
      },
      stock: (row) => formatStockDisplay(row.stock, getPackageQuantity(row, 1), row.unit, row.loose_kg, row.unit_name),
      status: (row) => row.status || '',
      created_by: (row) => row.created_by_name || 'Admin',
      created_at: (row) => {
        if (!row.created_at) return ''
        const d = new Date(row.created_at)
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      },
      next_restock: (row) => {
        const bwVal = getPackageQuantity(row, 1)
        const bwMultiplier = Math.max(bwVal, 1)
        const computedStock = (Number.parseFloat(row.stock || 0) * bwMultiplier) + Number.parseFloat(row.loose_kg || 0)
        return computedStock <= 0 ? (row.next_restock_time || 'TBD') : ''
      },
      barcode: (row) => row.sku || '',
    }
    return deriveFilterFields(
      products,
      orderedProductCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [products, orderedProductCols])
  const isProductFiltered = hasActiveFilterRules(filterRules, productFilterFields)
  const displayedProducts = useMemo(
    () => applyFilterRules(products, filterRules, productFilterFields),
    [products, filterRules, productFilterFields],
  )



  const handleConfirmDelete = async () => {
    const { id } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, name: '' })
    try {
      await api.delete(`/products/${id}`)
      setProducts(prev => prev.filter(p => p.id !== id))
      dispatch(addToast({ message: 'Product deleted successfully', type: 'success' }))
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete product', type: 'error' }))
    }
  }

  const handleUpdateRestock = async (product, value) => {
    const prevProducts = products
    setProducts(prev => prev.map(p => p.id === product.id ? { ...p, next_restock_time: value } : p))
    try {
      const payload = { ...product, next_restock_time: value }
      await api.put(`/products/${product.id}`, payload)
      dispatch(addToast({ message: 'Restock time updated', type: 'success' }))
    } catch (err) {
      console.error(err)
      setProducts(prevProducts)
      dispatch(addToast({ message: 'Failed to update restock time', type: 'error' }))
    }
  }

  const allSelectedOnPage = displayedProducts.length > 0 && displayedProducts.every(p => selectedProducts.some(sp => sp.id === p.id))

  const handleToggleSelectAll = () => {
    if (allSelectedOnPage) {
      const pageIds = new Set(displayedProducts.map(p => p.id))
      setSelectedProducts(prev => prev.filter(p => !pageIds.has(p.id)))
    } else {
      setSelectedProducts(prev => {
        const map = new Map(prev.map(p => [p.id, p]))
        displayedProducts.forEach(p => map.set(p.id, p))
        return Array.from(map.values())
      })
    }
  }

  const handleToggleSelectRow = (product) => {
    setSelectedProducts(prev => {
      const exists = prev.some(p => p.id === product.id)
      if (exists) return prev.filter(p => p.id !== product.id)
      return [...prev, product]
    })
  }

  const handleRemoveFromCompare = (productId) => {
    setSelectedProducts(prev => prev.filter(p => p.id !== productId))
  }

  const handleClearSelection = () => {
    setSelectedProducts([])
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          <div className="attio-products-container">
            {/* Top Toolbar */}
            <div className="ws-unified-page-header">
              <div className="ws-unified-header-left">
                <span className="ws-unified-header-title">Products</span>
                <span className="ws-unified-header-badge">{total} products</span>
              </div>
              <div className="ws-unified-header-actions">
                <ExpandableSearch
                  placeholder="Search products..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />

                <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar || filterCategory || filterStatus !== 'active' || filterDate)}>
                  <ViewSettingsControls
                    sortLabel={({ name_asc: 'A-Z', name_desc: 'Z-A' })[sort] || 'Default'}
                    onCycleSort={() => {
                      const nextSortMap = { name_asc: 'name_desc', name_desc: '' }
                      setSort(prev => nextSortMap[prev] ?? 'name_asc')
                      setPage(1)
                    }}
                    showFilterBar={showFilterBar}
                    onToggleFilters={() => setShowFilterBar(prev => !prev)}
                    dateLabel="Created date"
                    dateValue={filterDate}
                    onDateChange={(isoStr) => { setFilterDate(isoStr); setPage(1) }}
                  />
                </ViewSettingsButton>

                <ListLayoutToggle />

                {canAccessImportStock && (
                  <button className="attio-btn attio-btn-primary" onClick={() => navigate('/import-stock')}>
                    Return to Import Stock
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Filter Box */}
            {
              showFilterBar && (
                <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <FilterRuleBar
                    fields={productFilterFields}
                    rules={filterRules}
                    onChange={handleFilterRulesChange}
                    onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                    searchPlaceholder="Search product fields..."
                    valuePlaceholder="enter value..."
                  />
                </div>
              )
            }

            {/* CRM Table Card Box */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading products..." showLabel />
                )}
                {!loading && products.length === 0 && (
                  <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                    No products found.
                  </div>
                )}
                {!loading && products.length > 0 && isProductFiltered && displayedProducts.length === 0 && (
                  <NoFilterMatches entity="products" onClear={() => handleFilterRulesChange([])} />
                )}
                {!loading && products.length > 0 && (!isProductFiltered || displayedProducts.length > 0) && (
                  <table className="attio-table ws-mobile-cards ws-product-list">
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
                        {orderedProductCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedProducts.map(row => {
                        const restockOpts = ['TBD', 'In 30 mins', 'Tomorrow', 'Next week', 'Next month']
                        const restock = row.next_restock_time || 'TBD'
                        const isSelected = selectedProducts.some(sp => sp.id === row.id)

                        const renderProductCell = (colKey) => {
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey}>
                                  <button
                                    type="button"
                                    onClick={() => openProductDetails(row)}
                                    title={`View price history & stock movement for ${row.name}`}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 8,
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      cursor: 'pointer',
                                      width: '100%',
                                      textAlign: 'left',
                                      minWidth: 0,
                                    }}
                                  >
                                    <div className="attio-avatar" style={{ background: getAvatarColor(row.name) }}>
                                      {getSingleLetter(row.name)}
                                    </div>
                                    <span style={{ fontWeight: 500, fontSize: '0.875rem', color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {row.name}
                                    </span>
                                  </button>
                                </td>
                              )
                            case 'hsn':
                              return (
                                <td key={colKey} style={{ color: '#334155', fontWeight: 500, fontSize: '0.82rem', fontFamily: 'var(--font-body, Inter, sans-serif)' }}>
                                  {row.hsn_code || row.sku || '—'}
                                </td>
                              )
                            case 'category': {
                              const catStyle = getCategoryTagStyle(row.category)
                              return (
                                <td key={colKey}>
                                  <span className="attio-category-tag" style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 6, padding: '3px 10px', fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
                                    {row.category || 'Unassigned'}
                                  </span>
                                </td>
                              )
                            }
                            case 'selling_price': {
                              const bulkUnit = getBulkUnitDetails(row.unit, row.unit_name)
                              const uomShort = row.unit || bulkUnit?.short || 'unit'
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = getPackageQuantity(row, 1)
                              const priceVal = getCoveredPrice(row.price, row)
                              let subtext = `Per ${uomShort} price`
                              if (pc > 0) subtext = `${pc} ${uomShort} price`
                              else if (bw > 1) subtext = `${bw} ${uomShort} price`
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                      ₹{priceVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {subtext}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'updated_price': {
                              if (!row.updated_price) return <td key={colKey}><span style={{ color: '#9ca3af' }}>—</span></td>
                              const bulkUnit = getBulkUnitDetails(row.unit, row.unit_name)
                              const uomShort = row.unit || bulkUnit?.short || 'unit'
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = getPackageQuantity(row, 1)
                              const updatedPriceVal = getCoveredPrice(row.updated_price, row)
                              let subtext = `Per ${uomShort} price`
                              if (pc > 0) subtext = `${pc} ${uomShort} price`
                              else if (bw > 1) subtext = `${bw} ${uomShort} price`
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#2563eb' }}>
                                      ₹{updatedPriceVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {subtext}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'price_trend': {
                              const baseDisplay = getCoveredPrice(row.price, row)
                              const updDisplay = row.updated_price ? getCoveredPrice(row.updated_price, row) : null
                              return (
                                <td key={colKey}>
                                  {renderPriceTrendGraph(baseDisplay, updDisplay, row.id)}
                                </td>
                              )
                            }
                            case 'stock':
                              return (
                                <td key={colKey}>
                                  <span className={`attio-stock-badge ${getStockBadgeClass(row.stock, row.loose_kg, getPackageQuantity(row, 1))}`}>
                                    {formatStockDisplay(row.stock, getPackageQuantity(row, 1), row.unit, row.loose_kg, row.unit_name)}
                                  </span>
                                </td>
                              )
                            case 'status':
                              return (
                                <td key={colKey}>
                                  <span className={`attio-status-badge ${row.status === 'active' ? 'attio-status-active' : 'attio-status-inactive'}`}>
                                    {row.status}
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
                            case 'created_at': {
                              const dt = row.created_at ? new Date(row.created_at) : null
                              const formatted = dt && !Number.isNaN(dt.getTime())
                                ? dt.toLocaleString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                                : '—'
                              return (
                                <td
                                  key={colKey}
                                  style={{
                                    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
                                    fontSize: '13.5px',
                                    fontWeight: 500,
                                    lineHeight: '20px',
                                    letterSpacing: '-0.011em',
                                    color: '#1c1d21',
                                    whiteSpace: 'nowrap',
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {formatted}
                                </td>
                              )
                            }
                            case 'next_restock': {
                              const bwVal = getPackageQuantity(row, 1)
                              const bwMultiplier = Math.max(bwVal, 1)
                              const computedStock = (Number.parseFloat(row.stock || 0) * bwMultiplier) + Number.parseFloat(row.loose_kg || 0)
                              return (
                                <td key={colKey}>
                                  {computedStock <= 0 ? (
                                    <select
                                      value={restock}
                                      onChange={(e) => handleUpdateRestock(row, e.target.value)}
                                      className="attio-select"
                                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                                    >
                                      {restockOpts.map(opt => (
                                        <option key={opt} value={opt}>{opt}</option>
                                      ))}
                                    </select>
                                  ) : <span style={{ color: '#9ca3af' }}>—</span>}
                                </td>
                              )
                            }
                            case 'barcode':
                              return (
                                <td key={colKey}>
                                  {row.sku ? (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedSku(row.sku)}
                                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                                    >
                                      <ProductBarcode sku={row.sku} />
                                    </button>
                                  ) : <span style={{ color: '#9ca3af' }}>—</span>}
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
                                title="Select product"
                              />
                            </td>
                            {orderedProductCols.map(col => renderProductCell(col.key))}
                            <td>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                                <button
                                  onClick={() => openProductDetails(row)}
                                  style={{
                                    background: '#eff6ff',
                                    border: '1px solid #bfdbfe',
                                    color: '#2563eb',
                                    cursor: 'pointer',
                                    padding: '2px 8px',
                                    borderRadius: 4,
                                    fontSize: '0.72rem',
                                    fontWeight: 500,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    transition: 'all 0.15s'
                                  }}
                                  title="View stock movement & price history"
                                >
                                  <Eye size={12} /> View
                                </button>
                                {canDelete && (
                                  <button
                                    onClick={() => setConfirmDelete({ isOpen: true, id: row.id, name: row.name })}
                                    style={{
                                      background: 'none', border: 'none', color: '#9ca3af',
                                      cursor: 'pointer', padding: 4, borderRadius: 4,
                                      transition: 'color 0.15s'
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.color = '#ef4444'}
                                    onMouseLeave={(e) => e.currentTarget.style.color = '#9ca3af'}
                                    title="Delete Product"
                                  >
                                    <Trash2 size={14} />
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

              {/* Table Pagination */}
              <TablePagination
                page={page}
                setPage={setPage}
                total={total}
                limit={limit}
                getPageNumbers={getPageNumbers}
                totalPages={totalPages}
              />
            </div>
          </div >
        </main >
      </div >

      {selectedSku && (
        <BarcodeModal sku={selectedSku} onClose={() => setSelectedSku(null)} />
      )
      }

      {
        selectedPricing && (
          <PricingModal product={selectedPricing} onClose={() => setSelectedPricing(null)} />
        )
      }

      {
        showCompareModal && (
          <ProductComparisonModal
            products={selectedProducts}
            onClose={() => setShowCompareModal(false)}
            onRemoveProduct={handleRemoveFromCompare}
            onClearAll={handleClearSelection}
          />
        )
      }

      {/* Floating Action Pill when items are selected */}
      {
        selectedProducts.length > 0 && (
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
                {selectedProducts.length}
              </span>
              <span style={{ fontWeight: 500 }}>
                product{selectedProducts.length > 1 ? 's' : ''} selected
              </span>
            </div>

            <div style={{ width: 1, height: 18, background: '#334155' }} />

            {selectedProducts.length >= 2 ? (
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
                <ArrowLeftRight size={14} /> Compare Products
              </button>
            ) : (
              <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>
                Select 1 more product to compare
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
        )
      }

      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Product"
        message={`Are you sure you want to delete product "${confirmDelete.name}"?`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, name: '' })}
      />
    </div >
  )
}
