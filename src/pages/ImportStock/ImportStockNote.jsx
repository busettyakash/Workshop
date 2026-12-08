import React, { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Loader2, Trash2, Check, CheckCircle2, AlertTriangle } from 'lucide-react'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'
import PageLoader from '../../components/ui/PageLoader'
import api from '../../api/client'
import { getBulkUnitDetails } from '../../utils/unitHelpers'
import '../Dashboard/Dashboard.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'

export default function ImportStockNote() {
  const { id } = useParams()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const { canRead, canEdit, canDelete } = usePermissions('import_stock')

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [stockItem, setStockItem] = useState(null)
  const [paidAmt, setPaidAmt] = useState('')
  const [payMode, setPayMode] = useState('')
  const [payments, setPayments] = useState([])
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null })
  const [confirmOverpayModal, setConfirmOverpayModal] = useState(false)

  const formatNumberWithCommas = (val) => {
    if (val === null || val === undefined || val === '') return ''
    const parts = val.toString().split('.')
    let integerPart = parts[0].replace(/\D/g, '')
    const decimalPart = parts.length > 1 ? '.' + parts[1].replace(/\D/g, '').slice(0, 2) : ''
    
    if (integerPart) {
      const num = Number.parseInt(integerPart, 10)
      if (!Number.isNaN(num)) {
        integerPart = num.toLocaleString('en-IN')
      }
    }
    return integerPart + decimalPart
  }



  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return
    }
    dispatch(setActiveNav('Import Stock'))
    void fetchItem()
  }, [id, dispatch, canRead])

  const fetchItem = async () => {
    setLoading(true)
    try {
      const res = await api.get(`/import-stock/${id}`)
      const item = res.data?.data
      if (item) {
        setStockItem(item)
        setPayments(item.payments || [])
        setPaidAmt('')
        setPayMode('')
      } else {
        dispatch(addToast({ message: 'Staged stock product not found', type: 'error' }))
        navigate('/import-stock')
      }
    } catch (err) {
      const errMsg = err.response?.data?.error || err.message || 'Unknown error'
      dispatch(addToast({ message: `Failed to load stock details: ${errMsg}`, type: 'error' }))
      navigate('/import-stock')
    } finally {
      setLoading(false)
    }
  }

  const bulkUnit = stockItem ? getBulkUnitDetails(stockItem.unit) : null
  const unitShort = bulkUnit?.short || 'unit'
  const unitPlural = bulkUnit?.pluralName || 'Bags / Units'
  const bw = Number.parseFloat(stockItem?.bag_weight || 1)
  
  let buyRatePerUnit = '0.00'
  const numericBuyingPrice = Number.parseFloat(stockItem?.buying_price || 0)
  if (stockItem && numericBuyingPrice > 0) {
    const pc = Number.parseFloat(stockItem.price_covers || 0)
    if (pc > 0) {
      buyRatePerUnit = (numericBuyingPrice / pc).toFixed(2)
    } else if (bw > 0) {
      buyRatePerUnit = (numericBuyingPrice / bw).toFixed(2)
    }
  }

  const calcTotalSupplierCost = (item) => {
    if (!item) return 0
    const bags = Number.parseFloat(item.stock || 0)
    const bp = Number.parseFloat(item.buying_price || 0)
    const pc = Number.parseFloat(item.price_covers || 0)
    if (pc > 0) {
      return bags * bw * (bp / pc)
    } else {
      return bags * bp
    }
  }

  const calcAddStockCost = (item) => {
    if (!item) return 0
    const bags = Number.parseFloat(item.add_stock_qty || 0)
    const bp = Number.parseFloat(item.buying_price || 0)
    const pc = Number.parseFloat(item.price_covers || 0)
    if (pc > 0) {
      return bags * bw * (bp / pc)
    } else {
      return bags * bp
    }
  }

  const calculatedSupplierCost = calcTotalSupplierCost(stockItem)
  const totalPaid = payments.reduce((sum, p) => sum + Number.parseFloat(p.amount || 0), 0)
  const remainingBalance = calculatedSupplierCost - totalPaid

  const totalWeight = stockItem ? (Number.parseFloat(stockItem.stock || 0) * bw) : 0

  const addQty = stockItem ? Number.parseFloat(stockItem.add_stock_qty || 0) : 0
  const finalStock = stockItem ? Number.parseFloat(stockItem.stock || 0) : 0
  const prevStock = finalStock - addQty
  const addStockCost = calcAddStockCost(stockItem)
  const prevStockCost = calcTotalSupplierCost({
    ...stockItem,
    stock: prevStock
  })
  const totalStockCost = prevStockCost + addStockCost

  const numericPaidAmt = Number.parseFloat(paidAmt) || 0
  const isOverTotalCost = calculatedSupplierCost > 0 && numericPaidAmt > calculatedSupplierCost
  const isOverDueBalance = remainingBalance > 0 && numericPaidAmt > remainingBalance

  const handleSavePayment = async (forceProceed = false) => {
    if (!paidAmt || Number.isNaN(numericPaidAmt) || numericPaidAmt <= 0) {
      dispatch(addToast({ message: 'Please enter a valid amount', type: 'error' }))
      return
    }
    if (!payMode) {
      dispatch(addToast({ message: 'Please select a payment mode', type: 'error' }))
      return
    }

    if (!forceProceed && (isOverTotalCost || isOverDueBalance)) {
      setConfirmOverpayModal(true)
      return
    }

    setSaving(true)
    try {
      const res = await api.post(`/import-stock/${id}/payments`, {
        amount: numericPaidAmt,
        payment_mode: payMode
      })
      dispatch(addToast({ message: 'Payment recorded successfully!', type: 'success' }))
      setPayments(prev => [res.data, ...prev])
      setPaidAmt('')
      setPayMode('')
      setConfirmOverpayModal(false)
    } catch (err) {
      const errMsg = err.response?.data?.error || err.message || 'Unknown error'
      dispatch(addToast({ message: `Failed to record payment: ${errMsg}`, type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const handleDeletePaymentClick = (paymentId) => {
    setConfirmDelete({ isOpen: true, id: paymentId })
  }

  const handleConfirmDeletePayment = async () => {
    const paymentId = confirmDelete.id
    if (!paymentId) return
    try {
      await api.delete(`/import-stock/${id}/payments/${paymentId}`)
      dispatch(addToast({ message: 'Payment log deleted successfully!', type: 'success' }))
      setPayments(prev => prev.filter(p => p.id !== paymentId))
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete payment log', type: 'error' }))
    } finally {
      setConfirmDelete({ isOpen: false, id: null })
    }
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          {loading ? (
            <PageLoader label="Loading supplier details..." rows={4} />
          ) : (
            <div>
              <WorkflowJourneyHeader
                compact
                eyebrow="IMPORT STOCK · VIEW & PAYMENTS"
                title={stockItem?.name || 'Import Stock Details'}
                status={stockItem?.status ? (stockItem.status.charAt(0).toUpperCase() + stockItem.status.slice(1)) : 'Pending'}
                chips={[
                  { badge: (stockItem?.buyer_name || 'S').charAt(0).toUpperCase(), label: stockItem?.buyer_name || 'Supplier / Buyer' },
                  { label: stockItem?.sku || 'SKU N/A' },
                  { label: `${stockItem?.stock || 0} ${unitPlural}` },
                  { label: `Balance ₹${remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` }
                ]}
                journeyLabel={`Stock import journey · Cost ₹${calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                rightDateLabel={`${payments.length} payment${payments.length === 1 ? '' : 's'} logged`}
                milestones={[
                  { id: 'supplier', label: 'Supplier & Buyer', done: Boolean(stockItem?.buyer_name), current: !stockItem?.buyer_name },
                  { id: 'stocked', label: 'Batch Stocked', done: true, current: false },
                  { id: 'payments', label: 'Supplier Paid', done: remainingBalance <= 0, current: remainingBalance > 0, stateLabel: remainingBalance > 0 ? `₹${remainingBalance.toLocaleString('en-IN')} due` : 'Paid' },
                  { id: 'synced', label: 'Synced to Inventory', done: stockItem?.status === 'active' || stockItem?.status === 'added', current: stockItem?.status !== 'active' && stockItem?.status !== 'added' && remainingBalance <= 0 }
                ]}
                primaryAction={{
                  label: 'Edit Product',
                  onClick: () => navigate(`/import-stock/edit/${id}`)
                }}
                onBack={() => navigate('/import-stock')}
                backLabel="Back to Import Stock"
              />

              {/* Note Body */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {/* Grid Layout for Supplier & Product */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                      {/* Supplier/Buyer details */}
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: 8, borderBottom: '1px solid #e2e8f0', paddingBottom: 6 }}>
                          Supplier / Buyer Details
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                          <div><strong>Name:</strong> {stockItem?.buyer_name || '—'}</div>
                          <div><strong>Phone:</strong> {stockItem?.buyer_phone || '—'}</div>
                          <div><strong>Location:</strong> {[stockItem?.buyer_city, stockItem?.buyer_state].filter(Boolean).join(', ') || '—'}</div>
                        </div>
                      </div>

                      {/* Product specifications */}
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12 }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: 8, borderBottom: '1px solid #e2e8f0', paddingBottom: 6 }}>
                          Product Specifications
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                          <div><strong>Product Name:</strong> {stockItem?.name}</div>
                          <div><strong>SKU / Barcode:</strong> {stockItem?.sku || 'N/A'}</div>
                          <div><strong>Category:</strong> {stockItem?.category || 'General'}</div>
                          <div><strong>Pack Weight:</strong> {stockItem?.bag_weight} {unitShort} per pack</div>
                        </div>
                      </div>
                    </div>

                    {/* Pricing & Unit Rate Analysis */}
                    <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#166534', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 4 }}>
                        Pricing & Unit Rate Analysis
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                        {/* Buyer Price */}
                        <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: '10px 12px', borderRadius: 6 }}>
                          <div style={{ fontSize: '0.7rem', color: '#15803d', fontWeight: 500 }}>Buyer Price (Supplier)</div>
                          <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#166534', marginTop: 4 }}>
                            ₹{stockItem?.buying_price ? Number.parseFloat(stockItem.buying_price).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '—'}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#15803d', marginTop: 2 }}>₹{buyRatePerUnit} / {unitShort} cost</div>
                        </div>

                        {/* Supplier Total Cost */}
                        <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: '10px 12px', borderRadius: 6, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                          <div>
                            <div style={{ fontSize: '0.7rem', color: '#15803d', fontWeight: 500 }}>Total Supplier Cost</div>
                            <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#166534', marginTop: 4 }}>
                              ₹{calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </div>
                          </div>
                          <div style={{ fontSize: '0.66rem', color: '#15803d', marginTop: 2, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                            {stockItem?.price_covers > 0
                              ? `${stockItem?.stock} Bags * ${stockItem?.bag_weight} ${unitShort} * (${Number.parseFloat(stockItem?.buying_price || 0).toLocaleString('en-IN')} / ${Number.parseFloat(stockItem?.price_covers || 1).toLocaleString('en-IN')})`
                              : `${stockItem?.stock} Bags * ${Number.parseFloat(stockItem?.buying_price || 0).toLocaleString('en-IN')}`}
                          </div>
                        </div>

                        {/* Remaining Balance */}
                        <div style={{ background: '#fff', border: '1px solid #dcfce7', padding: '10px 12px', borderRadius: 6, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                          <div>
                            <div style={{ fontSize: '0.7rem', color: '#15803d', fontWeight: 500 }}>Remaining Balance</div>
                            <div style={{ fontSize: '0.98rem', fontWeight: 700, color: remainingBalance > 0 ? '#b91c1c' : '#166534', marginTop: 4 }}>
                              ₹{remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </div>
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#15803d', marginTop: 2 }}>
                            Total Paid: ₹{totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Total Inventory Stock */}
                    <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      {/* Left: Stock Overview & Pack Details */}
                      <div>
                        <div style={{ fontSize: '0.74rem', color: '#1e40af', fontWeight: 600 }}>Purchased Batch Stock Overview</div>
                        <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e3a8a', marginTop: 3 }}>
                          {(Number.parseFloat(stockItem?.stock || 0) + addQty)} {unitPlural}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#2563eb', display: 'flex', gap: 12, marginTop: 4 }}>
                          <div>Pack Size: <strong>{stockItem?.bag_weight} {unitShort} / pack</strong></div>
                          <div>Total Weight: <strong>{totalWeight.toLocaleString('en-IN')} {unitShort}</strong></div>
                        </div>
                      </div>

                      {/* Right: Transition Details */}
                      {addQty !== 0 ? (
                        <div style={{ textAlign: 'right', fontSize: '0.74rem', color: '#1e40af', display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div>Initial Batch Qty: <strong>{stockItem?.stock || 0} {unitPlural}</strong> <span style={{ color: '#475569' }}>(Cost: ₹{prevStockCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span></div>
                          <div>Added Stock: <strong>+{addQty} {unitPlural}</strong> <span style={{ color: '#475569' }}>(Cost: ₹{Math.abs(addStockCost).toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span></div>
                          <div>Total Batch Purchased: <strong>{(Number.parseFloat(stockItem?.stock || 0) + addQty)} {unitPlural}</strong> <span style={{ color: '#475569' }}>(Cost: ₹{totalStockCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span></div>
                        </div>
                      ) : (
                        <div style={{ textAlign: 'right', fontSize: '0.74rem', color: '#1e40af' }}>
                          Total Batch Cost: <strong>₹{totalStockCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                        </div>
                      )}
                    </div>

                    {/* Record Supplier Payment */}
                    <div style={{
                      background: '#ffffff',
                      borderTop: '1px solid #e2e8f0',
                      padding: '14px 0 0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 14
                    }}>
                      {/* Header with Title & Status Badge */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <div>
                          <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#0f172a', lineHeight: 1.2 }}>
                            Record Supplier Payment
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 2 }}>
                            Log payments made against this supplier batch
                          </div>
                        </div>

                        {/* Balance Due Status Pill */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {remainingBalance > 0 ? (
                            <div style={{
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              padding: '3px 9px', borderRadius: 20,
                              background: '#fff7ed', border: '1px solid #fed7aa',
                              color: '#c2410c', fontSize: '0.74rem', fontWeight: 600
                            }}>
                              <span>Due: ₹{remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                            </div>
                          ) : (
                            <div style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                              padding: '3px 9px', borderRadius: 20,
                              background: '#f0fdf4', border: '1px solid #bbf7d0',
                              color: '#15803d', fontSize: '0.74rem', fontWeight: 600
                            }}>
                              <CheckCircle2 size={13} />
                              <span>Paid in Full</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Input Grid Form */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 12, alignItems: 'flex-end' }}>
                        {/* Amount Field */}
                        <div>
                          <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                            Amount Paid (₹) *
                          </label>
                          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                            <span style={{ position: 'absolute', left: 10, fontSize: '0.82rem', fontWeight: 600, color: '#64748b', pointerEvents: 'none' }}>₹</span>
                            <input
                              type="text"
                              value={formatNumberWithCommas(paidAmt)}
                              onChange={e => {
                                const cleanValue = e.target.value.replace(/[^0-9.]/g, '')
                                const parts = cleanValue.split('.')
                                const finalValue = parts[0] + (parts.length > 1 ? '.' + parts[1] : '')
                                setPaidAmt(finalValue)
                              }}
                              placeholder="0.00"
                              style={{
                                width: '100%', boxSizing: 'border-box',
                                height: 36, padding: '0 10px 0 24px',
                                border: (isOverTotalCost || isOverDueBalance) ? '1.5px solid #f59e0b' : '1.5px solid #cbd5e1',
                                borderRadius: 7,
                                fontSize: '0.84rem', fontWeight: 600, color: '#0f172a',
                                outline: 'none',
                                background: (isOverTotalCost || isOverDueBalance) ? '#fffdf7' : '#ffffff',
                                transition: 'border-color 0.15s, box-shadow 0.15s'
                              }}
                              onFocus={e => {
                                const isWarn = isOverTotalCost || isOverDueBalance
                                e.target.style.borderColor = isWarn ? '#d97706' : '#2563eb'
                                e.target.style.boxShadow = isWarn ? '0 0 0 3px rgba(217, 119, 6, 0.15)' : '0 0 0 3px rgba(37,99,235,0.12)'
                              }}
                              onBlur={e => {
                                const isWarn = isOverTotalCost || isOverDueBalance
                                e.target.style.borderColor = isWarn ? '#f59e0b' : '#cbd5e1'
                                e.target.style.boxShadow = 'none'
                              }}
                            />
                          </div>
                        </div>

                        {/* Payment Mode Field */}
                        <div>
                          <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                            Payment Mode *
                          </label>
                          <select
                            value={payMode}
                            onChange={e => setPayMode(e.target.value)}
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              height: 36, padding: '0 10px',
                              border: '1.5px solid #cbd5e1', borderRadius: 7,
                              fontSize: '0.82rem', fontWeight: 500, color: payMode ? '#0f172a' : '#64748b',
                              background: '#ffffff', outline: 'none',
                              cursor: 'pointer',
                              transition: 'border-color 0.15s, box-shadow 0.15s'
                            }}
                            onFocus={e => {
                              e.target.style.borderColor = '#2563eb'
                              e.target.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.12)'
                            }}
                            onBlur={e => {
                              e.target.style.borderColor = '#cbd5e1'
                              e.target.style.boxShadow = 'none'
                            }}
                          >
                            <option value="">-- Select Payment Mode --</option>
                            <option value="Cash">Cash</option>
                            <option value="PhonePe">PhonePe / UPI</option>
                            <option value="GPay">Google Pay (GPay)</option>
                            <option value="Bank Transfer">Bank Transfer / NEFT / RTGS</option>
                            <option value="Cheque">Cheque</option>
                          </select>
                        </div>

                        {/* Submit Button */}
                        {canEdit && (
                          <div>
                            <button
                              type="button"
                              onClick={() => handleSavePayment(false)}
                              disabled={saving}
                              style={{
                                height: 36,
                                padding: '0 16px',
                                borderRadius: 7,
                                background: '#2563eb',
                                color: '#ffffff',
                                border: 'none',
                                fontSize: '0.80rem',
                                fontWeight: 600,
                                cursor: saving ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                boxShadow: '0 2px 4px rgba(37, 99, 235, 0.2)',
                                whiteSpace: 'nowrap',
                                transition: 'background 0.15s, transform 0.1s'
                              }}
                              onMouseEnter={e => { if (!saving) e.currentTarget.style.background = '#1d4ed8' }}
                              onMouseLeave={e => { if (!saving) e.currentTarget.style.background = '#2563eb' }}
                            >
                              {saving ? <Loader2 size={14} className="ws-chat-loader-spin" /> : <Check size={14} />}
                              <span>Save Payment</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Real-time Overpayment Warning Notice */}
                      {(isOverTotalCost || isOverDueBalance) && (
                        <div style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          padding: '10px 14px',
                          background: '#fffbeb',
                          border: '1.5px solid #fcd34d',
                          borderRadius: 8,
                          color: '#92400e',
                          fontSize: '0.78rem',
                          lineHeight: 1.45,
                          boxShadow: '0 1px 2px rgba(245, 158, 11, 0.06)'
                        }}>
                          <AlertTriangle size={18} style={{ color: '#d97706', flexShrink: 0, marginTop: 1 }} />
                          <div>
                            <div style={{ fontWeight: 700, color: '#b45309', marginBottom: 2 }}>
                              {isOverTotalCost ? 'Warning: Payment Exceeds Total Supplier Cost' : 'Warning: Payment Exceeds Remaining Balance'}
                            </div>
                            <div>
                              Entered amount <strong>₹{numericPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> is greater than the{' '}
                              {isOverTotalCost ? (
                                <>
                                  Total Supplier Cost of <strong>₹{calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> (Remaining Due: <strong>₹{remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>) by <strong style={{ color: '#b91c1c' }}>₹{(numericPaidAmt - calculatedSupplierCost).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                                </>
                              ) : (
                                <>
                                  Remaining Due of <strong>₹{remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> by <strong style={{ color: '#b91c1c' }}>₹{(numericPaidAmt - remainingBalance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                                </>
                              )}.
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Custom User notes if edited */}
                    {stockItem?.note && (
                      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14, marginTop: 4 }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: 6 }}>
                          Custom Notes / Description
                        </div>
                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, fontSize: '0.82rem', color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                          {stockItem.note}
                        </div>
                      </div>
                    )}

                    {/* Payment History timeline log */}
                    {payments.length > 0 && (
                      <div style={{
                        borderTop: '1px solid #e2e8f0',
                        paddingTop: 16,
                        marginTop: 16
                      }}>
                        {/* Section Header */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>
                              Payment History & Records
                            </div>
                            <span style={{
                              fontSize: '0.70rem',
                              fontWeight: 600,
                              background: '#f1f5f9',
                              color: '#475569',
                              padding: '2px 8px',
                              borderRadius: 12
                            }}>
                              {payments.length} {payments.length === 1 ? 'transaction' : 'transactions'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#15803d' }}>
                            Total Settled: ₹{totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        </div>

                        {/* Transactions Table */}
                        <div style={{
                          overflow: 'hidden',
                          background: '#ffffff'
                        }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.80rem' }}>
                            <thead>
                              <tr style={{ background: '#ffffff', borderBottom: '1px solid #f1f5f9', color: '#64748b', fontSize: '0.72rem', letterSpacing: '0.02em' }}>
                                <th style={{ padding: '8px 14px', fontWeight: 500 }}>Date</th>
                                <th style={{ padding: '8px 14px', fontWeight: 500 }}>Payment Mode</th>
                                <th style={{ padding: '8px 14px', fontWeight: 500, textAlign: 'right' }}>Amount Paid</th>
                                {canDelete && <th style={{ padding: '8px 14px', fontWeight: 500, textAlign: 'center', width: 44 }}>Action</th>}
                              </tr>
                            </thead>
                            <tbody>
                              {payments.map((p, pIdx) => {
                                const modeStyle = (() => {
                                  const m = String(p.payment_mode || '').toLowerCase()
                                  if (m.includes('cash')) return { bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' }
                                  if (m.includes('phonepe') || m.includes('gpay') || m.includes('upi')) return { bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' }
                                  if (m.includes('bank') || m.includes('transfer') || m.includes('neft') || m.includes('rtgs')) return { bg: '#f0fdfa', text: '#0d9488', border: '#99f6e4' }
                                  return { bg: '#f1f5f9', text: '#475569', border: '#e2e8f0' }
                                })()

                                return (
                                  <tr
                                    key={p.id}
                                    style={{
                                      borderBottom: pIdx < payments.length - 1 ? '1px solid #f1f5f9' : 'none',
                                      transition: 'background 0.1s'
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                                    onMouseLeave={e => e.currentTarget.style.background = '#ffffff'}
                                  >
                                    <td style={{ padding: '10px 14px', color: '#334155', fontWeight: 500 }}>
                                      {new Date(p.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}
                                    </td>
                                    <td style={{ padding: '10px 14px' }}>
                                      <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '2px 8px',
                                        borderRadius: 6,
                                        fontSize: '0.74rem',
                                        fontWeight: 600,
                                        background: modeStyle.bg,
                                        color: modeStyle.text,
                                        border: `1px solid ${modeStyle.border}`
                                      }}>
                                        {p.payment_mode || 'Cash'}
                                      </span>
                                    </td>
                                    <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: '#166534', fontSize: '0.86rem' }}>
                                      ₹{Number.parseFloat(p.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </td>
                                    {canDelete && (
                                      <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                                        <button
                                          type="button"
                                          onClick={() => handleDeletePaymentClick(p.id)}
                                          style={{
                                            background: 'transparent',
                                            border: 'none',
                                            color: '#94a3b8',
                                            cursor: 'pointer',
                                            padding: '4px 6px',
                                            borderRadius: 4,
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            transition: 'all 0.15s'
                                          }}
                                          onMouseEnter={e => {
                                            e.currentTarget.style.color = '#ef4444'
                                            e.currentTarget.style.background = '#fee2e2'
                                          }}
                                          onMouseLeave={e => {
                                            e.currentTarget.style.color = '#94a3b8'
                                            e.currentTarget.style.background = 'transparent'
                                          }}
                                          title="Delete payment entry"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </td>
                                    )}
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
              </div>
            </div>
          )}
        </main>
      </div>
      
      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Payment Log"
        message="Are you sure you want to delete this payment log?"
        onConfirm={handleConfirmDeletePayment}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null })}
      />

      <ConfirmModal
        isOpen={confirmOverpayModal}
        title="Excess Supplier Payment Warning"
        message={
          isOverTotalCost
            ? `The entered payment amount (₹${numericPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) exceeds the Total Supplier Cost of ₹${calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })} by ₹${(numericPaidAmt - calculatedSupplierCost).toLocaleString('en-IN', { minimumFractionDigits: 2 })}. Are you sure you want to proceed and record this excess payment?`
            : `The entered payment amount (₹${numericPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) exceeds the remaining balance due of ₹${remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })} by ₹${(numericPaidAmt - remainingBalance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}. Are you sure you want to proceed and record this excess payment?`
        }
        confirmLabel="Yes, Record Payment"
        cancelLabel="Cancel & Edit"
        confirmBg="#d97706"
        confirmHoverBg="#b45309"
        onConfirm={() => handleSavePayment(true)}
        onCancel={() => setConfirmOverpayModal(false)}
      />
    </div>
  )
}
