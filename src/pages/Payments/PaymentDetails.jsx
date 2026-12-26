import React, { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Loader2, Trash2, Check, IndianRupee, CheckCircle2, AlertTriangle, Clock, FileText } from 'lucide-react'
import { PaymentsIcon } from '../../components/icons/SidebarIcons'
import LogoLoader from '../../components/ui/LogoLoader'
import ImportCalculatorButton from '../../components/ui/ImportCalculator'
import api from '../../api/client'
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
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'

const paymentInputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  height: 36,
  padding: '0 12px',
  background: '#ffffff',
  border: '1px solid #cbd5e1',
  borderRadius: 6,
  fontSize: '0.82rem',
  color: '#0f172a',
  outline: 'none',
  transition: 'border-color 0.15s, box-shadow 0.15s',
}

export default function PaymentDetails() {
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
  const [payNote, setPayNote] = useState('')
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
    dispatch(setActiveNav('Payments'))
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
        setPayNote('')
      } else {
        dispatch(addToast({ message: 'Purchase order record not found', type: 'error' }))
        navigate('/payments')
      }
    } catch (err) {
      const errMsg = err.response?.data?.error || err.message || 'Unknown error'
      dispatch(addToast({ message: `Failed to load payment details: ${errMsg}`, type: 'error' }))
      navigate('/payments')
    } finally {
      setLoading(false)
    }
  }

  const bulkUnit = stockItem ? getBulkUnitDetails(stockItem.unit, stockItem.unit_name) : null
  const unitShort = stockItem?.unit || bulkUnit?.short || 'unit'
  const unitSingular = stockItem?.unit_name || bulkUnit?.name || stockItem?.unit || 'Unit'
  const unitPlural = stockItem?.unit_name || bulkUnit?.pluralName || stockItem?.unit || 'Units'
  const bw = Number.parseFloat(stockItem?.package_quantity ?? stockItem?.bag_weight ?? 1)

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
    const qty = Number.parseFloat(item.stock || 0)
    const bp = Number.parseFloat(item.buying_price || 0)
    const pc = Number.parseFloat(item.price_covers || 0)
    const packageMultiplier = isContainerUomName(item.unit_name) ? bw : 1
    if (pc > 0) {
      return qty * packageMultiplier * (bp / pc)
    }
    return qty * bp
  }

  const calculatedSupplierCost = calcTotalSupplierCost(stockItem)
  const totalPaid = payments.reduce((sum, p) => sum + Number.parseFloat(p.amount || 0), 0)
  const remainingBalance = Math.max(0, calculatedSupplierCost - totalPaid)

  const totalBaseQty = stockItem ? (Number.parseFloat(stockItem.stock || 0) * bw) : 0
  const finalStock = stockItem ? Number.parseFloat(stockItem.stock || 0) : 0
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
        payment_mode: payMode,
        note: payNote.trim() || undefined,
      })
      dispatch(addToast({ message: 'Payment recorded successfully!', type: 'success' }))
      setPayments(prev => [res.data, ...prev])
      setPaidAmt('')
      setPayMode('')
      setPayNote('')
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

  const getModePillStyle = (mode) => {
    const m = String(mode || '').toLowerCase()
    if (m.includes('cash')) return { bg: '#ecfdf5', text: '#059669', border: '#a7f3d0' }
    if (m.includes('phonepe') || m.includes('gpay') || m.includes('upi')) return { bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' }
    if (m.includes('bank') || m.includes('transfer') || m.includes('neft') || m.includes('rtgs')) return { bg: '#f0fdfa', text: '#0d9488', border: '#99f6e4' }
    return { bg: '#f1f5f9', text: '#475569', border: '#e2e8f0' }
  }

  const isPaid = remainingBalance <= 0.01 && (totalPaid > 0 || calculatedSupplierCost <= 0)

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Payments', icon: <PaymentsIcon size={15} />, to: '/payments' },
            { label: stockItem?.name || 'Payment Details' },
          ]}
        />
        <main className="ws-dash-body">
          {loading ? (
            <LogoLoader className="ws-logo-loader-section" size={36} label="Loading supplier payment details..." showLabel />
          ) : (
            <div className="attio-products-container">
              {/* Unified Clean Header matching Payments & Products */}
              <div className="ws-unified-page-header">
                <div className="ws-unified-header-left">
                  <span className="ws-unified-header-title">{stockItem?.name || 'Supplier Payment'}</span>
                  <span
                    style={{
                      background: isPaid ? '#dcfce7' : '#fee2e2',
                      color: isPaid ? '#15803d' : '#dc2626',
                      border: `1px solid ${isPaid ? '#bbf7d0' : '#fecaca'}`,
                      padding: '2px 8px',
                      borderRadius: 4,
                      fontSize: '0.72rem',
                      fontWeight: 600,
                    }}
                  >
                    {isPaid ? 'Paid' : 'Due'}
                  </span>
                </div>
                <div className="ws-unified-header-actions">
                  <ImportCalculatorButton variant="toolbar" />
                </div>
              </div>

              {/* Summary Boxes */}
              <div className="ws-stats-grid ws-bill-stats" style={{ marginBottom: 20 }}>
                <div className="ws-stat-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">Buying Price</div>
                    <FileText size={16} color="#3d68f5" />
                  </div>
                  <div className="ws-stat-card-value">
                    {numericBuyingPrice > 0
                      ? `₹${numericBuyingPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : '—'}
                  </div>
                  <div className="ws-stat-card-change up">
                    ₹{buyRatePerUnit} / {unitShort}
                  </div>
                </div>

                <div className="ws-stat-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">Total Supplier Cost</div>
                    <IndianRupee size={16} color="#0f172a" />
                  </div>
                  <div className="ws-stat-card-value">
                    ₹{calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className="ws-stat-card-change up">
                    {finalStock} {unitPlural} ({totalBaseQty.toLocaleString('en-IN')} {unitShort})
                  </div>
                </div>

                <div className="ws-stat-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">Total Paid</div>
                    <CheckCircle2 size={16} color="#059669" />
                  </div>
                  <div className="ws-stat-card-value" style={{ color: '#059669' }}>
                    ₹{totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className="ws-stat-card-change up">
                    {payments.length} payment{payments.length === 1 ? '' : 's'} logged
                  </div>
                </div>

                <div className="ws-stat-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">Balance Due</div>
                    <Clock size={16} color={remainingBalance > 0 ? '#dc2626' : '#059669'} />
                  </div>
                  <div className="ws-stat-card-value" style={{ color: remainingBalance > 0 ? '#dc2626' : '#059669' }}>
                    ₹{remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className={`ws-stat-card-change ${remainingBalance > 0 ? 'down' : 'up'}`}>
                    {remainingBalance > 0 ? 'Payable to supplier' : 'Paid in full'}
                  </div>
                </div>
              </div>

              {/* Clean Supplier & Batch Info Row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12, marginBottom: 12 }}>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 16px' }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid #f1f5f9' }}>
                    Supplier / Buyer Details
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '100px 1fr', rowGap: 5, fontSize: '0.8125rem' }}>
                    <span style={{ color: '#64748b' }}>Supplier</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>{stockItem?.buyer_name || '—'}</span>
                    <span style={{ color: '#64748b' }}>Phone</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>{stockItem?.buyer_phone || '—'}</span>
                    <span style={{ color: '#64748b' }}>Location</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>
                      {[stockItem?.buyer_city, stockItem?.buyer_state].filter(Boolean).join(', ') || '—'}
                    </span>
                  </div>
                </div>

                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 16px' }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid #f1f5f9' }}>
                    Purchase Batch Details
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', rowGap: 5, fontSize: '0.8125rem' }}>
                    <span style={{ color: '#64748b' }}>SKU / HSN</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>{stockItem?.sku || stockItem?.hsn_code || '—'}</span>
                    <span style={{ color: '#64748b' }}>Category</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>{stockItem?.category || 'General'}</span>
                    <span style={{ color: '#64748b' }}>Batch & Pack</span>
                    <span style={{ color: '#0f172a', fontWeight: 500 }}>
                      {finalStock} {unitPlural} · {bw} {unitShort} / {unitSingular.toLowerCase()}
                    </span>
                  </div>
                </div>
              </div>

              {/* Record Supplier Payment Card */}
              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '14px 16px', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#0f172a' }}>
                      Record Supplier Payment
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: 1 }}>
                      Log supplier payments with optional payment reference or note
                    </div>
                  </div>
                  <span style={{
                    padding: '2px 10px',
                    borderRadius: 6,
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    background: remainingBalance > 0 ? '#fee2e2' : '#dcfce7',
                    color: remainingBalance > 0 ? '#dc2626' : '#15803d',
                    border: `1px solid ${remainingBalance > 0 ? '#fecaca' : '#bbf7d0'}`,
                  }}>
                    {remainingBalance > 0
                      ? `Due ₹${remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                      : 'Paid in Full'}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'end' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#475569', marginBottom: 5 }}>
                      Amount Paid (₹) <span style={{ color: '#dc2626' }}>*</span>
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
                          ...paymentInputStyle,
                          paddingLeft: 24,
                          borderColor: (isOverTotalCost || isOverDueBalance) ? '#f59e0b' : '#cbd5e1',
                        }}
                        onFocus={e => {
                          e.target.style.borderColor = '#3d68f5'
                          e.target.style.boxShadow = '0 0 0 2px rgba(61, 104, 245, 0.14)'
                        }}
                        onBlur={e => {
                          e.target.style.borderColor = (isOverTotalCost || isOverDueBalance) ? '#f59e0b' : '#cbd5e1'
                          e.target.style.boxShadow = 'none'
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#475569', marginBottom: 5 }}>
                      Payment Mode <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <select
                      value={payMode}
                      onChange={e => setPayMode(e.target.value)}
                      style={{
                        ...paymentInputStyle,
                        cursor: 'pointer',
                        color: payMode ? '#0f172a' : '#64748b',
                      }}
                      onFocus={e => {
                        e.target.style.borderColor = '#3d68f5'
                        e.target.style.boxShadow = '0 0 0 2px rgba(61, 104, 245, 0.14)'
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

                  <div style={{ gridColumn: 'span 2' }}>
                    <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#475569', marginBottom: 5 }}>
                      Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={payNote}
                      onChange={e => setPayNote(e.target.value)}
                      placeholder="Add reference number, cheque details, or payment note..."
                      style={paymentInputStyle}
                      onFocus={e => {
                        e.target.style.borderColor = '#3d68f5'
                        e.target.style.boxShadow = '0 0 0 2px rgba(61, 104, 245, 0.14)'
                      }}
                      onBlur={e => {
                        e.target.style.borderColor = '#cbd5e1'
                        e.target.style.boxShadow = 'none'
                      }}
                    />
                  </div>
                </div>

                {canEdit && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                    <button
                      type="button"
                      className="attio-btn attio-btn-primary"
                      onClick={() => handleSavePayment(false)}
                      disabled={saving}
                      style={{ height: 34, padding: '0 16px' }}
                    >
                      {saving ? <Loader2 size={14} className="ws-chat-loader-spin" /> : <Check size={14} />}
                      <span>Save Payment</span>
                    </button>
                  </div>
                )}

                {(isOverTotalCost || isOverDueBalance) && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    marginTop: 12,
                    padding: '9px 12px',
                    background: '#fffbeb',
                    border: '1px solid #fcd34d',
                    borderRadius: 6,
                    color: '#92400e',
                    fontSize: '0.78rem',
                  }}>
                    <AlertTriangle size={16} style={{ color: '#d97706', flexShrink: 0 }} />
                    <span>
                      {isOverTotalCost
                        ? `Entered amount (₹${numericPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) exceeds Total Supplier Cost (₹${calculatedSupplierCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}).`
                        : `Entered amount (₹${numericPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) exceeds Remaining Balance (₹${remainingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}).`}
                    </span>
                  </div>
                )}
              </div>

              {/* Optional Custom Batch Note */}
              {stockItem?.note && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 16px', marginBottom: 12 }}>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>
                    Batch Notes
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#475569', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                    {stockItem.note}
                  </div>
                </div>
              )}

              {/* Payment History Table */}
              <div className="attio-table-card" style={{ border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', borderBottom: '1px solid #f1f5f9' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#0f172a' }}>Payment History</span>
                    <span className="ws-unified-header-badge">{payments.length} logs</span>
                  </div>
                  <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#15803d' }}>
                    Settled: ₹{totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                <div className="attio-table-wrap">
                  {payments.length === 0 ? (
                    <div style={{ padding: 28, textAlign: 'center', color: '#9ca3af', fontSize: '0.82rem' }}>
                      No supplier payments recorded yet.
                    </div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid #f1f5f9', background: '#ffffff' }}>
                          <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: '0.7rem', fontWeight: 600, color: '#64748b', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>DATE</th>
                          <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: '0.7rem', fontWeight: 600, color: '#64748b', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>PAYMENT MODE</th>
                          <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: '0.7rem', fontWeight: 600, color: '#64748b', letterSpacing: '0.03em' }}>NOTE</th>
                          <th style={{ textAlign: 'right', padding: '8px 16px', fontSize: '0.7rem', fontWeight: 600, color: '#64748b', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>AMOUNT PAID</th>
                          {canDelete && (
                            <th style={{ textAlign: 'right', padding: '8px 16px', fontSize: '0.7rem', fontWeight: 600, color: '#64748b', letterSpacing: '0.03em', width: 90, whiteSpace: 'nowrap' }}>ACTIONS</th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map(p => {
                          const modeStyle = getModePillStyle(p.payment_mode)
                          return (
                            <tr key={p.id} style={{ borderBottom: '1px solid #f8fafc' }}>
                              <td style={{ padding: '10px 16px', color: '#334155', fontWeight: 500, whiteSpace: 'nowrap' }}>
                                {new Date(p.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}
                              </td>
                              <td style={{ padding: '10px 16px', whiteSpace: 'nowrap' }}>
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
                              <td style={{ padding: '10px 16px', color: '#64748b', fontSize: '0.8rem' }}>
                                {p.note || '—'}
                              </td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 700, color: '#166534', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                ₹{Number.parseFloat(p.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </td>
                              {canDelete && (
                                <td style={{ padding: '10px 16px', textAlign: 'right' }}>
                                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
                                    <button
                                      type="button"
                                      className="ws-chat-history-delete-btn"
                                      style={{ padding: 6 }}
                                      onClick={() => handleDeletePaymentClick(p.id)}
                                      title="Delete payment entry"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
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
