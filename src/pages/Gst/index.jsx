import React, { useEffect, useState, useCallback, useRef } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import DatePicker from '../../components/ui/DatePicker'
import LogoLoader from '../../components/ui/LogoLoader'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import TablePagination from '../../components/ui/TablePagination'
import api from '../../api/client'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { addToast, setActiveNav, selectSidebarOpen } from '../../redux/slices/uiSlice'
import { getActiveWorkspaceId } from '../../utils/billingPreferences'
import {
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ChevronRight,
  BookOpen,
  X,
} from 'lucide-react'
import '../Dashboard/Dashboard.css'
import './Gst.css'

function getCurrentPeriod() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function getTodayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function fmtShortDay(isoDay) {
  if (!isoDay || isoDay.length < 10) return isoDay || ''
  const [, mm, dd] = isoDay.split('-')
  return `${dd}/${mm}`
}

function fmtCompactMoney(val) {
  const num = Number(val || 0)
  if (num >= 100000) return `₹${(num / 100000).toFixed(1)}L`
  if (num >= 1000) return `₹${(num / 1000).toFixed(1)}K`
  return `₹${num.toFixed(0)}`
}

function computeNiceMax(rawMax) {
  const safe = Math.max(Number(rawMax || 0), 1)
  const exp = Math.floor(Math.log10(safe))
  const mag = 10 ** exp
  const normalized = safe / mag
  if (normalized <= 1) return mag
  if (normalized <= 2) return 2 * mag
  if (normalized <= 2.5) return 2.5 * mag
  if (normalized <= 5) return 5 * mag
  return 10 * mag
}

