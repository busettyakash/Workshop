import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router'
import {
  SlidersHorizontal,
  RefreshCw,
  Download,
  ChevronRight,
  Search
} from 'lucide-react'
import Topbar from '../../components/layout/Topbar'
import Sidebar from '../../components/layout/Sidebar'
import { ReportsIcon } from '../../components/icons/SidebarIcons'
import ReportPageLoader from '../../components/ui/ReportPageLoader'
import TablePagination from '../../components/ui/TablePagination'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen } from '../../redux/slices/uiSlice'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import api from '../../api/client'
import { REPORT_DAY_OPTIONS } from './reportFormatters'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import './Reports.css'

// Module-level view cache so reopening Sales/Purchase Report paints immediately
const reportViewCache = new Map()
const REPORT_VIEW_TTL_MS = 2 * 60 * 1000

function buildReportViewCacheKey(endpoint, dayFilter, customStart, customEnd) {
  const wsId = typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('ws_active_workspace_id') || 'default') : 'default'
  const datePart = dayFilter === 'Custom date' ? `${customStart}:${customEnd}` : ''
  return `${wsId}::${endpoint}::${dayFilter}::${datePart}`
}

/**
 * Shared graph-free tabular report page shell used by Sales Report and Purchase Report.
 */
export default function TabularReportShell({
  navLabel,
  title,
  subtitle,
  endpoint,
  csvPrefix,
  quickRoute,
  quickRouteLabel,
  views,
  buildCards,
  getViewConfig
}) {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const [activeView, setActiveView] = useState(views[0]?.key || 'primary')
  const [dayFilter, setDayFilter] = useState('Last 6 months')
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return d.toISOString().slice(0, 10)
  })
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [showFilterMenu, setShowFilterMenu] = useState(false)

  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [accountFilter, setAccountFilter] = useState('All')
  const [pageSize, setPageSize] = useState(25)
  const [page, setPage] = useState(1)

  const initialCacheKey = buildReportViewCacheKey(endpoint, 'Last 6 months', '', '')
  const initialCachedEntry = reportViewCache.get(initialCacheKey)
  const initialCachedData = initialCachedEntry && (Date.now() - initialCachedEntry.ts < REPORT_VIEW_TTL_MS)
    ? initialCachedEntry.data
    : null

  const [reportData, setReportData] = useState(() => initialCachedData)
  const [loading, setLoading] = useState(() => !initialCachedData)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const filterWrapRef = useRef(null)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    dispatch(setActiveNav(navLabel))
  }, [dispatch, navLabel])

  useEffect(() => {
    if (!showFilterMenu) return undefined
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
  }, [showFilterMenu])

  const loadReport = useCallback(async (forceFresh = false) => {
    const seq = ++requestSeqRef.current
    const viewKey = buildReportViewCacheKey(endpoint, dayFilter, customStart, customEnd)
    const cachedEntry = !forceFresh ? reportViewCache.get(viewKey) : null
    const hasFreshCache = Boolean(cachedEntry && (Date.now() - cachedEntry.ts < REPORT_VIEW_TTL_MS))

    if (hasFreshCache) {
      setReportData(cachedEntry.data)
      setLoading(false)
    } else {
      setLoading(true)
    }
    setError('')

    try {
      const params = { dayFilter }
      if (dayFilter === 'Custom date') {
        params.startDate = customStart
        params.endDate = customEnd
      }
      if (forceFresh) params._t = Date.now()
      const res = await api.get(endpoint, { params })
      reportViewCache.set(viewKey, { data: res.data, ts: Date.now() })
      if (seq === requestSeqRef.current) {
        setReportData(res.data)
      }
    } catch (err) {
      if (seq === requestSeqRef.current && !hasFreshCache) {
        setError(err.response?.data?.error || err.message || 'Failed to load report data')
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false)
      }
    }
  }, [endpoint, dayFilter, customStart, customEnd])

  useEffect(() => {
    void loadReport(refreshTick > 0)
  }, [loadReport, refreshTick])

  const handleViewSwitch = (viewKey) => {
    setActiveView(viewKey)
    setStatusFilter('All')
    setCategoryFilter('All')
    setAccountFilter('All')
    setSearchTerm('')
    setPage(1)
  }

  const viewConfig = useMemo(() => {
    return getViewConfig(activeView, reportData)
  }, [getViewConfig, activeView, reportData])

  const filteredRows = useMemo(() => {
    const rows = viewConfig?.rows || []
    const q = searchTerm.trim().toLowerCase()
    return rows.filter(row => {
      if (statusFilter !== 'All' && viewConfig.matchesStatus && !viewConfig.matchesStatus(row, statusFilter)) {
        return false
      }
      if (categoryFilter !== 'All' && String(row.category || '') !== categoryFilter) {
        return false
      }
      if (accountFilter !== 'All' && viewConfig.matchesAccount && !viewConfig.matchesAccount(row, accountFilter)) {
        return false
      }
      if (q && viewConfig.matchesSearch && !viewConfig.matchesSearch(row, q)) {
        return false
      }
      return true
    })
  }, [viewConfig, searchTerm, statusFilter, categoryFilter, accountFilter])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginatedRows = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize
    return filteredRows.slice(startIdx, startIdx + pageSize)
  }, [filteredRows, safePage, pageSize])

  const columnDefs = useMemo(() => {
    return (viewConfig?.columns || []).map(col => ({
      key: col.key,
      label: col.label,
      dragLabel: col.label
    }))
  }, [viewConfig])

  const { orderedColumns, getHeaderDragProps } = useColumnReorder(
    `${csvPrefix}-${activeView}`,
    columnDefs
  )

  const handleExportCsv = () => {
    if (!viewConfig || filteredRows.length === 0) return
    const colMap = new Map(viewConfig.columns.map(c => [c.key, c]))
    const escapeCell = (val) => `"${String(val ?? '').replaceAll('"', '""')}"`
    const headers = orderedColumns.map(c => c.label)
    const csvLines = [
      headers.map(escapeCell).join(','),
      ...filteredRows.map(row =>
        orderedColumns.map(col => {
          const def = colMap.get(col.key)
          const rawVal = def?.csvValue ? def.csvValue(row) : row[col.key]
          return escapeCell(rawVal)
        }).join(',')
      )
    ]
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${csvPrefix}-${activeView}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const cards = useMemo(() => {
    return reportData ? buildCards(reportData) : []
  }, [reportData, buildCards])

  const periodRangeText = reportData?.periodLabels?.start && reportData?.periodLabels?.end
    ? `${reportData.periodLabels.start} – ${reportData.periodLabels.end}`
    : dayFilter

  const colMap = useMemo(() => {
    return new Map((viewConfig?.columns || []).map(c => [c.key, c]))
  }, [viewConfig])

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Reports', icon: <ReportsIcon size={15} />, to: '/reports' },
            { label: title },
          ]}
        />

        <main className="ws-reports-main">
          <div className="ws-reports-wrap">
            {loading && <div className="ws-route-progress-bar" aria-hidden="true" />}

            {/* ── Header + View Switcher + Period Filter ── */}
            <div className="ws-rep-header">
              <div>
                <h2 className="ws-rep-title">{title}</h2>
                <p className="ws-rep-subtitle">{subtitle}</p>
              </div>

              <div className="ws-rep-tabs-row">
                {views.map(v => {
                  const Icon = v.icon
                  const isActive = activeView === v.key
                  return (
                    <button
                      key={v.key}
                      type="button"
                      className={`ws-rep-mode-tab ${isActive ? 'active' : ''}`}
                      onClick={() => handleViewSwitch(v.key)}
                    >
                      <span className="ws-rep-mode-icon">
                        <Icon size={14} aria-hidden="true" />
                      </span>
                      <span className="ws-rep-mode-text">
                        <span className="ws-rep-mode-title">{v.title}</span>
                        <span className="ws-rep-mode-sub">{v.sub}</span>
                      </span>
                    </button>
                  )
                })}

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
                      {REPORT_DAY_OPTIONS.map(opt => (
                        <button
                          key={opt}
                          type="button"
                          className={`ws-rep-filter-opt ${dayFilter === opt ? 'active' : ''}`}
                          onClick={() => {
                            setPage(1)
                            setDayFilter(opt)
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
                            onChange={e => setCustomStart(e.target.value)}
                            className="ws-rep-select"
                            style={{ width: '100%' }}
                          />
                          <input
                            type="date"
                            value={customEnd}
                            onChange={e => setCustomEnd(e.target.value)}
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
              </div>
            </div>

            {/* ── Context Strip ── */}
            <div className="ws-rep-context-bar">
              <span>{periodRangeText} · {dayFilter} · Amounts in INR (₹)</span>
              <div className="ws-rep-context-actions">
                <button
                  type="button"
                  className="ws-rep-link-btn"
                  onClick={handleExportCsv}
                  disabled={filteredRows.length === 0}
                >
                  <Download size={13} aria-hidden="true" /> Export CSV
                </button>
                <button
                  type="button"
                  className="ws-rep-link-btn"
                  onClick={() => navigate(quickRoute)}
                >
                  {quickRouteLabel} <ChevronRight size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            {error && (
              <div className="ws-rep-card" style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '0.82rem' }}>
                {error}
              </div>
            )}

            {!reportData && loading && (
              <ReportPageLoader label={`Loading ${title.toLowerCase()}...`} />
            )}

            {/* ── 4 Data KPI Cards (No graphs) ── */}
            {cards.length > 0 && (
              <div className="ws-rep-kpi-grid">
                {cards.map(card => {
                  const CardIcon = card.icon
                  return (
                    <div key={card.key} className="ws-rep-card">
                      <div className="ws-rep-kpi-top">
                        <span className="ws-rep-kpi-label">{card.title}</span>
                        <span className={`ws-rep-kpi-badge ${card.badgeTone || ''}`}>
                          <CardIcon size={14} aria-hidden="true" />
                        </span>
                      </div>

                      {card.type === 'split' && (
                        <>
                          <div className="ws-rep-kpi-split">
                            <div>
                              <div className="ws-rep-kpi-sublabel">{card.leftLabel}</div>
                              <div className="ws-rep-kpi-val sm">{card.leftValue}</div>
                              <div className="ws-rep-kpi-caption">{card.leftSub}</div>
                            </div>
                            <div>
                              <div className="ws-rep-kpi-sublabel">{card.rightLabel}</div>
                              <div className="ws-rep-kpi-val sm">{card.rightValue}</div>
                              <div className="ws-rep-kpi-caption">{card.rightSub}</div>
                            </div>
                          </div>
                          <div className="ws-rep-kpi-divider">
                            <div className="ws-rep-kpi-footer-note">{card.footerText}</div>
                          </div>
                        </>
                      )}

                      {card.type === 'metrics' && (
                        <>
                          <div>
                            <div className="ws-rep-kpi-val">{card.value}</div>
                            <div className="ws-rep-kpi-caption">{card.sub}</div>
                          </div>
                          <div className="ws-rep-kpi-divider">
                            <div className="ws-rep-kpi-mini-grid two">
                              {card.metrics.map(m => (
                                <div key={m.label}>
                                  <div className="ws-rep-mini-label">{m.label}</div>
                                  <div className={`ws-rep-mini-val ${m.tone || ''}`}>{m.value}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* ── Main Data Table (Flat like Import Stock) ── */}
            {reportData && viewConfig && (
              <div className="ws-rep-flat-section">
                <div className="ws-rep-card-head" style={{ marginBottom: 10 }}>
                  <div>
                    <h3 className="ws-rep-card-title">{viewConfig.title}</h3>
                    <p className="ws-rep-card-sub">{viewConfig.subtitle}</p>
                  </div>

                  <div className="ws-rep-right-controls">
                    <div className="ws-rep-search-wrap">
                      <Search size={13} className="ws-rep-search-icon" aria-hidden="true" />
                      <input
                        type="search"
                        value={searchTerm}
                        onChange={e => { setSearchTerm(e.target.value); setPage(1) }}
                        placeholder={viewConfig.searchPlaceholder || 'Search records...'}
                        aria-label={viewConfig.searchPlaceholder || 'Search records'}
                        className="ws-rep-search-input"
                      />
                    </div>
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
                    <button
                      type="button"
                      className="ws-rep-mini-refresh"
                      title="Refresh report"
                      aria-label="Refresh report"
                      onClick={() => setRefreshTick(t => t + 1)}
                    >
                      <RefreshCw size={13} className={loading ? 'ws-rep-spin' : ''} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="ws-rep-table-controls">
                  {viewConfig.statusTabs && viewConfig.statusTabs.length > 0 ? (
                    <div className="ws-rep-filter-tabs">
                      {viewConfig.statusTabs.map(t => (
                        <button
                          key={t.key}
                          type="button"
                          className={`ws-rep-filter-tab ${statusFilter === t.key ? 'active' : ''}`}
                          onClick={() => { setStatusFilter(t.key); setPage(1) }}
                        >
                          {t.label} ({t.count})
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                      {filteredRows.length} item{filteredRows.length === 1 ? '' : 's'} shown
                    </div>
                  )}

                  <div className="ws-rep-right-controls">
                    <select
                      className="ws-rep-select"
                      aria-label="Filter by category"
                      value={categoryFilter}
                      onChange={e => { setCategoryFilter(e.target.value); setPage(1) }}
                    >
                      <option value="All">All categories</option>
                      {(reportData.filters?.categories || []).map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>

                    {viewConfig.accountOptions && viewConfig.accountOptions.length > 0 && (
                      <select
                        className="ws-rep-select"
                        aria-label={viewConfig.accountAllLabel || 'Filter by account'}
                        value={accountFilter}
                        onChange={e => { setAccountFilter(e.target.value); setPage(1) }}
                      >
                        <option value="All">{viewConfig.accountAllLabel || 'All accounts'}</option>
                        {viewConfig.accountOptions.map(opt => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="ws-rep-table-scroll">
                  <table className="attio-table ws-rep-table">
                    <thead>
                      <tr>
                        {orderedColumns.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedRows.length === 0 ? (
                        <tr>
                          <td colSpan={orderedColumns.length || 1} className="ws-rep-empty">
                            {loading ? 'Loading report records...' : 'No records match the current filters.'}
                          </td>
                        </tr>
                      ) : (
                        paginatedRows.map((row, idx) => (
                          <tr key={row.key || row.id || idx}>
                            {orderedColumns.map(col => {
                              const def = colMap.get(col.key)
                              return (
                                <td key={col.key} className={def?.cellClassName || ''}>
                                  {def?.render ? def.render(row) : (row[col.key] ?? '—')}
                                </td>
                              )
                            })}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {filteredRows.length > 0 && (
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
        </main>
      </div>
    </div>
  )
}
