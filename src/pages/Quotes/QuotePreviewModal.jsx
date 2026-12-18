import React, { useState, useEffect } from 'react'
import { Edit2, X } from 'lucide-react'
import api from '../../api/client'
import { getBulkUnitDetails, formatUnitNameWithCode } from '../../utils/unitHelpers'
import WorkflowJourneyHeader from '../../components/ui/WorkflowJourneyHeader'

function parseItems(value) {
  if (Array.isArray(value)) return value
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function money(value) {
  return (Number.parseFloat(value || 0)).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  })
}

function dateText(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
}

export default function QuotePreviewModal({ quote, products: initialProducts, onClose, onEdit, onStatusChange }) {
  const items = parseItems(quote?.line_items)
  const [productsMap, setProductsMap] = useState({})

  useEffect(() => {
    if (initialProducts && Array.isArray(initialProducts) && initialProducts.length > 0) {
      const map = {}
      initialProducts.forEach(p => {
        if (p.id) map[String(p.id)] = p
        if (p.name) {
          const clean = p.name.toLowerCase().trim()
          map[clean] = p
          map[clean.replace(/[-_]/g, ' ')] = p
        }
      })
      setProductsMap(map)
      return
    }

    api.get('/products?limit=20')
      .then(res => {
        const prods = Array.isArray(res.data) ? res.data : (res.data?.data || [])
        const map = {}
        prods.forEach(p => {
          if (p.id) map[String(p.id)] = p
          if (p.name) {
            const clean = p.name.toLowerCase().trim()
            map[clean] = p
            map[clean.replace(/[-_]/g, ' ')] = p
          }
        })
        setProductsMap(map)
      })
      .catch(() => {})
  }, [initialProducts])

  return (
    <div
      className="ws-modal-backdrop"
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      <div
        className="ws-modal-card"
        style={{ maxWidth: 760 }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="ws-modal-header">
          <div>
            <h3 className="ws-modal-title">Quotation {quote?.quote_number || `#${quote?.id}`}</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <span style={{ color: '#475569', fontSize: '0.82rem', fontWeight: 500 }}>
                {quote?.customer_name || 'Customer'}
              </span>
              <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                • Created by <strong style={{ color: '#1e293b' }}>{quote?.created_by_name || 'Admin'}</strong>
                {(quote?.created_by_name || 'Admin').toLowerCase().trim() !== (quote?.created_by_role || 'Admin').toLowerCase().trim() && ` (${(quote?.created_by_role || '').toLowerCase() === 'member' ? 'Member' : 'Admin'})`}
              </span>
              {(() => {
                const s = String(quote?.status || 'Draft').toLowerCase()
                let bg = '#f1f5f9'
                let color = '#475569'
                let border = '#e2e8f0'

                if (s === 'accepted') {
                  bg = '#dcfce7'
                  color = '#15803d'
                  border = '#bbf7d0'
                } else if (s === 'declined' || s === 'rejected' || s === 'send failed' || s === 'failed') {
                  bg = '#fee2e2'
                  color = '#b91c1c'
                  border = '#fecaca'
                } else if (s === 'sent' || s === 'pending') {
                  bg = '#eff6ff'
                  color = '#2563eb'
                  border = '#bfdbfe'
                }

                return (
                  <span style={{
                    fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 12,
                    background: bg, color: color, border: `1px solid ${border}`
                  }}>
                    {quote?.status || 'Draft'}
                  </span>
                )
              })()}
            </div>
          </div>
          <button className="ws-modal-close-x" onClick={onClose} type="button" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ws-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
          {(() => {
            const st = String(quote?.status || 'Draft').toLowerCase()
            const isSent = st === 'sent'
            const isSendFailed = st === 'send failed' || st === 'failed'
            const isAccepted = st === 'accepted'
            const isDeclined = st === 'declined' || st === 'rejected'
            let sentStateLabel
            if (isSendFailed) {
              sentStateLabel = 'Failed · Not sent'
            } else if (!isSent && !isAccepted && !isDeclined) {
              sentStateLabel = 'Awaiting send'
            }
            let responseStateLabel
            if (isDeclined) {
              responseStateLabel = 'Declined by customer'
            } else if (isSent) {
              responseStateLabel = 'Awaiting reply'
            }
            return (
              <WorkflowJourneyHeader
                compact
                eyebrow={quote?.order_number ? 'ORDER & QUOTATION · VIEW' : 'QUOTATION · VIEW'}
                title={quote?.customer_company || quote?.customer_name || quote?.quote_number || `Quote #${quote?.id}`}
                status={quote?.status || 'Draft'}
                chips={[
                  { badge: (quote?.customer_name || 'C').charAt(0).toUpperCase(), label: quote?.customer_name || 'Customer' },
                  { label: quote?.quote_number || `QT-${quote?.id}` },
                  ...(quote?.order_number ? [{ label: quote.order_number }] : []),
                  { label: money(quote?.total_amount) }
                ]}
                journeyLabel={`Quote journey · ${dateText(quote?.issue_date || quote?.created_at)} – ${dateText(quote?.valid_until)}`}
                rightDateLabel={`Created by ${quote?.created_by_name || 'Admin'}`}
                milestones={[
                  { id: 'draft', label: 'Draft Created', done: true, current: false },
                  { id: 'sent', label: 'Sent to Customer', done: isSent || isAccepted || isDeclined, error: isSendFailed, current: !isSent && !isAccepted && !isDeclined && !isSendFailed, stateLabel: sentStateLabel },
                  { id: 'response', label: isDeclined ? 'Declined' : 'Customer Accepted', done: isAccepted, error: isDeclined, current: isSent, stateLabel: responseStateLabel },
                  { id: 'billed', label: 'Order & Bill Ready', done: isAccepted, current: false }
                ]}
              />
            )
          })()}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700, marginBottom: 6 }}>CUSTOMER</div>
              <div style={{ fontWeight: 800, color: '#0f172a' }}>{quote?.customer_name || '-'}</div>
              <div style={{ color: '#475569', fontSize: '0.82rem', marginTop: 4 }}>{quote?.customer_company || ''}</div>
              {quote?.customer_address && (
                <div style={{ color: '#475569', fontSize: '0.8rem', marginTop: 4, lineHeight: 1.4 }}>{quote.customer_address}</div>
              )}
              <div style={{ color: '#64748b', fontSize: '0.8rem', marginTop: 6 }}>{quote?.customer_phone || '-'}</div>
              <div style={{ color: '#64748b', fontSize: '0.8rem' }}>{quote?.customer_email || '-'}</div>
            </div>

            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700, marginBottom: 6 }}>DETAILS</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: '0.79rem' }}>
                {(() => {
                  let orderNum = null
                  if (quote?.status === 'Accepted') {
                    const fallbackSuffix = quote.quote_number ? quote.quote_number.replace(/^QT-?/i, '') : quote?.id
                    orderNum = quote?.order_number || `ORD-${fallbackSuffix}`
                  }
                  return orderNum ? (
                    <>
                      <span style={{ color: '#64748b' }}>Order No</span>
                      <strong style={{ textAlign: 'right', color: '#2563eb' }}>{orderNum}</strong>
                    </>
                  ) : null
                })()}
                <span style={{ color: '#64748b' }}>Issue date</span>
                <strong style={{ textAlign: 'right' }}>{dateText(quote?.issue_date || quote?.created_at)}</strong>
                <span style={{ color: '#64748b' }}>Valid until</span>
                <strong style={{ textAlign: 'right' }}>{dateText(quote?.valid_until)}</strong>
                {(() => {
                  const explicitDiscount = Number.parseFloat(quote?.discount || quote?.discount_amount || 0)
                  const lineDiscounts = items.reduce((s, it) => s + Number.parseFloat(it.discount || 0), 0)
                  const grossTotal = items.reduce((s, it) => s + (Number.parseFloat(it.rate || it.price || 0) * Number.parseFloat(it.quantity || it.qty || 1)), 0)
                  const lineAmtTotal = items.reduce((s, it) => s + Number.parseFloat(it.amount || it.line_total || 0), 0)
                  const diffDiscount = (grossTotal > 0 && lineAmtTotal > 0 && grossTotal > lineAmtTotal + 0.01) ? (grossTotal - lineAmtTotal) : 0
                  const totalDiscount = Math.max(explicitDiscount, lineDiscounts, diffDiscount)
                  const taxableTotal = Math.max(0, grossTotal - totalDiscount)
                  const explicitTaxAmt = Number.parseFloat(quote?.tax_amount) || 0
                  const storedTotal = Number.parseFloat(quote?.total_amount ?? quote?.amount) || 0
                  const rawTaxRate = quote?.tax_rate
                  const parsedTaxRate = (rawTaxRate !== undefined && rawTaxRate !== null && rawTaxRate !== '') ? Number.parseFloat(rawTaxRate) : NaN
                  const hasTaxRate = !Number.isNaN(parsedTaxRate)
                  const isZeroTaxRate = hasTaxRate && parsedTaxRate === 0
                  let taxAmt = 0
                  if (explicitTaxAmt > 0) {
                    taxAmt = explicitTaxAmt
                  } else if (!isZeroTaxRate && storedTotal > taxableTotal + 0.01) {
                    taxAmt = storedTotal - taxableTotal
                  } else if (parsedTaxRate > 0) {
                    taxAmt = taxableTotal * (parsedTaxRate / 100)
                  }

                  return (
                    <>
                      {totalDiscount > 0 && (
                        <>
                          <span style={{ color: '#64748b' }}>Subtotal</span>
                          <strong style={{ textAlign: 'right' }}>{money(grossTotal)}</strong>
                          <span style={{ color: '#64748b' }}>Discount</span>
                          <strong style={{ textAlign: 'right', color: '#dc2626' }}>- {money(totalDiscount)}</strong>
                        </>
                      )}
                      <span style={{ color: '#64748b' }}>Taxable Amt</span>
                      <strong style={{ textAlign: 'right' }}>{money(taxableTotal)}</strong>
                      <span style={{ color: '#64748b' }}>Tax</span>
                      <strong style={{ textAlign: 'right' }}>{taxAmt > 0 ? money(taxAmt) : '₹0.00'}</strong>
                      <span style={{ color: '#64748b' }}>Total</span>
                      <strong style={{ textAlign: 'right', color: '#15803d' }}>{money(storedTotal > 0 ? storedTotal : (taxableTotal + taxAmt))}</strong>
                    </>
                  )
                })()}
              </div>
            </div>
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflowX: 'auto', flexShrink: 0 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem' }}>
              <thead style={{ position: 'sticky', top: 0, background: '#ffffff', borderBottom: '1px solid #f1f5f9', zIndex: 2 }}>
                <tr style={{ color: '#64748b', textAlign: 'left', fontSize: '0.72rem' }}>
                  <th style={{ padding: '9px 10px', whiteSpace: 'nowrap', fontWeight: 500 }}>Item</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Qty</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Rate</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Gross Amt</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Discount</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Taxable Amt</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Tax</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 500 }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan="8" style={{ padding: 18, textAlign: 'center', color: '#94a3b8' }}>No line items</td>
                  </tr>
                ) : (
                  items.map((item, index) => {
                    const q = Number.parseFloat(item.quantity || item.qty || 1)
                    const r = Number.parseFloat(item.rate || item.price || 0)
                    const gross = q * r
                    const disc = Number.parseFloat(item.discount ?? item.discount_amount ?? item.discountAmount ?? item.disc ?? 0)
                    const taxable = Number.parseFloat(item.amount || item.line_total || (gross - disc))

                    const prod = (item.product_id && productsMap[String(item.product_id)]) ||
                                 (item.id && productsMap[String(item.id)]) ||
                                 (item.name && productsMap[item.name.toLowerCase().trim()]) ||
                                 (item.product_name && productsMap[item.product_name.toLowerCase().trim()]) ||
                                 null

                    const itemUnitCode = String(item.unit || prod?.unit || '').trim()
                    const itemUnitName = String(item.unit_name || prod?.unit_name || '').trim()
                    const bulkUnit = getBulkUnitDetails(itemUnitCode, itemUnitName)
                    const itemUnitLabel = formatUnitNameWithCode(itemUnitName, itemUnitCode)
                    const qtyUnitLabel = itemUnitName || itemUnitCode
                    let uomShort = itemUnitCode || bulkUnit?.short || ''
                    if (!uomShort || ['bag', 'pack', 'unit'].includes(uomShort.toLowerCase())) {
                      uomShort = 'kg'
                    }
                    const rateUnitLabel = itemUnitName || uomShort
                    const pc = Number.parseFloat(prod?.price_covers ?? item.price_covers ?? 0)
                    const bw = Number.parseFloat(prod?.package_quantity ?? prod?.bag_weight ?? item.package_quantity ?? item.bag_weight ?? 1)
                    const rawP = Number.parseFloat(prod?.updated_price || prod?.price || item.rate || item.price || 0)

                    let benchmarkRate = r
                    let benchmarkLabel = ''
                    let hasBenchmark = false

                    if (pc > 0 && bw > 0 && pc !== bw) {
                      benchmarkRate = (rawP / bw) * pc
                      benchmarkLabel = `${pc} ${rateUnitLabel} price`
                      hasBenchmark = true
                    } else if (pc > 0) {
                      benchmarkRate = rawP
                      benchmarkLabel = `${pc} ${rateUnitLabel} price`
                      hasBenchmark = true
                    }

                    const explicitTaxAmt = Number.parseFloat(quote?.tax_amount || 0)
                    const totalAmt = Number.parseFloat(quote?.total_amount || 0)
                    const totalTaxable = items.reduce((s, it) => s + (Number.parseFloat(it.amount || it.line_total || 0)), 0)

                    let itemTax = 0
                    if (explicitTaxAmt > 0) {
                      itemTax = items.length === 1 ? explicitTaxAmt : (taxable / (totalTaxable || 1)) * explicitTaxAmt
                    } else if (totalAmt > totalTaxable + 0.01) {
                      const taxDiff = totalAmt - totalTaxable
                      itemTax = items.length === 1 ? taxDiff : (taxable / (totalTaxable || 1)) * taxDiff
                    }

                    const itemFinal = taxable + itemTax

                    return (
                      <tr key={item.id || index} style={{ borderTop: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '9px 10px', fontWeight: 700, color: '#0f172a', verticalAlign: 'top' }}>
                          <div>{item.name || item.product_name || 'Item'}</div>
                          {itemUnitLabel && (
                            <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 500, marginTop: 2 }}>
                              {itemUnitLabel}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                          <span style={{ fontWeight: 600, color: '#0f172a' }}>{q}</span>
                          {qtyUnitLabel && (
                            <span style={{ fontSize: '0.72rem', color: '#64748b', marginLeft: 4, fontWeight: 500 }}>
                              {qtyUnitLabel}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                            <span style={{ fontWeight: 700, color: '#0f172a' }}>
                              {hasBenchmark ? money(benchmarkRate) : money(r)}
                            </span>
                            {benchmarkLabel && (
                              <span style={{ fontSize: '0.69rem', color: '#64748b', fontWeight: 500 }}>
                                {benchmarkLabel}
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{money(gross)}</td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap', color: disc > 0 ? '#dc2626' : '#64748b' }}>
                          {disc > 0 ? `- ${money(disc)}` : '-'}
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{money(taxable)}</td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap', color: itemTax > 0 ? '#2563eb' : '#64748b' }}>
                          {itemTax > 0 ? `+ ${money(itemTax)}` : '-'}
                        </td>
                        <td style={{ padding: '9px 10px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap', fontWeight: 700, color: '#15803d' }}>
                          {money(itemFinal)}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {quote?.notes && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, color: '#475569', fontSize: '0.84rem', lineHeight: 1.5 }}>
              {quote.notes}
            </div>
          )}
        </div>

        <div className="ws-modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {onEdit && quote?.status !== 'Accepted' && (
              <button className="attio-btn attio-btn-secondary" type="button" onClick={onEdit} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Edit2 size={13} /> Edit Quote
              </button>
            )}
            {onStatusChange && quote?.status !== 'Accepted' && (
              <button
                className="attio-btn"
                type="button"
                style={{ background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca' }}
                onClick={() => { onStatusChange(quote.id, 'Declined'); onClose(); }}
              >
                Decline
              </button>
            )}
          </div>
          <button className="attio-btn attio-btn-secondary" type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