function GstTrendChart({ data = [] }) {
  const [hoveredIdx, setHoveredIdx] = useState(null)

  if (!data.length) {
    return (
      <div className="ws-gst-chart-empty">
        No GST invoices recorded in this date range.
      </div>
    )
  }

  const rawMax = Math.max(...data.map(d => Number(d.taxable || 0) + Number(d.tax || 0)), 1)
  const niceMax = computeNiceMax(rawMax)
  const ticks = [1, 0.75, 0.5, 0.25, 0].map(ratio => ({
    ratio,
    value: niceMax * ratio,
  }))
  const hovered = hoveredIdx !== null ? data[hoveredIdx] : null

  return (
    <div className="ws-gst-chart-v2">
      <div className="ws-gst-chart-yaxis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t.ratio} className="ws-gst-chart-ytick">
            {t.value === 0 ? '₹0' : fmtCompactMoney(t.value)}
          </span>
        ))}
      </div>
      <div className="ws-gst-chart-plot-wrap">
        <div className="ws-gst-chart-plot" role="img" aria-label="Daily GST taxable value and tax chart">
          <div className="ws-gst-chart-gridlines" aria-hidden="true">
            {ticks.map((t) => (
              <div
                key={t.ratio}
                className={`ws-gst-chart-gridline ${t.ratio === 0 ? 'is-baseline' : ''}`}
              />
            ))}
          </div>
          <div className="ws-gst-chart-cols">
            {data.map((d, idx) => {
              const taxable = Number(d.taxable || 0)
              const tax = Number(d.tax || 0)
              const total = taxable + tax
              const totalPct = total > 0 ? Math.max(2, (total / niceMax) * 100) : 0
              const taxShare = total > 0 ? (tax / total) * 100 : 0
              const isHovered = hoveredIdx === idx
              const alignRight = idx > Math.max(1, data.length - 3)
              const tooltipSideClass = alignRight ? 'is-right' : 'is-left'
              return (
                <div
                  key={d.date}
                  className={`ws-gst-chart-col-v2 ${isHovered ? 'is-hovered' : ''}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(idx)}
                  onBlur={() => setHoveredIdx(null)}
                  tabIndex={0}
                  aria-label={`${d.date}: ${d.bills} bill(s), Taxable ${fmtMoney(taxable)}, Tax ${fmtMoney(tax)}`}
                >
                  {isHovered && hovered && (() => {
                    const cgst = Number(d.cgst || 0)
                    const sgst = Number(d.sgst || 0)
                    const igst = Number(d.igst || 0)
                    const rates = Array.isArray(d.rates) ? d.rates : []
                    const isSingleRate = rates.length === 1
                    const singleRate = isSingleRate ? rates[0] : null
                    const fmtRate = (r) => `${Number.isInteger(r) ? r : Number(r.toFixed(2))}%`
                    let gstLabel = 'GST'
                    if (isSingleRate) gstLabel = `GST (${fmtRate(singleRate)})`
                    else if (rates.length > 1) gstLabel = `GST (${rates.map(fmtRate).join(', ')})`
                    const halfLabel = isSingleRate ? ` (${fmtRate(singleRate / 2)})` : ''
                    const igstLabel = isSingleRate ? ` (${fmtRate(singleRate)})` : ''
                    return (
                      <div className={`ws-gst-chart-tooltip ${tooltipSideClass}`} role="tooltip">
                        <div className="ws-gst-chart-tooltip-head">
                          <strong>{d.date}</strong>
                          <span>{d.bills} bill{d.bills === 1 ? '' : 's'}</span>
                        </div>
                        <div className="ws-gst-chart-tooltip-row">
                          <span><i style={{ background: '#2563eb' }} />Taxable</span>
                          <strong>{fmtMoney(taxable)}</strong>
                        </div>
                        <div className="ws-gst-chart-tooltip-row">
                          <span><i style={{ background: '#0f766e' }} />{gstLabel}</span>
                          <strong>{fmtMoney(tax)}</strong>
                        </div>
                        {cgst > 0 && (
                          <div className="ws-gst-chart-tooltip-row">
                            <span style={{ paddingLeft: 12 }}>CGST{halfLabel}</span>
                            <strong>{fmtMoney(cgst)}</strong>
                          </div>
                        )}
                        {sgst > 0 && (
                          <div className="ws-gst-chart-tooltip-row">
                            <span style={{ paddingLeft: 12 }}>SGST{halfLabel}</span>
                            <strong>{fmtMoney(sgst)}</strong>
                          </div>
                        )}
                        {igst > 0 && (
                          <div className="ws-gst-chart-tooltip-row">
                            <span style={{ paddingLeft: 12 }}>IGST{igstLabel}</span>
                            <strong>{fmtMoney(igst)}</strong>
                          </div>
                        )}
                        <div className="ws-gst-chart-tooltip-row is-total">
                          <span>Total</span>
                          <strong>{fmtMoney(total)}</strong>
                        </div>
                      </div>
                    )
                  })()}
                  <div className="ws-gst-chart-bar-area">
                    <div
                      className="ws-gst-chart-bar-v2"
                      style={{ height: `${totalPct}%` }}
                    >
                      {tax > 0 && (
                        <div
                          className="ws-gst-chart-seg-v2 ws-gst-chart-seg--tax"
                          style={{ height: `${taxShare}%` }}
                        />
                      )}
                      <div
                        className="ws-gst-chart-seg-v2 ws-gst-chart-seg--taxable"
                        style={{ flex: 1 }}
                      />
                    </div>
                  </div>
                  <span className="ws-gst-chart-label-v2">{fmtShortDay(d.date)}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function fmtMoney(val) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export default function GstPage() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const [workspaceId, setWorkspaceId] = useState(getActiveWorkspaceId)
  const [fromDate, setFromDate] = useState(() => `${getCurrentPeriod()}-01`)
  const [toDate, setToDate] = useState(getTodayIso)
  const period = fromDate.slice(0, 7)
  const isCrossMonth = fromDate.slice(0, 7) !== toDate.slice(0, 7)
  const [report, setReport] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const summaryReqIdRef = useRef(0)
  const [downloading, setDownloading] = useState(false)
  const [showDownloadMenu, setShowDownloadMenu] = useState(false)
  const [zeroTaxChoice, setZeroTaxChoice] = useState('nil_rated')
  const [classifyingZeroTax, setClassifyingZeroTax] = useState(false)
  const downloadMenuRef = useRef(null)
  const downloadTriggerRef = useRef(null)
  const fromDateWrapRef = useRef(null)
  const pendingFocusRangeRef = useRef(null)
  const [showGuide, setShowGuide] = useState(false)
  const [selectedHsnKeys, setSelectedHsnKeys] = useState([])
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState([])
  const [sectionTab, setSectionTab] = useState('summary')
  const [invoiceTypeFilter, setInvoiceTypeFilter] = useState('ALL')
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [hsnSearch, setHsnSearch] = useState('')
  const [invoicePage, setInvoicePage] = useState(1)
  const [hsnPage, setHsnPage] = useState(1)
  const PAGE_LIMIT = 20
  const [openStatusPopover, setOpenStatusPopover] = useState(null)
  const [showAllIssues, setShowAllIssues] = useState(false)
  const statusIconsRef = useRef(null)

  useEffect(() => {
    if (!openStatusPopover) return undefined
    const handlePointerDown = (e) => {
      if (statusIconsRef.current && !statusIconsRef.current.contains(e.target)) {
        setOpenStatusPopover(null)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpenStatusPopover(null)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openStatusPopover])

  useEffect(() => {
    if (!showDownloadMenu) return undefined
    const handlePointerDown = (e) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target)) {
        setShowDownloadMenu(false)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowDownloadMenu(false)
        downloadTriggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showDownloadMenu])

  useEffect(() => {
    dispatch(setActiveNav('GST'))
  }, [dispatch])

  const currentScopeRef = useRef({ workspaceId, fromDate, toDate })
  useEffect(() => {
    currentScopeRef.current = { workspaceId, fromDate, toDate }
  }, [workspaceId, fromDate, toDate])

  const loadSummary = useCallback(async (targetFrom, targetTo) => {
    const reqId = summaryReqIdRef.current + 1
    summaryReqIdRef.current = reqId
    setLoading(true)
    setLoadError('')
    setReport(null)
    try {
      const { data } = await api.get('/gst/summary', {
        params: { period: targetFrom.slice(0, 7), from: targetFrom, to: targetTo, _t: Date.now() },
      })
      if (reqId !== summaryReqIdRef.current) return
      setReport(data)
    } catch (err) {
      if (reqId !== summaryReqIdRef.current) return
      const msg = err?.response?.data?.error || 'Failed to load GST summary'
      setLoadError(msg)
      setReport(null)
      dispatch(addToast({
        message: msg,
        type: 'error',
      }))
    } finally {
      if (reqId === summaryReqIdRef.current) {
        setLoading(false)
      }
    }
  }, [dispatch])

  useEffect(() => {
    const syncWorkspace = () => {
      const nextWs = getActiveWorkspaceId()
      setWorkspaceId(prev => (prev === nextWs ? prev : nextWs))
    }
    const handleBillingChanged = () => {
      const active = currentScopeRef.current
      loadSummary(active.fromDate, active.toDate)
    }
    window.addEventListener('storage', syncWorkspace)
    window.addEventListener('ws_workspace_changed', syncWorkspace)
    window.addEventListener('ws_billing_changed', handleBillingChanged)
    window.addEventListener('focus', syncWorkspace)
    return () => {
      window.removeEventListener('storage', syncWorkspace)
      window.removeEventListener('ws_workspace_changed', syncWorkspace)
      window.removeEventListener('ws_billing_changed', handleBillingChanged)
      window.removeEventListener('focus', syncWorkspace)
    }
  }, [loadSummary])

  useEffect(() => {
    loadSummary(fromDate, toDate)
  }, [workspaceId, fromDate, toDate, loadSummary])

  useEffect(() => {
    setShowDownloadMenu(false)
    setSelectedInvoiceIds([])
    setSelectedHsnKeys([])
    setInvoicePage(1)
    setHsnPage(1)
  }, [report])

  const handleDownloadJson = async (includeNonGst = true) => {
    if (isCrossMonth || downloading || loading || !report || loadError) {
      if (isCrossMonth) {
        dispatch(addToast({
          message: 'GSTR-1 JSON export requires From and To dates in the same month.',
          type: 'error',
        }))
      }
      return
    }
    setShowDownloadMenu(false)
    const exportWs = workspaceId
    setDownloading(true)
    try {
      const res = await api.get('/gst/gstr1-json', {
        params: { period, from: fromDate, to: toDate, includeNonGst },
        responseType: 'blob',
      })
      if (getActiveWorkspaceId() !== exportWs) return
      const fp = report?.fp || period.replace('-', '')
      const fileName = includeNonGst ? `GSTR1_${fp}.json` : `GSTR1_${fp}_taxable.json`
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      dispatch(addToast({ message: `Downloaded ${fileName}`, type: 'success' }))
    } catch (err) {
      let msg = err?.response?.data?.error || 'Failed to download GSTR-1 JSON'
      if (err?.response?.data instanceof Blob) {
        try {
          const parsed = JSON.parse(await err.response.data.text())
          if (parsed?.error) msg = parsed.error
        } catch {
          // keep fallback message
        }
      }
      dispatch(addToast({ message: msg, type: 'error' }))
    } finally {
      setDownloading(false)
    }
  }

  const selectMonthRange = (yearMonth) => {
    const [y, m] = yearMonth.split('-').map(Number)
    const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, '0')
    const nextFrom = `${yearMonth}-01`
    const nextTo = `${yearMonth}-${lastDay}`
    pendingFocusRangeRef.current = { fromDate: nextFrom, toDate: nextTo, sawLoading: false }
    setFromDate(nextFrom)
    setToDate(nextTo)
    setShowDownloadMenu(false)
  }

  useEffect(() => {
    const target = pendingFocusRangeRef.current
    if (!target) return
    if (fromDate !== target.fromDate || toDate !== target.toDate) return
    if (loading) {
      target.sawLoading = true
      return
    }
    if (!target.sawLoading) return
    if (loadError || !report) {
      pendingFocusRangeRef.current = null
      fromDateWrapRef.current?.querySelector('button, input, [tabindex]')?.focus()
      return
    }
    if (!downloading && downloadTriggerRef.current && !downloadTriggerRef.current.disabled) {
      pendingFocusRangeRef.current = null
      downloadTriggerRef.current.focus()
    }
  }, [loading, downloading, report, loadError, fromDate, toDate])

  const gstr1 = report?.gstr1
  const gstr3b = report?.gstr3b
  const validation = report?.validation

  const toggleInvoiceSelection = useCallback((invId) => {
    setSelectedInvoiceIds(prev => (prev.includes(invId) ? prev.filter(id => id !== invId) : [...prev, invId]))
  }, [])

  const toggleHsnSelection = useCallback((rowKey) => {
    setSelectedHsnKeys(prev => (prev.includes(rowKey) ? prev.filter(k => k !== rowKey) : [...prev, rowKey]))
  }, [])

  const getInvoiceTypeTitle = (type) => {
    if (type === 'B2B') return 'B2B — Business-to-Business (buyer has GSTIN)'
    if (type === 'B2CL') return 'B2CL — B2C Large (inter-state > ₹1,00,000, no GSTIN)'
    return 'B2CS — B2C Small (other no-GSTIN sales)'
  }

  const validationPopoverTone = (() => {
    if (!validation?.issues?.length) return 'ws-gst-status-popover--ok'
    return validation.errorCount > 0 ? 'ws-gst-status-popover--error' : 'ws-gst-status-popover--warn'
  })()

  const emptyInvoicesMessage = (() => {
    if (loading) return `Loading GST invoices for ${period}…`
    if (invoiceTypeFilter !== 'ALL') return `No ${invoiceTypeFilter} invoices found for ${period}.`
    return `No GST invoices found for ${period}.`
  })()

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          <div className="attio-products-container ws-gst-container">
            <div className="ws-unified-page-header">
              <div className="ws-unified-header-left">
                <span className="ws-unified-header-title">GST Returns</span>
                <span className="ws-unified-header-badge">
                  {isCrossMonth ? `${fromDate.slice(0, 7)} → ${toDate.slice(0, 7)}` : period}
                </span>
                <div className="ws-gst-status-icons" ref={statusIconsRef}>
                  {report && (
                    <div className="ws-gst-status-anchor">
                      {validation?.issues?.length > 0 ? (
                        <button
                          type="button"
                          className={`ws-gst-icon-trigger ${validation.errorCount > 0 ? 'ws-gst-icon-trigger--error' : 'ws-gst-icon-trigger--warn'} ${openStatusPopover === 'validation' ? 'is-open' : ''}`}
                          aria-label={`${validation.errorCount} error(s), ${validation.warningCount} warning(s) before filing`}
                          aria-expanded={openStatusPopover === 'validation'}
                          title={`${validation.errorCount} error(s), ${validation.warningCount} warning(s)`}
                          onClick={() => setOpenStatusPopover(prev => prev === 'validation' ? null : 'validation')}
                        >
                          <AlertTriangle size={14} strokeWidth={1.8} />
                          <span className="ws-gst-icon-badge">{validation.issues.length}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`ws-gst-icon-trigger ws-gst-icon-trigger--ok ${openStatusPopover === 'validation' ? 'is-open' : ''}`}
                          aria-label={`No pre-filing errors or warnings for ${period}`}
                          aria-expanded={openStatusPopover === 'validation'}
                          title="No pre-filing issues"
                          onClick={() => setOpenStatusPopover(prev => prev === 'validation' ? null : 'validation')}
                        >
                          <CheckCircle2 size={14} strokeWidth={1.8} />
                        </button>
                      )}
                      {openStatusPopover === 'validation' && (
                        <aside
                          className={`ws-gst-status-popover ws-gst-status-popover--wide ${validationPopoverTone}`}
                          aria-label="Pre-filing validation details"
                        >
                          <div className="ws-gst-popover-head">
                            <span className="ws-gst-popover-title">
                              {validation?.issues?.length > 0
                                ? `${validation.errorCount} error(s), ${validation.warningCount} warning(s) before filing`
                                : `Ready to file for ${period}`}
                            </span>
                            <button
                              type="button"
                              className="ws-gst-popover-close"
                              aria-label="Close"
                              onClick={() => setOpenStatusPopover(null)}
                            >
                              <X size={13} />
                            </button>
                          </div>
                          {validation?.issues?.length > 0 ? (
                            <>
                              <ul className="ws-gst-popover-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
                                {(showAllIssues ? validation.issues : validation.issues.slice(0, 6)).map((issue, idx) => (
                                  <li key={`${issue.code}-${issue.billNumber || idx}`}>
                                    <div>{issue.message}</div>
                                    {issue.code === 'UNCLASSIFIED_ZERO_TAX' && (
                                      <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <select
                                          aria-label="Zero-tax supply classification"
                                          value={zeroTaxChoice}
                                          onChange={(e) => setZeroTaxChoice(e.target.value)}
                                          disabled={classifyingZeroTax}
                                          style={{ height: 28, padding: '0 8px', fontSize: '0.74rem', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a' }}
                                        >
                                          <option value="nil_rated">Nil-rated (0% GST)</option>
                                          <option value="exempt">Exempt</option>
                                          <option value="non_gst">Non-GST</option>
                                        </select>
                                        <button
                                          type="button"
                                          className="attio-btn attio-btn-primary"
                                          disabled={classifyingZeroTax}
                                          onClick={async () => {
                                            const reqScope = { workspaceId, fromDate, toDate }
                                            setClassifyingZeroTax(true)
                                            try {
                                              const { data } = await api.post('/gst/classify-zero-tax', {
                                                from: reqScope.fromDate,
                                                to: reqScope.toDate,
                                                classification: zeroTaxChoice,
                                              })
                                              const labelMap = { nil_rated: 'Nil-rated', exempt: 'Exempt', non_gst: 'Non-GST' }
                                              dispatch(addToast({
                                                message: `Classified ${data?.updated || 0} zero-tax invoice(s) as ${labelMap[zeroTaxChoice] || zeroTaxChoice}.`,
                                                type: 'success',
                                              }))
                                              setOpenStatusPopover(null)
                                              const active = currentScopeRef.current
                                              if (active.workspaceId === reqScope.workspaceId && active.fromDate === reqScope.fromDate && active.toDate === reqScope.toDate) {
                                                await loadSummary(active.fromDate, active.toDate)
                                              }
                                            } catch (err) {
                                              dispatch(addToast({
                                                message: err?.response?.data?.error || 'Failed to classify zero-tax invoices.',
                                                type: 'error',
                                              }))
                                            } finally {
                                              setClassifyingZeroTax(false)
                                            }
                                          }}
                                          style={{ height: 28, padding: '0 10px', fontSize: '0.74rem', fontWeight: 600 }}
                                        >
                                          {classifyingZeroTax ? 'Applying...' : 'Apply to all'}
                                        </button>
                                      </div>
                                    )}
                                  </li>
                                ))}
                              </ul>
                              {validation.issues.length > 6 && (
                                <button
                                  type="button"
                                  className="attio-btn ws-gst-popover-action"
                                  onClick={() => setShowAllIssues(prev => !prev)}
                                >
                                  {showAllIssues ? 'Show fewer' : `Show all ${validation.issues.length} issues`}
                                </button>
                              )}
                              {validation.issues.length >= 50 && (
                                <p className="ws-gst-popover-text" style={{ marginTop: 6, fontSize: '0.7rem' }}>
                                  Showing the first 50 issues (server limit).
                                </p>
                              )}
                            </>
                          ) : (
                            <p className="ws-gst-popover-text">
                              No pre-filing errors or warnings for {period}.
                            </p>
                          )}
                        </aside>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="ws-unified-header-actions">
              <div className="ws-gst-range-group">
                <div ref={fromDateWrapRef} className="ws-gst-datepicker">
                  <DatePicker
                    size="sm"
                    value={fromDate}
                    max={toDate}
                    onChange={(_d, isoVal) => {
                      if (!isoVal) return
                      setFromDate(isoVal)
                      if (isoVal > toDate) setToDate(isoVal)
                    }}
                    aria-label="From date"
                  />
                </div>
                <span className="ws-gst-range-sep" aria-hidden="true">→</span>
                <div className="ws-gst-datepicker">
                  <DatePicker
                    size="sm"
                    value={toDate}
                    min={fromDate}
                    onChange={(_d, isoVal) => {
                      if (!isoVal) return
                      setToDate(isoVal)
                      if (isoVal < fromDate) setFromDate(isoVal)
                    }}
                    aria-label="To date"
                  />
                </div>
              </div>
                <button
                  type="button"
                  className="attio-btn"
                  onClick={() => setShowGuide(prev => !prev)}
                  aria-expanded={showGuide}
                >
                  <BookOpen size={14} strokeWidth={1.6} />
                  Guide
                </button>
                <div ref={downloadMenuRef} style={{ position: 'relative' }}>
                  <button
                    ref={downloadTriggerRef}
                    type="button"
                    className="attio-btn attio-btn-primary"
                    onClick={() => setShowDownloadMenu(prev => !prev)}
                    aria-expanded={showDownloadMenu}
                    disabled={downloading || loading || !report || Boolean(loadError)}
                    title={isCrossMonth ? 'GSTR-1 JSON export requires From and To dates in the same month' : undefined}
                  >
                    {downloading ? <Loader2 size={14} className="ws-spin" /> : <Download size={14} strokeWidth={1.6} />}
                    Download JSON
                  </button>
                  {showDownloadMenu && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        right: 0,
                        minWidth: 264,
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderRadius: 8,
                        boxShadow: '0 10px 28px rgba(15, 23, 42, 0.12)',
                        padding: 6,
                        zIndex: 50,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      {isCrossMonth ? (
                        <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#0f172a', lineHeight: 1.35 }}>
                            Select a single filing month to export GSTR-1 JSON
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', lineHeight: 1.35 }}>
                            GST portal requires one month per file. Current range spans <strong>{fromDate.slice(0, 7)}</strong> to <strong>{toDate.slice(0, 7)}</strong>.
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="attio-btn"
                              style={{ height: 28, padding: '0 10px', fontSize: '0.74rem' }}
                              onClick={() => selectMonthRange(fromDate.slice(0, 7))}
                            >
                              {fromDate.slice(0, 7)}
                            </button>
                            <button
                              type="button"
                              className="attio-btn"
                              style={{ height: 28, padding: '0 10px', fontSize: '0.74rem' }}
                              onClick={() => selectMonthRange(toDate.slice(0, 7))}
                            >
                              {toDate.slice(0, 7)}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            style={{
                              width: '100%',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'flex-start',
                              gap: 3,
                              padding: '9px 12px',
                              border: 'none',
                              borderRadius: 6,
                              background: 'transparent',
                              cursor: 'pointer',
                              textAlign: 'left',
                              fontFamily: 'inherit',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = '#f1f5f9' }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                            onClick={() => handleDownloadJson(true)}
                          >
                            <span style={{ fontWeight: 600, fontSize: '0.8rem', lineHeight: 1.25, color: '#0f172a' }}>GST + Non-Tax JSON</span>
                            <span style={{ fontWeight: 400, fontSize: '0.72rem', lineHeight: 1.3, color: '#64748b' }}>Includes Table 8 (Nil / Non-GST)</span>
                          </button>
                          <button
                            type="button"
                            style={{
                              width: '100%',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'flex-start',
                              gap: 3,
                              padding: '9px 12px',
                              border: 'none',
                              borderRadius: 6,
                              background: 'transparent',
                              cursor: 'pointer',
                              textAlign: 'left',
                              fontFamily: 'inherit',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = '#f1f5f9' }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                            onClick={() => handleDownloadJson(false)}
                          >
                            <span style={{ fontWeight: 600, fontSize: '0.8rem', lineHeight: 1.25, color: '#0f172a' }}>GST Only JSON</span>
                            <span style={{ fontWeight: 400, fontSize: '0.72rem', lineHeight: 1.3, color: '#64748b' }}>Taxable invoices only (no Table 8)</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {showGuide && (
              <div className="ws-gst-doc-box" style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <div className="ws-gst-doc-box-title" style={{ marginBottom: 0 }}>
                    How to File GSTR-1 Manually on gst.gov.in
                  </div>
                  <button
                    type="button"
                    className="ws-gst-popover-close"
                    aria-label="Close guide"
                    onClick={() => setShowGuide(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <ul className="ws-gst-doc-box-list">
                  <li><strong>Due dates (check for notified extensions):</strong> Monthly filers — <strong>GSTR-1</strong> by the <strong>11th</strong> and <strong>GSTR-3B</strong> by the <strong>20th</strong> of the following month. <strong>QRMP</strong> filers — normally <strong>GSTR-1</strong> by the <strong>13th</strong> and <strong>GSTR-3B</strong> by the <strong>22nd or 24th</strong> after the quarter, depending on the state.</li>
                  <li><strong>1. Open Returns Dashboard:</strong> Log in to <a href="https://www.gst.gov.in" target="_blank" rel="noopener noreferrer">gst.gov.in</a> → <strong>Services → Returns → Returns Dashboard</strong>, select <strong>Financial Year</strong>, <strong>Quarter</strong>, and <strong>Period</strong>, and click <strong>SEARCH</strong>.</li>
                  <li><strong>2. No activity this month (Nil Return):</strong> Use <strong>File Nil Return</strong> only if you have <strong>no outward supplies</strong>, <strong>no credit/debit notes</strong>, <strong>no prior-period amendments</strong>, and <strong>no service-advance declarations</strong>. If you have any of those, use the regular non-nil filing workflow below.</li>
                  <li><strong>3. With sales — Fast path (PREPARE OFFLINE):</strong> Confirm your Shop GSTIN in <strong>Settings → General</strong>, clear any red errors, and click <strong>Download JSON</strong>: choose <strong>GST + Non-Tax JSON</strong> (<code>GSTR1_{report?.fp || period.replace('-', '')}.json</code>, includes <strong>Table 8 Nil/Non-GST</strong>) or <strong>GST Only JSON</strong> (<code>GSTR1_{report?.fp || period.replace('-', '')}_taxable.json</code>, taxable invoices only). Both include <strong>B2B</strong>, <strong>B2CL</strong>, <strong>B2CS</strong>, <strong>Table 12 HSN</strong>, and <strong>Table 13 Documents Issued</strong>. On the GSTR-1 tile, click <strong>PREPARE OFFLINE → UPLOAD → Choose File</strong> and wait for status <strong>Processed</strong>.</li>
                  <li><strong>4. With sales — Manual path (PREPARE ONLINE):</strong> Copy values from the tabs below into <strong>B2B</strong> (with GSTIN, invoice-wise), <strong>B2CL</strong> (inter-state &gt; ₹1L), <strong>B2CS</strong> (summary by state &amp; rate), <strong>Table 8 Nil-Rated</strong>, <strong>Table 12 HSN Summary</strong> (copy each <strong>segment / HSN / UQC / rate</strong> row into the matching <strong>B2B</strong> or <strong>B2C</strong> tab — keep separate rows for different segments, UQCs, and rates), and <strong>Table 13 Documents Issued</strong> (mandatory: from/to invoice range &amp; cancelled count).</li>
                  <li><strong>5. Generate Summary &amp; File:</strong> Click <strong>Generate Summary</strong> → <strong>Proceed to File</strong> → cross-check total sales, <strong>CGST / SGST / IGST</strong>, and total invoice value against Workshop → click <strong>File Statement</strong> → tick consent, select <strong>Authorized Signatory</strong>, and verify with <strong>DSC</strong> or <strong>EVC (OTP)</strong>.</li>
                </ul>
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #e2e8f0', fontSize: '0.75rem', color: '#475569', display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                  <span><strong>B2B</strong> — Business-to-Business (buyer has GSTIN)</span>
                  <span><strong>B2C</strong> — Business-to-Consumer (no GSTIN)</span>
                  <span><strong>B2CL</strong> — B2C Large (inter-state &gt; ₹1,00,000, no GSTIN)</span>
                  <span><strong>B2CS</strong> — B2C Small (all other no-GSTIN sales)</span>
                  <span><strong>HSN</strong> — Harmonized System of Nomenclature (product code)</span>
                  <span><strong>UQC</strong> — Unit Quantity Code (<code>KGS</code>, <code>PCS</code>, <code>MTR</code>, <code>LTR</code>)</span>
                  <span><strong>CGST / SGST</strong> — Central / State GST (same state)</span>
                  <span><strong>IGST</strong> — Integrated GST (different state)</span>
                  <span><strong>NIL (Table 8)</strong> — Nil-rated, Exempted &amp; Non-GST (0% tax)</span>
                </div>
              </div>
            )}

            {!report && loading && (
              <div className="ws-gst-loading-shell">
                <LogoLoader size={38} label="Loading GST returns..." showLabel />
              </div>
            )}
            {!loading && loadError && !report && (
              <div className="ws-gst-alert ws-gst-alert--error">
                <div className="ws-gst-alert-head">
                  <AlertTriangle size={14} strokeWidth={1.7} />
                  <strong>{loadError}</strong>
                </div>
              </div>
            )}
            {(report || (!loading && !loadError)) && (
            <div className={`ws-gst-content-shell ${loading ? 'is-refreshing' : ''}`}>
            {report && (
              <div className="ws-gst-kpis">
                <div className="ws-gst-kpi">
                  <div className="ws-gst-kpi-label">Total GST Bills</div>
                  <div className="ws-gst-kpi-value">{gstr1?.docSummary?.active || 0}</div>
                </div>
                <div className="ws-gst-kpi">
                  <div className="ws-gst-kpi-label">Taxable Value</div>
                  <div className="ws-gst-kpi-value">{fmtMoney(gstr3b?.outputTaxable)}</div>
                </div>
                <div className="ws-gst-kpi">
                  <div className="ws-gst-kpi-label">CGST + SGST</div>
                  <div className="ws-gst-kpi-value">
                    {fmtMoney((gstr3b?.outputCgst || 0) + (gstr3b?.outputSgst || 0))}
                  </div>
                </div>
                <div className="ws-gst-kpi">
                  <div className="ws-gst-kpi-label">IGST</div>
                  <div className="ws-gst-kpi-value">{fmtMoney(gstr3b?.outputIgst)}</div>
                </div>
                <div className="ws-gst-kpi">
                  <div className="ws-gst-kpi-label">Output GST before ITC</div>
                  <div className="ws-gst-kpi-value">{fmtMoney(gstr3b?.netPayable)}</div>
                </div>
              </div>
            )}

            <nav className="ws-gst-section-tabs" aria-label="GST data sections">
              <button
                type="button"
                aria-pressed={sectionTab === 'summary'}
                className={`ws-gst-section-tab ${sectionTab === 'summary' ? 'is-active' : ''}`}
                onClick={() => setSectionTab('summary')}
              >
                GSTR-1 Summary
              </button>
              <button
                type="button"
                aria-pressed={sectionTab === 'invoices'}
                className={`ws-gst-section-tab ${sectionTab === 'invoices' ? 'is-active' : ''}`}
                onClick={() => setSectionTab('invoices')}
              >
                GST Invoices
                {report && <span className="ws-gst-tab-count">{gstr1?.invoices?.length || 0}</span>}
              </button>
              <button
                type="button"
                aria-pressed={sectionTab === 'hsn'}
                className={`ws-gst-section-tab ${sectionTab === 'hsn' ? 'is-active' : ''}`}
                onClick={() => setSectionTab('hsn')}
              >
                HSN Summary
                {report && <span className="ws-gst-tab-count">{gstr1?.hsnSummary?.length || 0}</span>}
              </button>
            </nav>

            {sectionTab === 'summary' && (() => {
              const b2bRecords = gstr1?.b2b?.reduce((s, g) => s + g.inv.length, 0) || 0
              const b2bTaxable = gstr1?.b2b?.reduce((s, g) => s + g.inv.reduce((a, i) => a + i.itms[0].itm_det.txval, 0), 0) || 0
              const b2bTax = gstr1?.b2b?.reduce((s, g) => s + g.inv.reduce((a, i) => a + i.itms[0].itm_det.camt + i.itms[0].itm_det.samt + i.itms[0].itm_det.iamt, 0), 0) || 0

              const b2clRecords = gstr1?.b2cl?.reduce((s, g) => s + g.inv.length, 0) || 0
              const b2clTaxable = gstr1?.b2cl?.reduce((s, g) => s + g.inv.reduce((a, i) => a + i.itms[0].itm_det.txval, 0), 0) || 0
              const b2clTax = gstr1?.b2cl?.reduce((s, g) => s + g.inv.reduce((a, i) => a + i.itms[0].itm_det.iamt, 0), 0) || 0

              const b2csRecords = gstr1?.b2cs?.length || 0
              const b2csTaxable = gstr1?.b2cs?.reduce((s, r) => s + r.txval, 0) || 0
              const b2csTax = gstr1?.b2cs?.reduce((s, r) => s + r.camt + r.samt + r.iamt, 0) || 0

              const totalTaxable = b2bTaxable + b2clTaxable + b2csTaxable
              const totalTax = b2bTax + b2clTax + b2csTax
              const grandTotal = totalTaxable + totalTax

              const cgstVal = Number(gstr3b?.outputCgst || 0)
              const sgstVal = Number(gstr3b?.outputSgst || 0)
              const igstVal = Number(gstr3b?.outputIgst || 0)
              const taxPool = cgstVal + sgstVal + igstVal

              const sections = [
                {
                  key: 'B2B',
                  title: 'Registered Buyers',
                  desc: 'Invoices with valid 15-character customer GSTIN',
                  records: b2bRecords,
                  taxable: b2bTaxable,
                  tax: b2bTax,
                  barColor: '#2563eb',
                },
                {
                  key: 'B2CL',
                  title: 'Inter-state Large',
                  desc: 'Unregistered inter-state invoices above ₹1,00,000',
                  records: b2clRecords,
                  taxable: b2clTaxable,
                  tax: b2clTax,
                  barColor: '#0891b2',
                },
                {
                  key: 'B2CS',
                  title: 'Other B2C Sales',
                  desc: 'Intra-state & smaller unregistered customer sales',
                  records: b2csRecords,
                  taxable: b2csTaxable,
                  tax: b2csTax,
                  barColor: '#0f766e',
                },
              ]

              const openFilteredInvoices = (typeKey) => {
                setInvoiceTypeFilter(typeKey)
                setSelectedInvoiceIds([])
                setSectionTab('invoices')
              }

              return (
                <div className="ws-gst-summary-stack">
                  {!loading && report && (
                    <div className="ws-gst-insights-grid">
                      <div className="ws-gst-insight-card">
                        <div className="ws-gst-insight-head">
                          <span className="ws-gst-insight-title">Tax Split (GSTR-3B)</span>
                          <span className="ws-gst-insight-total">{fmtMoney(taxPool)}</span>
                        </div>
                        <div className="ws-gst-split-bar" aria-hidden="true">
                          {taxPool > 0 ? (
                            <>
                              {cgstVal > 0 && (
                                <span
                                  style={{ width: `${(cgstVal / taxPool) * 100}%`, background: '#2563eb' }}
                                  title={`CGST ${fmtMoney(cgstVal)}`}
                                />
                              )}
                              {sgstVal > 0 && (
                                <span
                                  style={{ width: `${(sgstVal / taxPool) * 100}%`, background: '#0f766e' }}
                                  title={`SGST ${fmtMoney(sgstVal)}`}
                                />
                              )}
                              {igstVal > 0 && (
                                <span
                                  style={{ width: `${(igstVal / taxPool) * 100}%`, background: '#d97706' }}
                                  title={`IGST ${fmtMoney(igstVal)}`}
                                />
                              )}
                            </>
                          ) : (
                            <span style={{ width: '100%', background: '#e2e8f0' }} />
                          )}
                        </div>
                        <div className="ws-gst-split-legend">
                          <div className="ws-gst-legend-item">
                            <span className="ws-gst-dot" style={{ background: '#2563eb' }} />
                            <span>CGST</span>
                            <strong>{fmtMoney(cgstVal)}</strong>
                          </div>
                          <div className="ws-gst-legend-item">
                            <span className="ws-gst-dot" style={{ background: '#0f766e' }} />
                            <span>SGST</span>
                            <strong>{fmtMoney(sgstVal)}</strong>
                          </div>
                          <div className="ws-gst-legend-item">
                            <span className="ws-gst-dot" style={{ background: '#d97706' }} />
                            <span>IGST</span>
                            <strong>{fmtMoney(igstVal)}</strong>
                          </div>
                        </div>
                      </div>

                      <div className="ws-gst-insight-card">
                        <div className="ws-gst-insight-head">
                          <span className="ws-gst-insight-title">Document Series</span>
                          <span className={`ws-gst-badge ${validation?.ready ? 'ws-gst-badge--ok' : 'ws-gst-badge--warn'}`}>
                            {validation?.ready ? 'Ready to export' : 'Needs review'}
                          </span>
                        </div>
                        <div className="ws-gst-doc-range">
                          {gstr1?.docSummary?.from && gstr1?.docSummary?.to ? (
                            <>
                              <span className="ws-gst-doc-code">{gstr1.docSummary.from}</span>
                              <span className="ws-gst-doc-arrow">→</span>
                              <span className="ws-gst-doc-code">{gstr1.docSummary.to}</span>
                            </>
                          ) : (
                            <span className="ws-gst-sec-desc">No GST invoice serials issued in {period}</span>
                          )}
                        </div>
                        <div className="ws-gst-doc-stats">
                          <div className="ws-gst-doc-stat">
                            <span>Total Bills</span>
                            <strong>{gstr1?.docSummary?.totalIssued || 0}</strong>
                          </div>
                          <div className="ws-gst-doc-stat">
                            <span>GST Invoices</span>
                            <strong>{gstr1?.docSummary?.active || 0}</strong>
                          </div>
                          <div className="ws-gst-doc-stat">
                            <span>Cancelled</span>
                            <strong>{gstr1?.docSummary?.cancelled || 0}</strong>
                          </div>
                          <div className="ws-gst-doc-stat">
                            <span>Non-GST skipped</span>
                            <strong>{gstr1?.docSummary?.nonGstSkipped || 0}</strong>
                          </div>
                          <div className="ws-gst-doc-stat">
                            <span>Selected Days</span>
                            <strong>
                              {(() => {
                                const start = new Date(`${fromDate}T00:00:00Z`)
                                const end = new Date(`${toDate}T00:00:00Z`)
                                const days = Math.max(1, Math.round((end - start) / 86400000) + 1)
                                return `${days} day${days === 1 ? '' : 's'}`
                              })()}
                            </strong>
                          </div>
                        </div>
                        <p className="ws-gst-note" style={{ margin: '10px 0 0' }}>
                          {validation?.ready
                            ? 'Click Download JSON above, then upload GSTR1_MMYYYY.json on gst.gov.in → Returns Dashboard → Prepare Offline.'
                            : 'Fix pre-filing errors shown above before exporting GSTR-1 JSON.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {report && (
                    <div className="ws-gst-chart-card">
                      <div className="ws-gst-chart-head">
                        <span className="ws-gst-insight-title">
                          Daily GST Trend ({fromDate} → {toDate})
                        </span>
                        <div className="ws-gst-chart-legend">
                          <span className="ws-gst-chart-legend-item">
                            <span className="ws-gst-dot" style={{ background: '#2563eb' }} />
                            <span>Taxable Value</span>
                          </span>
                          <span className="ws-gst-chart-legend-item">
                            <span className="ws-gst-dot" style={{ background: '#0f766e' }} />
                            <span>GST Tax</span>
                          </span>
                        </div>
                      </div>
                      <GstTrendChart data={gstr1?.dailyTrend || []} />
                    </div>
                  )}

                  <div className="attio-table-card ws-gst-table-card">
                    <div className="attio-table-wrap">
                      {loading ? (
                        <div className="ws-gst-empty">Loading GST summary for {period}…</div>
                      ) : (
                        <table className="attio-table ws-gst-attio-table ws-gst-summary-table">
                          <thead>
                            <tr>
                              <th>Section</th>
                              <th className="ws-gst-num">Records</th>
                              <th>Share of Taxable</th>
                              <th className="ws-gst-num">Taxable Value</th>
                              <th className="ws-gst-num">Tax</th>
                              <th className="ws-gst-num">Total</th>
                              <th style={{ width: 34 }} aria-label="View invoices" />
                            </tr>
                          </thead>
                          <tbody>
                            {sections.map((sec) => {
                              const pct = totalTaxable > 0 ? Math.round((sec.taxable / totalTaxable) * 100) : 0
                              const rowTotal = sec.taxable + sec.tax
                              return (
                                <tr
                                  key={sec.key}
                                  className={`ws-gst-summary-row ${sec.records > 0 ? 'is-clickable' : ''}`}
                                  onClick={sec.records > 0 ? () => openFilteredInvoices(sec.key) : undefined}
                                >
                                  <td>
                                    <div className="ws-gst-sec-cell">
                                      <span className={`ws-gst-type-pill ws-gst-type-pill--${sec.key.toLowerCase()}`}>
                                        {sec.key}
                                      </span>
                                      <div className="ws-gst-sec-meta">
                                        <span className="ws-gst-sec-title">{sec.title}</span>
                                        <span className="ws-gst-sec-desc">{sec.desc}</span>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="ws-gst-num ws-gst-hsn-cell">{sec.records}</td>
                                  <td>
                                    <div className="ws-gst-share">
                                      <div className="ws-gst-share-track" aria-hidden="true">
                                        <div
                                          className="ws-gst-share-fill"
                                          style={{ width: `${pct}%`, background: sec.barColor }}
                                        />
                                      </div>
                                      <span className="ws-gst-share-pct">{pct}%</span>
                                    </div>
                                  </td>
                                  <td className="ws-gst-num">{fmtMoney(sec.taxable)}</td>
                                  <td className="ws-gst-num">{fmtMoney(sec.tax)}</td>
                                  <td className="ws-gst-num ws-gst-hsn-cell">{fmtMoney(rowTotal)}</td>
                                  <td className="ws-gst-chevron-cell">
                                    {sec.records > 0 && (
                                      <button
                                        type="button"
                                        className="ws-gst-row-open-btn"
                                        aria-label={`View ${sec.key} invoices`}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          openFilteredInvoices(sec.key)
                                        }}
                                      >
                                        <ChevronRight size={14} strokeWidth={1.7} />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                          <tfoot>
                            {Number(gstr1?.docSummary?.nilCount || 0) > 0 && (
                              <tr>
                                <td>
                                  <div className="ws-gst-sec-cell">
                                    <span className="ws-gst-type-pill">NIL</span>
                                    <div className="ws-gst-sec-meta">
                                      <span className="ws-gst-sec-title">Zero-Tax Supplies (Table 8)</span>
                                      <span className="ws-gst-sec-desc">
                                        {Object.entries(gstr1.docSummary.nilByType || {})
                                          .flatMap(([k, bucket]) => {
                                            if (bucket && typeof bucket === 'object') {
                                              const parts = []
                                              if (Number(bucket.nil_amt || 0) > 0) parts.push(`Nil ${fmtMoney(bucket.nil_amt)}`)
                                              if (Number(bucket.expt_amt || 0) > 0) parts.push(`Exempt ${fmtMoney(bucket.expt_amt)}`)
                                              if (Number(bucket.ngsup_amt || 0) > 0) parts.push(`Non-GST ${fmtMoney(bucket.ngsup_amt)}`)
                                              return parts.length > 0 ? [`${k}: ${parts.join(', ')}`] : []
                                            }
                                            return Number(bucket || 0) > 0 ? [`${k}: ${fmtMoney(bucket)}`] : []
                                          })
                                          .join(' · ') || 'Nil-rated / exempt / non-GST bills'}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td className="ws-gst-num ws-gst-hsn-cell">{gstr1.docSummary.nilCount}</td>
                                <td className="ws-gst-share-pct">—</td>
                                <td className="ws-gst-num">{fmtMoney(gstr1.docSummary.nilAmount)}</td>
                                <td className="ws-gst-num">{fmtMoney(0)}</td>
                                <td className="ws-gst-num ws-gst-hsn-cell">{fmtMoney(gstr1.docSummary.nilAmount)}</td>
                                <td />
                              </tr>
                            )}
                            <tr className="ws-gst-total-row">
                              <td>Total Taxable Supplies</td>
                              <td className="ws-gst-num">{b2bRecords + b2clRecords + b2csRecords}</td>
                              <td className="ws-gst-share-pct">100%</td>
                              <td className="ws-gst-num">{fmtMoney(totalTaxable)}</td>
                              <td className="ws-gst-num">{fmtMoney(totalTax)}</td>
                              <td className="ws-gst-num">{fmtMoney(grandTotal)}</td>
                              <td />
                            </tr>
                          </tfoot>
                        </table>
                      )}
                    </div>
                  </div>
                </div>
              )
            })()}

            {sectionTab === 'invoices' && (() => {
              const allInvoices = gstr1?.invoices || []
              const invQ = invoiceSearch.trim().toLowerCase()
              const filteredInvoices = allInvoices.filter(inv => {
                if (invoiceTypeFilter !== 'ALL' && inv.invoiceType !== invoiceTypeFilter) return false
                if (!invQ) return true
                return (
                  String(inv.billNumber || '').toLowerCase().includes(invQ) ||
                  String(inv.customerName || '').toLowerCase().includes(invQ) ||
                  String(inv.customerGstin || '').toLowerCase().includes(invQ) ||
                  String(inv.placeOfSupply || '').toLowerCase().includes(invQ)
                )
              })
              const totalInvPages = Math.ceil(filteredInvoices.length / PAGE_LIMIT) || 1
              const safeInvPage = Math.min(invoicePage, totalInvPages)
              const pagedInvoices = filteredInvoices.slice((safeInvPage - 1) * PAGE_LIMIT, safeInvPage * PAGE_LIMIT)
              return (
            <div className="attio-table-card ws-gst-table-card">
              <div className="ws-gst-section-bar">
                <div className="ws-gst-bar-left" style={{ gap: 10 }}>
                  <span className="ws-gst-section-title">GST Invoices</span>
                  <select
                    className="attio-btn"
                    style={{ height: 28, padding: '0 8px', fontSize: '0.75rem', fontWeight: 500 }}
                    aria-label="Filter GST invoice section"
                    value={invoiceTypeFilter}
                    onChange={(e) => {
                      setInvoiceTypeFilter(e.target.value)
                      setSelectedInvoiceIds([])
                      setInvoicePage(1)
                    }}
                  >
                    <option value="ALL">All Sections</option>
                    <option value="B2B">4A, 4B, 6B, 6C – B2B Invoices</option>
                    <option value="B2CL">5A – B2C (Large)</option>
                    <option value="B2CS">7 – B2C (Others)</option>
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ExpandableSearch
                    placeholder="Search invoice, customer, GSTIN..."
                    value={invoiceSearch}
                    onChange={(e) => {
                      setInvoiceSearch(e.target.value)
                      setSelectedInvoiceIds([])
                      setInvoicePage(1)
                    }}
                  />
                  {report && (
                    <span className="ws-gst-badge ws-gst-badge--ok">
                      {filteredInvoices.length} invoices
                    </span>
                  )}
                </div>
              </div>
              <div className="attio-table-wrap">
                {!loading && pagedInvoices.length > 0 ? (
                  <table className="attio-table ws-gst-attio-table">
                    <thead>
                      <tr>
                        <th style={{ width: 42, textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            aria-label="Select all GST invoices"
                            checked={
                              pagedInvoices.length > 0 &&
                              pagedInvoices.every(inv => selectedInvoiceIds.includes(inv.id))
                            }
                            onChange={(e) => {
                              setSelectedInvoiceIds(
                                e.target.checked ? pagedInvoices.map(inv => inv.id) : []
                              )
                            }}
                          />
                        </th>
                        <th>Receiver GSTIN/UIN</th>
                        <th>Receiver Name</th>
                        <th>Invoice No.</th>
                        <th>Invoice Date</th>
                        <th>Place of Supply</th>
                        <th>Supply Type</th>
                        <th>Invoice Type</th>
                        <th>Reverse Charge</th>
                        <th className="ws-gst-num">Rate</th>
                        <th className="ws-gst-num">Taxable</th>
                        <th className="ws-gst-num">CGST</th>
                        <th className="ws-gst-num">SGST</th>
                        <th className="ws-gst-num">IGST</th>
                        <th className="ws-gst-num">Total Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedInvoices.map((inv) => {
                        const isSelected = selectedInvoiceIds.includes(inv.id)
                        return (
                          <tr key={inv.id} className={isSelected ? 'is-selected' : ''}>
                            <td style={{ width: 42, textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                className="attio-chk"
                                aria-label={`Select invoice ${inv.billNumber}`}
                                checked={isSelected}
                                onChange={() => toggleInvoiceSelection(inv.id)}
                              />
                            </td>
                            <td className="ws-gst-hsn-cell">{inv.customerGstin || '—'}</td>
                            <td>{inv.customerName}</td>
                            <td className="ws-gst-hsn-cell">{inv.billNumber}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{inv.date || '—'}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{inv.placeOfSupply || '—'}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {inv.supplyType === 'inter' ? 'Inter-State' : 'Intra-State'}
                            </td>
                            <td>
                              <span
                                className={`ws-gst-type-pill ws-gst-type-pill--${String(inv.invoiceType || 'b2cs').toLowerCase()}`}
                                title={getInvoiceTypeTitle(inv.invoiceType)}
                              >
                                {inv.invoiceType}
                              </span>
                            </td>
                            <td>{inv.reverseCharge === 'Y' ? 'Yes' : 'No'}</td>
                            <td className="ws-gst-num">{inv.taxRate}%</td>
                            <td className="ws-gst-num">{fmtMoney(inv.taxable)}</td>
                            <td className="ws-gst-num">{fmtMoney(inv.cgst)}</td>
                            <td className="ws-gst-num">{fmtMoney(inv.sgst)}</td>
                            <td className="ws-gst-num">{fmtMoney(inv.igst)}</td>
                            <td className="ws-gst-num">{fmtMoney(inv.total)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="ws-gst-empty">{emptyInvoicesMessage}</div>
                )}
              </div>
              {!loading && filteredInvoices.length > 0 && (
                <TablePagination
                  page={safeInvPage}
                  setPage={setInvoicePage}
                  total={filteredInvoices.length}
                  limit={PAGE_LIMIT}
                />
              )}
            </div>
              )
            })()}

            {sectionTab === 'hsn' && (() => {
              const allHsn = gstr1?.hsnSummary || []
              const hsnQ = hsnSearch.trim().toLowerCase()
              const filteredHsn = allHsn.filter(r => {
                if (!hsnQ) return true
                const invMatch = Array.isArray(r.invoiceNumbers) &&
                  r.invoiceNumbers.some(num => String(num || '').toLowerCase().includes(hsnQ))
                return (
                  String(r.hsn_sc || '').toLowerCase().includes(hsnQ) ||
                  String(r.desc || '').toLowerCase().includes(hsnQ) ||
                  String(r.uqc || '').toLowerCase().includes(hsnQ) ||
                  invMatch
                )
              })
              const totalHsnPages = Math.ceil(filteredHsn.length / PAGE_LIMIT) || 1
              const safeHsnPage = Math.min(hsnPage, totalHsnPages)
              const pagedHsn = filteredHsn.slice((safeHsnPage - 1) * PAGE_LIMIT, safeHsnPage * PAGE_LIMIT)
              return (
            <div className="attio-table-card ws-gst-table-card">
              <div className="ws-gst-section-bar">
                <div className="ws-gst-bar-left">
                  <span className="ws-gst-section-title">HSN Summary</span>
                  <span className="ws-gst-note" style={{ margin: 0 }}>
                    UQC codes are based on your platform UOM list (Settings → Unit of Measure).
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ExpandableSearch
                    placeholder="Search HSN, UQC, invoice..."
                    value={hsnSearch}
                    onChange={(e) => {
                      setHsnSearch(e.target.value)
                      setSelectedHsnKeys([])
                      setHsnPage(1)
                    }}
                  />
                  {report && (
                    <span className="ws-gst-badge ws-gst-badge--ok">
                      {filteredHsn.length} rows
                    </span>
                  )}
                </div>
              </div>
              <div className="attio-table-wrap ws-gst-hsn-wrap">
                {!loading && pagedHsn.length > 0 ? (
                  <table className="attio-table ws-gst-attio-table">
                    <thead>
                      <tr>
                        <th style={{ width: 42, textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            aria-label="Select all HSN rows"
                            checked={
                              pagedHsn.length > 0 &&
                              pagedHsn.every(r => selectedHsnKeys.includes(`${r.segment || 'b2c'}-${r.hsn_sc}-${r.uqc}-${r.rt}`))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedHsnKeys(pagedHsn.map(r => `${r.segment || 'b2c'}-${r.hsn_sc}-${r.uqc}-${r.rt}`))
                              } else {
                                setSelectedHsnKeys([])
                              }
                            }}
                          />
                        </th>
                        <th>HSN/SAC</th>
                        <th>Invoices</th>
                        <th>UQC</th>
                        <th className="ws-gst-num">Qty</th>
                        <th className="ws-gst-num">Rate</th>
                        <th className="ws-gst-num">Taxable</th>
                        <th className="ws-gst-num">CGST</th>
                        <th className="ws-gst-num">SGST</th>
                        <th className="ws-gst-num">IGST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedHsn.map((row) => {
                        const rowKey = `${row.segment || 'b2c'}-${row.hsn_sc}-${row.uqc}-${row.rt}`
                        const isSelected = selectedHsnKeys.includes(rowKey)
                        return (
                          <tr key={rowKey} className={isSelected ? 'is-selected' : ''}>
                            <td style={{ width: 42, textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                className="attio-chk"
                                aria-label={`Select HSN ${row.hsn_sc || 'Missing'}`}
                                checked={isSelected}
                                onChange={() => toggleHsnSelection(rowKey)}
                              />
                            </td>
                            <td className="ws-gst-hsn-cell">
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <span style={{ color: row.hsn_sc ? '#15803d' : '#94a3b8', fontWeight: 600 }}>{row.hsn_sc || 'Missing'}</span>
                                <span
                                  className={`ws-gst-type-pill ws-gst-type-pill--${row.segment === 'b2b' ? 'b2b' : 'b2cs'}`}
                                  style={{ fontSize: '0.62rem', padding: '1px 5px' }}
                                  title={row.segment === 'b2b' ? 'B2B — Business-to-Business (buyer has GSTIN)' : 'B2C — Business-to-Consumer (no GSTIN)'}
                                >
                                  {row.segment === 'b2b' ? 'B2B' : 'B2C'}
                                </span>
                              </div>
                            </td>
                            <td style={{ fontSize: '0.74rem', color: '#475569', whiteSpace: 'normal', maxWidth: 220 }}>
                              {Array.isArray(row.invoiceNumbers) && row.invoiceNumbers.length > 0
                                ? row.invoiceNumbers.join(', ')
                                : '—'}
                            </td>
                            <td>{row.uqc}</td>
                            <td className="ws-gst-num">{row.qty}</td>
                            <td className="ws-gst-num">{row.rt}%</td>
                            <td className="ws-gst-num">{fmtMoney(row.txval)}</td>
                            <td className="ws-gst-num">{fmtMoney(row.camt)}</td>
                            <td className="ws-gst-num">{fmtMoney(row.samt)}</td>
                            <td className="ws-gst-num">{fmtMoney(row.iamt)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="ws-gst-empty">
                    {loading ? `Loading HSN summary for ${period}…` : `No invoices found for ${period}.`}
                  </div>
                )}
              </div>
              {!loading && filteredHsn.length > 0 && (
                <TablePagination
                  page={safeHsnPage}
                  setPage={setHsnPage}
                  total={filteredHsn.length}
                  limit={PAGE_LIMIT}
                />
              )}
            </div>
              )
            })()}
            </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
