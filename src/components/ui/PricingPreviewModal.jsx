import React, { useState, useEffect } from 'react'
import { X } from 'lucide-react'
import api from '../../api/client'
import WorkflowJourneyHeader from './WorkflowJourneyHeader'
import PriceHistoryLogTable from './PriceHistoryLogTable'
import { getSingleLetter } from '../../utils/tableHelpers'

const formatINR = (val) => `₹${Number.parseFloat(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const formatDateShort = (val) => {
  if (!val) return 'N/A'
  const dt = new Date(val)
  if (Number.isNaN(dt.getTime())) return String(val).split('T')[0]
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default function PricingPreviewModal({ product, onClose, titleLabel = 'Pricing' }) {
  const [history, setHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(true)

  const targetId = product?.product_id || product?.id
  const rawBw = Number.parseFloat(product?.package_quantity ?? product?.packageQuantity)
  const bagWeight = Number.isFinite(rawBw) && rawBw > 0 ? rawBw : 1
  const uomShort = String(product?.unit || product?.unit_name || 'unit').trim()
  const bulkUnit = uomShort ? { short: uomShort, name: String(product?.unit_name || uomShort).trim() } : null
  const rawBuying = Number.parseFloat(product?.buying_price || 0)
  const rawBase = Number.parseFloat(product?.price || 0)
  const rawUpdated = Number.parseFloat(product?.updated_price || 0)
  const activeBagPrice = rawUpdated > 0 ? rawUpdated : rawBase
  const unitPrice = bagWeight > 0 ? (activeBagPrice / bagWeight) : activeBagPrice
  const updatedDateStr = product?.updated_price_date ? String(product.updated_price_date).split('T')[0] : ''

  useEffect(() => {
    let isMounted = true
    if (!targetId) {
      setLoadingHistory(false)
      return undefined
    }
    api.get(`/products/${targetId}/price-history`)
      .then(res => {
        if (isMounted) setHistory(res.data || [])
      })
      .catch(() => {
        if (isMounted) {
          const fallbackItems = []
          if (product?.updated_price) {
            fallbackItems.push({
              id: 'h2',
              old_price: product.price,
              new_price: product.updated_price,
              effective_date: updatedDateStr || new Date().toISOString().split('T')[0],
              notes: 'Updated Price'
            })
          }
          if (product?.price) {
            fallbackItems.push({
              id: 'h1',
              old_price: null,
              new_price: product.price,
              effective_date: product.created_at ? String(product.created_at).split('T')[0] : new Date().toISOString().split('T')[0],
              notes: 'Initial Base Price'
            })
          }
          setHistory(fallbackItems)
        }
      })
      .finally(() => {
        if (isMounted) setLoadingHistory(false)
      })
    return () => { isMounted = false }
  }, [targetId, product?.price, product?.updated_price, product?.created_at, updatedDateStr])

  if (!product) return null

  const codeLabel = product.official_hsn || product.hsn_code || ''
  const rawStatus = String(product.status || '')
  const normStatus = rawStatus.toLowerCase()
  const displayStatus = rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1)
  const isSynced = normStatus === 'active' || normStatus === 'added'
  const hasMarketUpdate = rawUpdated > 0

  let badgeBg = '#f1f5f9'
  let badgeColor = '#475467'
  let badgeBorder = '#e2e8f0'
  if (isSynced) {
    badgeBg = '#dcfce7'
    badgeColor = '#15803d'
    badgeBorder = '#bbf7d0'
  } else if (normStatus === 'pending') {
    badgeBg = '#fef3c7'
    badgeColor = '#b45309'
    badgeBorder = '#fde68a'
  }

  const stockNum = Number.parseFloat(product.stock || 0) || 0
  const looseNum = Number.parseFloat(product.loose_kg || 0) || 0
  const uName = String(product.unit_name || '').trim()
  const uCode = String(product.unit || '').trim()
  const stockLabel = (() => {
    if (uName && bagWeight > 1) {
      if (looseNum > 0) return `${stockNum} ${uName} ${looseNum} ${uCode}`.trim()
      return `${stockNum} ${uName}`.trim()
    }
    return `${stockNum} ${uName || uCode}`.trim()
  })()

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
            <h3 className="ws-modal-title">{titleLabel} — {product.name}</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <span style={{ color: '#475569', fontSize: '0.82rem', fontWeight: 500 }}>
                {product.category || 'General'}
              </span>
              {codeLabel && (
                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  • SKU / HSN: <strong style={{ color: '#1e293b' }}>{codeLabel}</strong>
                </span>
              )}
              <span style={{
                fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 12,
                background: badgeBg, color: badgeColor, border: `1px solid ${badgeBorder}`
              }}>
                {displayStatus}
              </span>
            </div>
          </div>
          <button className="ws-modal-close-x" onClick={onClose} type="button" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ws-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
          <WorkflowJourneyHeader
            compact
            eyebrow="PRICING & PRICE HISTORY · VIEW"
            title={product.name}
            status={displayStatus}
            chips={[
              { badge: getSingleLetter(product.name), label: product.category || 'General' },
              ...(codeLabel ? [{ label: codeLabel }] : []),
              { label: bagWeight > 1 ? `${bagWeight} ${uomShort} pack` : `Per ${uomShort}` },
              { label: `${formatINR(unitPrice)} / ${uomShort}` }
            ]}
            journeyLabel={`Pricing journey · ${history.length} price revision${history.length === 1 ? '' : 's'}`}
            rightDateLabel={updatedDateStr ? `Updated ${formatDateShort(updatedDateStr)}` : `Created ${formatDateShort(product.created_at)}`}
            milestones={[
              { id: 'base', label: 'Base Cost Set', done: rawBuying > 0 || rawBase > 0, current: !(rawBuying > 0 || rawBase > 0) },
              { id: 'selling', label: 'Selling Rate Set', done: rawBase > 0, current: false },
              { id: 'market', label: 'Market Rate Updated', done: hasMarketUpdate, current: !hasMarketUpdate },
              { id: 'active', label: 'Active in Catalog', done: isSynced, current: false }
            ]}
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700, marginBottom: 6 }}>PRODUCT</div>
              <div style={{ fontWeight: 800, color: '#0f172a' }}>{product.name}</div>
              <div style={{ color: '#475569', fontSize: '0.82rem', marginTop: 4 }}>{product.category || 'General'}</div>
              <div style={{ color: '#64748b', fontSize: '0.8rem', marginTop: 6 }}>
                SKU / HSN: {codeLabel || 'N/A'}
              </div>
              <div style={{ color: '#64748b', fontSize: '0.8rem' }}>
                Stock: {stockLabel}
              </div>
              {product.buyer_name && (
                <div style={{ color: '#64748b', fontSize: '0.8rem' }}>
                  Supplier: {product.buyer_name}
                </div>
              )}
            </div>

            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700, marginBottom: 6 }}>DETAILS</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: '0.79rem' }}>
                {rawBuying > 0 && (
                  <>
                    <span style={{ color: '#64748b' }}>Buying Price</span>
                    <strong style={{ textAlign: 'right', color: '#854d0e' }}>{formatINR(rawBuying)}</strong>
                  </>
                )}
                <span style={{ color: '#64748b' }}>
                  Base Selling Price {bagWeight > 1 ? `(${bagWeight} ${uomShort})` : ''}
                </span>
                <strong style={{ textAlign: 'right', color: '#0f172a' }}>{formatINR(rawBase)}</strong>
                <span style={{ color: '#64748b' }}>Effective Unit Rate</span>
                <strong style={{ textAlign: 'right', color: '#2563eb' }}>{formatINR(unitPrice)} / {uomShort}</strong>
                <span style={{ color: '#64748b' }}>
                  Active Selling Price {bagWeight > 1 ? `(${bagWeight} ${uomShort})` : ''}
                </span>
                <strong style={{ textAlign: 'right', color: '#15803d' }}>{formatINR(activeBagPrice)}</strong>
              </div>
            </div>
          </div>

          <div className="ws-hscroll-hidden" style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflowX: 'auto', flexShrink: 0 }}>
            {loadingHistory && (
              <div style={{ padding: 18, textAlign: 'center', color: '#64748b', fontSize: '0.8rem' }}>Loading price history...</div>
            )}
            {!loadingHistory && history.length === 0 && (
              <div style={{ padding: 18, textAlign: 'center', color: '#94a3b8', fontSize: '0.8rem' }}>No historical price records found</div>
            )}
            {!loadingHistory && history.length > 0 && (
              <PriceHistoryLogTable
                history={[...history].sort((a, b) => new Date(b.created_at || b.effective_date || 0) - new Date(a.created_at || a.effective_date || 0))}
                product={product}
                compact
                stickyHeader
              />
            )}
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, fontSize: '0.8rem', color: '#475569' }}>
            Package Breakdown: {bulkUnit ? `${bulkUnit.name} (${bagWeight} ${uomShort})` : `${bagWeight} ${uomShort}`} • Active rate: {formatINR(unitPrice)} / {uomShort}
          </div>
        </div>

        <div className="ws-modal-footer">
          <button type="button" className="ws-modal-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
