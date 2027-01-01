import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { PriceHistoryIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Filter, ArrowUpDown } from 'lucide-react'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import { hasModulePermission } from '../../utils/permissionUtils'
import { getPackageQuantity, getBulkUnitDetails, formatStockDisplay } from './productUnitHelpers'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import TablePagination from '../../components/ui/TablePagination'
import PriceHistoryLogTable from '../../components/ui/PriceHistoryLogTable'
import LogoLoader from '../../components/ui/LogoLoader'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

const formatINR = (val) => {
  if (val === null || val === undefined || val === '') return '—'
  const num = Number.parseFloat(val)
  if (Number.isNaN(num)) return '—'
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

const parseUtcDate = (raw) => {
  if (!raw) return null
  if (raw instanceof Date) return raw
  let s = String(raw).trim()
  if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z'
  }
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? new Date(raw) : d
}

const formatIndianDateTime = (raw) => {
  if (!raw) return 'N/A'
  try {
    const d = parseUtcDate(raw)
    if (!d || Number.isNaN(d.getTime())) return String(raw)
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    })
  } catch {
    return String(raw)
  }
}

const formatIndianDateOnly = (raw) => {
  if (!raw) return 'N/A'
  try {
    const d = parseUtcDate(raw)
    if (!d || Number.isNaN(d.getTime())) return String(raw)
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })
  } catch {
    return String(raw)
  }
}

// Helper: compute effective display price (per price_covers qty) from raw DB value
const getDisplayPrice = (rawP, bw, pc) => {
  const p = Number.parseFloat(rawP)
  if (!rawP || Number.isNaN(p) || p <= 0) return 0
  const bagW = Number.parseFloat(bw) || 1
  const priceC = Number.parseFloat(pc) || 0
  if (priceC > 0 && bagW > 0 && priceC !== bagW) {
    return (p / bagW) * priceC
  }
  return p
}

const getPriceSubtext = (pc, bw, uomShort) => {
  const p = Number.parseFloat(pc || 0)
  const b = Number.parseFloat(bw || 1)
  if (p > 0) return `${p} ${uomShort} price`
  if (b > 1) return `${b} ${uomShort} price`
  return `Per ${uomShort} price`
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

// Accepts already-computed display prices (per price_covers qty) so the trend matches what the user sees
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
  let endX = 80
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

  const gradId = `spark-grad-${rowId}`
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
        <circle cx={endX} cy={endY} r="3" fill={color} />
      </svg>
    </div>
  )
}

