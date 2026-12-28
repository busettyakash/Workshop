import React from 'react'

const formatINR = (val) => {
  if (val === null || val === undefined || val === '') return '—'
  const num = Number.parseFloat(val)
  if (Number.isNaN(num)) return '—'
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

const parseUtcDate = (raw) => {
  if (!raw) return null
  if (raw instanceof Date) return raw
  let s = String(raw).trim()
  if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z'
  }
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? new Date(raw) : d
}

const formatHistoryDateTime = (raw) => {
  if (!raw) return 'N/A'
  try {
    const d = parseUtcDate(raw)
    if (!d || Number.isNaN(d.getTime())) return String(raw)
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    })
  } catch {
    return String(raw)
  }
}

const getHistoryPriceDetails = (rawP, bw, pc) => {
  if (rawP === null || rawP === undefined || rawP === '') return null
  const p = Number.parseFloat(rawP)
  if (Number.isNaN(p) || p <= 0) return null
  const bagW = Number.parseFloat(bw) || 1
  const priceC = Number.parseFloat(pc) || 0

  const packPrice = p
  const price100 = (priceC > 0 && bagW > 0 && priceC !== bagW) ? (p / bagW) * priceC : p
  const unitRate = bagW > 0 ? (packPrice / bagW) : packPrice

  return { price100, unitRate, packPrice }
}

