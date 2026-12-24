import React, { useEffect, useState, useMemo, useRef, useId } from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  FileText,
  Edit3,
  AlertCircle,
} from 'lucide-react'
import { PeopleIcon } from '../../components/icons/SidebarIcons'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { selectSidebarOpen, setActiveNav, addToast } from '../../redux/slices/uiSlice'
import api from '../../api/client'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { getAvatarColor } from '../../utils/tableHelpers'
import PageLoader from '../../components/ui/PageLoader'
import BillPreview from '../Billing/BillPreview'
import '../Billing/BillPreview.css'
import './PersonOverview.css'

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'P'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

function formatINR(value) {
  const num = Number(value || 0)
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

export default function PersonOverview() {
  const { id } = useParams()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const { canRead, canEdit } = usePermissions('people')
  const { canRead: canReadBillingClient, canCreate: canCreateBillingClient } = usePermissions('billing')

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(true)
  const detailsRegionId = useId()
  const previewRequestRef = useRef(0)
  const [previewBill, setPreviewBill] = useState(null)
  const [shopInfo, setShopInfo] = useState({ shopName: '', gstin: '', phone: '', address: '' })

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return
    }
    dispatch(setActiveNav('People'))
  }, [canRead, dispatch, navigate])

  useEffect(() => {
    let active = true
    previewRequestRef.current += 1
    setPreviewBill(null)
    setData(null)
    setLoading(true)
    setError('')
    api.get(`/people/${id}/overview`)
      .then((res) => {
        if (!active) return
        setData(res.data)
      })
      .catch((err) => {
        if (!active) return
        setData(null)
        setError(err.response?.data?.error || 'Failed to load person overview.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    api.get('/auth/profile')
      .then((res) => {
        if (!active) return
        const p = res.data?.profile || res.data || {}
        setShopInfo({
          shopName: p.shop_name || p.shopName || '',
          gstin: p.gstin || '',
          phone: p.phone || '',
          address: p.address || '',
        })
      })
      .catch(() => {})
    return () => {
      active = false
      previewRequestRef.current += 1
    }
  }, [id])

  const person = data?.person
  const perms = data?.permissions || { canReadBilling: canReadBillingClient, canReadQuotes: false }
  const unavailable = data?.unavailable || { billsSummary: false, recentBills: false, quotes: false }
  const stats = data?.stats || { totalInvoices: null, paidCount: null, totalBilled: null, balanceDue: null, totalQuotes: null }
  const latestInvoice = data?.latestInvoice || null
  const latestQuote = data?.latestQuote || null
  const recentBills = data?.recentBills || []

  const billingSummaryOk = perms.canReadBilling && !unavailable.billsSummary && stats.totalInvoices !== null
  const recentBillsOk = perms.canReadBilling && !unavailable.recentBills
  const quotesOk = perms.canReadQuotes && !unavailable.quotes
  const canCreateInvoice = Boolean(canReadBillingClient && canCreateBillingClient && perms.canReadBilling)

  const totalInvoices = billingSummaryOk ? Number(stats.totalInvoices || 0) : 0
  const paidCount = billingSummaryOk ? Number(stats.paidCount || 0) : 0
  const unpaidCount = Math.max(0, totalInvoices - paidCount)

  const paidPercent = useMemo(() => {
    if (!billingSummaryOk || totalInvoices <= 0) return 0
    return Math.round((paidCount / totalInvoices) * 100)
  }, [billingSummaryOk, paidCount, totalInvoices])

  const paymentStatusTitle = useMemo(() => {
    if (!perms.canReadBilling) return 'Restricted (billing permission required)'
    if (unavailable.billsSummary || stats.totalInvoices === null) return 'Invoice status unavailable'
    if (totalInvoices === 0) return 'No invoices yet'
    if (unpaidCount === 0) return 'All invoices paid'
    return `${unpaidCount} unpaid invoice${unpaidCount === 1 ? '' : 's'}`
  }, [perms.canReadBilling, unavailable.billsSummary, stats.totalInvoices, totalInvoices, unpaidCount])

  const summaryText = useMemo(() => {
    if (!person) return ''
    const personaLabel = String(person.persona || 'Contact').toLowerCase()
    const statusLabel = String(person.status || 'active').toLowerCase()
    const prefix = `${statusLabel.charAt(0).toUpperCase() + statusLabel.slice(1)} ${personaLabel}`

    let invPart = ''
    if (!perms.canReadBilling) {
      invPart = ' — billing access is restricted for your role.'
    } else if (unavailable.billsSummary || stats.totalInvoices === null) {
      invPart = ' — invoice summary is temporarily unavailable.'
    } else if (totalInvoices > 0) {
      invPart = ` with ${totalInvoices} invoice${totalInvoices === 1 ? '' : 's'} totaling ${formatINR(stats.totalBilled)}.`
    } else {
      invPart = ' with no invoices recorded yet.'
    }

    let quotePart = ''
    if (quotesOk && latestQuote) {
      quotePart = ` Latest quotation ${latestQuote.quote_number || `QT-${latestQuote.id}`} is ${String(latestQuote.status || 'draft').toLowerCase()}`
    }

    let billPart = ''
    if (recentBillsOk && latestInvoice) {
      billPart = `${quotePart ? ' and latest invoice' : ' Latest invoice'} ${latestInvoice.bill_number || `INV-${latestInvoice.id}`} is ${String(latestInvoice.status || 'unpaid').toLowerCase()}.`
    } else if (quotePart) {
      billPart = '.'
    }

    return `${prefix}${invPart}${quotePart}${billPart}`
  }, [person, perms.canReadBilling, unavailable.billsSummary, stats.totalInvoices, stats.totalBilled, totalInvoices, quotesOk, latestQuote, recentBillsOk, latestInvoice])

  const invoiceIsPaid = String(latestInvoice?.status || '').toLowerCase() === 'paid'
  const balanceZero = billingSummaryOk && stats.balanceDue !== null && Number(stats.balanceDue) <= 0
  const personaWord = person?.persona || ''
  const statusWord = person?.status || 'active'
  const detailsLabel = personaWord ? `${personaWord} Details` : 'Contact Details'

  let ledgerBalanceDisplay = 'Unavailable'
  let ledgerBalanceClass = ''
  if (!perms.canReadBilling) {
    ledgerBalanceDisplay = 'Restricted'
  } else if (billingSummaryOk && stats.balanceDue !== null) {
    if (balanceZero) {
      ledgerBalanceDisplay = totalInvoices > 0 ? '₹0 (All Invoices Paid)' : '₹0 (No invoices yet)'
      ledgerBalanceClass = 'is-paid'
    } else {
      ledgerBalanceDisplay = `${formatINR(stats.balanceDue)} Due`
      ledgerBalanceClass = 'is-due'
    }
  }

  const handleCreateInvoice = () => {
    if (!canCreateInvoice) return
    navigate('/billing/new', {
      state: person ? { prefillCustomer: person } : undefined,
    })
  }

  const handleOpenInvoice = async (bill) => {
    if (!bill?.id || !perms.canReadBilling) return
    const requestId = previewRequestRef.current + 1
    previewRequestRef.current = requestId
    try {
      const res = await api.get(`/billing/${bill.id}`)
      if (requestId !== previewRequestRef.current) return
      setPreviewBill(res.data)
    } catch {
      if (requestId !== previewRequestRef.current) return
      dispatch(addToast({ message: 'Could not load full invoice details.', type: 'error' }))
    }
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'People', icon: <PeopleIcon size={15} />, to: '/people' },
            { label: person?.name || 'Overview' },
          ]}
        />
        <main className="ws-dash-body">
          <div className="ws-po-wrap">
            {canEdit && !loading && !error && person && (
              <div className="ws-po-toolbar">
                <button
                  type="button"
                  className="ws-po-edit-btn"
                  onClick={() => navigate(`/people/edit/${person.id}`)}
                >
                  <Edit3 size={13} /> Edit
                </button>
              </div>
            )}

            {loading ? (
              <div className="ws-po-loader-box">
                <PageLoader label="Loading person overview..." />
              </div>
            ) : error || !person ? (
              <div className="ws-po-error">
                <AlertCircle size={18} />
                <span>{error || 'Person not found.'}</span>
              </div>
            ) : (
              <div className="ws-po-layout">
                {/* Left Column — Simple Profile Details */}
                <aside className="ws-po-left">
                  <div className="ws-po-head">
                    <div
                      className="ws-po-avatar"
                      style={{ background: getAvatarColor(person.name) }}
                    >
                      {getInitials(person.name)}
                    </div>
                    <div className="ws-po-head-text">
                      <h1 className="ws-po-name">{person.name}</h1>
                      <div className="ws-po-subtitle">
                        {personaWord} · {statusWord.charAt(0).toUpperCase() + statusWord.slice(1)}
                      </div>
                    </div>
                  </div>

                  {canCreateInvoice && (
                    <button
                      type="button"
                      className="ws-po-primary-btn"
                      onClick={handleCreateInvoice}
                    >
                      <FileText size={14} /> Create GST Invoice
                    </button>
                  )}

                  <div className="ws-po-details">
                    <button
                      type="button"
                      className="ws-po-details-toggle"
                      aria-expanded={detailsOpen}
                      aria-controls={detailsRegionId}
                      onClick={() => setDetailsOpen((prev) => !prev)}
                    >
                      {detailsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span>{detailsLabel}</span>
                    </button>

                    {detailsOpen && (
                      <div id={detailsRegionId} className="ws-po-details-list">
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Contact Person</span>
                          <span className="ws-po-detail-val">{person.name || '—'}</span>
                        </div>
                        {(person.company || person.company_name) && (
                          <div className="ws-po-detail-row">
                            <span className="ws-po-detail-key">Company</span>
                            <span className="ws-po-detail-val">{person.company || person.company_name}</span>
                          </div>
                        )}
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Email</span>
                          <span className="ws-po-detail-val ws-po-link">{person.email || '—'}</span>
                        </div>
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Phone</span>
                          <span className="ws-po-detail-val">{person.phone || '—'}</span>
                        </div>
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Location</span>
                          <span className="ws-po-detail-val">{person.address || '—'}</span>
                        </div>
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Account Status</span>
                          <span
                            className={`ws-po-detail-val ws-po-status ${
                              statusWord.toLowerCase() === 'active' ? 'is-active' : ''
                            }`}
                          >
                            {statusWord.toLowerCase() === 'active' && <CheckCircle2 size={13} />}
                            {statusWord.charAt(0).toUpperCase() + statusWord.slice(1)}
                          </span>
                        </div>
                        <div className="ws-po-detail-row">
                          <span className="ws-po-detail-key">Ledger Balance</span>
                          <span className={`ws-po-detail-val ws-po-balance ${ledgerBalanceClass}`}>
                            {ledgerBalanceDisplay}
                          </span>
                        </div>
                        {person.created_by_name && (
                          <div className="ws-po-detail-row">
                            <span className="ws-po-detail-key">Created By</span>
                            <span className="ws-po-detail-val">
                              {person.created_by_name}
                              <span className="ws-po-muted"> ({person.created_by_role || 'Admin'})</span>
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </aside>

                {/* Right Column — Clean Flat Operations Overview */}
                <section className="ws-po-right">
                  <h2 className="ws-po-section-title">Operations Overview</h2>

                  <div className="ws-po-block">
                    <div className="ws-po-label">Summary</div>
                    <p className="ws-po-body">{summaryText}</p>
                  </div>

                  <div className="ws-po-divider" />

                  <div className="ws-po-metrics-row">
                    <button
                      type="button"
                      className="ws-po-metric-btn"
                      disabled={!recentBillsOk || !latestInvoice}
                      onClick={() => latestInvoice && handleOpenInvoice(latestInvoice)}
                    >
                      <div className="ws-po-label">Latest GST Invoice</div>
                      {!perms.canReadBilling ? (
                        <div className="ws-po-highlight-sub">Restricted (no billing access)</div>
                      ) : unavailable.recentBills ? (
                        <div className="ws-po-highlight-sub">Invoice details unavailable</div>
                      ) : latestInvoice ? (
                        <>
                          <div className="ws-po-highlight-row">
                            <span className="ws-po-highlight-main ws-po-invoice-link">
                              {latestInvoice.bill_number || `INV-${latestInvoice.id}`}
                            </span>
                            <span className={`ws-po-status-pill ${invoiceIsPaid ? 'is-paid' : 'is-unpaid'}`}>
                              {String(latestInvoice.status || 'UNPAID').toUpperCase()}
                            </span>
                          </div>
                          <div className="ws-po-highlight-sub">
                            {formatINR(latestInvoice.amount)}
                            {Number(latestInvoice.tax_rate || 0) > 0
                              ? ` · GST (${Number(latestInvoice.tax_rate)}%)`
                              : ' · Non-GST'}
                          </div>
                        </>
                      ) : (
                        <div className="ws-po-highlight-sub">No invoices created yet</div>
                      )}
                    </button>

                    <div className="ws-po-metric-col">
                      <div className="ws-po-label">Invoice Payment Progress</div>
                      <div className="ws-po-highlight-main ws-po-highlight-quote">
                        {paymentStatusTitle}
                      </div>
                      <div className="ws-po-progress-track">
                        <div
                          className="ws-po-progress-fill"
                          style={{ width: `${paidPercent}%` }}
                        />
                      </div>
                      <div className="ws-po-progress-caption">
                        {billingSummaryOk && totalInvoices > 0
                          ? `${paidCount} of ${totalInvoices} Paid · ${unpaidCount} Unpaid (${paidPercent}%)`
                          : quotesOk && stats.totalQuotes !== null
                            ? `${stats.totalQuotes} Quotation${stats.totalQuotes === 1 ? '' : 's'} Recorded`
                            : !perms.canReadBilling
                              ? 'Billing access required'
                              : unavailable.billsSummary
                                ? 'Summary unavailable'
                                : 'No invoices recorded yet'}
                      </div>
                    </div>
                  </div>

                  {person.notes && (
                    <>
                      <div className="ws-po-divider" />
                      <div className="ws-po-block">
                        <div className="ws-po-label">Notes</div>
                        <p className="ws-po-body">{person.notes}</p>
                      </div>
                    </>
                  )}

                  {recentBillsOk && recentBills.length > 0 && (
                    <>
                      <div className="ws-po-divider" />
                      <div className="ws-po-recent-wrap">
                        <div className="ws-po-label" style={{ marginBottom: 10 }}>Recent Invoices</div>
                        <div className="ws-po-recent-list">
                          {recentBills.map((bill) => {
                            const isPaid = String(bill.status || '').toLowerCase() === 'paid'
                            return (
                              <button
                                key={bill.id}
                                type="button"
                                className="ws-po-recent-row"
                                onClick={() => handleOpenInvoice(bill)}
                              >
                                <span className="ws-po-recent-num ws-po-invoice-link">
                                  {bill.bill_number || `INV-${bill.id}`}
                                </span>
                                <span className="ws-po-recent-date">
                                  {bill.created_at
                                    ? new Date(bill.created_at).toLocaleDateString('en-IN', {
                                        day: '2-digit',
                                        month: 'short',
                                        year: 'numeric',
                                      })
                                    : '—'}
                                </span>
                                <span className="ws-po-recent-amt">{formatINR(bill.amount)}</span>
                                <span className={`ws-po-status-pill ${isPaid ? 'is-paid' : 'is-unpaid'}`}>
                                  {String(bill.status || 'UNPAID').toUpperCase()}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}
          </div>
        </main>
      </div>

      {previewBill && (
        <BillPreview
          bill={previewBill}
          type="invoice"
          shopName={shopInfo.shopName}
          shopGstin={shopInfo.gstin}
          shopPhone={shopInfo.phone}
          shopAddress={shopInfo.address}
          onClose={() => {
            previewRequestRef.current += 1
            setPreviewBill(null)
          }}
        />
      )}
    </div>
  )
}
