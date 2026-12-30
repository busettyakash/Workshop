import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Filter, ArrowUpDown, Download, Eye, FileText, IndianRupee, CheckCircle2, Clock, AlertCircle, X } from 'lucide-react'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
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
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import LogoLoader from '../../components/ui/LogoLoader'
import TablePagination from '../../components/ui/TablePagination'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import DatePicker from '../../components/ui/DatePicker'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import ImportCalculatorButton from '../../components/ui/ImportCalculator'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

function computeRowFinancials(row) {
  const batchQty = Number.parseFloat(row.batch_stock ?? row.stock ?? 0) || 0
  const bp = Number.parseFloat(row.buying_price || 0) || 0
  const pc = Number.parseFloat(row.batch_price_covers ?? row.price_covers ?? 0) || 0
  const rawPkgQty = Number.parseFloat(row.package_quantity ?? row.bag_weight ?? 1) || 1
  const pkgQty = isContainerUomName(row.unit_name) ? rawPkgQty : 1
  const dbTotalAmount = Number.parseFloat(row.total_amount || 0) || 0

  let computedCost = 0
  if (bp > 0 && batchQty > 0) {
    computedCost = pc > 0 ? batchQty * pkgQty * (bp / pc) : batchQty * bp
  } else if (dbTotalAmount > 0) {
    computedCost = dbTotalAmount
  }

  const totalCost = Math.round((computedCost || dbTotalAmount) * 100) / 100
  const loggedTotal = Number.parseFloat(row.payments_total || 0) || 0
  const legacyPaid = Math.max(Number.parseFloat(row.amount_paid || 0) || 0, Number.parseFloat(row.paid_amount || 0) || 0)
  const paidAmount = Math.round((loggedTotal > 0 ? loggedTotal : legacyPaid) * 100) / 100
  const balanceDue = Math.max(0, Math.round((totalCost - paidAmount) * 100) / 100)

  let paymentStatus = 'Unpaid'
  if (totalCost <= 0 && paidAmount <= 0) {
    paymentStatus = 'No Cost'
  } else if (balanceDue <= 0.01 && (paidAmount > 0 || totalCost <= 0)) {
    paymentStatus = 'Paid'
  } else if (paidAmount > 0 && balanceDue > 0.01) {
    paymentStatus = 'Partial'
  }

  return {
    batchQty,
    totalCost,
    paidAmount,
    balanceDue,
    paymentStatus,
    paymentsCount: Number.parseInt(row.payments_count || 0, 10) || 0,
    lastPaymentMode: row.last_payment_mode || row.payment_mode || null,
    lastPaymentAt: row.last_payment_at || null,
    lastPaymentDate: row.last_payment_date || null,
  }
}

