import React from 'react'

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatDateLabel(raw) {
  if (!raw) return '—'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return String(raw)
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export default function InvoiceSummaryCard({
  total = 0,
  subtotal = 0,
  discount = 0,
  taxRate = 0,
  taxAmount = 0,
  statusLabel,
  dueDate,
  invoiceNumber,
  invoiceDate,
  fromName = '',
  fromDetails = [],
  toName = 'Walk-in Customer',
  toDetails = [],
  extraTerms = [],
  items = [],
  notes = '',
}) {
  const numericTaxRate = Number(taxRate || 0)
  const numericTaxAmount = Number(taxAmount || 0)
  const numericDiscount = Number(discount || 0)

  const termRows = [
    ...(invoiceNumber ? [{ label: 'Invoice no', value: invoiceNumber, accent: true }] : []),
    { label: 'Invoice date', value: formatDateLabel(invoiceDate || new Date().toISOString()) },
    ...(dueDate ? [{ label: 'Due date', value: formatDateLabel(dueDate) }] : []),
    ...extraTerms.filter((t) => t && String(t.value ?? '').trim()),
  ]

  const cleanLine = (v) => String(v ?? '').trim().replace(/,\s*$/, '')

  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #e5e7eb',
        borderRadius: 10,
        padding: '16px 22px',
        width: '100%',
        fontFamily: "var(--font-body, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif)",
        color: '#0f172a',
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Top total + brand row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 14, borderBottom: '1px solid #f1f5f9' }}>
        <div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.025em', color: '#0f172a', fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 }}>
            {formatInr(total)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: '0.75rem', color: '#64748b' }}>
            {dueDate && <span>Due {formatDateLabel(dueDate)}</span>}
            {statusLabel && (() => {
              const lower = String(statusLabel).toLowerCase()
              const isPaid = lower === 'paid' || lower === 'accepted'
              const isCancel = lower === 'cancelled' || lower === 'declined'
              let bg = '#fef3c7'
              let color = '#b45309'
              if (isPaid) {
                bg = '#dcfce7'
                color = '#15803d'
              } else if (isCancel) {
                bg = '#fee2e2'
                color = '#b91c1c'
              }
              return (
                <span style={{ display: 'inline-flex', alignItems: 'center', padding: '1px 8px', borderRadius: 999, background: bg, color, fontWeight: 600, fontSize: '0.71rem' }}>
                  {statusLabel}
                </span>
              )
            })()}
          </div>
        </div>

        {fromName && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.84rem', fontWeight: 600, color: '#0f172a', textAlign: 'right' }}>
            <span
              aria-hidden="true"
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                background: '#2563eb',
                color: '#ffffff',
                fontSize: '0.68rem',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {String(fromName).trim().charAt(0).toUpperCase()}
            </span>
            <span>{fromName}</span>
          </div>
        )}
      </div>

      {/* FROM / TO */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, padding: '14px 0', borderBottom: '1px solid #f1f5f9' }}>
        <div>
          <div style={{ fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b', marginBottom: 4 }}>
            From
          </div>
          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#0f172a', marginBottom: 1 }}>
            {fromName || 'Your Business'}
          </div>
          {fromDetails.map(cleanLine).filter(Boolean).map((line) => (
            <div key={`from-${line}`} style={{ fontSize: '0.76rem', color: '#475569', lineHeight: 1.45 }}>
              {line}
            </div>
          ))}
        </div>

        <div>
          <div style={{ fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b', marginBottom: 4 }}>
            To
          </div>
          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#0f172a', marginBottom: 1 }}>
            {toName}
          </div>
          {toDetails.map(cleanLine).filter(Boolean).map((line) => (
            <div key={`to-${line}`} style={{ fontSize: '0.76rem', color: '#475569', lineHeight: 1.45 }}>
              {line}
            </div>
          ))}
        </div>
      </div>

      {/* TERMS */}
      <div style={{ padding: '12px 0', borderBottom: '1px solid #f1f5f9' }}>
        <div style={{ fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
          Terms
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {termRows.map((row, idx) => (
            <div key={`${row.label}-${idx}`} style={{ display: 'grid', gridTemplateColumns: '104px minmax(0, 1fr)', gap: 8, fontSize: '0.78rem' }}>
              <span style={{ color: '#64748b' }}>{row.label}</span>
              <span style={{ fontWeight: 500, color: row.accent ? '#2563eb' : '#0f172a', wordBreak: 'break-word' }}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Line items table */}
      <div style={{ overflowX: 'auto', paddingTop: 12 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
              <th style={{ textAlign: 'left', padding: '0 0 8px', fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>Name</th>
              <th style={{ textAlign: 'right', padding: '0 0 8px 10px', fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>Qty</th>
              <th style={{ textAlign: 'right', padding: '0 0 8px 10px', fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>Rate</th>
              <th style={{ textAlign: 'right', padding: '0 0 8px 10px', fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>Tax</th>
              <th style={{ textAlign: 'right', padding: '0 0 8px 10px', fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#64748b' }}>Price</th>
            </tr>
          </thead>
          <tbody>
            {items.map((li, i) => {
              const qty = Number.parseFloat(li.qty ?? li.quantity ?? 1) || 0
              const rate = Number.parseFloat(li.price ?? li.rate ?? 0) || 0
              const lineDisc = Number.parseFloat(li.discount || 0) || 0
              const amount = Number.isFinite(Number(li.amount))
                ? Number(li.amount)
                : Math.max(0, (qty * rate) - lineDisc)
              const unit = li.unit ? ` ${li.unit}` : ''
              return (
                <tr key={li.product_id || li.id || `item-${i}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px 0', fontWeight: 500, color: '#0f172a' }}>{li.name || 'Item'}</td>
                  <td style={{ padding: '8px 0 8px 10px', textAlign: 'right', color: '#475569', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {qty}{unit}
                  </td>
                  <td style={{ padding: '8px 0 8px 10px', textAlign: 'right', color: '#475569', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {formatInr(rate)}
                  </td>
                  <td style={{ padding: '8px 0 8px 10px', textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {numericTaxRate > 0 ? `${numericTaxRate}%` : '—'}
                  </td>
                  <td style={{ padding: '8px 0 8px 10px', textAlign: 'right', fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {formatInr(amount)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div style={{ maxWidth: 210, marginLeft: 'auto', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b' }}>
          <span>Subtotal</span>
          <span style={{ color: '#0f172a', fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{formatInr(subtotal)}</span>
        </div>
        {numericDiscount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669' }}>
            <span>Discount</span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>−{formatInr(numericDiscount)}</span>
          </div>
        )}
        {numericTaxRate > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b' }}>
            <span>Tax ({numericTaxRate}%)</span>
            <span style={{ color: '#0f172a', fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{formatInr(numericTaxAmount)}</span>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 7, marginTop: 2, borderTop: '1px solid #e5e7eb', fontSize: '0.88rem', fontWeight: 700, color: '#0f172a' }}>
          <span>Total</span>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatInr(total)}</span>
        </div>
      </div>

      {notes && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9', fontSize: '0.75rem', color: '#64748b', lineHeight: 1.45 }}>
          <span style={{ fontWeight: 600, color: '#334155' }}>Notes: </span>
          {notes}
        </div>
      )}
    </div>
  )
}
