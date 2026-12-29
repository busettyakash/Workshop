import React, { useState, useMemo, useRef, useEffect } from 'react'
import {
  BalanceWalletIcon,
  FilledCheckIcon,
  FilledChartIcon,
  FilledTargetIcon,
} from '../../components/icons/SidebarIcons'
import {
  SlidersHorizontal,
  Download,
  ChevronRight,
  AlertTriangle,
  ReceiptText,
  Package,
  FileText,
  Search,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import './Reports.css'
import ReportPageLoader from '../../components/ui/ReportPageLoader'
import TablePagination from '../../components/ui/TablePagination'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'

const MODE_TABS = [
  { key: 'billing', title: 'Billing & Sales', sub: 'Revenue & GST', icon: ReceiptText, route: '/billing', routeLabel: 'Open billing' },
  { key: 'inventory', title: 'Inventory', sub: 'Stock & Reorder', icon: Package, route: '/products', routeLabel: 'Open products' },
  { key: 'quotes', title: 'Quotes', sub: 'Pipeline & Orders', icon: FileText, route: '/quotes', routeLabel: 'Open quotes' }
]

const DAY_OPTIONS = ['Last 7 days', 'Last 30 days', 'Last 3 months', 'Last 6 months', 'This year', 'Custom date']

const SPREAD_COLORS = {
  amber: '#f5b82e',
  green: '#89dd8d',
  red: '#fb5656'
}

function formatCompactINR(val) {
  const num = Number(val) || 0
  if (Math.abs(num) >= 10000000) return `₹${(num / 10000000).toFixed(2)}Cr`
  if (Math.abs(num) >= 100000) return `₹${(num / 100000).toFixed(1)}L`
  if (Math.abs(num) >= 1000) return `₹${(num / 1000).toFixed(1)}K`
  return `₹${Math.round(num).toLocaleString('en-IN')}`
}

function formatAxisINR(val) {
  const num = Number(val) || 0
  if (num <= 0) return '₹0'
  if (num >= 100000) return `₹${Number((num / 100000).toFixed(1))}L`
  if (num >= 1000) return `₹${Math.round(num / 1000)}K`
  return `₹${Math.round(num)}`
}

function formatExactINR(val) {
  return `₹${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function buildLinearTicks(maxVal, steps = 5) {
  const safeMax = Math.max(maxVal, 10)
  const rawStep = safeMax / steps
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  const norm = rawStep / magnitude
  let niceNorm = 10
  if (norm <= 1) niceNorm = 1
  else if (norm <= 2) niceNorm = 2
  else if (norm <= 5) niceNorm = 5
  const step = Math.max(1, niceNorm * magnitude)
  const ticks = []
  for (let i = 0; i <= steps; i++) ticks.push(Math.round(i * step))
  return ticks
}

function getAccountFontWeight(tab) {
  if (tab === 'quotes') return 600
  if (tab === 'inventory') return 400
  return 500
}

function getStatusSortRank(status) {
  const s = String(status || '').trim().toLowerCase()
  if (s === 'in stock' || s === 'paid' || s === 'accepted' || s === 'active') return 0
  if (s === 'low stock' || s === 'pending' || s === 'draft' || s === 'sent') return 1
  if (s === 'out of stock' || s === 'overdue' || s === 'unpaid' || s === 'declined') return 2
  return 3
}

function getStatusPillTone(status) {
  const s = String(status || '').toLowerCase()
  if (s === 'unpaid' || s === 'overdue' || s === 'out of stock' || s === 'declined') return 'red'
  if (s === 'pending' || s === 'low stock') return 'amber'
  return 'green'
}

export default function ReportsDashboardView({
  activeTab,
  onTabChange,
  dayFilter,
  onDayFilterChange,
  customStart,
  customEnd,
  onCustomStartChange,
  onCustomEndChange,
  overview,
  loading = false,
  error = '',
  onNavigateRoute,
  showFilterMenu,
  setShowFilterMenu,
  isLandingPreview = false
}) {
  const [hoveredBucket, setHoveredBucket] = useState(null)
  const [statusTab, setStatusTab] = useState('All')
  const [secondaryFilter, setSecondaryFilter] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusSort, setStatusSort] = useState(null) // null | 'asc' | 'desc'
  const [pageSize, setPageSize] = useState(isLandingPreview ? 4 : 10)
  const [page, setPage] = useState(1)
  const filterWrapRef = useRef(null)

  useEffect(() => {
    if (!showFilterMenu || isLandingPreview) return undefined
    const handleOutside = (e) => {
      if (filterWrapRef.current && !filterWrapRef.current.contains(e.target)) {
        setShowFilterMenu(false)
      }
    }
    const handleEsc = (e) => {
      if (e.key === 'Escape') setShowFilterMenu(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [showFilterMenu, isLandingPreview, setShowFilterMenu])

  const handleSwitchTab = (key) => {
    setStatusTab('All')
    setSecondaryFilter('All')
    setSearchQuery('')
    setStatusSort(null)
    setPage(1)
    setHoveredBucket(null)
    onTabChange(key)
  }

  const summary = overview?.summary
  const monthlyChart = overview?.monthlyChart
  const spreadChart = overview?.spreadChart
  const tableData = overview?.table

  const secondaryOptions = useMemo(() => {
    const rows = tableData?.rows || []
    return ['All', ...Array.from(new Set(rows.map(r => r.secondary).filter(Boolean))).sort((a, b) => a.localeCompare(b))]
  }, [tableData])

  const filteredRows = useMemo(() => {
    const rows = tableData?.rows || []
    const q = searchQuery.trim().toLowerCase()
    const filtered = rows.filter(r => {
      if (statusTab !== 'All' && r.status !== statusTab) return false
      if (secondaryFilter !== 'All' && r.secondary !== secondaryFilter) return false
      if (q) {
        const hay = `${r.ref || ''} ${r.secondary || ''} ${r.account || ''} ${r.status || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    if (!statusSort) return filtered
    const dir = statusSort === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      const rankDiff = getStatusSortRank(a.status) - getStatusSortRank(b.status)
      if (rankDiff !== 0) return rankDiff * dir
      return String(a.status || '').localeCompare(String(b.status || '')) * dir
    })
  }, [tableData, statusTab, secondaryFilter, searchQuery, statusSort])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginatedRows = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize
    return filteredRows.slice(startIdx, startIdx + pageSize)
  }, [filteredRows, safePage, pageSize])

  const monthlyTicks = useMemo(() => {
    const items = monthlyChart?.data || []
    const maxVal = Math.max(
      ...items.map(d => Math.max(d.barA || 0, (d.barB || 0) + (d.barC || 0))),
      1000
    )
    return buildLinearTicks(maxVal, 5)
  }, [monthlyChart])

  const spreadTicks = useMemo(() => {
    const items = spreadChart?.data || []
    const maxVal = Math.max(...items.map(d => d.count || 0), 5)
    return buildLinearTicks(maxVal, 5)
  }, [spreadChart])

  const currentTabMeta = MODE_TABS.find(t => t.key === activeTab) || MODE_TABS[0]
  const hideUnpaidColumn = activeTab === 'billing' && statusTab === 'Paid'
  const visibleColumns = useMemo(() => {
    const cols = tableData?.columns || []
    return hideUnpaidColumn ? cols.filter(c => c !== 'Unpaid') : cols
  }, [tableData, hideUnpaidColumn])

  const hasQtyColumn = useMemo(
    () => (tableData?.rows || []).some(r => r.qtyLabel !== undefined),
    [tableData]
  )

  const reportColumnDefs = useMemo(() => {
    const slotKeys = [
      'ref',
      'secondary',
      'account',
      'primaryValue',
      ...(!hideUnpaidColumn ? ['secondaryValue'] : []),
      'status',
      ...(hasQtyColumn ? ['qtyLabel'] : []),
      ...(activeTab === 'inventory' ? ['billQtyDisplay', 'quoteQtyDisplay'] : ['extraMetric']),
      'dateLabel',
    ]
    return visibleColumns.map((col, idx) => ({
      key: slotKeys[idx] || `col_${idx}`,
      label: col,
      dragLabel: col,
    }))
  }, [visibleColumns, hideUnpaidColumn, hasQtyColumn, activeTab])

  const { orderedColumns: orderedReportCols, getHeaderDragProps } = useColumnReorder(
    `reports-${activeTab}`,
    reportColumnDefs
  )

  const getReportCsvCellValue = (r, key) => {
    switch (key) {
      case 'ref': return r.ref
      case 'secondary': return r.secondary
      case 'account': return r.account
      case 'primaryValue': return r.primaryValue
      case 'secondaryValue': return r.secondaryValue
      case 'status': return r.status
      case 'qtyLabel': return r.qtyLabel
      case 'extraMetric': return activeTab === 'inventory' ? (r.looseLabel || `${r.extraMetric} kg`) : r.extraMetric
      case 'billQtyDisplay': return r.billQtyDisplay
      case 'quoteQtyDisplay': return r.quoteQtyDisplay
      case 'dateLabel': return r.dateLabel
      default: return ''
    }
  }

  const handleExportCsv = () => {
    if (!tableData || filteredRows.length === 0) return
    const headers = orderedReportCols.map(c => c.label)
    const escapeCell = (val) => `"${String(val ?? '').replaceAll('"', '""')}"`
    const csvLines = [
      headers.map(escapeCell).join(','),
      ...filteredRows.map(r =>
        orderedReportCols.map(c => getReportCsvCellValue(r, c.key)).map(escapeCell).join(',')
      )
    ]
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `workshop-${activeTab}-report.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const periodRangeText = overview?.periodLabels?.start && overview?.periodLabels?.end
    ? `${overview.periodLabels.start} – ${overview.periodLabels.end}`
    : dayFilter

  const monthlyTop = monthlyTicks[monthlyTicks.length - 1] || 1
  const spreadTop = spreadTicks[spreadTicks.length - 1] || 1

  return (
    <div className="ws-reports-wrap">
      {loading && <div className="ws-route-progress-bar" aria-hidden="true" />}
      {/* ── Page Header + Top-Right Switcher Pills ── */}
      <div className="ws-rep-header">
        <div>
          <h2 className="ws-rep-title">Reports Dashboard</h2>
          <p className="ws-rep-subtitle">
            Billing against collections, inventory health, and pipeline performance across your workspace
          </p>
        </div>

        <div className="ws-rep-tabs-row" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
          {MODE_TABS.map(tab => {
            const Icon = tab.icon
            const isActive = activeTab === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                className={`ws-rep-mode-tab ${isActive ? 'active' : ''}`}
                onClick={() => handleSwitchTab(tab.key)}
              >
                <span className="ws-rep-mode-icon">
                  <Icon size={14} aria-hidden="true" />
                </span>
                <span className="ws-rep-mode-text">
                  <span className="ws-rep-mode-title">{tab.title}</span>
                  <span className="ws-rep-mode-sub">{tab.sub}</span>
                </span>
              </button>
            )
          })}

          {!isLandingPreview && (
            <div ref={filterWrapRef} className="ws-rep-filter-wrap">
              <button
                type="button"
                className={`ws-rep-mode-tab ${showFilterMenu ? 'active' : ''}`}
                title="Filter period"
                aria-label="Filter report period"
                onClick={() => setShowFilterMenu(v => !v)}
              >
                <span className="ws-rep-mode-icon">
                  <SlidersHorizontal size={14} aria-hidden="true" />
                </span>
                <span className="ws-rep-mode-text">
                  <span className="ws-rep-mode-title">{dayFilter}</span>
                  <span className="ws-rep-mode-sub">Period range</span>
                </span>
              </button>

              {showFilterMenu && (
                <div className="ws-rep-filter-popover">
                  {DAY_OPTIONS.map(opt => (
                    <button
                      key={opt}
                      type="button"
                      className={`ws-rep-filter-opt ${dayFilter === opt ? 'active' : ''}`}
                      onClick={() => {
                        setPage(1)
                        onDayFilterChange(opt)
                        if (opt !== 'Custom date') setShowFilterMenu(false)
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                  {dayFilter === 'Custom date' && (
                    <div style={{ padding: '8px 6px 4px', borderTop: '1px solid #f1f5f9', marginTop: 4, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <input
                        type="date"
                        value={customStart}
                        onChange={e => onCustomStartChange(e.target.value)}
                        className="ws-rep-select"
                        style={{ width: '100%' }}
                      />
                      <input
                        type="date"
                        value={customEnd}
                        onChange={e => onCustomEndChange(e.target.value)}
                        className="ws-rep-select"
                        style={{ width: '100%' }}
                      />
                      <button
                        type="button"
                        className="ws-rep-show-btn active"
                        style={{ background: '#2563eb', color: '#fff', padding: '5px 10px' }}
                        onClick={() => setShowFilterMenu(false)}
                      >
                        Apply range
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Period Context Strip ── */}
      <div className="ws-rep-context-bar">
        <span>
          {activeTab === 'inventory'
            ? 'Live catalog snapshot · All active SKUs · Amounts in INR (₹)'
            : `${periodRangeText} · ${dayFilter} · Amounts in INR (₹)`}
        </span>
        <div className="ws-rep-context-actions">
          {!isLandingPreview && (
            <button type="button" className="ws-rep-link-btn" onClick={handleExportCsv} disabled={filteredRows.length === 0}>
              <Download size={13} aria-hidden="true" /> Export CSV
            </button>
          )}
          <button
            type="button"
            className="ws-rep-link-btn"
            onClick={() => onNavigateRoute(isLandingPreview ? '/signup' : currentTabMeta.route)}
          >
            {isLandingPreview ? 'Start free trial' : currentTabMeta.routeLabel} <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error && (
        <div className="ws-rep-card" style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '0.82rem' }}>
          {error}
        </div>
      )}

      {!summary && loading && !isLandingPreview && (
        <div className="ws-rep-loading-slot">
          <ReportPageLoader label="Loading report analytics..." />
        </div>
      )}

      {/* ── 4 KPI Summary Cards ── */}
      {summary && (
        <div className="ws-rep-kpi-grid">
          <div className="ws-rep-card">
            <div className="ws-rep-kpi-top">
              <span className="ws-rep-kpi-label">{summary.card1.title}</span>
              <BalanceWalletIcon size={18} />
            </div>
            <div className="ws-rep-kpi-split">
              <div>
                <div className="ws-rep-kpi-sublabel">{summary.card1.leftLabel}</div>
                <div className="ws-rep-kpi-val sm">{formatCompactINR(summary.card1.leftValue)}</div>
                <div className="ws-rep-kpi-caption">{summary.card1.leftSub}</div>
              </div>
              <div>
                <div className="ws-rep-kpi-sublabel">{summary.card1.rightLabel}</div>
                <div className="ws-rep-kpi-val sm">{formatCompactINR(summary.card1.rightValue)}</div>
                <div className="ws-rep-kpi-caption">{summary.card1.rightSub}</div>
              </div>
            </div>
            <div className="ws-rep-kpi-divider">
              <div className="ws-rep-kpi-footer-note">{summary.card1.footerText}</div>
            </div>
          </div>

          <div className="ws-rep-card">
            <div className="ws-rep-kpi-top">
              <span className="ws-rep-kpi-label">{summary.card2.title}</span>
              <FilledCheckIcon size={18} />
            </div>
            <div className="ws-rep-kpi-val">
              {activeTab === 'inventory' ? summary.card2.value.toLocaleString('en-IN') : formatCompactINR(summary.card2.value)}
            </div>
            <div className="ws-rep-kpi-caption">{summary.card2.sub}</div>
            <div className="ws-rep-kpi-divider">
              <div className="ws-rep-kpi-mini-grid">
                {summary.card2.metrics.map(m => (
                  <div key={m.label}>
                    <div className="ws-rep-mini-label">{m.label}</div>
                    <div className={`ws-rep-mini-val ${m.tone === 'red' ? 'red' : ''}`}>
                      {m.tone === 'red' && <span className="ws-rep-dot red" aria-hidden="true" />}
                      {m.format === 'currency' ? formatCompactINR(m.value) : m.value.toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="ws-rep-card">
            <div className="ws-rep-kpi-top">
              <span className="ws-rep-kpi-label">{summary.card3.title}</span>
              <FilledChartIcon size={18} />
            </div>
            <div className="ws-rep-kpi-val">{summary.card3.value.toLocaleString('en-IN')}</div>
            <div className="ws-rep-kpi-caption">{summary.card3.sub}</div>
            <div className="ws-rep-kpi-divider">
              <div className="ws-rep-kpi-mini-grid">
                {summary.card3.metrics.map(m => (
                  <div key={m.label}>
                    <div className="ws-rep-mini-label">{m.label}</div>
                    <div className="ws-rep-mini-val">
                      {m.tone === 'amber' && <AlertTriangle size={11} color="#f59e0b" aria-hidden="true" />}
                      {m.tone === 'red' && <span className="ws-rep-dot red" aria-hidden="true" />}
                      {m.tone === 'green' && <span className="ws-rep-dot green" aria-hidden="true" />}
                      {m.format === 'currency' ? formatCompactINR(m.value) : m.value.toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="ws-rep-card">
            <div className="ws-rep-kpi-top">
              <span className="ws-rep-kpi-label">{summary.card4.title}</span>
              <FilledTargetIcon size={18} />
            </div>
            <div className={`ws-rep-kpi-val ${summary.card4.tone}`}>{summary.card4.pct}%</div>
            <div className="ws-rep-kpi-caption">{summary.card4.sub}</div>
            <div className="ws-rep-kpi-divider">
              <div className="ws-rep-kpi-mini-grid two">
                <div>
                  <div className="ws-rep-mini-label">{summary.card4.leftLabel}</div>
                  <div className="ws-rep-mini-val">{formatCompactINR(summary.card4.leftValue)}</div>
                </div>
                <div>
                  <div className="ws-rep-mini-label">{summary.card4.rightLabel}</div>
                  <div className="ws-rep-mini-val">{summary.card4.rightValue}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Charts Row (65% Left / 35% Right) ── */}
      {monthlyChart && spreadChart && (
        <div className="ws-rep-charts-grid">
          <div className="ws-rep-card">
            <div className="ws-rep-card-head">
              <div>
                <h3 className="ws-rep-card-title">{monthlyChart.title}</h3>
                <p className="ws-rep-card-sub">{monthlyChart.subtitle}</p>
              </div>
            </div>

            <div className="ws-rep-chart-body">
              <div className="ws-rep-plot-area">
                <div className="ws-rep-y-axis">
                  {[...monthlyTicks].reverse().map((tick) => (
                    <span key={`monthly-tick-${tick}`}>{formatAxisINR(tick)}</span>
                  ))}
                </div>
                <div className="ws-rep-gridlines">
                  {monthlyTicks.map((tick) => (
                    <div key={`monthly-grid-${tick}`} className="ws-rep-gridline" />
                  ))}
                </div>
                <div className="ws-rep-bars-row">
                  {monthlyChart.data.map((d, idx) => {
                    const hA = d.barA > 0 ? Math.max(3, (d.barA / monthlyTop) * 100) : 0
                    const stackTotal = (d.barB || 0) + (d.barC || 0)
                    const hStack = stackTotal > 0 ? Math.max(3, (stackTotal / monthlyTop) * 100) : 0
                    const bShare = stackTotal > 0 ? ((d.barB || 0) / stackTotal) * 100 : 0
                    const cShare = stackTotal > 0 ? ((d.barC || 0) / stackTotal) * 100 : 0
                    const topBarHeight = Math.max(hA, hStack)
                    return (
                      <div
                        key={d.label || idx}
                        className="ws-rep-bar-group"
                        onMouseEnter={() => setHoveredBucket(idx)}
                        onMouseLeave={() => setHoveredBucket(null)}
                      >
                        {hoveredBucket === idx && (
                          <div className="ws-rep-tooltip">
                            <div style={{ fontWeight: 700, marginBottom: 3 }}>{d.label}</div>
                            {monthlyChart.legend[0] && <div>{monthlyChart.legend[0].label}: {formatExactINR(d.barA)}</div>}
                            {monthlyChart.legend[1] && <div>{monthlyChart.legend[1].label}: {formatExactINR(d.barB)}</div>}
                            {monthlyChart.legend[2] && <div>{monthlyChart.legend[2].label}: {formatExactINR(d.barC)}</div>}
                          </div>
                        )}
                        <div className="ws-rep-bar-pair">
                          {(d.barA > 0 || stackTotal > 0) && (
                            <span
                              className="ws-rep-bar-top-label"
                              style={{ bottom: `calc(${Math.min(96, topBarHeight)}% + 4px)` }}
                            >
                              {d.pct}%
                            </span>
                          )}
                          <div className="ws-rep-bar-col" style={{ height: `${Math.min(100, hA)}%` }}>
                            <div style={{ height: '100%', background: monthlyChart.legend[0]?.color || '#8baac9' }} />
                          </div>
                          <div className="ws-rep-bar-col" style={{ height: `${Math.min(100, hStack)}%` }}>
                            {d.barB > 0 && monthlyChart.legend[1] && <div style={{ height: `${bShare}%`, background: monthlyChart.legend[1].color }} />}
                            {d.barC > 0 && monthlyChart.legend[2] && <div style={{ height: `${cShare}%`, background: monthlyChart.legend[2].color }} />}
                          </div>
                        </div>
                        <span className="ws-rep-x-label" title={d.label}>{d.label}</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="ws-rep-legend">
                {monthlyChart.legend.map(item => (
                  <span key={item.key} className="ws-rep-legend-item">
                    <span className="ws-rep-legend-dot" style={{ background: item.color }} />
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="ws-rep-card">
            <div className="ws-rep-card-head">
              <div>
                <h3 className="ws-rep-card-title">{spreadChart.title}</h3>
                <p className="ws-rep-card-sub">{spreadChart.subtitle}</p>
              </div>
            </div>

            <div className="ws-rep-chart-body">
              <div className="ws-rep-plot-area" style={{ paddingLeft: 32 }}>
                <div className="ws-rep-y-axis" style={{ width: 28 }}>
                  {[...spreadTicks].reverse().map((tick) => (
                    <span key={`spread-tick-${tick}`}>{tick}</span>
                  ))}
                </div>
                <div className="ws-rep-gridlines" style={{ left: 32 }}>
                  {spreadTicks.map((tick) => (
                    <div key={`spread-grid-${tick}`} className="ws-rep-gridline" />
                  ))}
                </div>
                <div className="ws-rep-bars-row">
                  {spreadChart.data.map(b => {
                    const h = b.count > 0 ? Math.max(4, (b.count / spreadTop) * 100) : 0
                    return (
                      <div key={b.label} className="ws-rep-bar-group">
                        <div className="ws-rep-bar-pair">
                          <span
                            className="ws-rep-bar-top-label"
                            style={{ bottom: `calc(${Math.min(94, h)}% + 4px)` }}
                          >
                            {b.count}
                          </span>
                          <div className="ws-rep-bar-col spread" style={{ height: `${Math.min(100, h)}%` }}>
                            <div style={{ height: '100%', background: SPREAD_COLORS[b.tone] || '#89dd8d' }} />
                          </div>
                        </div>
                        <span className="ws-rep-x-label" title={b.label}>{b.label}</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="ws-rep-legend">
                {spreadChart.legend.map(item => (
                  <span key={item.label} className="ws-rep-legend-item">
                    <span className="ws-rep-legend-dot" style={{ background: item.color }} />
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Bottom Actionable Table (Flat like Import Stock) ── */}
      {tableData && (
        <div className="ws-rep-flat-section">
          <div className="ws-rep-card-head" style={{ marginBottom: 10 }}>
            <div>
              <h3 className="ws-rep-card-title">{tableData.title}</h3>
              <p className="ws-rep-card-sub">{tableData.subtitle}</p>
            </div>

            {!isLandingPreview && (
              <div className="ws-rep-right-controls">
                <span style={{ fontSize: '0.73rem', color: '#64748b' }}>Show</span>
                <div className="ws-rep-show-group">
                  {[10, 25, 50].map(sz => (
                    <button
                      key={sz}
                      type="button"
                      className={`ws-rep-show-btn ${pageSize === sz ? 'active' : ''}`}
                      onClick={() => { setPageSize(sz); setPage(1) }}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="ws-rep-table-controls">
            <div className="ws-rep-filter-tabs">
              {tableData.tabs
                .filter(t => !(activeTab === 'quotes' && t.key === 'Pending'))
                .map(t => (
                  <button
                    key={t.key}
                    type="button"
                    className={`ws-rep-filter-tab ${statusTab === t.key ? 'active' : ''}`}
                    onClick={() => { setStatusTab(t.key); setPage(1) }}
                  >
                    {t.label} ({t.count})
                  </button>
                ))}
            </div>

            {!isLandingPreview && (
              <div className="ws-rep-right-controls">
                <select
                  className="ws-rep-select"
                  aria-label="Filter by category"
                  value={secondaryFilter}
                  onChange={e => { setSecondaryFilter(e.target.value); setPage(1) }}
                >
                  {secondaryOptions.map(opt => (
                    <option key={opt} value={opt}>{opt === 'All' ? 'All categories' : opt}</option>
                  ))}
                </select>
                <div className="ws-rep-search-wrap">
                  <Search size={13} className="ws-rep-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="ws-rep-search-input"
                    aria-label={activeTab === 'inventory' ? 'Search product or SKU' : 'Search customer or reference'}
                    placeholder={activeTab === 'inventory' ? 'Search product or SKU...' : 'Search customer or ref...'}
                    value={searchQuery}
                    onChange={e => { setSearchQuery(e.target.value); setPage(1) }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="ws-rep-search-clear"
                      aria-label="Clear search"
                      onClick={() => { setSearchQuery(''); setPage(1) }}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="ws-rep-table-scroll">
            <table className="attio-table ws-rep-table">
              <thead>
                <tr>
                  {orderedReportCols.map(col => {
                    const isStatusCol = col.key === 'status' || String(col.label || '').trim().toLowerCase() === 'status'
                    if (isStatusCol) {
                      let SortIcon = ArrowUpDown
                      if (statusSort === 'asc') SortIcon = ArrowUp
                      else if (statusSort === 'desc') SortIcon = ArrowDown
                      const nextSort = (e) => {
                        e.stopPropagation()
                        setStatusSort(prev => {
                          if (prev === null) return 'asc'
                          if (prev === 'asc') return 'desc'
                          return null
                        })
                        setPage(1)
                      }
                      const dragProps = getHeaderDragProps(col)
                      return (
                        <th
                          key={col.key}
                          {...dragProps}
                          onPointerDown={(e) => {
                            if (e.target.closest?.('.ws-rep-sort-btn')) return
                            dragProps.onPointerDown?.(e)
                          }}
                          onClick={(e) => {
                            if (e.target.closest?.('.ws-rep-sort-btn')) return
                            nextSort(e)
                          }}
                          style={{ ...(dragProps.style || {}), cursor: 'pointer' }}
                        >
                          <button
                            type="button"
                            className={`ws-rep-sort-btn ${statusSort ? 'active' : ''}`}
                            onPointerDown={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={nextSort}
                            title={statusSort === 'asc' ? 'Showing Paid / In Stock first (click for Unpaid / Out of Stock)' : 'Click to sort by status'}
                            aria-label="Sort by status"
                          >
                            <span>{col.label}</span>
                            <SortIcon size={13} aria-hidden="true" />
                          </button>
                        </th>
                      )
                    }
                    return (
                      <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={orderedReportCols.length || 1} className="ws-rep-empty">
                      {loading ? 'Loading report records...' : 'No records match the current filter.'}
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map(row => {
                    const pillTone = getStatusPillTone(row.status)
                    const renderReportCell = (colKey) => {
                      switch (colKey) {
                        case 'ref':
                          if (activeTab === 'inventory') {
                            return (
                              <td key={colKey}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                  <div className="attio-avatar" style={{ background: getAvatarColor(row.ref) }}>
                                    {getSingleLetter(row.ref)}
                                  </div>
                                  <span
                                    title={row.ref}
                                    style={{ fontWeight: 600, fontSize: '0.78rem', color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                  >
                                    {row.ref}
                                  </span>
                                </div>
                              </td>
                            )
                          }
                          return (
                            <td key={colKey} className="ws-rep-ref-cell" style={{ fontSize: '0.78rem', fontWeight: 600 }}>
                              {row.ref}
                            </td>
                          )
                        case 'secondary': {
                          const isCategoryCol = activeTab !== 'quotes'
                          if (!isCategoryCol) {
                            return <td key={colKey} style={{ color: '#475569' }}>{row.secondary}</td>
                          }
                          const catStyle = getCategoryTagStyle(row.secondary)
                          return (
                            <td key={colKey}>
                              <span
                                className="attio-category-tag"
                                style={{
                                  background: catStyle.bg,
                                  color: catStyle.text,
                                  border: `1px solid ${catStyle.border}`,
                                  borderRadius: 6,
                                  padding: '3px 10px',
                                  fontSize: '0.75rem',
                                  fontWeight: 600,
                                  display: 'inline-flex',
                                  alignItems: 'center'
                                }}
                              >
                                {row.secondary || 'Unassigned'}
                              </span>
                            </td>
                          )
                        }
                        case 'account':
                          return (
                            <td key={colKey}>
                              <span
                                style={{
                                  fontWeight: getAccountFontWeight(activeTab),
                                  fontSize: '0.74rem',
                                  color: activeTab === 'inventory' ? '#475569' : '#1e293b',
                                }}
                                title={row.account}
                              >
                                {row.account}
                              </span>
                            </td>
                          )
                        case 'primaryValue':
                          return <td key={colKey} className="ws-td-price" style={{ fontWeight: 600, color: '#1e293b' }}>{formatExactINR(row.primaryValue)}</td>
                        case 'secondaryValue':
                          return (
                            <td key={colKey} className="ws-td-price" style={{ color: row.secondaryValue > 0 && activeTab === 'billing' ? '#dc2626' : '#475569', fontWeight: 600 }}>
                              {formatExactINR(row.secondaryValue)}
                            </td>
                          )
                        case 'status':
                          return (
                            <td key={colKey}>
                              <span className={`ws-rep-status-pill ${pillTone}`}>
                                {row.status}
                              </span>
                            </td>
                          )
                        case 'qtyLabel':
                          return row.qtyLabel !== undefined ? <td key={colKey}>{row.qtyLabel}</td> : <td key={colKey}>—</td>
                        case 'extraMetric':
                          return (
                            <td key={colKey}>
                              {activeTab === 'inventory'
                                ? (row.looseLabel || `${row.extraMetric} kg`)
                                : formatExactINR(row.extraMetric)}
                            </td>
                          )
                        case 'billQtyDisplay':
                          return <td key={colKey}>{row.billQtyDisplay || '0'}</td>
                        case 'quoteQtyDisplay':
                          return <td key={colKey}>{row.quoteQtyDisplay || '0'}</td>
                        case 'dateLabel':
                          return <td key={colKey} style={{ color: '#64748b' }}>{row.dateLabel}</td>
                        default:
                          return null
                      }
                    }

                    return (
                      <tr key={`${activeTab}-${row.id}`}>
                        {orderedReportCols.map(col => renderReportCell(col.key))}
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {!isLandingPreview && filteredRows.length > 0 && (
            <TablePagination
              page={safePage}
              setPage={setPage}
              total={filteredRows.length}
              limit={pageSize}
              totalPages={totalPages}
            />
          )}
        </div>
      )}
    </div>
  )
}
