import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import axios from 'axios'
import { Activity, Check, ChevronDown, ChevronRight, Copy, RefreshCw, ShieldCheck } from 'lucide-react'
import './Observability.css'

const OBS_TOKEN_KEY = 'ws_obs_token'
const API_BASE = import.meta.env.VITE_API_URL || '/api'

function getStatusPillClass(status) {
  if (status >= 500) return 'ws-obs-pill ws-obs-pill-err'
  if (status >= 400) return 'ws-obs-pill ws-obs-pill-warn'
  return 'ws-obs-pill ws-obs-pill-ok'
}

function getDurationClass(ms) {
  if (ms > 500) return 'ws-obs-pill ws-obs-pill-err'
  if (ms > 200) return 'ws-obs-pill ws-obs-pill-warn'
  return 'ws-obs-mono'
}

function formatUptime(seconds) {
  const s = Math.max(0, Number(seconds) || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s % 60}s`
  return `${s}s`
}

function formatQueriesForCopy(items) {
  return items
    .map((reqItem) => {
      let user = 'Anonymous'
      if (reqItem.userName || reqItem.userId) {
        const displayName = reqItem.userName || 'User'
        const idSuffix = reqItem.userId ? ` (${reqItem.userId})` : ''
        user = `${displayName}${idSuffix}`
      }
      const safeReqId = reqItem.requestId || '—'
      const header = `[${reqItem.timestamp}] ${reqItem.method} ${reqItem.path || reqItem.route} | status=${reqItem.status} | total=${reqItem.durationMs}ms | db=${reqItem.dbQueries} queries (${reqItem.dbDurationMs}ms) | user=${user} | reqId=${safeReqId}`
      const qs = (reqItem.queries || []).map((q, idx) => {
        const timing = q.ok ? `${q.durationMs}ms` : `ERR ${q.durationMs}ms`
        const sqlText = q.sql || '(query text unavailable)'
        return `  ${idx + 1}. [${timing}] ${sqlText}`
      })
      return qs.length ? `${header}\n${qs.join('\n')}` : `${header}\n  (no SQL queries)`
    })
    .join('\n\n')
}

export default function ObservabilityPage() {
  const navigate = useNavigate()
  const [token, setToken] = useState(() => {
    try {
      return sessionStorage.getItem(OBS_TOKEN_KEY) || ''
    } catch {
      return ''
    }
  })
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState('endpoints')
  const [search, setSearch] = useState('')
  const [slowOnly, setSlowOnly] = useState(false)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [refreshMs, setRefreshMs] = useState(5000)
  const [expandedId, setExpandedId] = useState(null)
  const [copiedKey, setCopiedKey] = useState('')
  const [manualCopyText, setManualCopyText] = useState('')
  const [manualCopySeq, setManualCopySeq] = useState(0)
  const copyTimerRef = useRef(null)
  const copySeqRef = useRef(0)
  const manualCopyRef = useRef(null)
  const manualCopyOpenerRef = useRef(null)
  const searchInputRef = useRef(null)
  const requestSeqRef = useRef(0)
  const sessionTokenRef = useRef(token)
  const activeAbortRef = useRef(null)

  const copyText = useCallback(async (text, key) => {
    const attemptId = copySeqRef.current + 1
    copySeqRef.current = attemptId
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    try {
      if (!navigator.clipboard?.writeText) {
        if (attemptId !== copySeqRef.current) return
        manualCopyOpenerRef.current = opener
        setManualCopyText(text)
        setManualCopySeq((n) => n + 1)
        setError('Unable to copy to clipboard. Please copy manually.')
        return
      }
      await navigator.clipboard.writeText(text)
      if (attemptId !== copySeqRef.current) return
      manualCopyOpenerRef.current = null
      setManualCopyText('')
    setError((prev) => (prev === 'Unable to copy to clipboard. Please copy manually.' ? '' : prev))
    } catch {
      if (attemptId !== copySeqRef.current) return
      manualCopyOpenerRef.current = opener
      setManualCopyText(text)
      setManualCopySeq((n) => n + 1)
      setError('Unable to copy to clipboard. Please copy manually.')
      return
    }
    setCopiedKey(key)
    window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(''), 2000)
  }, [])

  const handleCloseManualCopy = useCallback(() => {
    copySeqRef.current += 1
    const opener = manualCopyOpenerRef.current
    manualCopyOpenerRef.current = null
    setManualCopyText('')
    setError((prev) => (prev === 'Unable to copy to clipboard. Please copy manually.' ? '' : prev))
    window.requestAnimationFrame(() => {
      if (opener?.isConnected && !opener.disabled) {
        opener.focus()
        if (document.activeElement === opener) return
      }
      if (searchInputRef.current?.isConnected) {
        searchInputRef.current.focus()
      } else {
        document.getElementById('ws-obs-tab-requests')?.focus()
      }
    })
  }, [])

  useEffect(() => () => window.clearTimeout(copyTimerRef.current), [])

  useEffect(() => {
    if (manualCopyText && manualCopyRef.current) {
      manualCopyRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
      manualCopyRef.current.focus({ preventScroll: true })
      manualCopyRef.current.select()
    }
  }, [manualCopyText, manualCopySeq])

  useEffect(() => {
    sessionTokenRef.current = token
  }, [token])

  const signOut = useCallback(() => {
    activeAbortRef.current?.abort()
    requestSeqRef.current += 1
    try {
      sessionStorage.removeItem(OBS_TOKEN_KEY)
    } catch {
      // ignore storage errors
    }
    setToken('')
    setData(null)
    setError('')
    setLoading(false)
    navigate('/login', { replace: true })
  }, [navigate])

  const fetchOverview = useCallback(async (silent = false) => {
    if (!token) return
    // Skip background poll ticks while a request is already in flight
    if (silent && activeAbortRef.current) return
    const seq = ++requestSeqRef.current
    const reqToken = token
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller

    if (!silent) setLoading(true)
    setError('')
    try {
      const res = await axios.get(`${API_BASE}/observability/overview`, {
        signal: controller.signal,
        headers: { Authorization: `Bearer ${reqToken}` },
        params: {
          q: search.trim() || undefined,
          slowOnly: slowOnly ? '1' : undefined,
          errorsOnly: errorsOnly ? '1' : undefined,
          limit: 120,
        },
      })
      if (seq !== requestSeqRef.current || reqToken !== sessionTokenRef.current) return
      setData(res.data)
    } catch (err) {
      if (
        seq !== requestSeqRef.current
        || reqToken !== sessionTokenRef.current
        || err?.code === 'ERR_CANCELED'
        || err?.name === 'CanceledError'
      ) {
        return
      }
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        signOut()
        return
      }
      setError(err?.response?.data?.error || 'Failed to load observability metrics.')
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null
      }
      if (seq === requestSeqRef.current && reqToken === sessionTokenRef.current && !silent) {
        setLoading(false)
      }
    }
  }, [token, search, slowOnly, errorsOnly, signOut])

  useEffect(() => {
    if (!token) return undefined
    void fetchOverview(false)
    if (!refreshMs) {
      return () => {
        activeAbortRef.current?.abort()
      }
    }
    const timer = window.setInterval(() => {
      void fetchOverview(true)
    }, refreshMs)
    return () => {
      window.clearInterval(timer)
      activeAbortRef.current?.abort()
    }
  }, [token, refreshMs, fetchOverview])

  if (!token) {
    return <Navigate to="/login" replace />
  }

  const summary = data?.summary || {}
  const system = data?.system || {}
  const endpoints = data?.endpoints || []
  const recentRequests = data?.recentRequests || []

  return (
    <div className="ws-obs-page">
      <header className="ws-obs-topbar">
        <div className="ws-obs-brand">
          <span className="ws-obs-dot" aria-hidden="true" />
          <ShieldCheck size={17} color="#2563eb" />
          <div>
            <h1 className="ws-obs-title">Workshop Observability</h1>
            <div className="ws-obs-meta">
              {data?.timestamp ? `Updated ${new Date(data.timestamp).toLocaleTimeString()}` : 'Connecting...'}
              {system.uptimeSeconds != null ? ` · Uptime ${formatUptime(system.uptimeSeconds)}` : ''}
            </div>
          </div>
        </div>

        <div className="ws-obs-actions">
          <select
            className="ws-obs-select"
            aria-label="Auto refresh interval"
            value={refreshMs}
            onChange={(e) => setRefreshMs(Number(e.target.value))}
          >
            <option value={0}>Auto-refresh: Off</option>
            <option value={5000}>Every 5s</option>
            <option value={15000}>Every 15s</option>
            <option value={30000}>Every 30s</option>
          </select>
          <button type="button" className="ws-obs-btn" onClick={() => void fetchOverview(false)}>
            <RefreshCw size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }} />
            Refresh
          </button>
          <button type="button" className="ws-obs-btn ws-obs-btn-danger" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>

      <main className="ws-obs-body">
        {error && <div className="ws-obs-error" role="alert">{error}</div>}
        {manualCopyText && (
          <div className="ws-obs-card" style={{ padding: 12, marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>
                Select and copy manually (Ctrl+C / Cmd+C)
              </span>
              <button
                type="button"
                className="ws-obs-btn"
                style={{ height: 24, fontSize: 11 }}
                onClick={handleCloseManualCopy}
              >
                Close
              </button>
            </div>
            <textarea
              ref={manualCopyRef}
              readOnly
              value={manualCopyText}
              aria-label="Formatted queries for manual copy"
              onFocus={(e) => e.currentTarget.select()}
              style={{
                width: '100%',
                minHeight: 120,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11.5,
                padding: 8,
                borderRadius: 6,
                border: '1px solid #cbd5e1',
                boxSizing: 'border-box',
              }}
            />
          </div>
        )}

        <section className="ws-obs-kpis" aria-label="System summary metrics">
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">Total Requests</div>
            <div className="ws-obs-kpi-val">{summary.totalRequests ?? '—'}</div>
            <div className="ws-obs-kpi-sub">{summary.endpointCount ?? 0} tracked routes</div>
          </div>
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">5xx Error Rate</div>
            <div className="ws-obs-kpi-val">{summary.errorRate != null ? `${summary.errorRate}%` : '—'}</div>
            <div className="ws-obs-kpi-sub">{summary.totalErrors ?? 0} server errors</div>
          </div>
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">Overall p95</div>
            <div className="ws-obs-kpi-val">{summary.overallP95Ms != null ? `${summary.overallP95Ms}ms` : '—'}</div>
            <div className="ws-obs-kpi-sub">across recent requests</div>
          </div>
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">Avg DB Queries</div>
            <div className="ws-obs-kpi-val">{summary.avgDbQueries ?? '—'}</div>
            <div className="ws-obs-kpi-sub">queries per request</div>
          </div>
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">Heap Memory</div>
            <div className="ws-obs-kpi-val">
              {system.memory ? `${system.memory.heapUsedMB} MB` : '—'}
            </div>
            <div className="ws-obs-kpi-sub">
              {system.memory ? `RSS ${system.memory.rssMB} MB` : ''}
            </div>
          </div>
          <div className="ws-obs-kpi">
            <div className="ws-obs-kpi-label">DB Pool</div>
            <div className="ws-obs-kpi-val">
              {system.dbPool ? `${system.dbPool.idleCount}/${system.dbPool.totalCount}` : '—'}
            </div>
            <div className="ws-obs-kpi-sub">
              {system.dbPool ? `idle/total · ${system.dbPool.waitingCount} waiting` : ''}
            </div>
          </div>
        </section>

        <section className="ws-obs-card">
          <div className="ws-obs-toolbar">
            <div
              className="ws-obs-tabs"
              role="tablist"
              tabIndex={-1}
              aria-label="Observability views"
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const nextTab = tab === 'endpoints' ? 'requests' : 'endpoints'
                setTab(nextTab)
                document.getElementById(`ws-obs-tab-${nextTab}`)?.focus()
              }}
            >
              <button
                id="ws-obs-tab-endpoints"
                type="button"
                role="tab"
                tabIndex={tab === 'endpoints' ? 0 : -1}
                aria-selected={tab === 'endpoints'}
                aria-controls="ws-obs-panel-endpoints"
                className={`ws-obs-tab ${tab === 'endpoints' ? 'is-active' : ''}`}
                onClick={() => setTab('endpoints')}
              >
                All APIs ({endpoints.length})
              </button>
              <button
                id="ws-obs-tab-requests"
                type="button"
                role="tab"
                tabIndex={tab === 'requests' ? 0 : -1}
                aria-selected={tab === 'requests'}
                aria-controls="ws-obs-panel-requests"
                className={`ws-obs-tab ${tab === 'requests' ? 'is-active' : ''}`}
                onClick={() => setTab('requests')}
              >
                Recent Requests & Queries ({recentRequests.length})
              </button>
            </div>

            {tab === 'requests' && (
              <div className="ws-obs-filters">
                <input
                  ref={searchInputRef}
                  type="search"
                  className="ws-obs-input"
                  style={{ height: 30, minWidth: 210 }}
                  placeholder="Search user, ID, route, path or request ID"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  type="button"
                  aria-pressed={slowOnly}
                  className={`ws-obs-chip ${slowOnly ? 'is-active' : ''}`}
                  onClick={() => setSlowOnly((v) => !v)}
                >
                  Slow &gt;500ms
                </button>
                <button
                  type="button"
                  aria-pressed={errorsOnly}
                  className={`ws-obs-chip ${errorsOnly ? 'is-active' : ''}`}
                  onClick={() => setErrorsOnly((v) => !v)}
                >
                  Errors 5xx
                </button>
                <button
                  type="button"
                  className="ws-obs-btn"
                  style={{ height: 30, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  disabled={recentRequests.length === 0}
                  onClick={() => void copyText(formatQueriesForCopy(recentRequests), 'all')}
                >
                  {copiedKey === 'all' ? <Check size={12} color="#16a34a" /> : <Copy size={12} />}
                  {copiedKey === 'all' ? 'Copied!' : 'Copy all queries'}
                </button>
              </div>
            )}
          </div>

          {loading && !data && (
            <div className="ws-obs-empty">Loading observability data...</div>
          )}
          {!(loading && !data) && tab === 'endpoints' && (
            <div id="ws-obs-panel-endpoints" role="tabpanel" aria-labelledby="ws-obs-tab-endpoints">
              {endpoints.length === 0 ? (
                <div className="ws-obs-empty">
                  <Activity size={18} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 6 }} />
                  No API traffic recorded on this server instance yet. Hit a few endpoints and click Refresh.
                </div>
              ) : (
                <div className="ws-obs-table-wrap">
                  <table className="ws-obs-table">
                    <thead>
                      <tr>
                        <th>Endpoint</th>
                        <th>Requests</th>
                        <th>5xx Errors</th>
                        <th>p50</th>
                        <th>p95</th>
                        <th>Max</th>
                        <th>Avg DB Queries</th>
                      </tr>
                    </thead>
                    <tbody>
                      {endpoints.map((ep) => (
                        <tr key={ep.endpoint}>
                          <td className="ws-obs-mono">{ep.endpoint}</td>
                          <td className="ws-obs-mono">{ep.count}</td>
                          <td>
                            <span className={ep.errors > 0 ? 'ws-obs-pill ws-obs-pill-err' : 'ws-obs-mono'}>
                              {ep.errors}
                            </span>
                          </td>
                          <td className="ws-obs-mono">{ep.p50Ms}ms</td>
                          <td><span className={getDurationClass(ep.p95Ms)}>{ep.p95Ms}ms</span></td>
                          <td className="ws-obs-mono">{ep.maxMs}ms</td>
                          <td className="ws-obs-mono">{ep.avgDbQueries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          {!(loading && !data) && tab !== 'endpoints' && (
            <div id="ws-obs-panel-requests" role="tabpanel" aria-labelledby="ws-obs-tab-requests">
              {recentRequests.length === 0 ? (
                <div className="ws-obs-empty">No matching requests recorded yet.</div>
              ) : (
                <div className="ws-obs-table-wrap">
                  <table className="ws-obs-table">
                    <thead>
                      <tr>
                        <th style={{ width: 28 }} />
                        <th>Time</th>
                        <th>User</th>
                        <th>Method</th>
                        <th>Path</th>
                        <th>Status</th>
                        <th>Total</th>
                        <th>DB Queries</th>
                        <th>DB Time</th>
                        <th>Request ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentRequests.map((reqItem) => {
                        const rowId = reqItem.traceId || reqItem.requestId
                        const isOpen = expandedId === rowId
                        const queries = reqItem.queries || []
                        const toggleRow = () => setExpandedId(isOpen ? null : rowId)
                        return (
                          <Fragment key={rowId}>
                            <tr
                              className="ws-obs-row-click"
                              onClick={toggleRow}
                            >
                              <td>
                                <button
                                  type="button"
                                  aria-expanded={isOpen}
                                  aria-label={`${isOpen ? 'Hide' : 'Show'} SQL queries for ${reqItem.method} ${reqItem.path || reqItem.route}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    toggleRow()
                                  }}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: 2,
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'inherit',
                                    cursor: 'pointer',
                                  }}
                                >
                                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                </button>
                              </td>
                              <td className="ws-obs-mono">
                                {new Date(reqItem.timestamp).toLocaleTimeString()}
                              </td>
                              <td>
                                {reqItem.userName || reqItem.userId ? (
                                  <div>
                                    <div style={{ fontWeight: 600, fontSize: 12 }}>
                                      {reqItem.userName || 'User'}
                                    </div>
                                    {reqItem.userId && (
                                      <div className="ws-obs-mono" style={{ fontSize: 11, color: '#64748b' }}>
                                        {reqItem.userId}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span style={{ color: '#94a3b8', fontSize: 11.5 }}>Anonymous</span>
                                )}
                              </td>
                              <td className="ws-obs-mono">{reqItem.method}</td>
                              <td className="ws-obs-mono">{reqItem.path || reqItem.route}</td>
                              <td>
                                <span className={getStatusPillClass(reqItem.status)}>{reqItem.status}</span>
                              </td>
                              <td>
                                <span className={getDurationClass(reqItem.durationMs)}>{reqItem.durationMs}ms</span>
                              </td>
                              <td className="ws-obs-mono">{reqItem.dbQueries}</td>
                              <td className="ws-obs-mono">{reqItem.dbDurationMs}ms</td>
                              <td className="ws-obs-mono" style={{ color: '#64748b' }}>
                                {reqItem.requestId ? `${reqItem.requestId.slice(0, 10)}…` : '—'}
                              </td>
                            </tr>
                            {isOpen && (
                              <tr key={`${rowId}-q`}>
                                <td colSpan={10} className="ws-obs-queries-cell">
                                  <div className="ws-obs-queries-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                                    <span>
                                      SQL Queries ({queries.length}{reqItem.dbQueries > queries.length ? ` of ${reqItem.dbQueries}` : ''}) — Full Request ID: <span className="ws-obs-mono">{reqItem.requestId || '—'}</span>
                                    </span>
                                    <button
                                      type="button"
                                      className="ws-obs-btn"
                                      style={{ height: 26, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                      onClick={() => void copyText(formatQueriesForCopy([reqItem]), rowId)}
                                    >
                                      {copiedKey === rowId ? <Check size={11} color="#16a34a" /> : <Copy size={11} />}
                                      {copiedKey === rowId ? 'Copied!' : 'Copy'}
                                    </button>
                                  </div>
                                  {queries.length === 0 ? (
                                    <div style={{ color: '#64748b', fontSize: 12 }}>
                                      No SQL queries executed for this request (served from cache or non-DB route).
                                    </div>
                                  ) : (
                                    (() => {
                                      const totalTimelineMs = Math.max(
                                        Number(reqItem.durationMs) || 1,
                                        queries.reduce((sum, q) => sum + (Number(q.durationMs) || 0), 0),
                                        1
                                      )
                                      let offsetMs = 0
                                      const bars = queries.map((q, idx) => {
                                        const dur = Math.max(0, Number(q.durationMs) || 0)
                                        const startPct = (offsetMs / totalTimelineMs) * 100
                                        const widthPct = Math.max(2, (dur / totalTimelineMs) * 100)
                                        offsetMs += dur
                                        const sqlClean = String(q.sql || 'Query').trim()
                                        const opWord = (sqlClean.split(/\s+/)[0] || 'SQL').toUpperCase()
                                        let barColor = 'blue'
                                        if (!q.ok) barColor = 'red'
                                        else if (opWord === 'INSERT' || opWord === 'UPDATE' || opWord === 'DELETE') barColor = 'amber'
                                        else if (dur > 200) barColor = 'purple'
                                        else if (opWord === 'BEGIN' || opWord === 'COMMIT' || opWord === 'ROLLBACK') barColor = 'teal'
                                        return {
                                          key: `${rowId}-q-${dur}-${q.ok ? '1' : '0'}-${idx}`,
                                          idx,
                                          q,
                                          dur,
                                          startPct: Math.min(startPct, 98),
                                          widthPct: Math.min(widthPct, 100 - Math.min(startPct, 98)),
                                          opWord,
                                          barColor,
                                          sqlClean,
                                        }
                                      })
                                      return (
                                        <div className="ws-obs-trace">
                                          <div className="ws-obs-trace-head">
                                            <span className="ws-obs-trace-meta">
                                              <strong>{reqItem.method}</strong> {reqItem.path || reqItem.route} · {queries.length} steps
                                            </span>
                                            <span className="ws-obs-mono ws-obs-trace-total">
                                              DB {reqItem.dbDurationMs}ms / {reqItem.durationMs}ms total
                                            </span>
                                          </div>
                                          <div className="ws-obs-trace-ruler">
                                            <span>0ms</span>
                                            <span>{Math.round(totalTimelineMs * 0.25)}ms</span>
                                            <span>{Math.round(totalTimelineMs * 0.5)}ms</span>
                                            <span>{Math.round(totalTimelineMs * 0.75)}ms</span>
                                            <span>{Math.round(totalTimelineMs)}ms</span>
                                          </div>
                                          <div className="ws-obs-trace-lanes">
                                            {bars.map((b) => (
                                              <div key={b.key} className="ws-obs-trace-lane" title={b.sqlClean}>
                                                <div className="ws-obs-trace-label">
                                                  <span className={`ws-obs-trace-dot ws-obs-dot-${b.barColor}`} />
                                                  <span className="ws-obs-trace-op">{b.idx + 1}. {b.opWord}</span>
                                                </div>
                                                <div className="ws-obs-trace-track">
                                                  <div
                                                    className={`ws-obs-trace-bar ws-obs-bar-${b.barColor}`}
                                                    style={{ left: `${b.startPct}%`, width: `${b.widthPct}%` }}
                                                  >
                                                    <span>{b.q.ok ? `${b.dur}ms` : `ERR ${b.dur}ms`}</span>
                                                  </div>
                                                </div>
                                              </div>
                                            ))}
                                          </div>
                                          <div className="ws-obs-trace-steps">
                                            {bars.map((b) => (
                                              <div key={`${b.key}-sql`} className="ws-obs-query-item">
                                                <span className="ws-obs-query-sql">
                                                  <strong style={{ color: '#64748b', marginRight: 6 }}>{b.idx + 1}.</strong>
                                                  {b.sqlClean}
                                                </span>
                                                <span className={b.q.ok ? getDurationClass(b.dur) : 'ws-obs-pill ws-obs-pill-err'}>
                                                  {b.q.ok ? `${b.dur}ms` : `ERR · ${b.dur}ms`}
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      )
                                    })()
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
