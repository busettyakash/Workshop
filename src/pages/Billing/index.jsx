import React, { useState, useEffect, useRef } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import {
  Plus, Receipt, TrendingUp, Clock, CheckCircle,
  Trash2, Loader2, Check, Eye, Download, Upload,
  FileText, Star, X, ChevronLeft, ChevronRight, Search, Filter, ArrowUpDown, BarChart2
} from 'lucide-react'
import { getAvatarColor, getSingleLetter, getPillStyle } from '../../utils/tableHelpers'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import PageLoader from '../../components/ui/PageLoader'
import TablePagination from '../../components/ui/TablePagination'
import BillPreview from './BillPreview'
import { useNavigate } from 'react-router'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

const STATUS_MAP = {
  paid: { bg: '#dcfce7', text: '#166534', label: 'Paid' },
  unpaid: { bg: '#fef3c7', text: '#92400e', label: 'Pending' },
  cancelled: { bg: '#fee2e2', text: '#991b1b', label: 'Cancelled' },
}

const NEXT_SORT = {
  '': 'id_asc',
  id_asc: 'id_desc',
  id_desc: 'amount_asc',
  amount_asc: 'amount_desc',
  amount_desc: ''
}

const SORT_LABELS = {
  id_asc: 'ID Asc',
  id_desc: 'ID Desc',
  amount_asc: 'Min Amt',
  amount_desc: 'Max Amt'
}

// Last default-page result, so a return to Billing paints at once and then refreshes.
let cachedBillingView = null

function getTodayYmd() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getDailyRowBg(isToday, i) {
  if (isToday) return '#eff6ff'
  return i % 2 === 0 ? '#ffffff' : '#fafafa'
}

function renderSourceBadge(orderMatch, quoteMatch) {
  if (orderMatch) {
    return (
      <span style={{ color: '#2563eb', fontWeight: 700, fontSize: '0.78rem', fontFamily: 'monospace' }}>
        {orderMatch}
      </span>
    )
  }
  if (quoteMatch) {
    return (
      <span style={{ color: '#475569', fontWeight: 600, fontSize: '0.78rem', fontFamily: 'monospace' }}>
        {quoteMatch}
      </span>
    )
  }
  return (
    <span style={{ color: '#94a3b8', fontSize: '0.78rem', fontWeight: 500 }}>
      Direct Bill
    </span>
  )
}

