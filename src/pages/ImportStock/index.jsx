import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Plus, Download, Trash2, Edit2, Loader2, X, Check, Search, Filter, ArrowUpDown, Eye, FileText } from 'lucide-react'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'
import { getBulkUnitDetails, formatStockDisplay } from '../../utils/unitHelpers'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import TablePagination from '../../components/ui/TablePagination'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'

function PricingModal({ product, onClose }) {
  const [history, setHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(true)

  const targetId = product?.product_id || product?.id
  const bulkUnit = getBulkUnitDetails(product?.unit)
  const bagWeight = Number.parseFloat(product?.bag_weight || 1)

  const calcBagPrice = (rawVal) => {
    const p = Number.parseFloat(rawVal || 0)
    if (p <= 0) return 0
    return p
  }

  const basePriceVal = calcBagPrice(product?.price)
  const activeBagPrice = product?.updated_price ? calcBagPrice(product.updated_price) : basePriceVal

  const unitPrice = (bagWeight > 0 ? (activeBagPrice / bagWeight) : activeBagPrice).toFixed(2)
  const updatedDateStr = product?.updated_price_date ? String(product.updated_price_date).split('T')[0] : ''

  useEffect(() => {
    let isMounted = true
    if (!targetId) {
      setLoadingHistory(false)
      return
    }
    api.get(`/products/${targetId}/price-history`)
      .then(res => {
        if (isMounted) setHistory(res.data || [])
      })
      .catch(() => {
        if (isMounted) {
          const defaultItems = []
          if (product?.updated_price) {
            defaultItems.push({
              id: 'h2',
              old_price: product.price,
              new_price: product.updated_price,
              effective_date: updatedDateStr || new Date().toISOString().split('T')[0],
              notes: 'Updated Price'
            })
          }
          if (product?.price) {
            defaultItems.push({
              id: 'h1',
              old_price: null,
              new_price: product.price,
              effective_date: product.created_at ? String(product.created_at).split('T')[0] : new Date().toISOString().split('T')[0],
              notes: 'Initial Base Price'
            })
          }
          setHistory(defaultItems)
        }
      })
      .finally(() => {
        if (isMounted) setLoadingHistory(false)
      })
    return () => { isMounted = false }
  }, [targetId])

  if (!product) return null

  return (
    <div className="ws-modal-backdrop">
      <button
        type="button"
        onClick={onClose}
        aria-label="Close dialog"
        style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', background: 'transparent', border: 'none', cursor: 'default' }}
      />
      <div className="ws-modal-card" style={{ maxWidth: 480, width: '90%', position: 'relative', zIndex: 1 }}>
        <div className="ws-modal-header">
          <div>
            <h3 className="ws-modal-title" style={{ margin: 0 }}>Pricing & Price History</h3>
            <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#64748b' }}>{product.name} {product.hsn_code || product.sku ? `(HSN: ${product.hsn_code || product.sku})` : ''}</p>
          </div>
          <button className="ws-modal-close-x" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ws-modal-body" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Current Pricing Summary Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: Number.parseFloat(product?.buying_price || 0) > 0 ? 'repeat(3, 1fr)' : '1fr 1fr', gap: 10 }}>
            {Number.parseFloat(product?.buying_price || 0) > 0 && (
              <div style={{ background: '#fefce8', border: '1px solid #fef08a', borderRadius: 8, padding: '10px 12px' }}>
                <span style={{ fontSize: '0.72rem', color: '#854d0e', fontWeight: 500 }}>Buying Price (Cost)</span>
                <p style={{ margin: '2px 0 0', fontSize: '1rem', fontWeight: 700, color: '#713f12' }}>
                  ₹{Number.parseFloat(product.buying_price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            )}
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '10px 12px' }}>
              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>Base Selling Price {bagWeight > 1 ? `(${bagWeight} ${bulkUnit?.short || product.unit || 'kgs'})` : ''}</span>
              <p style={{ margin: '2px 0 0', fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>
                ₹{basePriceVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 12px' }}>
              <span style={{ fontSize: '0.72rem', color: '#166534', fontWeight: 500 }}>Active Updated Price {bagWeight > 1 ? `(${bagWeight} ${bulkUnit?.short || product.unit || 'kgs'})` : ''}</span>
              <p style={{ margin: '2px 0 0', fontSize: '1rem', fontWeight: 700, color: '#15803d' }}>
                ₹{activeBagPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          {bulkUnit && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: '10px 14px' }}>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#1e40af', fontWeight: 600 }}>Package Breakdown: {bulkUnit.name} ({bagWeight}{bulkUnit.short})</span>
              </div>
              <span style={{ fontSize: '0.875rem', fontWeight: 700, color: '#2563eb' }}>
                ₹{Number.parseFloat(unitPrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {bulkUnit.short}
              </span>
            </div>
          )}

          {/* Price History Timeline */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
              <h4 style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600, color: '#334155' }}>Price History Log</h4>
              <span style={{ fontSize: '0.72rem', color: '#64748b' }}>{history.length} record{history.length === 1 ? '' : 's'}</span>
            </div>

            {loadingHistory && (
              <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '0.8125rem' }}>Loading price history...</div>
            )}
            {!loadingHistory && history.length === 0 && (
              <div style={{ padding: '20px', textAlign: 'center', color: '#9ca3af', fontSize: '0.8125rem' }}>No historical price records found</div>
            )}
            {!loadingHistory && history.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto', paddingRight: 4 }}>
                {history.map((item, idx) => {
                  const newRaw = Number.parseFloat(item.new_price || 0)
                  const oldRaw = item.old_price !== null && item.old_price !== undefined ? Number.parseFloat(item.old_price) : null

                  const newBagP = calcBagPrice(newRaw)
                  const oldBagP = oldRaw !== null ? calcBagPrice(oldRaw) : null

                  const diff = oldBagP !== null ? (newBagP - oldBagP) : 0
                  const isUp = diff > 0
                  const itemUnitPrice = bulkUnit ? (newBagP / bagWeight).toFixed(2) : null

                  return (
                    <div key={item.id || idx} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                          <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.875rem' }}>₹{newBagP.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                          {bagWeight > 1 && (
                            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                              ({bagWeight} {bulkUnit?.short || product.unit || 'kgs'} price)
                            </span>
                          )}
                          {diff !== 0 && (
                            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: isUp ? '#16a34a' : '#dc2626', background: isUp ? '#dcfce7' : '#fee2e2', padding: '1px 6px', borderRadius: 4 }}>
                              {isUp ? `+₹${diff.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `-₹${Math.abs(diff).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          {item.notes || 'Price change'} • <span style={{ color: '#475467' }}>{item.effective_date ? String(item.effective_date).split('T')[0] : 'N/A'}</span>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {itemUnitPrice && (
                          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#2563eb' }}>
                            ₹{Number.parseFloat(itemUnitPrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {bulkUnit.short}
                          </div>
                        )}
                        {oldBagP !== null && (
                          <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                            Prev: ₹{oldBagP.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div className="ws-modal-footer">
          <button className="ws-modal-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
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
  const location = useLocation()

  const { canRead, canCreate, canEdit, canDelete } = usePermissions('import_stock')

  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState([])
  const [selectedPricing, setSelectedPricing] = useState(null)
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
  const [sort, setSort] = useState('') // '' (default), 'name_asc', 'name_desc'
  const [filterStatus, setFilterStatus] = useState('all') // default all
  const [showFilterBar, setShowFilterBar] = useState(false)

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
    dispatch(setActiveNav('Import Stock'))
    fetchProducts(page)
  }, [dispatch, page, search, sort, filterStatus, location.key, canRead])

  const fetchProducts = async (currentPage = page) => {
    setLoading(true)
    try {
      const res = await api.get(`/import-stock?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(search)}&sort=${sort}&status=${filterStatus}`)
      setProducts(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      console.error('[ImportStock] Failed to load:', err?.response?.status, err?.response?.data)
      dispatch(addToast({ message: 'Failed to load import stock', type: 'error' }))
    } finally {
      setLoading(false)
    }
  }

  const handleExportCSV = async () => {
    try {
      let exportItems = products
      try {
        const res = await api.get(`/import-stock?page=1&limit=5000&search=${encodeURIComponent(search)}&sort=${sort}&status=${filterStatus}`)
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
        'Per Bag Price (INR)',
        'Updated Price (INR)',
        'Stock Display',
        'Bags / Stock',
        'Loose Qty',
        'Bag Weight',
        'Unit',
        'Status',
        'Supplier Name'
      ]

      const rows = exportItems.map(p => {
        const bulkUnit = getBulkUnitDetails(p.unit)
        const uomShort = (bulkUnit?.short || p.unit || 'kg').toLowerCase().replace(/s$/, '')
        const pc = Number.parseFloat(p.price_covers || 0)
        const bw = Number.parseFloat(p.bag_weight || 1)
        const rawBP = Number.parseFloat(p.buying_price || 0)
        let bpSubtext = `Per ${uomShort} price`
        if (pc > 0) {
          bpSubtext = `${pc} ${uomShort} price`
        } else if (bw > 1) {
          bpSubtext = `${bw} ${uomShort} price`
        }

        const rawP = Number.parseFloat(p.price || 0)
        let priceVal = rawP
        if (pc > 0 && bw > 0 && pc !== bw) {
          priceVal = (rawP / bw) * pc
        }
        let spSubtext = `Per ${uomShort} price`
        if (pc > 0) {
          spSubtext = `${pc} ${uomShort} price`
        } else if (bw > 1) {
          spSubtext = `${bw} ${uomShort} price`
        }

        const rawUP = Number.parseFloat(p.updated_price || 0)
        const stockText = formatStockDisplay(p.stock, p.bag_weight, p.unit, p.loose_kg)

        return [
          `"${(p.name || '').replaceAll('"', '""')}"`,
          `"${p.hsn_code || p.sku || ''}"`,
          `"${(p.category || 'Unassigned').replaceAll('"', '""')}"`,
          rawBP.toFixed(2),
          `"${bpSubtext}"`,
          priceVal.toFixed(2),
          `"${spSubtext}"`,
          rawP.toFixed(2),
          rawUP > 0 ? rawUP.toFixed(2) : '—',
          `"${stockText}"`,
          p.stock || 0,
          p.loose_kg || 0,
          p.bag_weight || 1,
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

                {/* Search box */}
                <div className="attio-search-box">
                  <Search size={14} className="attio-search-icon" />
                  <input
                    type="text"
                    className="attio-input-search"
                    placeholder="Search stock..."
                    value={search}
                    onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  />
                </div>

                {/* Sort button */}
                <button 
                  className="attio-btn"
                  onClick={() => {
                    setSort(prev => prev === 'name_asc' ? 'name_desc' : prev === 'name_desc' ? '' : 'name_asc');
                    setPage(1);
                  }}
                  style={{
                    background: sort ? '#f1f5f9' : '#ffffff',
                    borderColor: sort ? '#0f172a' : '#cbd5e1',
                    fontWeight: sort ? 600 : 500
                  }}
                >
                  <ArrowUpDown size={13} /> 
                  Sort {sort === 'name_asc' ? 'A-Z' : sort === 'name_desc' ? 'Z-A' : ''}
                </button>

                {/* Filter button */}
                <button 
                  className="attio-btn"
                  onClick={() => setShowFilterBar(prev => !prev)}
                  style={{
                    background: showFilterBar || filterStatus !== 'all' ? '#f1f5f9' : '#ffffff',
                    borderColor: showFilterBar || filterStatus !== 'all' ? '#0f172a' : '#cbd5e1',
                    fontWeight: showFilterBar || filterStatus !== 'all' ? 600 : 500
                  }}
                >
                  <Filter size={13} /> Filter
                </button>

                <button 
                  type="button" 
                  className="attio-btn"
                  onClick={handleExportCSV}
                  title="Export stock records to CSV"
                >
                  <Download size={13} style={{ marginRight: '4px' }} /> Export CSV
                </button>

                {canCreate && (
                  <button className="attio-btn attio-btn-primary" onClick={() => navigate('/import-stock/add')}>
                    <Plus size={13} style={{ marginRight: '4px' }} /> Add Stock
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Filter Box */}
            {showFilterBar && (
              <div className="attio-filter-box">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8125rem', color: '#475467' }}>
                  <span>Status:</span>
                  <select
                    className="attio-select"
                    value={filterStatus}
                    onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
                  >
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="active">Active</option>
                    <option value="added">Added</option>
                  </select>
                </div>

                {filterStatus !== 'all' && (
                  <button 
                    onClick={() => { setFilterStatus('all'); setPage(1); }}
                    style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#2563eb', fontSize: '0.8125rem', cursor: 'pointer', fontWeight: 500 }}
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            )}

            {/* Table Card Shell */}
            <div className="attio-table-card">
              <div className="attio-table-wrap">
              {loading && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
                  <Loader2 size={24} className="ws-chat-loader-spin" />
                </div>
              )}
              {!loading && products.length === 0 && (
                <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                  No pending stock found. Click "Add stock" to stage one.
                </div>
              )}
              {!loading && products.length > 0 && (
                <table className="attio-table">
                  <thead>
                    <tr>
                      <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                        <input 
                          type="checkbox" 
                          className="attio-chk" 
                          checked={products.filter(p => p.status === 'active').length > 0 && products.filter(p => p.status === 'active').every(p => selectedIds.includes(p.id))}
                          onChange={() => {
                            const selectables = products.filter(p => p.status === 'active')
                            const allSelected = selectables.length > 0 && selectables.every(p => selectedIds.includes(p.id))
                            if (allSelected) {
                              setSelectedIds([])
                            } else {
                              setSelectedIds(selectables.map(p => p.id))
                            }
                          }}
                        />
                      </th>
                      <th>PRODUCT NAME</th>
                      <th>HSN CODE</th>
                      <th>CATEGORY</th>
                      <th>BUYING PRICE</th>
                      <th>SELLING PRICE</th>
                      <th>PER BAG PRICE</th>
                      <th>UPDATED PRICE</th>
                      <th>STOCK</th>
                      <th>STATUS</th>
                      <th>CREATED BY</th>
                      <th style={{ textAlign: 'right' }}>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map(row => {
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

                      return (
                        <tr key={row.id}>
                          <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                            {checkboxElement}
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <div className="attio-avatar" style={{ background: getAvatarColor(row.name) }}>
                                {getSingleLetter(row.name)}
                              </div>
                              <button
                                type="button"
                                className="ws-table-primary-text"
                                onClick={() => navigate(`/import-stock/edit/${row.id}`)}
                                style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontWeight: 535, fontSize: '0.89rem', color: '#1e293b', cursor: 'pointer' }}
                              >
                                {row.name}
                              </button>
                            </div>
                          </td>
                          <td style={{ color: '#1e293b', fontWeight: 600, fontSize: '0.85rem' }}>
                            {row.hsn_code || row.sku || '—'}
                          </td>
                          <td>
                            {(() => {
                              const catStyle = getCategoryTagStyle(row.category)
                              return (
                                <span className="attio-category-tag" style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 6, padding: '3px 10px', fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
                                  {row.category || 'Unassigned'}
                                </span>
                              )
                            })()}
                          </td>
                          {/* ── Buying Price ── */}
                          <td className="ws-td-price">
                            {(() => {
                              const rawBP = Number.parseFloat(row.buying_price || 0)
                              if (rawBP <= 0) return <span style={{ color: '#9ca3af' }}>—</span>

                              const bulkUnit = getBulkUnitDetails(row.unit)
                              const uomShort = (bulkUnit?.short || row.unit || 'kg').toLowerCase().replace(/s$/, '')

                              const subtext = getPriceSubtext(row.price_covers, row.bag_weight, uomShort)

                              return (
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                    ₹{rawBP.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                    {subtext}
                                  </span>
                                </div>
                              )
                            })()}
                          </td>
                          {/* ── Selling Price ── */}
                          <td className="ws-td-price">
                            {(() => {
                              const bulkUnit = getBulkUnitDetails(row.unit)
                              const uomShort = (bulkUnit?.short || row.unit || 'kg').toLowerCase().replace(/s$/, '')
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = Number.parseFloat(row.bag_weight || 1)
                              const rawP = Number.parseFloat(row.price || 0)

                              let priceVal = rawP
                              if (pc > 0 && bw > 0 && pc !== bw) {
                                priceVal = (rawP / bw) * pc
                              }

                              const subtext = getPriceSubtext(row.price_covers, row.bag_weight, uomShort)

                              return (
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <span style={{ fontWeight: 600, color: '#1e293b' }}>
                                    ₹{priceVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                    {subtext}
                                  </span>
                                </div>
                              )
                            })()}
                          </td>
                          {/* ── Per Bag Price ── */}
                          <td className="ws-td-price">
                            {(() => {
                              const bulkUnit = getBulkUnitDetails(row.unit)
                              const uomShort = (bulkUnit?.short || row.unit || 'kg').toLowerCase().replace(/s$/, '')
                              const bw = Number.parseFloat(row.bag_weight || 1)
                              const rawP = Number.parseFloat(row.price || 0)

                              if (rawP <= 0) return <span style={{ color: '#9ca3af' }}>—</span>

                              const subtext = bw > 1 ? `Per ${bw} ${uomShort} bag` : `Per bag`

                              return (
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <span style={{ fontWeight: 600, color: '#0f766e' }}>
                                    ₹{rawP.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                    {subtext}
                                  </span>
                                </div>
                              )
                            })()}
                          </td>
                          <td className="ws-td-price">
                            {(() => {
                              if (!row.updated_price) return <span style={{ color: '#9ca3af' }}>—</span>
                              const bulkUnit = getBulkUnitDetails(row.unit)
                              const uomShort = (bulkUnit?.short || row.unit || 'kg').toLowerCase().replace(/s$/, '')
                              const pc = Number.parseFloat(row.price_covers || 0)
                              const bw = Number.parseFloat(row.bag_weight || 1)
                              const rawUP = Number.parseFloat(row.updated_price || 0)

                              let updatedPriceVal = rawUP
                              if (pc > 0 && bw > 0 && pc !== bw) {
                                updatedPriceVal = (rawUP / bw) * pc
                              }

                              const subtext = getPriceSubtext(row.price_covers, row.bag_weight, uomShort)

                              return (
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <span style={{ fontWeight: 600, color: '#2563eb' }}>
                                    ₹{updatedPriceVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
                                    {subtext}
                                  </span>
                                </div>
                              )
                            })()}
                          </td>
                          <td>
                            {(() => {
                              const s = Number.parseFloat(row.stock || 0)
                              const l = Number.parseFloat(row.loose_kg || 0)
                              const bw = Number.parseFloat(row.bag_weight || 1)
                              const totalBase = (bw > 1 ? s * bw : s) + l
                              const labelText = formatStockDisplay(row.stock, row.bag_weight, row.unit, row.loose_kg)

                              const isOut = totalBase <= 0
                              const isLow = totalBase > 0 && totalBase <= 10
                              const badgeStyle = getStockBadgeStyle(isOut, isLow)

                              return (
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
                              )
                            })()}
                          </td>
                          <td>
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
                              active
                            </span>
                          </td>
                          <td>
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
                              <button
                                onClick={() => navigate(`/import-stock/${row.id}/note`)}
                                style={{
                                  background: '#f0fdf4',
                                  border: '1px solid #bbf7d0',
                                  color: '#166534',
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
                                title="View generated note"
                              >
                                <FileText size={12} /> Note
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
                                <button
                                  className="ws-chat-history-delete-btn"
                                  style={{ color: '#4b5563', padding: 6 }}
                                  onClick={() => navigate(`/import-stock/edit/${row.id}`)}
                                  title="Edit Product"
                                >
                                  <Edit2 size={13} />
                                </button>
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

      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Stock Item"
        message={`Are you sure you want to delete "${confirmDelete.name}" from staged stock?`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, name: '' })}
      />
    </div>
  )
}
