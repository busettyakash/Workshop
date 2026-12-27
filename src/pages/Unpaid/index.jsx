import React, { useState, useEffect, useMemo, useRef } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Trash2, Check, Eye } from 'lucide-react'
import { getAvatarColor, getSingleLetter, getPillStyle } from '../../utils/tableHelpers'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import LogoLoader from '../../components/ui/LogoLoader'
import TablePagination from '../../components/ui/TablePagination'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ViewSettingsControls from '../../components/ui/ViewSettingsControls'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, buildInvoiceFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import BillPreview from '../Billing/BillPreview'
import { useNavigate } from 'react-router'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

export default function UnpaidBills() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const { canRead, canDelete, canEdit } = usePermissions('unpaid')

  const unpaidColumns = React.useMemo(() => [
    { key: 'invoice_id', label: 'INVOICE ID', dragLabel: 'Invoice ID' },
    { key: 'source', label: 'QUOTE / ORDER #', dragLabel: 'Quote / Order #' },
    { key: 'customer', label: 'CUSTOMER', dragLabel: 'Customer' },
    { key: 'created_by', label: 'CREATED BY', dragLabel: 'Created By' },
    { key: 'total_amount', label: 'TOTAL AMOUNT', dragLabel: 'Total Amount' },
    { key: 'invoice_date', label: 'INVOICE DATE', dragLabel: 'Invoice Date' },
    { key: 'due_date', label: 'DUE DATE', dragLabel: 'Due Date' },
    { key: 'status', label: 'STATUS', dragLabel: 'Status' },
  ], [])
  const { orderedColumns: orderedUnpaidCols, getHeaderDragProps } = useColumnReorder('unpaid', unpaidColumns)

  const [bills, setBills] = useState([])
  const [loading, setLoading] = useState(true)
  const [previewBill, setPreviewBill] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, displayId: '' })

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'id_asc', 'id_desc', 'amount_asc', 'amount_desc'
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const unpaidFilterFields = useMemo(
    () => buildInvoiceFilterFields(bills, orderedUnpaidCols, { getStatus: (bill) => bill.status || 'Pending' }),
    [bills, orderedUnpaidCols],
  )
  const isUnpaidFiltered = hasActiveFilterRules(filterRules, unpaidFilterFields)
  const displayedBills = useMemo(
    () => applyFilterRules(bills, filterRules, unpaidFilterFields),
    [bills, filterRules, unpaidFilterFields],
  )
  const [selectedIds, setSelectedIds] = useState([])

  const isAllSelected = displayedBills.length > 0 && displayedBills.every(b => selectedIds.includes(b.id))
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(prev => Array.from(new Set([...prev, ...displayedBills.map(b => b.id)])))
    } else {
      const visibleIds = new Set(displayedBills.map(b => b.id))
      setSelectedIds(prev => prev.filter(id => !visibleIds.has(id)))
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

  const fetchUnpaidBills = async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
    setLoading(true)
    try {
      const res = await api.get(
        `/billing?status=unpaid&page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}`,
        signal ? { signal } : {}
      )
      setBills(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err)) return
      console.error(err)
      dispatch(addToast({ message: 'Failed to load unpaid bills', type: 'error' }))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return undefined
    }
    dispatch(setActiveNav('Unpaid'))
    const controller = new AbortController()
    void fetchUnpaidBills(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, canRead])

  const handleMarkPaid = async (id) => {
    const prevBills = bills
    setBills(prev => prev.filter(b => b.id !== id))
    try {
      await api.patch(`/billing/${id}/pay`)
      dispatch(addToast({ message: 'Bill marked as Paid successfully', type: 'success' }))
      void fetchUnpaidBills(page, debouncedSearch)
    } catch (err) {
      console.error(err)
      setBills(prevBills)
      dispatch(addToast({ message: 'Failed to update bill', type: 'error' }))
    }
  }

  const handleConfirmDelete = async () => {
    const { id } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, displayId: '' })
    try {
      await api.delete(`/billing/${id}`)
      setBills(prev => prev.filter(b => b.id !== id))
      dispatch(addToast({ message: 'Bill record deleted successfully', type: 'success' }))
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete bill record', type: 'error' }))
    }
  }

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val)
  }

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
                <span className="ws-unified-header-title">Unpaid Invoices</span>
                <span className="ws-unified-header-badge">{total} pending</span>
              </div>
              <div className="ws-unified-header-actions">
                <ExpandableSearch
                  placeholder="Search invoices..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />

                <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar)}>
                  <ViewSettingsControls
                    sortLabel={({ id_asc: 'ID Asc', id_desc: 'ID Desc', amount_asc: 'Min Amt', amount_desc: 'Max Amt' })[sort] || 'Default'}
                    onCycleSort={() => {
                      const nextSortMap = { id_asc: 'id_desc', id_desc: 'amount_asc', amount_asc: 'amount_desc', amount_desc: '' }
                      setSort(prev => nextSortMap[prev] ?? 'id_asc')
                      setPage(1)
                    }}
                    showFilterBar={showFilterBar}
                    onToggleFilters={() => setShowFilterBar(prev => !prev)}
                  />
                </ViewSettingsButton>
              </div>
            </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                <FilterRuleBar
                  fields={unpaidFilterFields}
                  rules={filterRules}
                  onChange={setFilterRules}
                  onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                  searchPlaceholder="Search invoice fields..."
                  valuePlaceholder="enter value..."
                />
              </div>
            )}

            {/* Table Card Shell */}
            <div className="attio-table-card">

              <div className="attio-table-wrap" style={{ flex: 1 }}>
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading unpaid invoices..." showLabel />
                )}
                {!loading && bills.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                    No pending/unpaid invoices found.
                  </div>
                )}
                {!loading && bills.length > 0 && isUnpaidFiltered && displayedBills.length === 0 && (
                  <NoFilterMatches entity="unpaid invoices" onClear={() => setFilterRules([])} />
                )}
                {!loading && bills.length > 0 && (!isUnpaidFiltered || displayedBills.length > 0) && (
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
                        {orderedUnpaidCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>ACTIONS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedBills.map(bill => {
                        const name = bill.customer_name || 'General Customer'
                        const colors = getPillStyle('Pending')
                        const isRowSelected = selectedIds.includes(bill.id)
                        const invNum = bill.bill_number || (bill.id ? `INV-${String(bill.id).padStart(5, '0')}` : '—')
                        const orderMatch = bill.order_number || bill.notes?.match(/ORD-\w+/i)?.[0]
                        const quoteMatch = bill.notes?.match(/QT-\w+/i)?.[0]

                        const renderUnpaidCell = (colKey) => {
                          switch (colKey) {
                            case 'invoice_id':
                              return <td key={colKey} style={{ fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{invNum}</td>
                            case 'source':
                              return (
                                <td key={colKey}>
                                  {(() => {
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
                                  })()}
                                </td>
                              )
                            case 'customer':
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <div className="attio-avatar" style={{ background: getAvatarColor(name) }}>
                                      {getSingleLetter(name)}
                                    </div>
                                    <span className="ws-table-name-text">
                                      {name}
                                    </span>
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
                            case 'total_amount':
                              return <td key={colKey} className="ws-td-price">{formatCurrency(bill.amount)}</td>
                            case 'invoice_date':
                              return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.created_at || bill.date || bill.issue_date)}</td>
                            case 'due_date':
                              return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.due_date)}</td>
                            case 'status':
                              return (
                                <td key={colKey}>
                                  <span className="ws-pill-topic" style={{ background: colors.bg, color: colors.text, borderColor: colors.border }}>
                                    Pending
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
                            {orderedUnpaidCols.map(col => renderUnpaidCell(col.key))}
                            <td>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                                <button
                                  onClick={() => setPreviewBill(bill)}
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
                                  title="View Unpaid Invoice Details"
                                >
                                  <Eye size={12} /> View
                                </button>
                                {canEdit && (
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ color: '#10b981', padding: 6, backgroundColor: '#ecfdf5' }}
                                    onClick={() => handleMarkPaid(bill.id)}
                                    title="Mark as Paid"
                                  >
                                    <Check size={13} />
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ padding: 6 }}
                                    onClick={() => setConfirmDelete({ isOpen: true, id: bill.id, displayId: 'INV-' + String(bill.id).padStart(3, '0') })}
                                    title="Delete Bill Record"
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

              {/* Pagination component */}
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
      </div >

      {previewBill && (
        <BillPreview
          bill={previewBill}
          onClose={() => setPreviewBill(null)}
        />
      )
      }

      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Bill"
        message={`Are you sure you want to delete bill ${confirmDelete.displayId}?`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, displayId: '' })}
      />
    </div >
  )
}