/* ── Template Manager Modal ──────────────────────────────── */
function TemplateManagerModal({ onClose }) {
  const dispatch = useAppDispatch()
  const fileRef = useRef(null)
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [templateName, setTemplateName] = useState('')

  useEffect(() => {
    void fetchTemplates()
  }, [])

  const fetchTemplates = async () => {
    setLoading(true)
    try {
      const res = await api.get('/bill-templates')
      setTemplates(res.data?.data || [])
    } catch {
      dispatch(addToast({ message: 'Failed to load templates', type: 'error' }))
    } finally {
      setLoading(false)
    }
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.name.endsWith('.html') && !file.name.endsWith('.htm') && !file.name.endsWith('.hbs')) {
      dispatch(addToast({ message: 'Only HTML or HBS files are supported', type: 'warning' }))
      return
    }
    const name = templateName.trim() || file.name.replace(/\.(html|htm|hbs)$/, '')
    setUploading(true)
    try {
      const html = await file.text()
      await api.post('/bill-templates', { name, html, is_default: templates.length === 0 })
      dispatch(addToast({ message: `Template "${name}" saved!`, type: 'success' }))
      setTemplateName('')
      fetchTemplates()
    } catch {
      dispatch(addToast({ message: 'Failed to upload template', type: 'error' }))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handleSetDefault = async (id) => {
    const prevTemplates = templates
    setTemplates(prev => prev.map(t => ({ ...t, is_default: t.id === id })))
    try {
      await api.patch(`/bill-templates/${id}/set-default`)
      dispatch(addToast({ message: 'Default template updated!', type: 'success' }))
      fetchTemplates()
    } catch {
      setTemplates(prevTemplates)
      dispatch(addToast({ message: 'Failed to set default', type: 'error' }))
    }
  }

  const handleDelete = async (id, name) => {
    try {
      await api.delete(`/bill-templates/${id}`)
      dispatch(addToast({ message: `Template "${name}" deleted`, type: 'info' }))
      fetchTemplates()
    } catch {
      dispatch(addToast({ message: 'Failed to delete template', type: 'error' }))
    }
  }

  return (
    <div className="ws-modal-backdrop" aria-hidden="true" onClick={onClose} style={{ zIndex: 1100 }}>
      <div className="ws-modal-card" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <div className="ws-modal-header">
          <h3 className="ws-modal-title">Bill Templates</h3>
          <button className="ws-modal-close-x" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="ws-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Upload section */}
          <div style={{ background: '#f8fafc', border: '1px dashed #d1d5db', borderRadius: 10, padding: 18 }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: '#111827', marginBottom: 8 }}>
              Upload Custom Template
            </div>
            <p style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: 12, lineHeight: 1.5 }}>
              Upload an HTML file as your custom invoice template. Use variables like <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{shopName}}'}</code>, <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{invoiceId}}'}</code>, <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{customerName}}'}</code>, <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{total}}'}</code>.
            </p>
            <input
              type="text"
              placeholder="Template name (optional)"
              value={templateName}
              onChange={e => setTemplateName(e.target.value)}
              style={{ width: '100%', height: 38, padding: '0 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: '0.875rem', fontFamily: 'inherit', outline: 'none', marginBottom: 10, boxSizing: 'border-box' }}
            />
            <input ref={fileRef} type="file" accept=".html,.htm,.hbs" onChange={handleFileUpload} style={{ display: 'none' }} />
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 16px', background: '#3d68f5', color: '#fff', border: 'none', borderRadius: 8, fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
            >
              <Upload size={14} />
              {uploading ? 'Uploading…' : 'Choose HTML File & Upload'}
            </button>
          </div>

          {/* Templates list */}
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: '#111827', marginBottom: 8 }}>
              Saved Templates ({templates.length})
            </div>
            {loading && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
                <Loader2 size={20} className="ws-chat-loader-spin" />
              </div>
            )}
            {!loading && templates.length === 0 && (
              <div style={{ padding: '16px', textAlign: 'center', color: '#9ca3af', fontSize: '0.8125rem', background: '#f9fafb', borderRadius: 8 }}>
                No custom templates yet. The built-in default will be used.
              </div>
            )}
            {!loading && templates.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {templates.map(t => (
                  <div key={t.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 14px', border: `1px solid ${t.is_default ? '#bfdbfe' : '#e5e7eb'}`,
                    background: t.is_default ? '#eff6ff' : '#fff', borderRadius: 8
                  }}>
                    <FileText size={16} color={t.is_default ? '#3d68f5' : '#9ca3af'} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '0.875rem', fontWeight: 600, color: '#111827' }}>{t.name}</div>
                      <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                        {new Date(t.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}
                        {t.is_default && <span style={{ marginLeft: 6, color: '#2563eb', fontWeight: 700 }}>· Default</span>}
                      </div>
                    </div>
                    {!t.is_default && (
                      <button
                        onClick={() => handleSetDefault(t.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '5px 10px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', fontSize: '0.75rem', fontWeight: 600, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' }}
                        title="Set as default"
                      >
                        <Star size={12} /> Set Default
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(t.id, t.name)}
                      style={{ display: 'flex', alignItems: 'center', padding: 6, border: 'none', borderRadius: 6, background: '#fee2e2', color: '#b91c1c', cursor: 'pointer' }}
                      title="Delete template"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="ws-modal-footer">
          <button className="ws-modal-btn ws-modal-btn--primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}

/* ── Main Billing Page ────────────────────────────────────── */
export default function Billing() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()

  const { canRead, canCreate, canEdit, canDelete } = usePermissions('billing')

  const billingColumns = React.useMemo(() => [
    { key: 'invoice_id', label: 'INVOICE ID', dragLabel: 'Invoice ID' },
    { key: 'source', label: 'QUOTE / ORDER #', dragLabel: 'Quote / Order #' },
    { key: 'customer', label: 'CUSTOMER', dragLabel: 'Customer' },
    { key: 'created_by', label: 'CREATED BY', dragLabel: 'Created By' },
    { key: 'total', label: 'TOTAL', dragLabel: 'Total' },
    { key: 'invoice_date', label: 'INVOICE DATE', dragLabel: 'Invoice Date' },
    { key: 'due_date', label: 'DUE DATE', dragLabel: 'Due Date' },
    { key: 'status', label: 'STATUS', dragLabel: 'Status' },
  ], [])
  const { orderedColumns: orderedBillingCols, getHeaderDragProps } = useColumnReorder('billing', billingColumns)

  const cachedView = cachedBillingView && cachedBillingView.date === getTodayYmd() ? cachedBillingView : null
  const [bills, setBills] = useState(() => cachedView?.bills || [])
  const [summary, setSummary] = useState(() => cachedView?.summary || { revenue: 0, count: 0, pending: 0, paid: 0 })
  const [loading, setLoading] = useState(() => !cachedView)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, displayId: '' })
  const [previewBill, setPreviewBill] = useState(null)
  const [showTemplates, setShowTemplates] = useState(false)
  const [shopInfo, setShopInfo] = useState({ shopName: '', gstin: '', phone: '', address: '' })

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(() => cachedView?.total || 0)

  const todayStr = getTodayYmd()

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'id_asc', 'id_desc', 'amount_asc', 'amount_desc'
  const [filterStatus, setFilterStatus] = useState('all') // default all
  const [filterMonth, setFilterMonth] = useState('')
  const [filterYear, setFilterYear] = useState('')
  const [filterDate, setFilterDate] = useState(todayStr) // default to today
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [showDailyBreakdown, setShowDailyBreakdown] = useState(false)
  const [dailyStats, setDailyStats] = useState([])
  const [dailyLoading, setDailyLoading] = useState(false)
  const [dailyRangeMonth, setDailyRangeMonth] = useState('')
  const [dailyRangeYear, setDailyRangeYear] = useState('')
  const fetchRequestRef = useRef(0)
  const abortControllerRef = useRef(null)

  const handlePrevDay = () => {
    const baseDateStr = filterDate || todayStr
    const [y, m, d] = baseDateStr.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    dt.setDate(dt.getDate() - 1)
    const ny = dt.getFullYear()
    const nm = String(dt.getMonth() + 1).padStart(2, '0')
    const nd = String(dt.getDate()).padStart(2, '0')
    setFilterDate(`${ny}-${nm}-${nd}`)
    setPage(1)
  }

  const handleNextDay = () => {
    const baseDateStr = filterDate || todayStr
    const [y, m, d] = baseDateStr.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    dt.setDate(dt.getDate() + 1)
    const ny = dt.getFullYear()
    const nm = String(dt.getMonth() + 1).padStart(2, '0')
    const nd = String(dt.getDate()).padStart(2, '0')
    setFilterDate(`${ny}-${nm}-${nd}`)
    setPage(1)
  }

  const handleSelectToday = () => {
    setFilterDate(todayStr)
    setPage(1)
  }

  const handleClearFilters = () => {
    setFilterStatus('all')
    setFilterMonth('')
    setFilterYear('')
    setFilterDate(todayStr) // reset to today, not all bills
    setPage(1)
  }

  const getDateNavLabel = () => {
    if (!filterDate || filterDate === todayStr) return 'Today'
    try {
      const [y, m, d] = filterDate.split('-').map(Number)
      const dt = new Date(y, m - 1, d)
      const isToday = filterDate === todayStr
      return isToday ? 'Today' : dt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
    } catch {
      return filterDate
    }
  }

  const isAllSelected = bills.length > 0 && selectedIds.length === bills.length
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(bills.map(b => b.id))
    } else {
      setSelectedIds([])
    }
  }

  const handleSelectRow = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    )
  }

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

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return
    }
    dispatch(setActiveNav('Billing'))
    const controller = new AbortController()
    abortControllerRef.current?.abort()
    abortControllerRef.current = controller
    void fetchData(page, controller.signal)
    // Load shop info from sessionStorage
    try {
      const u = JSON.parse(sessionStorage.getItem('ws_user') || '{}')
      setShopInfo({ shopName: u.shopName || '', gstin: u.gstin || '', phone: u.phone || '', address: u.address || '' })
    } catch { }
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, filterStatus, filterMonth, filterYear, filterDate, canRead])

  useEffect(() => {
    if (showDailyBreakdown) void fetchDailyStats()
  }, [showDailyBreakdown, dailyRangeMonth, dailyRangeYear])

  const fetchDailyStats = async () => {
    setDailyLoading(true)
    try {
      const p = new URLSearchParams()
      if (dailyRangeMonth) p.set('month', dailyRangeMonth)
      if (dailyRangeYear) p.set('year', dailyRangeYear)
      const res = await api.get(`/billing/daily-stats?${p.toString()}`)
      setDailyStats(res.data || [])
    } catch {
      dispatch(addToast({ message: 'Failed to load daily billing stats', type: 'error' }))
    } finally {
      setDailyLoading(false)
    }
  }

    const fetchData = async (currentPage = page, signal = null) => {
      const requestId = fetchRequestRef.current + 1
      fetchRequestRef.current = requestId
      setLoading(bills.length === 0)
      try {
        const statusParam = filterStatus === 'all' ? '' : filterStatus
        const queryParams = new URLSearchParams()
        queryParams.set('page', currentPage)
        queryParams.set('limit', limit)
        if (statusParam) queryParams.set('status', statusParam)
        if (debouncedSearch.trim()) queryParams.set('search', debouncedSearch.trim())
        if (sort) queryParams.set('sort', sort)
        if (filterDate) queryParams.set('date', filterDate)
        if (filterMonth) queryParams.set('month', filterMonth)
        if (filterYear) queryParams.set('year', filterYear)

        const summaryParams = new URLSearchParams()
        if (filterDate) summaryParams.set('date', filterDate)
        if (filterMonth) summaryParams.set('month', filterMonth)
        if (filterYear) summaryParams.set('year', filterYear)
        if (debouncedSearch.trim()) summaryParams.set('search', debouncedSearch.trim())

        const [billsRes, summaryRes] = await Promise.all([
          api.get(`/billing?${queryParams.toString()}`, { signal }),
          api.get(`/billing/summary?${summaryParams.toString()}`, { signal })
        ])
        if (requestId !== fetchRequestRef.current) return
        const nextBills = billsRes.data?.data || []
        const nextTotal = billsRes.data?.total || 0
        setBills(nextBills)
        setTotal(nextTotal)
        let rev = 0, totalCount = 0, pendingCount = 0, paidCount = 0
        summaryRes.data?.forEach(s => {
          const val = Number.parseFloat(s.total) || 0
          const cnt = Number.parseInt(s.count) || 0
          totalCount += cnt
          if (s.status === 'paid') { rev = val; paidCount = cnt }
          else if (s.status === 'unpaid') { pendingCount = cnt }
        })
        const nextSummary = { revenue: rev, count: totalCount, pending: pendingCount, paid: paidCount }
        setSummary(nextSummary)

        const isDefaultView = currentPage === 1 && !debouncedSearch.trim() && !sort &&
          filterStatus === 'all' && !filterMonth && !filterYear && filterDate === getTodayYmd()
        if (isDefaultView) {
          cachedBillingView = { date: filterDate, bills: nextBills, total: nextTotal, summary: nextSummary }
        }
      } catch (err) {
        if (requestId !== fetchRequestRef.current || isRequestCanceled(err)) return
        dispatch(addToast({ message: 'Failed to load billing details', type: 'error' }))
      } finally {
        if (requestId === fetchRequestRef.current) setLoading(false)
      }
    }

    const handleMarkPaid = async (id) => {
      const prevBills = bills
      const prevSummary = summary
      const targetBill = bills.find(b => b.id === id)
      setBills(prev => (
        filterStatus === 'unpaid'
          ? prev.filter(b => b.id !== id)
          : prev.map(b => b.id === id ? { ...b, status: 'paid' } : b)
      ))
      if (targetBill && targetBill.status !== 'paid') {
        const amt = Number.parseFloat(targetBill.amount || 0)
        setSummary(prev => ({
          ...prev,
          paidCount: (prev.paidCount || 0) + 1,
          paidTotal: (prev.paidTotal || 0) + amt,
          unpaidCount: Math.max(0, (prev.unpaidCount || 0) - 1),
          unpaidTotal: Math.max(0, (prev.unpaidTotal || 0) - amt)
        }))
      }
      try {
        await api.patch(`/billing/${id}/pay`)
        dispatch(addToast({ message: 'Bill marked as Paid', type: 'success' }))
        void fetchData()
      } catch {
        setBills(prevBills)
        setSummary(prevSummary)
        dispatch(addToast({ message: 'Failed to update bill', type: 'error' }))
      }
    }

    const handlePreview = async (bill) => {
      try {
        const res = await api.get(`/billing/${bill.id}`)
        setPreviewBill(res.data)
      } catch {
        setPreviewBill(bill)
      }
    }

    const handleConfirmDelete = async () => {
      const { id, displayId } = confirmDelete
      setConfirmDelete({ isOpen: false, id: null, displayId: '' })
      try {
        const res = await api.delete(`/billing/${id}`)
        const deletedNum = res.data?.bill_number || displayId || `INV-${String(id).padStart(5, '0')}`
        dispatch(addToast({ message: `Invoice ${deletedNum} deleted successfully`, type: 'success' }))
        void fetchData()
      } catch {
        dispatch(addToast({ message: 'Failed to delete bill', type: 'error' }))
      }
    }

    const formatCurrency = (val) =>
      new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.parseFloat(val) || 0)

    const formatDate = (d) => {
      if (!d) return '—'
      let s = String(d).trim()
      if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
        s = s.replace(' ', 'T') + 'Z'
      }
      const parsed = new Date(s)
      const validDate = Number.isNaN(parsed.getTime()) ? new Date(d) : parsed
      return validDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
    }

    const hasActiveFilters = filterStatus !== 'all' || filterMonth !== '' || filterYear !== '' || (filterDate !== '' && filterDate !== todayStr)

    return (
      <div className="ws-dash-layout">
        <Sidebar />
        <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
          <Topbar />
          <main className="ws-dash-body">
            <div className="attio-products-container">
              {/* Top Toolbar */}
              <div className="ws-unified-page-header">
                <div className="ws-unified-header-left" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="ws-unified-header-title">Billing</span>
                  <span className="ws-unified-header-badge">{total} invoices</span>
                  {filterDate && (
                    <span className="attio-badge attio-badge-blue" style={{ fontSize: '0.72rem', padding: '2px 8px' }}>
                      {filterDate === todayStr ? 'Today' : formatDate(filterDate)}
                    </span>
                  )}
                </div>
                <div className="ws-unified-header-actions">
                  {/* Search box */}
                  <div className="attio-search-box">
                    <Search size={14} className="attio-search-icon" />
                    <input
                      type="text"
                      className="attio-input-search"
                      placeholder="Search bills..."
                      value={search}
                      onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />
                  </div>

                  {/* < Today / Date > Date Navigator */}
                  <div style={{ display: 'inline-flex', alignItems: 'center', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px', gap: 2 }}>
                    <button
                      type="button"
                      className="attio-btn"
                      onClick={handlePrevDay}
                      title="Previous Day"
                      style={{ height: 26, width: 26, padding: 0, border: 'none', background: 'transparent', justifyContent: 'center', cursor: 'pointer' }}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="attio-btn"
                      onClick={handleSelectToday}
                      title="Click to reset to Today"
                      style={{
                        height: 26,
                        padding: '0 10px',
                        border: 'none',
                        background: (filterDate === todayStr || !filterDate) ? '#eff6ff' : '#f8fafc',
                        color: (filterDate === todayStr || !filterDate) ? '#2563eb' : '#0f172a',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {getDateNavLabel()}
                    </button>
                    <button
                      type="button"
                      className="attio-btn"
                      onClick={handleNextDay}
                      title="Next Day"
                      style={{ height: 26, width: 26, padding: 0, border: 'none', background: 'transparent', justifyContent: 'center', cursor: 'pointer' }}
                    >
                      <ChevronRight size={14} />
                    </button>
                    {filterDate && filterDate !== todayStr && (
                      <button
                        type="button"
                        onClick={handleSelectToday}
                        title="Reset to Today"
                        style={{
                          height: 22,
                          padding: '0 6px',
                          border: '1px solid #bfdbfe',
                          borderRadius: 4,
                          background: '#eff6ff',
                          color: '#2563eb',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          marginLeft: 2
                        }}
                      >
                        Today
                      </button>
                    )}
                  </div>

                  {/* Sort button */}
                  <button
                    className="attio-btn"
                    onClick={() => {
                      setSort(prev => NEXT_SORT[prev] || 'id_asc');
                      setPage(1);
                    }}
                    style={{
                      background: sort ? '#f1f5f9' : '#ffffff',
                      borderColor: sort ? '#0f172a' : '#cbd5e1',
                      fontWeight: sort ? 600 : 500
                    }}
                  >
                    <ArrowUpDown size={13} />
                    Sort{SORT_LABELS[sort] ? ` ${SORT_LABELS[sort]}` : ''}
                  </button>

                  {/* Filter button */}
                  <button
                    className="attio-btn"
                    onClick={() => setShowFilterBar(prev => !prev)}
                    style={{
                      background: showFilterBar || hasActiveFilters ? '#f1f5f9' : '#ffffff',
                      borderColor: showFilterBar || hasActiveFilters ? '#0f172a' : '#cbd5e1',
                      fontWeight: showFilterBar || hasActiveFilters ? 600 : 500
                    }}
                  >
                    <Filter size={13} /> Filter
                  </button>

                  <button
                    className="attio-btn"
                    onClick={() => setShowTemplates(true)}
                    title="Manage bill templates"
                  >
                    <FileText size={13} /> Templates
                  </button>

                  <button
                    className="attio-btn"
                    onClick={() => setShowDailyBreakdown(prev => !prev)}
                    title="View bills per day breakdown"
                    style={{
                      background: showDailyBreakdown ? '#f1f5f9' : '#ffffff',
                      borderColor: showDailyBreakdown ? '#0f172a' : '#cbd5e1',
                      fontWeight: showDailyBreakdown ? 600 : 500
                    }}
                  >
                    <BarChart2 size={13} /> Daily
                  </button>

                  {canCreate && (
                    <button className="attio-btn attio-btn-primary" onClick={() => navigate('/billing/new')}>
                      <Plus size={13} style={{ marginRight: '4px' }} /> New Bill
                    </button>
                  )}
                </div>
              </div>

              {/* Stats */}
              <div className="ws-stats-grid ws-bill-stats" style={{ marginBottom: 20 }}>
                {[
                  { label: 'Total Revenue', value: formatCurrency(summary.revenue), icon: <TrendingUp size={16} color="#059669" />, change: 'Paid' },
                  { label: 'Bills Generated', value: String(summary.count), icon: <Receipt size={16} color="#3d68f5" />, change: 'Invoices' },
                  { label: 'Pending Bills', value: String(summary.pending), icon: <Clock size={16} color="#d97706" />, change: 'Action needed' },
                  { label: 'Paid Bills', value: String(summary.paid), icon: <CheckCircle size={16} color="#059669" />, change: 'Completed' },
                ].map(s => (
                  <div className="ws-stat-card" key={s.label}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                      <div className="ws-stat-card-label">{s.label}</div>
                      {s.icon}
                    </div>
                    <div className="ws-stat-card-value">{s.value}</div>
                    <div className="ws-stat-card-change up">{s.change}</div>
                  </div>
                ))}
              </div>

              {/* Daily Breakdown Panel */}
              {showDailyBreakdown && (
                <div style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 10,
                  padding: '16px 20px',
                  marginBottom: 16
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <BarChart2 size={15} color="#3d68f5" />
                      <span style={{ fontWeight: 600, fontSize: '0.875rem', color: '#0f172a' }}>Bills Per Day</span>
                      <span style={{ fontSize: '0.72rem', color: '#64748b', background: '#f1f5f9', padding: '2px 8px', borderRadius: 12 }}>
                        {dailyStats.length} days
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <select
                        className="attio-select"
                        value={dailyRangeMonth}
                        onChange={e => setDailyRangeMonth(e.target.value)}
                        style={{ fontSize: '0.78rem', padding: '3px 8px' }}
                      >
                        <option value="">All Months</option>
                        {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                          <option key={i + 1} value={i + 1}>{m}</option>
                        ))}
                      </select>
                      <select
                        className="attio-select"
                        value={dailyRangeYear}
                        onChange={e => setDailyRangeYear(e.target.value)}
                        style={{ fontSize: '0.78rem', padding: '3px 8px' }}
                      >
                        <option value="">Last 30 Days</option>
                        {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                      <button
                        className="attio-btn"
                        onClick={fetchDailyStats}
                        style={{ fontSize: '0.78rem', padding: '3px 10px' }}
                        disabled={dailyLoading}
                      >
                        {dailyLoading ? 'Loading…' : 'Refresh'}
                      </button>
                    </div>
                  </div>
                  {dailyLoading && (
                    <div style={{ textAlign: 'center', color: '#94a3b8', padding: '20px 0', fontSize: '0.82rem' }}>Loading…</div>
                  )}
                  {!dailyLoading && dailyStats.length === 0 && (
                    <div style={{ textAlign: 'center', color: '#94a3b8', padding: '20px 0', fontSize: '0.82rem' }}>No billing data found for selected period.</div>
                  )}
                  {!dailyLoading && dailyStats.length > 0 && (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem' }}>
                        <thead>
                          <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                            <th style={{ textAlign: 'left', padding: '7px 12px', color: '#64748b', fontWeight: 600 }}>Date</th>
                            <th style={{ textAlign: 'center', padding: '7px 12px', color: '#64748b', fontWeight: 600 }}>Bills</th>
                            <th style={{ textAlign: 'right', padding: '7px 12px', color: '#64748b', fontWeight: 600 }}>Total Revenue</th>
                            <th style={{ textAlign: 'center', padding: '7px 12px', color: '#059669', fontWeight: 600 }}>Paid</th>
                            <th style={{ textAlign: 'right', padding: '7px 12px', color: '#059669', fontWeight: 600 }}>Paid Revenue</th>
                            <th style={{ textAlign: 'center', padding: '7px 12px', color: '#d97706', fontWeight: 600 }}>Pending</th>
                            <th style={{ textAlign: 'right', padding: '7px 12px', color: '#d97706', fontWeight: 600 }}>Pending Revenue</th>
                            <th style={{ textAlign: 'center', padding: '7px 12px', color: '#64748b', fontWeight: 600 }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dailyStats.map((row, i) => {
                            const isToday = row.day === todayStr
                            const rowBg = getDailyRowBg(isToday, i)
                            return (
                              <tr
                                key={row.day}
                                style={{
                                  borderBottom: '1px solid #f1f5f9',
                                  background: rowBg,
                                  transition: 'background 0.15s'
                                }}
                                onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc' }}
                                onMouseLeave={e => { e.currentTarget.style.background = rowBg }}
                              >
                                <td style={{ padding: '8px 12px', fontWeight: isToday ? 700 : 500, color: isToday ? '#2563eb' : '#0f172a' }}>
                                  {isToday ? '📅 Today' : new Date(row.day + 'T00:00:00').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', weekday: 'short' })}
                                </td>
                                <td style={{ textAlign: 'center', padding: '8px 12px' }}>
                                  <span style={{ background: '#e0e7ff', color: '#3730a3', borderRadius: 12, padding: '2px 10px', fontWeight: 700, fontSize: '0.8rem' }}>
                                    {row.total_bills}
                                  </span>
                                </td>
                                <td style={{ textAlign: 'right', padding: '8px 12px', fontWeight: 600, color: '#0f172a' }}>{formatCurrency(Number.parseFloat(row.total_revenue))}</td>
                                <td style={{ textAlign: 'center', padding: '8px 12px', color: '#059669', fontWeight: 600 }}>{row.paid_count}</td>
                                <td style={{ textAlign: 'right', padding: '8px 12px', color: '#059669' }}>{formatCurrency(Number.parseFloat(row.paid_revenue))}</td>
                                <td style={{ textAlign: 'center', padding: '8px 12px', color: '#d97706', fontWeight: 600 }}>{row.pending_count}</td>
                                <td style={{ textAlign: 'right', padding: '8px 12px', color: '#d97706' }}>{formatCurrency(Number.parseFloat(row.pending_revenue))}</td>
                                <td style={{ textAlign: 'center', padding: '8px 12px' }}>
                                  <button
                                    className="attio-btn"
                                    style={{ fontSize: '0.72rem', padding: '2px 10px' }}
                                    onClick={() => { setFilterDate(row.day); setFilterMonth(''); setFilterYear(''); setPage(1); setShowDailyBreakdown(false); }}
                                  >
                                    View Bills
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Expandable Filter Box */}
              {showFilterBar && (
                <div className="attio-filter-box" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  {/* Status Filter */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8125rem', color: '#475467' }}>
                    <span>Status:</span>
                    <select
                      className="attio-select"
                      value={filterStatus}
                      onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
                    >
                      <option value="all">All Invoices</option>
                      <option value="paid">Paid</option>
                      <option value="unpaid">Pending</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>

                  {/* Month Filter */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8125rem', color: '#475467' }}>
                    <span>Month:</span>
                    <select
                      className="attio-select"
                      value={filterMonth}
                      onChange={(e) => { setFilterMonth(e.target.value); setFilterDate(''); setPage(1); }}
                    >
                      <option value="">All Months</option>
                      <option value="1">January</option>
                      <option value="2">February</option>
                      <option value="3">March</option>
                      <option value="4">April</option>
                      <option value="5">May</option>
                      <option value="6">June</option>
                      <option value="7">July</option>
                      <option value="8">August</option>
                      <option value="9">September</option>
                      <option value="10">October</option>
                      <option value="11">November</option>
                      <option value="12">December</option>
                    </select>
                  </div>

                  {/* Year Filter */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8125rem', color: '#475467' }}>
                    <span>Year:</span>
                    <select
                      className="attio-select"
                      value={filterYear}
                      onChange={(e) => { setFilterYear(e.target.value); setFilterDate(''); setPage(1); }}
                    >
                      <option value="">All Years</option>
                      <option value="2026">2026</option>
                      <option value="2025">2025</option>
                      <option value="2024">2024</option>
                      <option value="2023">2023</option>
                      <option value="2022">2022</option>
                    </select>
                  </div>

                  {/* OR divider */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{
                      fontSize: '0.72rem', fontWeight: 700, color: '#94a3b8',
                      background: '#f1f5f9', border: '1px solid #e2e8f0',
                      borderRadius: 20, padding: '2px 8px', letterSpacing: 1
                    }}>OR</span>
                  </div>

                  {/* Specific Date Filter */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8125rem', color: '#475467' }}>
                    <span>Date:</span>
                    <input
                      type="date"
                      className="attio-select"
                      style={{
                        height: 32,
                        padding: '4px 10px',
                        fontSize: '0.8125rem',
                        borderRadius: 6,
                        border: `1px solid ${filterDate ? '#3d68f5' : '#d1d5db'}`,
                        background: filterDate ? '#eff6ff' : '#ffffff',
                        color: '#111827',
                        fontFamily: 'inherit',
                        outline: 'none',
                        cursor: 'pointer'
                      }}
                      value={filterDate}
                      onChange={(e) => { setFilterDate(e.target.value); setFilterMonth(''); setFilterYear(''); setPage(1); }}
                    />
                    {filterDate && (
                      <button
                        onClick={() => { setFilterDate(''); setPage(1); }}
                        title="Clear date filter"
                        style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '0.75rem', padding: '0 2px', lineHeight: 1 }}
                      >✕</button>
                    )}
                  </div>

                  {/* Reset Filters */}
                  {hasActiveFilters && (
                    <button
                      onClick={handleClearFilters}
                      style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#2563eb', fontSize: '0.8125rem', cursor: 'pointer', fontWeight: 600 }}
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              )}

              {/* Table Card Shell */}
              <div className="attio-table-card">

                <div className="attio-table-wrap" style={{ flex: 1 }}>
                  {loading && (
                    <PageLoader label="Loading invoices..." />
                  )}
                  {!loading && bills.length === 0 && (
                    <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                      No bills generated yet. Click "New Bill" to create one.
                    </div>
                  )}
                  {!loading && bills.length > 0 && (
                    <table className="attio-table">
                      <thead>
                        <tr>
                          <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                            <input
                              type="checkbox"
                              className="attio-chk"
                              checked={isAllSelected}
                              onChange={handleSelectAll}
                            />
                          </th>
                          {orderedBillingCols.map(col => (
                            <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                          ))}
                          <th style={{ textAlign: 'right' }}>ACTIONS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bills.map(bill => {
                          const name = bill.customer_name || 'General Customer'
                          const colors = getPillStyle(bill.status === 'paid' ? 'Paid' : 'Pending')
                          const isRowSelected = selectedIds.includes(bill.id)
                          const invNum = bill.bill_number || (bill.id ? `INV-${String(bill.id).padStart(5, '0')}` : '—')

                          const orderMatch = bill.order_number || bill.notes?.match(/ORD-\w+/i)?.[0]
                          const quoteMatch = bill.notes?.match(/QT-\w+/i)?.[0]

                          const renderBillCell = (colKey) => {
                            switch (colKey) {
                              case 'invoice_id':
                                return (
                                  <td key={colKey} style={{ fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{invNum}</td>
                                )
                              case 'source':
                                return (
                                  <td key={colKey}>
                                    {renderSourceBadge(orderMatch, quoteMatch)}
                                  </td>
                                )
                              case 'customer':
                                return (
                                  <td key={colKey}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                      <div className="attio-avatar" style={{ background: getAvatarColor(name) }}>
                                        {getSingleLetter(name)}
                                      </div>
                                      <span className="ws-table-name-text">{name}</span>
                                    </div>
                                  </td>
                                )
                              case 'created_by':
                                return (
                                  <td key={colKey}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                                      <span style={{ fontWeight: 600, fontSize: '0.80rem', color: '#1e293b' }}>
                                        {bill.created_by_name || 'Admin'}
                                      </span>
                                      {(bill.created_by_name || 'Admin').toLowerCase().trim() !== (bill.created_by_role || 'Admin').toLowerCase().trim() && (
                                        <span style={{
                                          fontSize: '0.70rem',
                                          fontWeight: 500,
                                          color: (bill.created_by_role || '').toLowerCase() === 'member' ? '#2563eb' : '#64748b'
                                        }}>
                                          ({(bill.created_by_role || '').toLowerCase() === 'member' ? 'Member' : 'Admin'})
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                )
                              case 'total':
                                return <td key={colKey} className="ws-td-price">{formatCurrency(bill.amount)}</td>
                              case 'invoice_date':
                                return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.created_at)}</td>
                              case 'due_date':
                                return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.due_date)}</td>
                              case 'status':
                                return (
                                  <td key={colKey}>
                                    <span className="ws-pill-topic" style={{ background: colors.bg, color: colors.text, borderColor: colors.border }}>
                                      {bill.status === 'paid' ? 'Paid' : 'Pending'}
                                    </span>
                                  </td>
                                )
                              default:
                                return null
                            }
                          }

                          return (
                            <tr key={bill.id} style={{ background: isRowSelected ? '#f0f5ff' : undefined }}>
                              <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                                <input
                                  type="checkbox"
                                  className="attio-chk"
                                  checked={isRowSelected}
                                  onChange={() => handleSelectRow(bill.id)}
                                />
                              </td>
                              {orderedBillingCols.map(col => renderBillCell(col.key))}
                              <td>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                                  {/* Preview */}
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ color: '#3d68f5', padding: 6, backgroundColor: '#eff6ff' }}
                                    onClick={() => handlePreview(bill)}
                                    title="Preview Invoice"
                                  >
                                    <Eye size={13} />
                                  </button>
                                  {/* Mark Paid */}
                                  {canEdit && bill.status === 'unpaid' && (
                                    <button
                                      className="ws-chat-history-delete-btn"
                                      style={{ color: '#10b981', padding: 6, backgroundColor: '#ecfdf5' }}
                                      onClick={() => handleMarkPaid(bill.id)}
                                      title="Mark as Paid"
                                    >
                                      <Check size={13} />
                                    </button>
                                  )}
                                  {/* Delete */}
                                  {canDelete && (
                                    <button
                                      className="ws-chat-history-delete-btn"
                                      style={{ padding: 6 }}
                                      onClick={() => setConfirmDelete({ isOpen: true, id: bill.id, displayId: bill.bill_number || `INV-${String(bill.id).padStart(5, '0')}` })}
                                      title="Delete Bill"
                                    >
                                      <Trash2 size={13} />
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

                <TablePagination
                  page={page}
                  setPage={setPage}
                  total={total}
                  limit={limit}
                  getPageNumbers={getPageNumbers}
                  totalPages={totalPages}
                />
              </div>
            </div>
          </main>
        </div>

        {/* Bill Preview Modal */}
        {previewBill && (
          <BillPreview
            bill={previewBill}
            type="invoice"
            shopName={shopInfo.shopName}
            shopGstin={shopInfo.gstin}
            shopPhone={shopInfo.phone}
            shopAddress={shopInfo.address}
            onClose={() => setPreviewBill(null)}
          />
        )}

        {/* Template Manager Modal */}
        {showTemplates && <TemplateManagerModal onClose={() => setShowTemplates(false)} />}

        {/* Confirm Delete */}
        <ConfirmModal
          isOpen={confirmDelete.isOpen}
          title="Delete Bill"
          message={`Are you sure you want to delete bill ${confirmDelete.displayId}?`}
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete({ isOpen: false, id: null, displayId: '' })}
        />
      </div>
    )
  }
