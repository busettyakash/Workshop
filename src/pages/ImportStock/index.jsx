import React, { useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Plus, Download, Trash2, Check, Eye, FileUp } from 'lucide-react'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
import { getOfficialHsnInfo } from '../../utils/gstTaxSplit'
import api from '../../api/client'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ViewSettingsControls from '../../components/ui/ViewSettingsControls'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import ImportStockGuideButton from '../../components/ui/ImportStockGuideButton'
import UploadBillModal from '../../components/ui/UploadBillModal'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import { getBulkUnitDetails, formatStockDisplay } from '../Products/productUnitHelpers'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import LogoLoader from '../../components/ui/LogoLoader'
import PricingPreviewModal from '../../components/ui/PricingPreviewModal'
import TablePagination from '../../components/ui/TablePagination'
import ImportCalculatorButton from '../../components/ui/ImportCalculator'
import EditIconButton from '../../components/ui/EditIconButton'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

function PricingModal({ product, onClose }) {
  return <PricingPreviewModal product={product} onClose={onClose} titleLabel="Pricing & Price History" />
}

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

// Unit label used in price subtext: the product's own unit, then the helper's short name.
function getWeightUom(row) {
  const bulkUnit = getBulkUnitDetails(row.unit, row.unit_name)
  return row.unit || bulkUnit?.short || 'unit'
}

function getPriceSubtext(priceCovers, bagWeight, uomShort) {
  const pc = Number.parseFloat(priceCovers || 0)
  const bw = Number.parseFloat(bagWeight || 1)
  if (pc > 0) return `${pc} ${uomShort} price`
  if (bw > 1) return `${bw} ${uomShort} price`
  return `Per ${uomShort} price`
}

function getStockBadgeStyle(isOut, isLow) {
  if (isOut) return { bg: '#fee2e2', textCol: '#dc2626', borderCol: '#fecaca' }
  if (isLow) return { bg: '#fef3c7', textCol: '#d97706', borderCol: '#fde68a' }
  return { bg: '#dcfce7', textCol: '#15803d', borderCol: '#bbf7d0' }
}

