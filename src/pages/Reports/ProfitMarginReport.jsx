import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { 
  Download, 
  TrendingUp, TrendingDown 
} from 'lucide-react'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ViewSettingsControls from '../../components/ui/ViewSettingsControls'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
function getPackageQuantity(item, fallback = 1) {
  const parsed = Number.parseFloat(item?.package_quantity ?? item?.packageQuantity)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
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
function formatStockDisplay(stock, packageQuantity = 1, unit = '', looseKg = 0, unitName = '') {
  const packs = Number.parseFloat(stock || 0) || 0
  const loose = Number.parseFloat(looseKg || 0) || 0
  const pkgQty = Number.parseFloat(packageQuantity || 1) || 1
  const code = String(unit || '').trim()
  const rawName = String(unitName || '').trim()
  if (rawName && isContainerUomName(rawName) && pkgQty > 1) {
    if (packs > 0 && loose > 0) return `${packs} ${rawName} ${loose} ${code}`.trim()
    if (packs > 0) return `${packs} ${rawName}`.trim()
    if (loose > 0) return `${loose} ${code}`.trim()
    return `0 ${rawName}`.trim()
  }
  return `${packs} ${rawName || code}`.trim()
}
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import TablePagination from '../../components/ui/TablePagination'
import LogoLoader from '../../components/ui/LogoLoader'
import { useColumnReorder } from '../../hooks/useColumnReorder'

const formatINR = (val) => {
  if (val === null || val === undefined || val === '') return '—'
  const num = Number.parseFloat(val)
  if (Number.isNaN(num)) return '—'
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

export default function ProfitMargin() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const { canRead, role, permissions } = usePermissions('profit_margin')

  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  // Filters & Sorting matching Products / ImportStock
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('margin_desc')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)

  // Pagination
  const [page, setPage] = useState(1)
  const limit = 20
  const [workspaceId, setWorkspaceId] = useState(() => sessionStorage.getItem('ws_active_workspace_id') || '')
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const syncWorkspace = () => {
      const nextId = sessionStorage.getItem('ws_active_workspace_id') || ''
      setWorkspaceId(prev => (prev === nextId ? prev : nextId))
    }
    window.addEventListener('workspace_updated', syncWorkspace)
    return () => window.removeEventListener('workspace_updated', syncWorkspace)
  }, [])

  const fetchMargins = useCallback(async (expectedWorkspaceId = workspaceId) => {
    const seq = requestSeqRef.current + 1
    requestSeqRef.current = seq
    try {
      setLoading(true)
      const res = await api.get('/profit-margin')
      const currentWorkspaceId = sessionStorage.getItem('ws_active_workspace_id') || ''
      if (seq !== requestSeqRef.current || currentWorkspaceId !== expectedWorkspaceId) return
      setProducts(res.data || [])
      setError(null)
    } catch (err) {
      const currentWorkspaceId = sessionStorage.getItem('ws_active_workspace_id') || ''
      if (seq !== requestSeqRef.current || currentWorkspaceId !== expectedWorkspaceId) return
      console.error('[PROFIT MARGIN FETCH ERROR]', err)
      setError(err.response?.data?.error || err.message)
      dispatch(addToast({ message: 'Failed to load profit margin data', type: 'error' }))
    } finally {
      if (seq === requestSeqRef.current) setLoading(false)
    }
  }, [dispatch, workspaceId])

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(permissions, role), { replace: true })
      return
    }
    dispatch(setActiveNav('Profit Margin'))
    setProducts([])
    setPage(1)
    void fetchMargins(workspaceId)
  }, [dispatch, fetchMargins, canRead, navigate, permissions, role, workspaceId])

  // Filtered and sorted data
  const filteredProducts = useMemo(() => {
    let list = [...products]

    if (search.trim()) {
      const q = search.toLowerCase().trim()
      list = list.filter(p => 
        p.name?.toLowerCase().includes(q) ||
        String(p.hsn_code ?? '').toLowerCase().includes(q) ||
        p.sku?.toLowerCase().includes(q) ||
        p.category?.toLowerCase().includes(q) ||
        p.buyer_name?.toLowerCase().includes(q)
      )
    }

    // Sorting
    list.sort((a, b) => {
      if (sort === 'margin_desc') return b.margin_pct - a.margin_pct
      if (sort === 'margin_asc') return a.margin_pct - b.margin_pct
      if (sort === 'profit_desc') return b.total_potential_profit - a.total_potential_profit
      if (sort === 'margin_unit_desc') return b.margin_per_unit - a.margin_per_unit
      if (sort === 'name_asc') return (a.name || '').localeCompare(b.name || '')
      if (sort === 'name_desc') return (b.name || '').localeCompare(a.name || '')
      return 0
    })

    return list
  }, [products, search, sort])

  const marginColumns = useMemo(() => [
    { key: 'name', label: 'Product Name', dragLabel: 'Product Name' },
    { key: 'category', label: 'Category', dragLabel: 'Category' },
    { key: 'stock_bag', label: 'Stock & Bag', dragLabel: 'Stock & Bag' },
    { key: 'buyer_price', label: 'Buyer Price', dragLabel: 'Buyer Price', headerStyle: { textAlign: 'right' } },
    { key: 'seller_price', label: 'Seller Price', dragLabel: 'Seller Price', headerStyle: { textAlign: 'right' } },
    { key: 'profit_unit', label: 'Profit / Unit', dragLabel: 'Profit / Unit', headerStyle: { textAlign: 'right' } },
    { key: 'margin_pct', label: 'Margin (%)', dragLabel: 'Margin (%)', headerStyle: { textAlign: 'center' } },
    { key: 'present_profit', label: 'Present Profit', dragLabel: 'Present Profit', headerStyle: { textAlign: 'right' } },
    { key: 'full_profit', label: 'Full Stock Profit', dragLabel: 'Full Stock Profit', headerStyle: { textAlign: 'right' } },
    { key: 'supplier', label: 'Supplier', dragLabel: 'Supplier' },
  ], [])
  const { orderedColumns: orderedMarginCols, getHeaderDragProps } = useColumnReorder('profit-margin', marginColumns)

  const marginFilterFields = useMemo(() => {
    const getters = {
      name: (p) => p.name || '',
      category: (p) => p.category || '',
      stock_bag: (p) => formatStockDisplay(p.stock, getPackageQuantity(p, 1), p.unit, p.loose_kg, p.unit_name),
      buyer_price: (p) => p.buyer_price ?? '',
      seller_price: (p) => p.seller_price ?? '',
      profit_unit: (p) => p.margin_per_unit ?? '',
      margin_pct: (p) => p.margin_pct ?? '',
      margin_tier: (p) => {
        const m = Number(p.margin_pct)
        if (!Number.isFinite(m)) return ''
        if (m >= 20) return 'High'
        if (m >= 10) return 'Healthy'
        if (m >= 0) return 'Low'
        return 'Loss'
      },
      present_profit: (p) => p.present_profit ?? p.total_potential_profit ?? '',
      full_profit: (p) => p.full_stock_profit ?? p.total_potential_profit ?? '',
      supplier: (p) => p.buyer_name || p.supplier_name || '',
    }
    const filterCols = [
      ...orderedMarginCols,
      { key: 'margin_tier', label: 'Margin Tier', dragLabel: 'Margin Tier' },
    ]
    return deriveFilterFields(
      filteredProducts,
      filterCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [filteredProducts, orderedMarginCols])

  const isMarginFiltered = hasActiveFilterRules(filterRules, marginFilterFields)
  const ruleFilteredProducts = useMemo(
    () => applyFilterRules(filteredProducts, filterRules, marginFilterFields),
    [filteredProducts, filterRules, marginFilterFields],
  )

  // Pagination slice on rule-filtered result
  const paginatedProducts = useMemo(() => {
    const start = (page - 1) * limit
    return ruleFilteredProducts.slice(start, start + limit)
  }, [ruleFilteredProducts, page, limit])

  const totalPages = Math.ceil(ruleFilteredProducts.length / limit) || 1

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

  useEffect(() => {
    if (page > totalPages) setPage(1)
  }, [page, totalPages])

  const getStockBadgeClass = (stock, looseKg = 0, bagWeight = 1) => {
    const s = Number.parseFloat(stock || 0)
    const l = Number.parseFloat(looseKg || 0)
    const bw = Number.parseFloat(bagWeight || 1)
    const totalBase = (bw > 1 ? s * bw : s) + l
    if (totalBase > 10) return 'attio-stock-high'
    if (totalBase > 0) return 'attio-stock-low'
    return 'attio-stock-out'
  }

  // CSV Export handler
  const handleExportCSV = () => {
    if (ruleFilteredProducts.length === 0) {
      dispatch(addToast({ message: 'No records to export', type: 'info' }))
      return
    }

    const headers = [
      'Product Name',
      'HSN',
      'Category',
      'Stock (Bags / Units)',
      'Loose Qty',
      'Total Units In Hand',
      'Unit',
      'Buyer Price (Bag)',
      'Seller Price (Bag)',
      'Buyer Cost Per Unit',
      'Seller Rate Per Unit',
      'Profit Margin Per Unit (INR)',
      'Profit Margin (%)',
      'Present Stock Profit (INR)',
      'Full Stock Profit (INR)',
      'Supplier'
    ]

    const escapeCell = (val) => {
      const str = String(val ?? '')
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str
      return `"${safe.replaceAll('"', '""')}"`
    }

    const rows = ruleFilteredProducts.map(p => [
      escapeCell(p.name || ''),
      escapeCell(p.hsn_code || p.sku || ''),
      escapeCell(p.category || ''),
      p.stock || 0,
      p.loose_kg || 0,
      p.present_units || p.total_units_in_stock || 0,
      escapeCell(p.unit || ''),
      p.buyer_price || 0,
      p.seller_price || 0,
      p.buy_rate_per_unit || 0,
      p.sell_rate_per_unit || 0,
      p.margin_per_unit || 0,
      `${p.margin_pct || 0}%`,
      p.present_profit !== undefined ? p.present_profit : p.total_potential_profit || 0,
      p.full_stock_profit || 0,
      escapeCell(p.buyer_name || '')
    ])

    const csvText = [headers.join(','), ...rows.map(e => e.join(','))].join('\n')
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.setAttribute('href', url)
    link.setAttribute('download', `profit_margins_${new Date().toISOString().split('T')[0]}.csv`)
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)

    dispatch(addToast({ message: 'Profit margins exported to CSV', type: 'success' }))
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          <div className="attio-products-container">

            {/* Top Toolbar matching Products / ImportStock */}
            <div className="ws-unified-page-header">
              <div className="ws-unified-header-left">
                <span className="ws-unified-header-title">Profit Margin</span>
                <span className="ws-unified-header-badge">{ruleFilteredProducts.length} items</span>
              </div>

              <div className="ws-unified-header-actions">
                <ExpandableSearch
                  placeholder="Search profit margin..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                />

                <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort !== 'margin_desc' || showFilterBar || isMarginFiltered)}>
                  <ViewSettingsControls
                    sortLabel={{
                      margin_desc: 'Margin High-Low',
                      margin_asc: 'Margin Low-High',
                      profit_desc: 'Profit High-Low'
                    }[sort] || 'Name A-Z'}
                    onCycleSort={() => {
                      setSort(prev => {
                        if (prev === 'margin_desc') return 'margin_asc'
                        if (prev === 'margin_asc') return 'profit_desc'
                        if (prev === 'profit_desc') return 'name_asc'
                        return 'margin_desc'
                      })
                      setPage(1)
                    }}
                    showFilterBar={showFilterBar}
                    onToggleFilters={() => setShowFilterBar(prev => !prev)}
                  />
                </ViewSettingsButton>

                {/* Export CSV Button */}
                <button 
                  type="button"
                  className="attio-btn"
                  onClick={handleExportCSV}
                  title="Export filtered records to CSV"
                >
                  <Download size={13} style={{ marginRight: '4px' }} /> Export CSV
                </button>
              </div>
            </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                <FilterRuleBar
                  fields={marginFilterFields}
                  rules={filterRules}
                  onChange={(next) => { setFilterRules(next); setPage(1) }}
                  onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                  searchPlaceholder="Search profit margin fields..."
                  valuePlaceholder="enter value..."
                />
              </div>
            )}

            {/* CRM Table Card Box matching Products & ImportStock */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading profit margins..." showLabel />
                )}
                {!loading && error && (
                  <div style={{ padding: 50, textAlign: 'center', color: '#dc2626' }}>
                    {error}
                  </div>
                )}
                {!loading && !error && filteredProducts.length === 0 && (
                  <div style={{ padding: 50, textAlign: 'center', color: '#9ca3af' }}>
                    No products found matching the criteria.
                  </div>
                )}
                {!loading && !error && filteredProducts.length > 0 && isMarginFiltered && ruleFilteredProducts.length === 0 && (
                  <NoFilterMatches entity="products" onClear={() => { setFilterRules([]); setPage(1) }} />
                )}
                {!loading && !error && filteredProducts.length > 0 && (!isMarginFiltered || ruleFilteredProducts.length > 0) && (
                  <table className="attio-table ws-sticky-first-col">
                    <thead>
                      <tr>
                        {orderedMarginCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedProducts.map(p => {
                        const catStyle = getCategoryTagStyle(p.category)
                        const isLoss = p.is_loss

                        const renderMarginCell = (colKey) => {
                          switch (colKey) {
                            case 'name':
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div className="attio-avatar" style={{ background: getAvatarColor(p.name) }}>
                                      {getSingleLetter(p.name)}
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                      <span title={p.name} style={{ fontWeight: 600, fontSize: '0.74rem', color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 190 }}>
                                        {p.name}
                                      </span>
                                      <span style={{ fontSize: '0.71rem', color: '#64748b', fontWeight: 500 }}>
                                        HSN: {p.hsn_code && p.hsn_code !== '—' ? p.hsn_code : (p.sku || '—')}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                              )
                            case 'category':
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
                                    {p.category || 'General'}
                                  </span>
                                </td>
                              )
                            case 'stock_bag': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packWord = (p.unit_name || bulkUnit?.name || 'pack').toLowerCase()
                              return (
                                <td key={colKey}>
                                  <span className={`attio-stock-badge ${getStockBadgeClass(p.stock, p.loose_kg, pkgQty)}`}>
                                    {formatStockDisplay(p.stock, pkgQty, p.unit, p.loose_kg, p.unit_name)}
                                  </span>
                                  <span style={{ display: 'block', fontSize: '0.70rem', color: '#64748b', marginTop: 3 }}>
                                    {isContainer && pkgQty > 1 ? `${pkgQty} ${p.unit}/${packWord}` : `Per ${p.unit || 'unit'}`}
                                  </span>
                                </td>
                              )
                            }
                            case 'buyer_price': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packWord = (p.unit_name || bulkUnit?.name || 'pack').toLowerCase()
                              return (
                                <td key={colKey} style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                      {formatINR(p.buyer_price)}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {Number(p.buy_rate_per_unit) > 0 ? `₹${Number(p.buy_rate_per_unit).toFixed(2)} / ${p.unit} cost` : '—'}
                                      {isContainer && pkgQty > 1 && Number(p.buyer_pack_price) > 0 ? ` · ${formatINR(p.buyer_pack_price)}/${packWord}` : ''}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'seller_price': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packWord = (p.unit_name || bulkUnit?.name || 'pack').toLowerCase()
                              return (
                                <td key={colKey} style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                      {formatINR(p.seller_price)}
                                    </span>
                                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                      {Number(p.sell_rate_per_unit) > 0 ? `₹${Number(p.sell_rate_per_unit).toFixed(2)} / ${p.unit} retail` : '—'}
                                      {isContainer && pkgQty > 1 && Number(p.seller_pack_price) > 0 ? ` · ${formatINR(p.seller_pack_price)}/${packWord}` : ''}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'profit_unit': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packWord = (p.unit_name || bulkUnit?.name || 'pack').toLowerCase()
                              return (
                                <td key={colKey} style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{
                                      fontWeight: 700,
                                      color: isLoss ? '#dc2626' : '#16a34a',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 3
                                    }}>
                                      {isLoss ? <TrendingDown size={13} /> : <TrendingUp size={13} />}
                                      {isLoss ? '-' : '+'}₹{Math.abs(Number(p.margin_per_unit) || 0).toFixed(2)}
                                    </span>
                                    <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                                      per {p.unit}
                                      {(() => {
                                        if (isContainer && pkgQty > 1 && p.profit_per_pack !== undefined && p.profit_per_pack !== null) {
                                          const numPackProfit = Number(p.profit_per_pack)
                                          if (!Number.isFinite(numPackProfit)) return ''
                                          const sign = numPackProfit >= 0 ? '+' : '-'
                                          return ` · ${sign}₹${Math.abs(numPackProfit).toFixed(0)}/${packWord}`
                                        }
                                        return ''
                                      })()}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'margin_pct': {
                              let bg = '#eff6ff'
                              let text = '#1d4ed8'
                              let border = '#bfdbfe'
                              if (isLoss) {
                                bg = '#fef2f2'
                                text = '#b91c1c'
                                border = '#fecaca'
                              } else if (p.margin_pct >= 20) {
                                bg = '#f0fdf4'
                                text = '#15803d'
                                border = '#bbf7d0'
                              } else if (p.margin_pct < 10) {
                                bg = '#fffbeb'
                                text = '#b45309'
                                border = '#fde68a'
                              }
                              return (
                                <td key={colKey} style={{ textAlign: 'center' }}>
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      fontWeight: 650,
                                      fontSize: '0.76rem',
                                      padding: '3px 8px',
                                      borderRadius: 4,
                                      background: bg,
                                      color: text,
                                      border: `1px solid ${border}`,
                                      minWidth: 54
                                    }}
                                  >
                                    {p.margin_pct > 0 ? `+${p.margin_pct}%` : `${p.margin_pct}%`}
                                  </span>
                                </td>
                              )
                            }
                            case 'present_profit': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packPlural = (p.unit_name || bulkUnit?.pluralName || 'packs').toLowerCase()
                              return (
                                <td key={colKey} style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{
                                      fontWeight: 700,
                                      color: (() => {
                                        if (isLoss) return '#dc2626'
                                        if ((p.present_profit || 0) > 0) return '#16a34a'
                                        return '#64748b'
                                      })(),
                                      fontSize: '0.88rem'
                                    }}>
                                      {formatINR(p.present_profit !== undefined ? p.present_profit : p.total_potential_profit)}
                                    </span>
                                    <span style={{ fontSize: '0.70rem', color: '#64748b', marginTop: 1 }}>
                                      {(() => {
                                        if (isContainer && pkgQty > 1 && p.profit_per_pack !== undefined) {
                                          const looseStr = p.loose_kg > 0 ? ` +${p.loose_kg}${p.unit || bulkUnit?.short || ''}` : ''
                                          const unitsFormatted = (p.present_units || 0).toLocaleString('en-IN')
                                          return `${p.stock || 0} ${packPlural}${looseStr} (${unitsFormatted} ${p.unit})`
                                        }
                                        const finalUnits = p.present_units !== undefined ? p.present_units : (p.total_units_in_stock || 0)
                                        return `${finalUnits.toLocaleString('en-IN')} ${p.unit} in hand`
                                      })()}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'full_profit': {
                              const pkgQty = getPackageQuantity(p, 1)
                              const bulkUnit = getBulkUnitDetails(p.unit, p.unit_name)
                              const isContainer = isContainerUomName(p.unit_name)
                              const packWord = (p.unit_name || bulkUnit?.name || 'pack').toLowerCase()
                              const packPlural = (p.unit_name || bulkUnit?.pluralName || 'packs').toLowerCase()
                              return (
                                <td key={colKey} style={{ textAlign: 'right' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{
                                      fontWeight: 700,
                                      color: isLoss ? '#dc2626' : '#0f172a',
                                      fontSize: '0.88rem'
                                    }}>
                                      {formatINR(p.full_stock_profit)}
                                    </span>
                                    <span style={{ fontSize: '0.70rem', color: '#64748b', marginTop: 1 }}>
                                      {isContainer && pkgQty > 1 && p.profit_per_pack !== undefined
                                        ? `${p.full_lot_stock} ${packPlural} × ₹${p.profit_per_pack}/${packWord}`
                                        : `Lot: ${(p.full_units || 0).toLocaleString('en-IN')} ${p.unit}`}
                                    </span>
                                  </div>
                                </td>
                              )
                            }
                            case 'supplier':
                              return (
                                <td key={colKey}>
                                  <span style={{ fontSize: '0.82rem', color: '#334155', fontWeight: 500 }}>
                                    {p.buyer_name || '—'}
                                  </span>
                                </td>
                              )
                            default:
                              return null
                          }
                        }

                        return (
                          <tr key={`${p.id}-${p.name}`}>
                            {orderedMarginCols.map(col => renderMarginCell(col.key))}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Pagination matching Products / ImportStock */}
              <TablePagination
                page={page}
                setPage={setPage}
                total={ruleFilteredProducts.length}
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
