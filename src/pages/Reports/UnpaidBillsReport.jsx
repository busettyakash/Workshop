import React, { useState, useMemo, useRef } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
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
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, buildInvoiceFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import BillPreview from '../Billing/BillPreview'
import { usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { formatCurrencyINR, formatDateIST, buildPageNumbers } from './reportFormatters'
import { useInvoiceBills } from './useInvoiceBills'

export default function UnpaidBills() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const { canRead, canDelete, canEdit } = usePermissions('unpaid')

  const unpaidColumns = React.useMemo(() => [
    { key: 'invoice_id', label: 'Invoice ID', dragLabel: 'Invoice ID' },
    { key: 'source', label: 'Quote / Order #', dragLabel: 'Quote / Order #' },
    { key: 'customer', label: 'Customer', dragLabel: 'Customer' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
    { key: 'total_amount', label: 'Total Amount', dragLabel: 'Total Amount' },
    { key: 'invoice_date', label: 'Invoice Date', dragLabel: 'Invoice Date' },
    { key: 'due_date', label: 'Due Date', dragLabel: 'Due Date' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
  ], [])
  const { orderedColumns: orderedUnpaidCols, getHeaderDragProps } = useColumnReorder('unpaid', unpaidColumns)

  const [previewBill, setPreviewBill] = useState(null)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'id_asc', 'id_desc', 'amount_asc', 'amount_desc'
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)

  const {
    bills,
    setBills,
    loading,
    error,
    retry,
    page,
    setPage,
    total,
    setReloadSeq,
    selectedIds,
    confirmDelete,
    setConfirmDelete,
    handleConfirmDelete,
    makeSelectionHandlers,
  } = useInvoiceBills({
    status: 'unpaid',
    activeNav: 'Unpaid',
    canRead,
    limit,
    search: debouncedSearch,
    sort,
    loadErrorMessage: 'Failed to load unpaid bills',
    deleteSuccessMessage: 'Bill record deleted successfully',
    deleteErrorMessage: 'Failed to delete bill record',
  })

  const unpaidFilterFields = useMemo(
    () => buildInvoiceFilterFields(bills, orderedUnpaidCols, { getStatus: (bill) => bill.status || 'Pending' }),
    [bills, orderedUnpaidCols],
  )
  const isUnpaidFiltered = hasActiveFilterRules(filterRules, unpaidFilterFields)
  const displayedBills = useMemo(
    () => applyFilterRules(bills, filterRules, unpaidFilterFields),
    [bills, filterRules, unpaidFilterFields],
  )
  const { isAllSelected, handleSelectAll, handleSelectRow } = makeSelectionHandlers(displayedBills)

  const totalPages = Math.ceil(total / limit) || 1
  const getPageNumbers = () => buildPageNumbers(page, totalPages)

  const handleMarkPaid = async (id) => {
    try {
      await api.patch(`/billing/${id}/pay`)
      setBills(prev => prev.filter(b => b.id !== id))
      dispatch(addToast({ message: 'Bill marked as Paid successfully', type: 'success' }))
      setReloadSeq(n => n + 1)
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to update bill', type: 'error' }))
    }
  }

  const formatCurrency = formatCurrencyINR
  const formatDate = formatDateIST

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

                <ListLayoutToggle />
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
                {!loading && error && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#dc2626' }} role="alert">
                    <p style={{ margin: '0 0 12px' }}>{error}</p>
                    <button type="button" className="attio-btn" onClick={retry}>
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && bills.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                    No pending/unpaid invoices found.
                  </div>
                )}
                {!loading && !error && bills.length > 0 && isUnpaidFiltered && displayedBills.length === 0 && (
                  <NoFilterMatches entity="unpaid invoices" onClear={() => setFilterRules([])} />
                )}
                {!loading && !error && bills.length > 0 && (!isUnpaidFiltered || displayedBills.length > 0) && (
                  <table className="attio-table ws-mobile-cards">
                    <thead>
                      <tr>
                        <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            aria-label="Select all visible invoices"
                            checked={isAllSelected}
                            onChange={handleSelectAll}
                          />
                        </th>
                        {orderedUnpaidCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>Actions</th>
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
                                aria-label={`Select invoice ${invNum}`}
                                checked={isRowSelected}
                                onChange={() => handleSelectRow(bill.id)}
                              />
                            </td>
                            {orderedUnpaidCols.map(col => renderUnpaidCell(col.key))}
                            <td>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                                <button
                                  type="button"
                                  aria-label={`View invoice ${invNum}`}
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
                                    type="button"
                                    aria-label={`Mark invoice ${invNum} as paid`}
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
                                    type="button"
                                    aria-label={`Delete invoice ${invNum}`}
                                    className="ws-chat-history-delete-btn"
                                    style={{ padding: 6 }}
                                    onClick={() => setConfirmDelete({ isOpen: true, id: bill.id, displayId: invNum })}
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