export default function ImportStock() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()

  const { canRead, canCreate, canEdit, canDelete } = usePermissions('import_stock')

  const importStockColumns = React.useMemo(() => [
    { key: 'name', label: 'Product Name', dragLabel: 'Product Name' },
    { key: 'cbic_hsn', label: 'HSN/SAC', dragLabel: 'HSN/SAC' },
    { key: 'category', label: 'Category', dragLabel: 'Category' },
    { key: 'buying_price', label: 'Buying Price', dragLabel: 'Buying Price' },
    { key: 'selling_price', label: 'Selling Price', dragLabel: 'Selling Price' },
    { key: 'updated_price', label: 'Updated Price', dragLabel: 'Updated Price' },
    { key: 'stock', label: 'Stock', dragLabel: 'Stock' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
    { key: 'created_at', label: 'Created Date & Time', dragLabel: 'Created Date & Time' },
  ], [])
  const { orderedColumns: orderedImportCols, getHeaderDragProps } = useColumnReorder('import-stock-v2', importStockColumns)

  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState([])
  const [selectedPricing, setSelectedPricing] = useState(null)
  const [showUploadBill, setShowUploadBill] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, name: '' })

  const handleToggleSelect = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    )
  }

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'name_asc', 'name_desc'
  const [filterStatus, setFilterStatus] = useState('all') // default all
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterDate, setFilterDate] = useState('')
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const fetchRequestRef = useRef(0)
  const importStockFilterFields = useMemo(() => {
    const getters = {
      name: (row) => row.name || '',
      hsn: (row) => row.official_hsn || row.hsn_code || '',
      category: (row) => row.category || 'Unassigned',
      buying_price: (row) => row.buying_price ?? '',
      selling_price: (row) => {
        if (row.price === null || row.price === undefined || row.price === '') return ''
        const bw = Number.parseFloat(row.package_quantity ?? 1)
        const pc = Number.parseFloat(row.price_covers || 0)
        const rawP = Number.parseFloat(row.price)
        if (!Number.isFinite(rawP)) return ''
        const val = (pc > 0 && bw > 0 && pc !== bw) ? (rawP / bw) * pc : rawP
        return val.toFixed(2)
      },
      updated_price: (row) => {
        if (row.updated_price === null || row.updated_price === undefined || row.updated_price === '') return ''
        const bw = Number.parseFloat(row.package_quantity ?? 1)
        const pc = Number.parseFloat(row.price_covers || 0)
        const rawUP = Number.parseFloat(row.updated_price)
        if (!Number.isFinite(rawUP)) return ''
        const val = (pc > 0 && bw > 0 && pc !== bw) ? (rawUP / bw) * pc : rawUP
        return val.toFixed(2)
      },
      stock: (row) => formatStockDisplay(row.stock, row.package_quantity ?? 1, row.unit, row.loose_kg, row.unit_name),
      status: (row) => row.status || '',
      supplier: (row) => row.buyer_name || row.supplier_name || '',
      created_by: (row) => row.created_by_name || 'Admin',
      created_at: (row) => {
        if (!row.created_at) return ''
        const d = new Date(row.created_at)
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      },
    }
    return deriveFilterFields(
      products,
      orderedImportCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [products, orderedImportCols])
  const isImportStockFiltered = hasActiveFilterRules(filterRules, importStockFilterFields)
  const displayedProducts = useMemo(
    () => applyFilterRules(products, filterRules, importStockFilterFields),
    [products, filterRules, importStockFilterFields],
  )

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
      return undefined
    }
    dispatch(setActiveNav('Import Stock'))
    const controller = new AbortController()
    void fetchProducts(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, filterStatus, filterDate, canRead])

  const fetchProducts = async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
    const reqId = fetchRequestRef.current + 1
    fetchRequestRef.current = reqId
    setLoading(true)
    try {
      const dateParam = filterDate ? `&createdDate=${encodeURIComponent(filterDate)}` : ''
      const res = await api.get(
        `/import-stock?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}&status=${filterStatus}${dateParam}`,
        signal ? { signal } : {}
      )
      if (reqId !== fetchRequestRef.current || signal?.aborted) return
      setProducts(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err) || reqId !== fetchRequestRef.current) return
      console.error('[ImportStock] Failed to load:', err?.response?.status, err?.response?.data)
      dispatch(addToast({ message: 'Failed to load import stock', type: 'error' }))
    } finally {
      if (reqId === fetchRequestRef.current && !signal?.aborted) setLoading(false)
    }
  }

  const handleExportCSV = async () => {
    try {
      let exportItems = products
      try {
        const dateParam = filterDate ? `&createdDate=${encodeURIComponent(filterDate)}` : ''
        const res = await api.get(`/import-stock?page=1&limit=5000&search=${encodeURIComponent(search)}&sort=${sort}&status=${filterStatus}${dateParam}`)
        if (res.data?.data && res.data.data.length > 0) {
          exportItems = res.data.data
        }
      } catch (err) {
        console.warn('Failed to fetch full export dataset, falling back to loaded items', err)
      }

      if (!exportItems || exportItems.length === 0) {
        dispatch(addToast({ message: 'No records to export', type: 'info' }))
        return
      }

      const headers = [
        'Product Name',
        'HSN Code',
        'Category',
        'Buying Price (INR)',
        'Buying Price Unit',
        'Selling Price (INR)',
        'Selling Price Unit',
        'Updated Price (INR)',
        'Stock Display',
        'Packages / Stock',
        'Loose Qty',
        'Package Quantity',
        'Unit',
        'Status',
        'Supplier Name'
      ]

      const rows = exportItems.map(p => {
        const uomShort = getWeightUom(p)
        const bw = Number.parseFloat(p.package_quantity ?? 1)
        const rawBP = Number.parseFloat(p.buying_price || 0)
        const pc = Number.parseFloat(p.price_covers || 0)
        const bpSubtext = getPriceSubtext(pc, bw, uomShort)

        const rawP = Number.parseFloat(p.price || 0)
        let priceVal = rawP
        if (pc > 0 && bw > 0 && pc !== bw) {
          priceVal = (rawP / bw) * pc
        }
        const spSubtext = getPriceSubtext(pc, bw, uomShort)

        const rawUP = Number.parseFloat(p.updated_price || 0)
        const stockText = formatStockDisplay(p.stock, bw, p.unit, p.loose_kg, p.unit_name)

        return [
          `"${(p.name || '').replaceAll('"', '""')}"`,
          `"${p.official_hsn || p.hsn_code || ''}"`,
          `"${(p.category || 'Unassigned').replaceAll('"', '""')}"`,
          rawBP.toFixed(2),
          `"${bpSubtext}"`,
          priceVal.toFixed(2),
          `"${spSubtext}"`,
          rawUP > 0 ? rawUP.toFixed(2) : '—',
          `"${stockText}"`,
          p.stock || 0,
          p.loose_kg || 0,
          bw || 1,
          `"${p.unit || ''}"`,
          `"${p.status || ''}"`,
          `"${(p.buyer_name || '').replaceAll('"', '""')}"`
        ]
      })

      const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n')
      const encodedUri = encodeURI(csvContent)
      const link = document.createElement('a')
      link.setAttribute('href', encodedUri)
      link.setAttribute('download', `import_stock_${new Date().toISOString().split('T')[0]}.csv`)
      document.body.appendChild(link)
      link.click()
      link.remove()

      dispatch(addToast({ message: 'Stock exported to CSV successfully', type: 'success' }))
    } catch (err) {
      console.error('Export CSV failed:', err)
      dispatch(addToast({ message: 'Failed to export CSV', type: 'error' }))
    }
  }

  const handleConfirmDelete = async () => {
    const { id } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, name: '' })
    try {
      await api.delete(`/import-stock/${id}`)
      setProducts(prev => prev.filter(p => p.id !== id))
      dispatch(addToast({ message: 'Item deleted successfully', type: 'success' }))
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete item', type: 'error' }))
    }
  }

  const handleAddToProducts = async (id, name) => {
    const prevProducts = products
    const prevSelected = selectedIds
    setProducts(prev => prev.map(p => p.id === id ? { ...p, status: 'added' } : p))
    setSelectedIds(prev => prev.filter(item => item !== id))
    try {
      await api.post(`/import-stock/${id}/add-to-products`)
      dispatch(addToast({ message: `${name} successfully added to Products!`, type: 'success' }))
    } catch (err) {
      console.error(err)
      setProducts(prevProducts)
      setSelectedIds(prevSelected)
      dispatch(addToast({ message: 'Failed to add to products', type: 'error' }))
    }
  }

  const handleBulkAddToProducts = async () => {
    if (selectedIds.length === 0) return
    const prevProducts = products
    const prevSelected = selectedIds
    const idsToAdd = [...selectedIds]
    setProducts(prev => prev.map(p => idsToAdd.includes(p.id) ? { ...p, status: 'added' } : p))
    setSelectedIds([])
    try {
      await api.post('/import-stock/bulk-add-to-products', { ids: idsToAdd })
      dispatch(addToast({ message: `${idsToAdd.length} items successfully added to Products!`, type: 'success' }))
    } catch (err) {
      console.error(err)
      setProducts(prevProducts)
      setSelectedIds(prevSelected)
      dispatch(addToast({ message: 'Failed to add items to products', type: 'error' }))
    }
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
                <span className="ws-unified-header-title">Import Stock</span>
                <span className="ws-unified-header-badge">{total} items</span>
              </div>
              <div className="ws-unified-header-actions">
                {selectedIds.length > 0 && (
                  <button
                    className="attio-btn"
                    onClick={handleBulkAddToProducts}
                    style={{ background: '#10b981', borderColor: '#10b981', color: '#ffffff', fontWeight: 600 }}
                  >
                    <Plus size={13} style={{ marginRight: '4px' }} /> Add Selected ({selectedIds.length})
                  </button>
                )}

                <ExpandableSearch
                  placeholder="Search stock..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />

                <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar || filterStatus !== 'all' || filterDate)}>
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

                <ImportStockGuideButton />

                <button
                  type="button"
                  className="attio-btn"
                  onClick={handleExportCSV}
                  title="Export stock records to CSV"
                >
                  <Download size={13} style={{ marginRight: '4px' }} /> Export CSV
                </button>

                <ImportCalculatorButton variant="toolbar" />

                {canCreate && (
                  <button
                    type="button"
                    className="attio-btn"
                    onClick={() => setShowUploadBill(true)}
                    title="Upload supplier bill image or PDF to auto-fill import stock"
                  >
                    <FileUp size={13} style={{ marginRight: '4px' }} /> Upload Bill
                  </button>
                )}

                {canCreate && (
                  <button className="attio-btn attio-btn-primary" onClick={() => navigate('/import-stock/add')}>
                    <Plus size={13} style={{ marginRight: '4px' }} /> Add Stock
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                <FilterRuleBar
                  fields={importStockFilterFields}
                  rules={filterRules}
                  onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                  onChange={(next) => {
                    const sRule = Array.isArray(next) ? next.find(r => r?.field === 'status' && r.operator === 'is' && String(r.value ?? '').trim()) : null
                    const nextStatus = sRule ? String(sRule.value).trim().toLowerCase() : 'all'
                    setFilterRules(next)
                    if (nextStatus !== filterStatus) { setFilterStatus(nextStatus); setPage(1) }
                  }}
                  searchPlaceholder="Search import stock fields..."
                  valuePlaceholder="enter value..."
                />
              </div>
            )}

            {/* Table Card Shell */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading import stock..." showLabel />
                )}
                {!loading && products.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                    No pending stock found. Click "Add stock" to stage one.
                  </div>
                )}
                {!loading && products.length > 0 && isImportStockFiltered && displayedProducts.length === 0 && (
                  <NoFilterMatches
                    entity="import stock items"
                    onClear={() => {
                      setFilterRules([])
                      if (filterStatus !== 'all') setFilterStatus('all')
                      setPage(1)
                    }}
                  />
                )}
                {!loading && products.length > 0 && (!isImportStockFiltered || displayedProducts.length > 0) && (
                  <table className="attio-table ws-mobile-cards ws-product-list">
                    <thead>
                      <tr>
                        <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            checked={displayedProducts.some(p => p.status === 'active') && displayedProducts.filter(p => p.status === 'active').every(p => selectedIds.includes(p.id))}
                            onChange={() => {
                              const selectables = displayedProducts.filter(p => p.status === 'active')
                              const allSelected = selectables.length > 0 && selectables.every(p => selectedIds.includes(p.id))
                              if (allSelected) {
                                const visibleIds = new Set(selectables.map(p => p.id))
                                setSelectedIds(prev => prev.filter(id => !visibleIds.has(id)))
                              } else {
                                setSelectedIds(prev => Array.from(new Set([...prev, ...selectables.map(p => p.id)])))
                              }
                            }}
                          />
                        </th>
                        {orderedImportCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedProducts.map(row => {
                        let checkboxElement = (
                          <input
                            type="checkbox"
                            className="attio-chk"
                            checked={selectedIds.includes(row.id)}
                            onChange={() => handleToggleSelect(row.id)}
                          />
                        )
                        if (row.status === 'added') {
                          checkboxElement = (
                            <input
                              type="checkbox"
                              className="attio-chk"
                              disabled
                              checked={false}
                              style={{ opacity: 0.4, cursor: 'not-allowed' }}
                            />
                          )
                        } else if (row.status !== 'active') {
                          checkboxElement = (
                            <input
                              type="checkbox"
                              className="attio-chk"
                              disabled
                              checked={false}
                              style={{ opacity: 0.4, cursor: 'not-allowed' }}
                              title="Only active status items can be added to products"
                            />
                          )
                        }

                        const renderImportCell = (colKey) => {
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div className="attio-avatar" style={{ background: getAvatarColor(row.name) }}>
                                      {getSingleLetter(row.name)}
                                    </div>
                                    <span
                                      className="ws-table-primary-text"
                                      title={row.name}
                                      style={{ fontWeight: 500, fontSize: '0.875rem', color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                    >
                                      {row.name}
                                    </span>
                                  </div>
                                </td>
                              )
                            case 'cbic_hsn': {
                              const cbicInfo = getOfficialHsnInfo(row.official_hsn || row.hsn_code)
                              return (
                                <td
                                  key={colKey}
                                  title={cbicInfo ? `HSN/SAC: ${cbicInfo.code} — verify latest code on gst.gov.in` : 'Edit this item and click "Search HSN/SAC" to set an official HSN/SAC code'}
                                  style={{ fontSize: '0.82rem', fontFamily: 'monospace' }}
                                >
                                  {cbicInfo ? (
                                    <span style={{ color: '#15803d', fontWeight: 600 }}>{cbicInfo.code}</span>
                                  ) : (
                                    <span style={{ color: '#94a3b8' }}>—</span>
                                  )}
                                </td>
                              )
                            }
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
                            case 'buying_price': {
                              const rawBP = Number.parseFloat(row.buying_price || 0)
                              if (rawBP <= 0) return <td key={colKey} className="ws-td-price"><span style={{ color: '#9ca3af' }}>—</span></td>
                              const uomShort = getWeightUom(row)
                              const subtext = getPriceSubtext(row.price_covers, row.package_quantity ?? row.bag_weight ?? 1, uomShort)
                              return (
                                <td key={colKey} className="ws-td-price">
                                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                      ₹{rawBP.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {subtext}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'selling_price': {
                              const uomShort = getWeightUom(row)
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = Number.parseFloat(row.package_quantity ?? row.bag_weight ?? 1)
                              const rawP = Number.parseFloat(row.price || 0)
                              let priceVal = rawP
                              if (pc > 0 && bw > 0 && pc !== bw) {
                                priceVal = (rawP / bw) * pc
                              }
                              const subtext = getPriceSubtext(row.price_covers, bw, uomShort)
                              return (
                                <td key={colKey} className="ws-td-price">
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
                              if (!row.updated_price) return <td key={colKey} className="ws-td-price"><span style={{ color: '#9ca3af' }}>—</span></td>
                              const uomShort = getWeightUom(row)
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = Number.parseFloat(row.package_quantity ?? row.bag_weight ?? 1)
                              const rawUP = Number.parseFloat(row.updated_price || 0)
                              let updatedPriceVal = rawUP
                              if (pc > 0 && bw > 0 && pc !== bw) {
                                updatedPriceVal = (rawUP / bw) * pc
                              }
                              const subtext = getPriceSubtext(row.price_covers, bw, uomShort)
                              return (
                                <td key={colKey} className="ws-td-price">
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
                            case 'stock': {
                              const s = Number.parseFloat(row.stock || 0)
                              const l = Number.parseFloat(row.loose_kg || 0)
                              const bw = Number.parseFloat(row.package_quantity ?? 1)
                              const totalBase = (bw > 1 ? s * bw : s) + l
                              const labelText = formatStockDisplay(row.stock, bw, row.unit, row.loose_kg, row.unit_name)
                              const isOut = totalBase <= 0
                              const isLow = totalBase > 0 && totalBase <= 10
                              const badgeStyle = getStockBadgeStyle(isOut, isLow)
                              return (
                                <td key={colKey}>
                                  <span
                                    style={{
                                      background: badgeStyle.bg,
                                      color: badgeStyle.textCol,
                                      border: `1px solid ${badgeStyle.borderCol}`,
                                      borderRadius: 6,
                                      padding: '2px 10px',
                                      height: 22,
                                      fontSize: '0.75rem',
                                      fontWeight: 600,
                                      display: 'inline-flex',
                                      alignItems: 'center'
                                    }}
                                  >
                                    {labelText}
                                  </span>
                                </td>
                              )
                            }
                            case 'status':
                              return (
                                <td key={colKey}>
                                  <span
                                    style={{
                                      background: '#e0e7ff',
                                      color: '#3730a3',
                                      border: '1px solid #c7d2fe',
                                      borderRadius: 6,
                                      padding: '2px 10px',
                                      height: 22,
                                      fontSize: '0.75rem',
                                      fontWeight: 500,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      minWidth: 52,
                                      textAlign: 'center'
                                    }}
                                  >
                                    {row.status || 'active'}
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
                            default:
                              return null
                          }
                        }

                        return (
                          <tr key={row.id}>
                            <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                              {checkboxElement}
                            </td>
                            {orderedImportCols.map(col => renderImportCell(col.key))}
                            <td>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                                <button
                                  onClick={() => navigate(`/import-stock/${row.id}/pricing`)}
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
                                  title="View pricing details"
                                >
                                  <Eye size={12} /> View
                                </button>
                                {canEdit && (() => {
                                  if (row.status === 'added') {
                                    return (
                                      <button
                                        type="button"
                                        className="ws-chat-history-delete-btn"
                                        style={{ color: '#8b5cf6', padding: 6, fontWeight: 500, background: '#ede9fe', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 4, cursor: 'default' }}
                                        disabled
                                        title="Product is already added"
                                      >
                                        <Check size={13} /> Added
                                      </button>
                                    )
                                  }
                                  if (row.status !== 'active') {
                                    return (
                                      <button
                                        type="button"
                                        className="ws-chat-history-delete-btn"
                                        style={{ color: '#9ca3af', padding: 6, fontWeight: 500, background: '#f3f4f6', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 4, cursor: 'not-allowed', opacity: 0.6 }}
                                        disabled
                                        title="Only active items can be added to products"
                                      >
                                        <Plus size={13} /> Add to Products
                                      </button>
                                    )
                                  }
                                  return (
                                    <button
                                      type="button"
                                      className="ws-chat-history-delete-btn"
                                      style={{ color: '#4b5563', padding: 6, fontWeight: 500, background: '#f3f4f6', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 4 }}
                                      onClick={() => handleAddToProducts(row.id, row.name)}
                                      title="Add to Live Products"
                                    >
                                      <Plus size={13} /> Add to Products
                                    </button>
                                  )
                                })()}
                                {canEdit && (
                                  <EditIconButton
                                    onClick={() => navigate(`/import-stock/edit/${row.id}`)}
                                    title="Edit Product"
                                  />
                                )}
                                {canDelete && (
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ padding: 6 }}
                                    onClick={() => setConfirmDelete({ isOpen: true, id: row.id, name: row.name })}
                                    title="Delete Product"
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
      </div>

      {selectedPricing && (
        <PricingModal product={selectedPricing} onClose={() => setSelectedPricing(null)} />
      )}

      {showUploadBill && (
        <UploadBillModal
          onClose={(didSaveAny) => {
            setShowUploadBill(false)
            if (didSaveAny) {
              setPage(1)
              void fetchProducts(1, debouncedSearch)
            }
          }}
          onSaved={(count) => {
            setShowUploadBill(false)
            dispatch(addToast({
              message: `Imported ${count} item${count === 1 ? '' : 's'} from supplier bill`,
              type: 'success',
            }))
            setPage(1)
            void fetchProducts(1, debouncedSearch)
          }}
        />
      )}

      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Stock Item"
        message={`Are you sure you want to delete "${confirmDelete.name}" from staged stock? If this stock was already transferred to products and no other matching import batch remains, the linked product will be marked inactive.`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, name: '' })}
      />
    </div>
  )
}