function ProductPriceHistoryDetail({ product, initialTab = 'price' }) {
  const [activeTab, setActiveTab] = useState(initialTab) // 'price' | 'stock'
  const [history, setHistory] = useState([])
  const [stockHistory, setStockHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [loadingStock, setLoadingStock] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [stockError, setStockError] = useState('')

  const bulkUnit = getBulkUnitDetails(product.unit, product.unit_name)
  const bagWeight = getPackageQuantity(product, 1)
  const pc = Number.parseFloat(product.price_covers || 0)
  const rawP = Number.parseFloat(product.price || 0)
  const rawUP = Number.parseFloat(product.updated_price || 0)

  const basePriceVal = getDisplayPrice(rawP, bagWeight, pc)
  const updatedPriceVal = rawUP > 0 ? getDisplayPrice(rawUP, bagWeight, pc) : basePriceVal

  const activeCoveragePrice = (product.updated_price && updatedPriceVal > 0) ? updatedPriceVal : basePriceVal
  let perUnitRate = activeCoveragePrice
  if (pc > 0) {
    perUnitRate = activeCoveragePrice / pc
  } else if (bagWeight > 0) {
    perUnitRate = activeCoveragePrice / bagWeight
  }

  const unitPrice = perUnitRate.toFixed(2)
  const latestLog = history.find(h => h.notes !== 'Initial Base Price') || history[0]
  const updatedDateStr = formatIndianDateOnly(latestLog?.created_at || latestLog?.effective_date || product.updated_at || product.updated_price_date)
  const catStyle = getCategoryTagStyle(product.category)

  const loadPriceHistory = useCallback((signal) => {
    setLoadingHistory(true)
    setHistoryError('')
    api.get(`/products/${product.id}/price-history`, signal ? { signal } : undefined)
      .then(res => {
        if (signal?.aborted) return
        const items = Array.isArray(res.data) ? [...res.data] : []
        items.sort((a, b) => new Date(b.created_at || b.effective_date || 0) - new Date(a.created_at || a.effective_date || 0))
        setHistory(items)
      })
      .catch((err) => {
        if (signal?.aborted || isRequestCanceled(err)) return
        setHistory([])
        setHistoryError(err.response?.data?.error || 'Failed to load price history.')
      })
      .finally(() => {
        if (!signal?.aborted) setLoadingHistory(false)
      })
  }, [product.id])

  const loadStockHistory = useCallback((signal) => {
    setLoadingStock(true)
    setStockError('')
    api.get(`/products/${product.id}/stock-history`, signal ? { signal } : undefined)
      .then(res => {
        if (signal?.aborted) return
        setStockHistory(Array.isArray(res.data) ? res.data : [])
      })
      .catch((err) => {
        if (signal?.aborted || isRequestCanceled(err)) return
        setStockHistory([])
        setStockError(err.response?.data?.error || 'Failed to load stock movement history.')
      })
      .finally(() => {
        if (!signal?.aborted) setLoadingStock(false)
      })
  }, [product.id])

  useEffect(() => {
    const controller = new AbortController()
    loadPriceHistory(controller.signal)
    loadStockHistory(controller.signal)
    return () => controller.abort()
  }, [loadPriceHistory, loadStockHistory])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Top Navigation & Product Title Header */}
      <div className="ws-unified-page-header" style={{ margin: '12px 0 0', padding: '8px 0 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingLeft: 0 }}>
          <div className="attio-avatar" style={{ background: getAvatarColor(product.name), width: 32, height: 32, borderRadius: 6, fontSize: '0.9rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
            {getSingleLetter(product.name)}
          </div>
          <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: '#0f172a', lineHeight: 1 }}>{product.name}</h2>
          <span style={{
            background: catStyle.bg,
            color: catStyle.text,
            border: `1px solid ${catStyle.border}`,
            padding: '3px 10px',
            borderRadius: '8px',
            fontSize: '0.75rem',
            fontWeight: 600
          }}>
            {product.category || 'General'}
          </span>
          <span style={{
            background: '#e0e7ff',
            color: '#3730a3',
            border: '1px solid #c7d2fe',
            padding: '3px 10px',
            borderRadius: '6px',
            fontSize: '0.75rem',
            fontWeight: 600,
            textTransform: 'lowercase'
          }}>
            {product.status || 'active'}
          </span>
        </div>

        <div className="ws-unified-header-actions" />
      </div>

      {/* Navigation Tabs (Symbols Removed) */}
      <div style={{ display: 'flex', gap: 10, borderBottom: '1px solid #e2e8f0', paddingBottom: 8 }}>
        <button
          type="button"
          aria-pressed={activeTab === 'price'}
          onClick={() => setActiveTab('price')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 16px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'price' ? '#2563eb' : '#f1f5f9',
            color: activeTab === 'price' ? '#ffffff' : '#475569',
            fontWeight: 600,
            fontSize: '0.875rem',
            cursor: 'pointer',
            transition: 'all 0.2s ease'
          }}
        >
          Price History ({history.length})
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'stock'}
          onClick={() => setActiveTab('stock')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 16px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'stock' ? '#2563eb' : '#f1f5f9',
            color: activeTab === 'stock' ? '#ffffff' : '#475569',
            fontWeight: 600,
            fontSize: '0.875rem',
            cursor: 'pointer',
            transition: 'all 0.2s ease'
          }}
        >
          Stock Movement & Deductions ({stockHistory.length})
        </button>
      </div>

      {(() => {
        const unitLabel = bulkUnit?.short || product.unit || ''
        let basePriceSubtext = 'Original master list price'
        if (pc > 0) {
          basePriceSubtext = `${pc} ${unitLabel} price`
        } else if (bagWeight > 1) {
          basePriceSubtext = `${bagWeight} ${unitLabel} pack price`
        }

        let updatedPriceSubtext = 'No price revision yet'
        if (product.updated_price) {
          let suffix = ''
          if (pc > 0) {
            suffix = ` (${pc} ${unitLabel})`
          } else if (bagWeight > 1) {
            suffix = ` (${bagWeight} ${unitLabel})`
          }
          updatedPriceSubtext = `Updated on ${updatedDateStr}${suffix}`
        }

        return activeTab === 'price' ? (
          <>
            {/* Top 3 Summary Cards (Symbols Removed) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '16px 18px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>Base Selling Price</span>
                </div>
                <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: '#0f172a' }}>{formatINR(basePriceVal)}</p>
                <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                  {basePriceSubtext}
                </span>
              </div>

              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '16px 18px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.8rem', color: '#166534', fontWeight: 600 }}>Active Updated Selling Price</span>
                </div>
                <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: '#15803d' }}>
                  {formatINR(updatedPriceVal)}
                </p>
                <span style={{ fontSize: '0.75rem', color: '#166534' }}>
                  {updatedPriceSubtext}
                </span>
              </div>

              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '16px 18px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.8rem', color: '#1e40af', fontWeight: 600 }}>Unit Rate Breakdown</span>
                </div>
                <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: '#2563eb' }}>
                  {formatINR(unitPrice)} <span style={{ fontSize: '0.9rem', fontWeight: 600, color: '#1e40af' }}>/ {bulkUnit ? bulkUnit.short : 'pcs'}</span>
                </p>
                <span style={{ fontSize: '0.75rem', color: '#1e40af' }}>
                  {bagWeight > 1 ? `${bulkUnit?.name || 'Pack'} (${bagWeight}${bulkUnit?.short || product.unit || 'kg'} pack)` : 'Individual Unit'}
                </span>
              </div>
            </div>

            {/* Full Page Table Card */}
            <div className="attio-table-card">
              <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>Historical Selling Price Log Table</h3>
                  <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748b' }}>Complete chronological record of all price updates and stock restock revisions.</p>
                </div>
                <span className="ws-unified-header-badge">{history.length} records</span>
              </div>

              <div className="attio-table-wrap">
                {loadingHistory && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading price history..." showLabel />
                )}
                {!loadingHistory && historyError && (
                  <div role="alert" style={{ padding: 40, textAlign: 'center', color: '#b91c1c' }}>
                    <p style={{ margin: '0 0 12px', fontSize: '0.86rem' }}>{historyError}</p>
                    <button type="button" className="attio-btn attio-btn-secondary" onClick={() => loadPriceHistory()}>
                      Retry
                    </button>
                  </div>
                )}
                {!loadingHistory && !historyError && history.length === 0 && (
                  <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                    No price history records logged for this product yet.
                  </div>
                )}
                {!loadingHistory && !historyError && history.length > 0 && (
                  <PriceHistoryLogTable history={history} product={product} />
                )}
              </div>
            </div>
          </>
        ) : (
          /* Stock Movement Tab */
          <div className="attio-table-card">
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>Stock Movement & Deduction History</h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748b' }}>Tracks how stock was deducted from Quotes, Billing, or added from Stock Imports.</p>
              </div>
              <span className="ws-unified-header-badge">{stockHistory.length} events</span>
            </div>

            <div className="attio-table-wrap">
              {loadingStock && (
                <LogoLoader className="ws-logo-loader-section" size={36} label="Loading stock movements..." showLabel />
              )}
              {!loadingStock && stockError && (
                <div role="alert" style={{ padding: 40, textAlign: 'center', color: '#b91c1c' }}>
                  <p style={{ margin: '0 0 12px', fontSize: '0.86rem' }}>{stockError}</p>
                  <button type="button" className="attio-btn attio-btn-secondary" onClick={() => loadStockHistory()}>
                    Retry
                  </button>
                </div>
              )}
              {!loadingStock && !stockError && stockHistory.length === 0 && (
                <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                  No stock movement logs recorded yet for this product. Stock deductions will automatically appear here when quotes are accepted or billing is created.
                </div>
              )}
              {!loadingStock && !stockError && stockHistory.length > 0 && (
                <table className="attio-table">
                  <thead>
                    <tr>
                      <th style={{ paddingLeft: 16, position: 'sticky', left: 0, zIndex: 3, background: '#fff', borderRight: '1px solid #e2e8f0', minWidth: 165 }}>Date &amp; time</th>
                      <th>Type</th>
                      <th>Qty change</th>
                      <th>Stock after</th>
                      <th>Source</th>
                      <th>Details / reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stockHistory.map((s, idx) => {
                      const isDeducted = s.change_type === 'deducted' || Number.parseFloat(s.qty_change) < 0
                      const qtyVal = Math.abs(Number.parseFloat(s.qty_change || 0))
                      const dateStr = formatIndianDateTime(s.created_at)

                      return (
                        <tr key={s.id || idx}>
                          <td style={{ paddingLeft: 16, position: 'sticky', left: 0, zIndex: 2, background: '#fff', borderRight: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                            <div style={{ color: '#334155', fontWeight: 600, fontSize: '0.8125rem' }}>
                              {dateStr}
                            </div>
                          </td>
                          <td>
                            <span style={{
                              padding: '3px 8px',
                              borderRadius: 6,
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              background: isDeducted ? '#fee2e2' : '#dcfce7',
                              color: isDeducted ? '#dc2626' : '#15803d',
                              border: `1px solid ${isDeducted ? '#fecaca' : '#bbf7d0'}`
                            }}>
                              {isDeducted ? 'Stock Deducted' : 'Stock Added'}
                            </span>
                          </td>
                          <td>
                            <span style={{ fontWeight: 700, color: isDeducted ? '#dc2626' : '#15803d' }}>
                              {(() => {
                                const sign = isDeducted ? '- ' : '+ '
                                const notes = s.notes || ''
                                let unitLabel = ''

                                if (notes) {
                                  const matchUnit = notes.match(/(?:Deducted|Added|Adjusted|Imported|Restored)\s+\d+(?:\.\d+)?\s+([a-z]+)/i)
                                  if (matchUnit?.[1]) {
                                    const u = matchUnit[1].trim()
                                    if (!['for', 'from', 'to', 'of', 'in'].includes(u.toLowerCase())) {
                                      unitLabel = u
                                    }
                                  }
                                }

                                const bw = getPackageQuantity(product, 1)
                                if (bw > 1 && product?.unit_name && /\(\d+(?:\.\d+)?\s*[a-z]+\)/i.test(notes)) {
                                  unitLabel = product.unit_name
                                } else if (!unitLabel) {
                                  unitLabel = product?.unit_name || product?.unit || ''
                                }

                                return `${sign}${qtyVal} ${unitLabel}`
                              })()}
                            </span>
                          </td>
                          <td>
                            <span style={{ fontWeight: 600, color: '#0f172a' }}>
                              {formatStockDisplay(s.stock_after ?? product.stock, getPackageQuantity(product, 1), product.unit, s.loose_kg_after !== undefined && s.loose_kg_after !== null ? s.loose_kg_after : 0, product.unit_name)}
                            </span>
                          </td>
                          <td>
                            <span style={{
                              background: '#f1f5f9',
                              color: '#334155',
                              padding: '2px 8px',
                              borderRadius: 4,
                              fontSize: '0.75rem',
                              fontWeight: 600
                            }}>
                              {s.source || 'Quote / Order'}
                            </span>
                          </td>
                          <td>
                            <span style={{ color: '#475467', fontSize: '0.8125rem' }}>
                              {(s.notes || 'Automated stock deduction on quotation acceptance').replace(/\.00\b/g, '')}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )
      })()}
    </div>
  )
}

export default function PriceHistory() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()
  const location = useLocation()

  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedPricing, setSelectedPricing] = useState(() => location.state?.product || null)
  const initialTab = location.state?.tab === 'stock' ? 'stock' : 'price'
  const selectedProductId = selectedPricing?.id

  // Revalidate router-state product snapshot so price/stock summaries stay current after reload
  useEffect(() => {
    if (!selectedProductId) return undefined
    const controller = new AbortController()
    api.get(`/products/${selectedProductId}`, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || !res.data) return
        const fresh = res.data?.data || res.data
        if (fresh?.id) {
          setSelectedPricing((prev) => (prev && String(prev.id) === String(fresh.id) ? { ...prev, ...fresh } : prev))
        }
      })
      .catch(() => {
        // Keep existing snapshot on transient reload error; detail tabs show their own errors/retry
      })
    return () => controller.abort()
  }, [selectedProductId])

  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('')

  const priceHistoryColumns = React.useMemo(() => [
    { key: 'name', label: 'Product Name', dragLabel: 'Product Name' },
    { key: 'hsn', label: 'HSN Code', dragLabel: 'HSN Code' },
    { key: 'category', label: 'Category', dragLabel: 'Category' },
    { key: 'selling_price', label: 'Selling Price', dragLabel: 'Selling Price' },
    { key: 'updated_price', label: 'Updated Price', dragLabel: 'Updated Price' },
    { key: 'price_trend', label: 'Price Trend', dragLabel: 'Price Trend' },
    { key: 'stock', label: 'Current Stock', dragLabel: 'Current Stock' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
  ], [])
  const { orderedColumns: orderedHistoryCols, getHeaderDragProps } = useColumnReorder('price-history', priceHistoryColumns)
  const [filterStatus, setFilterStatus] = useState('active')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const priceHistoryFilterFields = useMemo(() => {
    const getters = {
      name: (row) => row.name || '',
      hsn: (row) => row.official_hsn || row.hsn_code || '',
      category: (row) => row.category || 'General',
      selling_price: (row) => {
        if (row.price === null || row.price === undefined || row.price === '') return ''
        const pc = Number.parseFloat(row.price_covers || 0)
        const bw = getPackageQuantity(row, 1)
        const val = getDisplayPrice(row.price, bw, pc)
        return Number.isFinite(val) ? val.toFixed(2) : ''
      },
      updated_price: (row) => {
        if (row.updated_price === null || row.updated_price === undefined || row.updated_price === '') return ''
        const pc = Number.parseFloat(row.price_covers || 0)
        const bw = getPackageQuantity(row, 1)
        const val = getDisplayPrice(row.updated_price, bw, pc)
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
    }
    return deriveFilterFields(
      products,
      orderedHistoryCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [products, orderedHistoryCols])
  const isPriceHistoryFiltered = hasActiveFilterRules(filterRules, priceHistoryFilterFields)
  const displayedProducts = useMemo(
    () => applyFilterRules(products, filterRules, priceHistoryFilterFields),
    [products, filterRules, priceHistoryFilterFields],
  )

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

  const fetchProducts = async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
    setLoading(true)
    try {
      const res = await api.get(
        `/products?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}&status=${filterStatus}`,
        signal ? { signal } : {}
      )
      setProducts(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err)) return
      const errMsg = err.response?.data?.error || err.message || 'Unknown error'
      dispatch(addToast({ message: `Failed to load product history: ${errMsg}`, type: 'error' }))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (!selectedPricing) return undefined
    dispatch(setActiveNav('Products'))
    const controller = new AbortController()
    void fetchProducts(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, filterStatus, selectedPricing])

  if (!selectedPricing && hasModulePermission('products')) {
    return <Navigate to="/products" replace />
  }

  const getStockBadgeClass = (stock, looseKg = 0, bagWeight = 1) => {
    const s = Number.parseFloat(stock || 0)
    const l = Number.parseFloat(looseKg || 0)
    const bw = Number.parseFloat(bagWeight || 1)
    const totalBase = (bw > 1 ? s * bw : s) + l
    if (totalBase > 10) return 'attio-stock-high'
    if (totalBase > 0) return 'attio-stock-low'
    return 'attio-stock-out'
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={
            selectedPricing
              ? [
                { label: 'Products', icon: <PriceHistoryIcon size={15} />, onClick: () => navigate('/products') },
                { label: selectedPricing.name || 'Details' },
              ]
              : null
          }
        />
        <main className="ws-dash-body">
          <div className="attio-products-container">
            {selectedPricing ? (
              <ProductPriceHistoryDetail
                product={selectedPricing}
                initialTab={initialTab}
                onBack={() => navigate('/products')}
              />
            ) : (
              <>
                {/* Top Toolbar */}
                <div className="ws-unified-page-header">
                  <div className="ws-unified-header-left">
                    <span className="ws-unified-header-title">Product History</span>
                    <span className="ws-unified-header-badge">{total} products</span>
                  </div>
                  <div className="ws-unified-header-actions">
                    <ExpandableSearch
                      placeholder="Search products..."
                      value={search}
                      onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />

                    <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar || filterStatus !== 'active')}>
                      <div className="ws-vs-title">View settings</div>
                      <div className="ws-vs-row">
                        <span className="ws-vs-label">Sort</span>
                        <button
                          type="button"
                          className="ws-vs-action-btn"
                          onClick={() => {
                            setSort(prev => {
                              if (prev === 'name_asc') return 'name_desc'
                              if (prev === 'name_desc') return ''
                              return 'name_asc'
                            })
                            setPage(1)
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <ArrowUpDown size={13} /> Order
                          </span>
                          <span style={{ color: '#64748b', fontSize: '0.76rem' }}>
                            {{ name_asc: 'A-Z', name_desc: 'Z-A' }[sort] || 'Default'}
                          </span>
                        </button>
                      </div>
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

                    <button className="attio-btn attio-btn-primary" onClick={() => navigate('/import-stock')}>
                      Return to Import Stock
                    </button>
                  </div>
                </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                <FilterRuleBar
                  fields={priceHistoryFilterFields}
                  rules={filterRules}
                  onChange={setFilterRules}
                  onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                  searchPlaceholder="Search price history fields..."
                  valuePlaceholder="enter value..."
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475467', marginLeft: 'auto' }}>
                  <span>Status:</span>
                  <select
                    className="attio-select"
                    aria-label="Filter product status"
                    value={filterStatus}
                    onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
                    style={{ height: 28, fontSize: '0.78rem' }}
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="all">All</option>
                  </select>
                </div>
              </div>
            )}

            {/* Main Table Card */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading product history..." showLabel />
                )}
                {!loading && products.length === 0 && (
                  <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                    No product history records found.
                  </div>
                )}
                {!loading && products.length > 0 && isPriceHistoryFiltered && displayedProducts.length === 0 && (
                  <NoFilterMatches entity="product history records" onClear={() => setFilterRules([])} />
                )}
                {!loading && products.length > 0 && (!isPriceHistoryFiltered || displayedProducts.length > 0) && (
                  <table className="attio-table ws-price-history-table">
                    <thead>
                      <tr>
                        <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                          <input type="checkbox" className="attio-chk" readOnly />
                        </th>
                        {orderedHistoryCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {displayedProducts.map(row => {
                        const catStyle = getCategoryTagStyle(row.category)
                        const renderHistoryCell = (colKey) => {
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey}>
                                  <button
                                    type="button"
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', background: 'none', border: 'none', padding: 0, textAlign: 'left' }}
                                    onClick={() => setSelectedPricing(row)}
                                    title="Click to view detailed price & stock history"
                                  >
                                    <div className="attio-avatar" style={{ background: getAvatarColor(row.name) }}>
                                      {getSingleLetter(row.name)}
                                    </div>
                                    <span
                                      title={row.name}
                                      style={{
                                        fontWeight: 600,
                                        fontSize: '0.74rem',
                                        color: '#2563eb',
                                        transition: 'color 0.15s ease',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                      }}
                                      onMouseEnter={(e) => e.currentTarget.style.textDecoration = 'underline'}
                                      onMouseLeave={(e) => e.currentTarget.style.textDecoration = 'none'}
                                    >
                                      {row.name}
                                    </span>
                                  </button>
                                </td>
                              )
                            case 'hsn':
                              return (
                                <td key={colKey} style={{ color: '#334155', fontWeight: 500, fontSize: '0.82rem', fontFamily: 'var(--font-body, Inter, sans-serif)' }}>
                                  {row.official_hsn || row.hsn_code || '—'}
                                </td>
                              )
                            case 'category':
                              return (
                                <td key={colKey}>
                                  <span style={{
                                    background: catStyle.bg,
                                    color: catStyle.text,
                                    border: `1px solid ${catStyle.border}`,
                                    padding: '4px 12px',
                                    borderRadius: '8px',
                                    fontSize: '0.78rem',
                                    fontWeight: 600,
                                    display: 'inline-block'
                                  }}>
                                    {row.category || 'General'}
                                  </span>
                                </td>
                              )
                            case 'selling_price': {
                              const bulkUnit = getBulkUnitDetails(row.unit, row.unit_name)
                              const uomShort = row.unit || bulkUnit?.short || 'unit'
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = getPackageQuantity(row, 1)
                              const priceVal = getDisplayPrice(row.price, bw, pc)
                              const subtext = getPriceSubtext(pc, bw, uomShort)
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                      {formatINR(priceVal)}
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
                              const updatedPriceVal = getDisplayPrice(row.updated_price, bw, pc)
                              const subtext = getPriceSubtext(pc, bw, uomShort)
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#2563eb' }}>
                                      {formatINR(updatedPriceVal)}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {subtext}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'price_trend': {
                              const pc = Number.parseFloat(row.price_covers || 100)
                              const bw = getPackageQuantity(row, 1)
                              const baseDisplay = getDisplayPrice(row.price, bw, pc)
                              const updDisplay = row.updated_price ? getDisplayPrice(row.updated_price, bw, pc) : null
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
                            default:
                              return null
                          }
                        }

                        return (
                          <tr key={row.id}>
                            <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                              <input type="checkbox" className="attio-chk" readOnly />
                            </td>
                            {orderedHistoryCols.map(col => renderHistoryCell(col.key))}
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
      </div >
    </div >
  )
}