function formatLastPayment(fin) {
  const raw = fin?.lastPaymentAt || fin?.lastPaymentDate
  if (!raw) return '—'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return '—'
  if (fin?.lastPaymentAt) {
    return dt.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function getPaymentBadgeStyle(status) {
  if (status === 'Paid') return { bg: '#dcfce7', textCol: '#15803d', borderCol: '#bbf7d0' }
  if (status === 'Partial') return { bg: '#fef3c7', textCol: '#b45309', borderCol: '#fde68a' }
  if (status === 'No Cost') return { bg: '#f1f5f9', textCol: '#64748b', borderCol: '#e2e8f0' }
  return { bg: '#fee2e2', textCol: '#dc2626', borderCol: '#fecaca' }
}

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function getNextSortOrder(prev) {
  if (prev === 'name_asc') return 'name_desc'
  if (prev === 'name_desc') return ''
  return 'name_asc'
}

function formatPaymentLogsLabel(fin) {
  if (!fin || fin.paymentsCount <= 0) return 'No logs'
  const logWord = fin.paymentsCount === 1 ? 'log' : 'logs'
  const modeSuffix = fin.lastPaymentMode ? ` · ${fin.lastPaymentMode}` : ''
  return `${fin.paymentsCount} ${logWord}${modeSuffix}`
}

export default function PurchasePayments() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()
  const location = useLocation()

  const { canRead } = usePermissions('import_stock')

  const paymentColumns = useMemo(() => [
    { key: 'supplier', label: 'Supplier', dragLabel: 'Supplier' },
    { key: 'product', label: 'Product', dragLabel: 'Product' },
    { key: 'category', label: 'Category', dragLabel: 'Category' },
    { key: 'batch_qty', label: 'Purchased Qty', dragLabel: 'Purchased Qty' },
    { key: 'buying_rate', label: 'Buy Rate', dragLabel: 'Buy Rate' },
    { key: 'total_cost', label: 'Total Cost', dragLabel: 'Total Cost' },
    { key: 'paid', label: 'Paid', dragLabel: 'Paid' },
    { key: 'balance_due', label: 'Balance Due', dragLabel: 'Balance Due' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
    { key: 'last_payment', label: 'Last Payment', dragLabel: 'Last Payment' },
  ], [])
  const { orderedColumns: orderedCols, getHeaderDragProps } = useColumnReorder('purchase-payments-v4', paymentColumns)

  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState([])
  const [page, setPage] = useState(1)
  const [limit] = useState(20)
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '', 'name_asc', 'name_desc'
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterDate, setFilterDate] = useState('')
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)

  const fetchPayments = useCallback(async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
    setLoading(true)
    try {
      const dateParam = filterDate ? `&paymentDate=${encodeURIComponent(filterDate)}` : ''
      const res = await api.get(
        `/import-stock?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}&status=all${dateParam}`,
        signal ? { signal } : {}
      )
      setRecords(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err)) return
      dispatch(addToast({ message: 'Failed to load purchase payments', type: 'error' }))
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
      }
    }
  }, [page, debouncedSearch, limit, sort, filterDate, dispatch])

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return undefined
    }
    dispatch(setActiveNav('Payments'))
    const controller = new AbortController()
    void fetchPayments(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, navigate, page, debouncedSearch, sort, location.key, canRead, fetchPayments])

  const enrichedRows = useMemo(() => {
    return records.map(row => ({
      ...row,
      fin: computeRowFinancials(row),
    }))
  }, [records])

  const filteredRows = enrichedRows

  const paymentFilterFields = useMemo(() => {
    const getters = {
      supplier: (r) => r.buyer_name?.trim() || 'Supplier Not Set',
      product: (r) => r.name || '',
      category: (r) => r.category || 'Unassigned',
      batch_qty: (r) => r.fin?.batchQty ?? '',
      buying_rate: (r) => r.buying_price ?? '',
      total_cost: (r) => r.fin?.totalCost ?? '',
      paid: (r) => r.fin?.paidAmount ?? '',
      balance_due: (r) => r.fin?.balanceDue ?? '',
      status: (r) => r.fin?.paymentStatus ?? '',
      last_payment: (r) => {
        const val = formatLastPayment(r.fin)
        return val === '—' ? '' : val
      },
    }
    return deriveFilterFields(
      filteredRows,
      orderedCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [filteredRows, orderedCols])

  const isPaymentsFiltered = hasActiveFilterRules(filterRules, paymentFilterFields)
  const displayedRows = useMemo(
    () => applyFilterRules(filteredRows, filterRules, paymentFilterFields),
    [filteredRows, filterRules, paymentFilterFields],
  )

  const summaryRows = useMemo(() => {
    if (selectedIds.length > 0) {
      return enrichedRows.filter(r => selectedIds.includes(r.id))
    }
    return enrichedRows
  }, [enrichedRows, selectedIds])

  const summary = useMemo(() => {
    return summaryRows.reduce(
      (acc, r) => {
        acc.totalCost += r.fin.totalCost
        acc.totalPaid += r.fin.paidAmount
        acc.totalDue += r.fin.balanceDue
        if (r.fin.paymentStatus === 'Paid') acc.paidCount += 1
        else if (r.fin.balanceDue > 0.01) acc.dueCount += 1
        return acc
      },
      { totalCost: 0, totalPaid: 0, totalDue: 0, paidCount: 0, dueCount: 0 }
    )
  }, [summaryRows])

  const handleToggleSelect = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    )
  }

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

  const handleExportCSV = () => {
    const rowsToExport = selectedIds.length > 0
      ? displayedRows.filter(r => selectedIds.includes(r.id))
      : displayedRows
    const headers = ['ID', 'Supplier', 'Phone', 'Location', 'Product', 'SKU', 'Category', 'Purchased Qty', 'Unit', 'Buying Price', 'Total Cost', 'Paid Amount', 'Balance Due', 'Payment Status', 'Last Mode', 'Date']
    const csvRows = [headers.join(',')]
    for (const r of rowsToExport) {
      const bulkUnit = getBulkUnitDetails(r.unit, r.batch_unit_name || r.unit_name)
      const uomLabel = r.batch_unit_name || r.unit_name || bulkUnit?.pluralName || bulkUnit?.name || r.unit || 'unit'
      const locationStr = [r.buyer_city, r.buyer_state].filter(Boolean).join(', ')
      const vals = [
        r.id,
        r.buyer_name || 'Walk-in Supplier',
        r.buyer_phone || '',
        locationStr,
        r.name || '',
        r.sku || r.hsn_code || '',
        r.category || '',
        r.fin.batchQty,
        uomLabel,
        Number.parseFloat(r.buying_price || 0).toFixed(2),
        r.fin.totalCost.toFixed(2),
        r.fin.paidAmount.toFixed(2),
        r.fin.balanceDue.toFixed(2),
        r.fin.paymentStatus,
        r.fin.lastPaymentMode || '',
        r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN') : ''
      ]
      csvRows.push(vals.map(v => `"${String(v ?? '').replaceAll('"', '""')}"`).join(','))
    }
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `payments_${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
    dispatch(addToast({ message: `Exported ${rowsToExport.length} payment record${rowsToExport.length === 1 ? '' : 's'}`, type: 'success' }))
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          <div className="attio-products-container">
            {/* Top Toolbar matching Import Stock & Products */}
            <div className="ws-unified-page-header">
              <div className="ws-unified-header-left">
                <span className="ws-unified-header-title">Payments</span>
                <span className="ws-unified-header-badge">{total} orders</span>
              </div>
              <div className="ws-unified-header-actions">
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    className="attio-btn"
                    onClick={() => setSelectedIds([])}
                    style={{ background: '#eff6ff', borderColor: '#bfdbfe', color: '#1d4ed8', fontWeight: 600 }}
                    title="Clear selected orders"
                  >
                    <span>{selectedIds.length} selected</span>
                    <X size={12} />
                  </button>
                )}

                <ExpandableSearch
                  placeholder="Search payments..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                />

                <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar || filterDate)}>
                  <div className="ws-vs-title">View settings</div>
                  <div className="ws-vs-row">
                    <span className="ws-vs-label">Sort</span>
                    <button
                      type="button"
                      className="ws-vs-action-btn"
                      onClick={() => {
                        setSort(getNextSortOrder)
                        setPage(1)
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <ArrowUpDown size={13} /> Order
                      </span>
                      <span style={{ color: '#64748b', fontSize: '0.76rem' }}>
                        {({ name_asc: 'A-Z', name_desc: 'Z-A' })[sort] || 'Default'}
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
                  <div className="ws-vs-row">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span className="ws-vs-label">Last payment</span>
                      {filterDate && (
                        <button
                          type="button"
                          onClick={() => setFilterDate('')}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 0,
                            fontSize: '0.72rem',
                            fontWeight: 500,
                            color: '#2563eb',
                            cursor: 'pointer',
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <DatePicker
                      value={filterDate}
                      onChange={(_d, isoStr) => { setFilterDate(isoStr); setPage(1) }}
                      placeholder="Select date"
                      size="sm"
                      aria-label="Last payment date"
                    />
                  </div>
                </ViewSettingsButton>

                <ListLayoutToggle />

                {(() => {
                  const visibleSelectedCount = displayedRows.filter(r => selectedIds.includes(r.id)).length
                  const isSelectedExportMode = selectedIds.length > 0
                  return (
                    <button
                      type="button"
                      className="attio-btn"
                      onClick={handleExportCSV}
                      disabled={isSelectedExportMode && visibleSelectedCount === 0}
                      title={isSelectedExportMode ? 'Export selected visible payment records to CSV' : 'Export payment records to CSV'}
                    >
                      <Download size={13} style={{ marginRight: '4px' }} />
                      {isSelectedExportMode ? `Export (${visibleSelectedCount})` : 'Export CSV'}
                    </button>
                  )
                })()}

                <ImportCalculatorButton variant="toolbar" />
              </div>
            </div>

            {/* Summary Boxes */}
            <div className="ws-stats-grid ws-bill-stats ws-payments-stats" style={{ marginBottom: 20 }}>
              {[
                {
                  label: selectedIds.length > 0 ? 'Selected Orders' : 'Purchase Orders',
                  value: String(selectedIds.length > 0 ? summaryRows.length : total),
                  icon: <FileText size={16} color="#3d68f5" />,
                  change: `${summary.paidCount} settled · ${summary.dueCount} due`,
                  changeClass: 'up',
                },
                {
                  label: 'Total Purchase Cost',
                  value: formatInr(summary.totalCost),
                  icon: <IndianRupee size={16} color="#0f172a" />,
                  change: (() => {
                    if (selectedIds.length <= 0) return `${enrichedRows.length} loaded batches`
                    const batchWord = summaryRows.length === 1 ? 'batch' : 'batches'
                    return `${summaryRows.length} selected ${batchWord}`
                  })(),
                  changeClass: 'up',
                },
                {
                  label: 'Paid to Suppliers',
                  value: formatInr(summary.totalPaid),
                  icon: <CheckCircle2 size={16} color="#059669" />,
                  change: selectedIds.length > 0 ? 'Selected paid total' : 'Recorded payments',
                  changeClass: 'up',
                },
                {
                  label: 'Balance Due',
                  value: formatInr(summary.totalDue),
                  icon: summary.totalDue > 0.01 ? <AlertCircle size={16} color="#dc2626" /> : <Clock size={16} color="#059669" />,
                  change: summary.totalDue > 0.01 ? 'Payable to suppliers' : 'All settled',
                  changeClass: summary.totalDue > 0.01 ? 'down' : 'up',
                },
              ].map((s) => (
                <div className="ws-stat-card" key={s.label}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">{s.label}</div>
                    {s.icon}
                  </div>
                  <div className="ws-stat-card-value">{s.value}</div>
                  <div className={`ws-stat-card-change ${s.changeClass}`}>{s.change}</div>
                </div>
              ))}
            </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                <FilterRuleBar
                  fields={paymentFilterFields}
                  rules={filterRules}
                  onChange={setFilterRules}
                  onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                  searchPlaceholder="Search payment fields..."
                  valuePlaceholder="enter value..."
                />
              </div>
            )}

            {/* Table Card Shell matching Import Stock & Products */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading purchase payments..." showLabel />
                )}
                {!loading && filteredRows.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                    No purchase payment records found.
                  </div>
                )}
                {!loading && filteredRows.length > 0 && isPaymentsFiltered && displayedRows.length === 0 && (
                  <NoFilterMatches entity="payments" onClear={() => setFilterRules([])} />
                )}
                {!loading && filteredRows.length > 0 && (!isPaymentsFiltered || displayedRows.length > 0) && (
                  <table className="attio-table ws-payments-table ws-mobile-cards">
                    <thead>
                      <tr>
                        <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            aria-label="Select all payment orders"
                            checked={displayedRows.length > 0 && displayedRows.every(r => selectedIds.includes(r.id))}
                            onChange={() => {
                              const allSelected = displayedRows.length > 0 && displayedRows.every(r => selectedIds.includes(r.id))
                              if (allSelected) {
                                const visibleIds = new Set(displayedRows.map(r => r.id))
                                setSelectedIds(prev => prev.filter(id => !visibleIds.has(id)))
                              } else {
                                setSelectedIds(prev => Array.from(new Set([...prev, ...displayedRows.map(r => r.id)])))
                              }
                            }}
                          />
                        </th>
                        {orderedCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedRows.map(row => {
                        const supplierName = row.buyer_name?.trim() || 'Supplier Not Set'
                        const locationStr = [row.buyer_city, row.buyer_state].filter(Boolean).join(', ')
                        const catStyle = getCategoryTagStyle(row.category)
                        const bulkUnit = getBulkUnitDetails(row.unit, row.batch_unit_name || row.unit_name)
                        const uomLabel = row.batch_unit_name || row.unit_name || bulkUnit?.pluralName || bulkUnit?.name || row.unit || 'unit'
                        const uomShort = row.unit || bulkUnit?.short || 'unit'
                        const pc = Number.parseFloat(row.batch_price_covers ?? row.price_covers ?? 0) || 0
                        const bp = Number.parseFloat(row.buying_price || 0) || 0
                        const badge = getPaymentBadgeStyle(row.fin.paymentStatus)

                        const renderCell = (colKey) => {
                          switch (colKey) {
                            case 'supplier':
                              return (
                                <td key={colKey} style={{ maxWidth: 145 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                                    <div className="attio-avatar" style={{ background: getAvatarColor(supplierName) }}>
                                      {getSingleLetter(supplierName)}
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                      <button
                                        type="button"
                                        className="ws-table-primary-text"
                                        onClick={() => navigate(`/payments/${row.id}`)}
                                        title={supplierName}
                                        style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontWeight: 600, fontSize: '0.76rem', color: '#1e293b', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 112 }}
                                      >
                                        {supplierName}
                                      </button>
                                      <span
                                        title={[row.buyer_phone, locationStr].filter(Boolean).join(' · ') || 'No contact'}
                                        style={{ fontSize: '0.72rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 112 }}
                                      >
                                        {[row.buyer_phone, locationStr].filter(Boolean).join(' · ') || 'No contact'}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                              )
                            case 'product':
                              return (
                                <td key={colKey} style={{ maxWidth: 142 }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/payments/${row.id}`)}
                                      title={row.name}
                                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontWeight: 600, fontSize: '0.76rem', color: '#1e293b', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 136 }}
                                    >
                                      {row.name}
                                    </button>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                                      {row.sku || row.hsn_code || '—'}
                                    </span>
                                  </div>
                                </td>
                              )
                            case 'category':
                              return (
                                <td key={colKey}>
                                  <span className="attio-category-tag" style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 6, padding: '3px 9px', fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
                                    {row.category || 'Unassigned'}
                                  </span>
                                </td>
                              )
                            case 'batch_qty':
                              return (
                                <td key={colKey}>
                                  <span className="attio-stock-badge" style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 6, padding: '2px 8px', fontSize: '0.75rem', fontWeight: 600 }}>
                                    {row.fin.batchQty} {uomLabel}
                                  </span>
                                </td>
                              )
                            case 'buying_rate':
                              if (bp <= 0) {
                                return <td key={colKey} className="ws-td-price"><span style={{ color: '#9ca3af' }}>—</span></td>
                              }
                              return (
                                <td key={colKey} className="ws-td-price">
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatInr(bp)}</span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {pc > 0 ? `${pc} ${uomShort} price` : `Per ${uomShort} price`}
                                    </span>
                                  </div>
                                </td>
                              )
                            case 'total_cost':
                              return (
                                <td key={colKey} className="ws-td-price">
                                  <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                    {row.fin.totalCost > 0 ? formatInr(row.fin.totalCost) : '—'}
                                  </span>
                                </td>
                              )
                            case 'paid':
                              return (
                                <td key={colKey} className="ws-td-price">
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#15803d' }}>
                                      {formatInr(row.fin.paidAmount)}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {formatPaymentLogsLabel(row.fin)}
                                    </span>
                                  </div>
                                </td>
                              )
                            case 'balance_due':
                              return (
                                <td key={colKey} className="ws-td-price">
                                  <span style={{ fontWeight: 600, color: row.fin.balanceDue > 0.01 ? '#dc2626' : '#15803d' }}>
                                    {formatInr(row.fin.balanceDue)}
                                  </span>
                                </td>
                              )
                            case 'status':
                              return (
                                <td key={colKey}>
                                  <span style={{ background: badge.bg, color: badge.textCol, border: `1px solid ${badge.borderCol}`, padding: '2px 8px', borderRadius: 4, fontSize: '0.72rem', fontWeight: 600, display: 'inline-block' }}>
                                    {row.fin.paymentStatus}
                                  </span>
                                </td>
                              )
                            case 'last_payment':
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
                                  {formatLastPayment(row.fin)}
                                </td>
                              )
                            default:
                              return <td key={colKey} />
                          }
                        }

                        return (
                          <tr key={row.id}>
                            <td style={{ width: 28, paddingLeft: 4 }}>
                              <input
                                type="checkbox"
                                className="attio-chk"
                                aria-label={`Select ${row.name || 'order'}`}
                                checked={selectedIds.includes(row.id)}
                                onChange={() => handleToggleSelect(row.id)}
                              />
                            </td>
                            {orderedCols.map(col => renderCell(col.key))}
                            <td style={{ textAlign: 'right' }}>
                              <div className="attio-actions" style={{ justifyContent: 'flex-end', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => navigate(`/payments/${row.id}`)}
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
                                  title="View supplier payment details"
                                >
                                  <Eye size={12} /> View
                                </button>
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
    </div>
  )
}