export default function PriceHistoryLogTable({
  history = [],
  product,
  flushEdges = false,
  compact = false,
  stickyHeader = false
}) {
  const rawBw = Number.parseFloat(product?.package_quantity ?? product?.packageQuantity)
  const bw = Number.isFinite(rawBw) && rawBw > 0 ? rawBw : 1
  const pc = Number.parseFloat(product?.price_covers || 0)
  const uomShort = String(product?.unit || product?.unit_name || 'unit').trim()
  const rateLabelQty = pc > 0 ? pc : bw
  const showPackBreakdown = bw > 1 && pc > 0 && pc !== bw

  let edgePadX = '20px'
  if (flushEdges) {
    edgePadX = '0'
  } else if (compact) {
    edgePadX = '12px'
  }

  const padY = compact ? '9px' : '11px'
  const firstPadLeft = edgePadX
  const lastPadRight = edgePadX
  const midPadX = compact ? '10px' : '16px'

  return (
    <div className="ws-hscroll-hidden" style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: compact ? '0.78rem' : '0.82rem' }}>
        <thead style={stickyHeader ? { position: 'sticky', top: 0, zIndex: 2, background: '#ffffff' } : undefined}>
          <tr style={{ background: '#ffffff', borderBottom: '1px solid #f1f5f9', color: '#64748b', fontSize: '0.75rem', fontFamily: "var(--font-body, 'Inter', sans-serif)" }}>
            <th style={{ padding: `10px ${midPadX} 10px ${firstPadLeft}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Effective date</th>
            <th style={{ padding: `10px ${midPadX}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Revised selling price</th>
            <th style={{ padding: `10px ${midPadX}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Previous selling price</th>
            <th style={{ padding: `10px ${midPadX}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Price change</th>
            <th style={{ padding: `10px ${midPadX}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Unit rate</th>
            <th style={{ padding: `10px ${lastPadRight} 10px ${midPadX}`, fontWeight: 500, whiteSpace: 'nowrap' }}>Reason &amp; notes</th>
          </tr>
        </thead>
        <tbody>
          {history.map((row, idx) => {
            const currDetails = getHistoryPriceDetails(row.new_price, bw, pc)

            let oldRaw = row.old_price !== null && row.old_price !== undefined ? row.old_price : null
            if ((oldRaw === null || Number.parseFloat(oldRaw) === Number.parseFloat(row.new_price)) && idx < history.length - 1) {
              const nextOldItem = history[idx + 1]
              if (nextOldItem?.new_price) {
                oldRaw = nextOldItem.new_price
              }
            }
            const prevDetails = getHistoryPriceDetails(oldRaw, bw, pc)

            const diff100 = (currDetails && prevDetails) ? (currDetails.price100 - prevDetails.price100) : 0
            const diffPack = (currDetails && prevDetails) ? (currDetails.packPrice - prevDetails.packPrice) : 0
            const isUp = diff100 > 0
            const dateStr = formatHistoryDateTime(row.created_at || row.effective_date)
            const unitSuffix = rateLabelQty > 1 ? `/ ${rateLabelQty} ${uomShort}` : `/ ${uomShort}`

            return (
              <tr key={row.id || idx} style={{ borderBottom: idx < history.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
                <td style={{ padding: `${padY} ${midPadX} ${padY} ${firstPadLeft}`, verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                  <div style={{ color: '#334155', fontWeight: 500, fontSize: compact ? '0.78rem' : '0.8125rem' }}>
                    {dateStr}
                  </div>
                </td>
                <td style={{ padding: `${padY} ${midPadX}`, verticalAlign: 'middle', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {currDetails ? (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 700, color: '#0f172a', fontSize: compact ? '0.82rem' : '0.875rem' }}>
                        {formatINR(currDetails.price100)}{' '}
                        <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{unitSuffix}</span>
                      </span>
                      {showPackBreakdown && (
                        <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          {formatINR(currDetails.packPrice)} / {bw} {uomShort} pack
                        </span>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: '#9ca3af' }}>—</span>
                  )}
                </td>
                <td style={{ padding: `${padY} ${midPadX}`, verticalAlign: 'middle', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {prevDetails ? (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ color: '#64748b', fontSize: compact ? '0.8rem' : '0.85rem', fontWeight: 600 }}>
                        {formatINR(prevDetails.price100)} {unitSuffix}
                      </span>
                      {showPackBreakdown && (
                        <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                          {formatINR(prevDetails.packPrice)} / {bw} {uomShort}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: '#9ca3af', fontSize: '0.85rem' }}>—</span>
                  )}
                </td>
                <td style={{ padding: `${padY} ${midPadX}`, verticalAlign: 'middle', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {prevDetails && diff100 !== 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                      <span style={{
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        color: isUp ? '#15803d' : '#dc2626',
                        background: isUp ? '#dcfce7' : '#fee2e2',
                        border: `1px solid ${isUp ? '#bbf7d0' : '#fecaca'}`,
                        padding: '3px 8px',
                        borderRadius: 6,
                        display: 'inline-flex',
                        alignItems: 'center'
                      }}>
                        {isUp ? `Price Up +${formatINR(diff100)} ${unitSuffix}` : `Price Drop -${formatINR(Math.abs(diff100))} ${unitSuffix}`}
                      </span>
                      {showPackBreakdown && (
                        <span style={{ fontSize: '0.7rem', color: isUp ? '#166534' : '#b91c1c', marginTop: 2, fontWeight: 500 }}>
                          {isUp ? `+${formatINR(diffPack)} (${bw}${uomShort} pack)` : `-${formatINR(Math.abs(diffPack))} (${bw}${uomShort} pack)`}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: '#9ca3af', fontSize: '0.8125rem' }}>Initial Benchmark</span>
                  )}
                </td>
                <td style={{ padding: `${padY} ${midPadX}`, verticalAlign: 'middle', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {currDetails ? (
                    <span style={{ fontWeight: 600, color: '#2563eb', fontSize: compact ? '0.8rem' : '0.85rem' }}>
                      {formatINR(currDetails.unitRate)} / {uomShort}
                    </span>
                  ) : (
                    <span style={{ color: '#9ca3af' }}>—</span>
                  )}
                </td>
                <td style={{ padding: `${padY} ${lastPadRight} ${padY} ${midPadX}`, verticalAlign: 'middle' }}>
                  <span style={{ color: '#475467', fontSize: '0.8125rem' }}>
                    {row.notes || 'Price adjustment'}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
