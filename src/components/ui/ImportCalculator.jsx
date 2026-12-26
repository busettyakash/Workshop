import React, { useState, useEffect, useRef } from 'react'
import { Calculator, X, Copy, Check, Delete, GripHorizontal } from 'lucide-react'

/** Safe arithmetic evaluator supporting +, -, *, /, %, and parentheses (no eval). */
function evaluateArithmetic(rawExpr) {
  const cleaned = String(rawExpr || '')
    .replaceAll('×', '*')
    .replaceAll('÷', '/')
    .replaceAll(',', '')
    .replace(/\s+/g, '')
  if (!cleaned || !/^[0-9+\-*/.%()]+$/.test(cleaned)) return null

  const tokens = []
  let i = 0
  while (i < cleaned.length) {
    const ch = cleaned[i]
    const prev = tokens.at(-1)
    const isUnaryMinus = ch === '-' && (tokens.length === 0 || ['+', '-', '*', '/', '('].includes(prev))
    if (isUnaryMinus || (ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = ch
      i += 1
      while (i < cleaned.length && ((cleaned[i] >= '0' && cleaned[i] <= '9') || cleaned[i] === '.')) {
        numStr += cleaned[i]
        i += 1
      }
      if (numStr === '-' || numStr === '.' || numStr === '-.') return null
      const val = Number.parseFloat(numStr)
      if (!Number.isFinite(val)) return null
      tokens.push(val)
    } else if ('+-*/%()'.includes(ch)) {
      tokens.push(ch)
      i += 1
    } else {
      return null
    }
  }

  let pos = 0
  const parseExpr = () => {
    let left = parseTerm()
    if (left === null) return null
    while (pos < tokens.length && (tokens[pos] === '+' || tokens[pos] === '-')) {
      const op = tokens[pos++]
      const right = parseTerm()
      if (right === null) return null
      left = op === '+' ? left + right : left - right
    }
    return left
  }

  const parseTerm = () => {
    let left = parseFactor()
    if (left === null) return null
    while (pos < tokens.length && (tokens[pos] === '*' || tokens[pos] === '/')) {
      const op = tokens[pos++]
      const right = parseFactor()
      if (right === null) return null
      if (op === '/') {
        if (right === 0) return null
        left /= right
      } else {
        left *= right
      }
    }
    return left
  }

  const parseFactor = () => {
    let val
    if (tokens[pos] === '(') {
      pos += 1
      val = parseExpr()
      if (val === null || tokens[pos] !== ')') return null
      pos += 1
    } else if (typeof tokens[pos] === 'number') {
      val = tokens[pos++]
    } else {
      return null
    }
    while (pos < tokens.length && tokens[pos] === '%') {
      pos += 1
      val /= 100
    }
    return val
  }

  const result = parseExpr()
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null
  return Math.round(result * 1e8) / 1e8
}

function formatCalcNumber(num) {
  if (num === null || num === undefined || Number.isNaN(num)) return ''
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(6)))
}

const KEYPAD_BUTTONS = [
  { label: 'C', type: 'action', action: 'clear' },
  { label: '⌫', type: 'action', action: 'backspace', ariaLabel: 'Backspace' },
  { label: '%', type: 'op', value: '%' },
  { label: '÷', type: 'op', value: '÷' },
  { label: '7', type: 'digit', value: '7' },
  { label: '8', type: 'digit', value: '8' },
  { label: '9', type: 'digit', value: '9' },
  { label: '×', type: 'op', value: '×' },
  { label: '4', type: 'digit', value: '4' },
  { label: '5', type: 'digit', value: '5' },
  { label: '6', type: 'digit', value: '6' },
  { label: '-', type: 'op', value: '-' },
  { label: '1', type: 'digit', value: '1' },
  { label: '2', type: 'digit', value: '2' },
  { label: '3', type: 'digit', value: '3' },
  { label: '+', type: 'op', value: '+' },
  { label: '00', type: 'digit', value: '00' },
  { label: '0', type: 'digit', value: '0' },
  { label: '.', type: 'digit', value: '.' },
  { label: '=', type: 'equals', action: 'equals' },
]

/** Reusable Calculator trigger button and floating Import Calculator panel. */
export default function ImportCalculatorButton({ variant = 'toolbar' }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('standard') // 'standard' | 'rate'
  const [expr, setExpr] = useState('')
  const [result, setResult] = useState('')
  const [history, setHistory] = useState([])
  const [copied, setCopied] = useState(false)

  // Quick Unit Rate / Margin helper state
  const [rateTotal, setRateTotal] = useState('')
  const [rateQty, setRateQty] = useState('')
  const [buyCost, setBuyCost] = useState('')
  const [sellRate, setSellRate] = useState('')
  const [position, setPosition] = useState(null) // null -> default bottom-right; { left, top } once dragged
  const [dragging, setDragging] = useState(false)

  const panelRef = useRef(null)
  const dragStateRef = useRef(null)

  const startDrag = (e) => {
    if (e.target.closest('button') || !panelRef.current) return
    const rect = panelRef.current.getBoundingClientRect()
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      width: rect.width,
      height: rect.height,
    }
    setPosition({ left: rect.left, top: rect.top })
    setDragging(true)
  }

  useEffect(() => {
    if (!dragging) return undefined
    const handlePointerMove = (e) => {
      const ds = dragStateRef.current
      if (!ds) return
      const margin = 8
      const maxLeft = Math.max(margin, window.innerWidth - ds.width - margin)
      const maxTop = Math.max(margin, window.innerHeight - ds.height - margin)
      const nextLeft = Math.min(Math.max(margin, ds.originLeft + (e.clientX - ds.startX)), maxLeft)
      const nextTop = Math.min(Math.max(margin, ds.originTop + (e.clientY - ds.startY)), maxTop)
      setPosition({ left: nextLeft, top: nextTop })
    }
    const stopDrag = () => {
      dragStateRef.current = null
      setDragging(false)
    }
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', stopDrag)
    window.addEventListener('pointercancel', stopDrag)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', stopDrag)
      window.removeEventListener('pointercancel', stopDrag)
    }
  }, [dragging])

  const handleDigitOrOp = (token) => {
    setExpr(prev => {
      const base = (!prev && result && ['+', '-', '×', '÷', '%'].includes(token)) ? result : prev
      const ops = new Set(['+', '-', '×', '÷'])
      const lastChar = base.slice(-1)
      if (ops.has(token) && ops.has(lastChar)) {
        return base.slice(0, -1) + token
      }
      if (token === '.' && /(\.\d*)$/.test(base)) return base
      return base + token
    })
  }

  const handleEquals = () => {
    if (!expr) return
    const evaluated = evaluateArithmetic(expr)
    if (evaluated === null) {
      setResult('Error')
      return
    }
    const formatted = formatCalcNumber(evaluated)
    setResult(formatted)
    setHistory(prev => [{ expr, res: formatted }, ...prev.slice(0, 4)])
    setExpr('')
  }

  const handleClear = () => {
    setExpr('')
    setResult('')
  }

  const handleBackspace = () => {
    setExpr(prev => prev.slice(0, -1))
  }

  const handleCopy = async (valToCopy) => {
    const text = String(valToCopy || result || expr || '').trim()
    if (!text || text === 'Error') return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // Ignore clipboard permission denials
    }
  }

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        return
      }
      if (tab !== 'standard') return
      const tag = e.target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return

      if (/^[0-9.]$/.test(e.key) || e.key === '+' || e.key === '-' || e.key === '%') {
        e.preventDefault()
        handleDigitOrOp(e.key)
      } else if (e.key === '*') {
        e.preventDefault()
        handleDigitOrOp('×')
      } else if (e.key === '/') {
        e.preventDefault()
        handleDigitOrOp('÷')
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault()
        handleEquals()
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        handleBackspace()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const livePreview = expr ? evaluateArithmetic(expr) : null
  const displayValue = result || expr || '0'
  let screenDisplay = displayValue
  if (expr && !result) {
    screenDisplay = livePreview !== null ? formatCalcNumber(livePreview) : expr
  }

  const parsedTotal = Number.parseFloat(rateTotal)
  const parsedQty = Number.parseFloat(rateQty)
  const perUnitValue = parsedTotal > 0 && parsedQty > 0 ? (parsedTotal / parsedQty) : null

  const parsedBuy = Number.parseFloat(buyCost)
  const parsedSell = Number.parseFloat(sellRate)
  const marginDiff = (!Number.isNaN(parsedBuy) && !Number.isNaN(parsedSell)) ? (parsedSell - parsedBuy) : null
  const marginPct = marginDiff !== null && parsedBuy > 0 ? ((marginDiff / parsedBuy) * 100) : null

  let marginDisplay = '—'
  if (marginDiff !== null) {
    const pctSuffix = marginPct !== null ? ` (${marginPct.toFixed(1)}%)` : ''
    marginDisplay = `₹${marginDiff.toFixed(2)}${pctSuffix}`
  }

  const triggerClassName = variant === 'journey' ? 'ws-wjh-secondary-btn' : 'attio-btn'

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        onClick={() => {
          setPosition(null)
          setOpen(v => !v)
        }}
        title="Open Import Calculator"
        aria-expanded={open}
        style={
          open
            ? { background: '#eff6ff', borderColor: '#3d68f5', color: '#1d4ed8', fontWeight: 600 }
            : undefined
        }
      >
        <Calculator size={13} aria-hidden="true" />
        <span>Calculator</span>
      </button>

      {open && (
        <dialog
          ref={panelRef}
          open
          aria-label="Import Calculator"
          style={{
            position: 'fixed',
            ...(position
              ? { left: position.left, top: position.top, right: 'auto', bottom: 'auto' }
              : { left: 'auto', top: 'auto', bottom: 20, right: 20 }),
            margin: 0,
            padding: 0,
            width: 310,
            maxWidth: 'calc(100vw - 16px)',
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 12,
            boxShadow: '0 20px 45px rgba(15, 23, 42, 0.16), 0 4px 12px rgba(15, 23, 42, 0.06)',
            zIndex: 1200,
            overflow: 'hidden',
            fontFamily: 'inherit',
          }}
        >
          {/* Header (drag handle) */}
          <div
            onPointerDown={startDrag}
            title="Drag to move calculator"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 12px',
              background: '#f8fafc',
              borderBottom: '1px solid #e2e8f0',
              cursor: dragging ? 'grabbing' : 'grab',
              userSelect: 'none',
              touchAction: 'none',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <GripHorizontal size={13} color="#94a3b8" aria-hidden="true" />
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  background: '#eff6ff',
                  color: '#2563eb',
                }}
              >
                <Calculator size={13} />
              </span>
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0f172a' }}>Import Calculator</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                onClick={() => setTab('standard')}
                style={{
                  border: '1px solid',
                  borderColor: tab === 'standard' ? '#3d68f5' : 'transparent',
                  background: tab === 'standard' ? '#eff6ff' : 'transparent',
                  color: tab === 'standard' ? '#1d4ed8' : '#64748b',
                  borderRadius: 5,
                  padding: '2px 7px',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                123
              </button>
              <button
                type="button"
                onClick={() => setTab('rate')}
                style={{
                  border: '1px solid',
                  borderColor: tab === 'rate' ? '#3d68f5' : 'transparent',
                  background: tab === 'rate' ? '#eff6ff' : 'transparent',
                  color: tab === 'rate' ? '#1d4ed8' : '#64748b',
                  borderRadius: 5,
                  padding: '2px 7px',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Rate
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close calculator"
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#64748b',
                  cursor: 'pointer',
                  padding: 3,
                  borderRadius: 5,
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {tab === 'standard' ? (
            <div style={{ padding: 12 }}>
              {/* Screen */}
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '8px 10px',
                  marginBottom: 10,
                }}
              >
                <div
                  style={{
                    minHeight: 16,
                    fontSize: '0.7rem',
                    color: '#64748b',
                    textAlign: 'right',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {expr || '\u00A0'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                  <button
                    type="button"
                    onClick={() => handleCopy(result || (livePreview !== null ? formatCalcNumber(livePreview) : expr))}
                    title="Copy value"
                    style={{
                      border: '1px solid #e2e8f0',
                      background: '#ffffff',
                      color: copied ? '#16a34a' : '#475569',
                      borderRadius: 5,
                      padding: '3px 6px',
                      fontSize: '0.66rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      flexShrink: 0,
                    }}
                  >
                    {copied ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <div
                    style={{
                      fontSize: '1.25rem',
                      fontWeight: 700,
                      color: result === 'Error' ? '#dc2626' : '#0f172a',
                      fontVariantNumeric: 'tabular-nums',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {screenDisplay}
                  </div>
                </div>
              </div>

              {/* Keypad */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {KEYPAD_BUTTONS.map((btn) => {
                  const isEquals = btn.type === 'equals'
                  const isOp = btn.type === 'op'
                  const isAction = btn.type === 'action'
                  let bg = '#ffffff'
                  let color = '#0f172a'
                  let borderColor = '#e2e8f0'
                  if (isEquals) {
                    bg = '#2563eb'
                    color = '#ffffff'
                    borderColor = '#2563eb'
                  } else if (isOp) {
                    bg = '#eff6ff'
                    color = '#1d4ed8'
                    borderColor = '#bfdbfe'
                  } else if (isAction) {
                    bg = '#f8fafc'
                    color = '#dc2626'
                  }

                  return (
                    <button
                      key={btn.label}
                      type="button"
                      aria-label={btn.ariaLabel || btn.label}
                      onClick={() => {
                        if (btn.action === 'clear') handleClear()
                        else if (btn.action === 'backspace') handleBackspace()
                        else if (btn.action === 'equals') handleEquals()
                        else handleDigitOrOp(btn.value)
                      }}
                      style={{
                        height: 36,
                        borderRadius: 7,
                        border: `1px solid ${borderColor}`,
                        background: bg,
                        color,
                        fontSize: '0.86rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {btn.action === 'backspace' ? <Delete size={15} /> : btn.label}
                    </button>
                  )
                })}
              </div>

              {/* Recent Calculations */}
              {history.length > 0 && (
                <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ fontSize: '0.66rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4, textTransform: 'uppercase' }}>
                    Recent
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {history.map((h, i) => (
                      <button
                        key={`${h.expr}-${i}`}
                        type="button"
                        onClick={() => {
                          setExpr('')
                          setResult(h.res)
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          background: '#f8fafc',
                          border: '1px solid #f1f5f9',
                          borderRadius: 5,
                          padding: '3px 7px',
                          fontSize: '0.7rem',
                          color: '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>{h.expr}</span>
                        <strong style={{ color: '#0f172a' }}>= {h.res}</strong>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Per-Unit Rate Helper */}
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 9 }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>
                  Unit Rate (Price ÷ Quantity)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input
                    type="number"
                    step="any"
                    placeholder="Total Price (₹)"
                    value={rateTotal}
                    onChange={(e) => setRateTotal(e.target.value)}
                    style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: '0.75rem', width: '100%', boxSizing: 'border-box' }}
                  />
                  <input
                    type="number"
                    step="any"
                    placeholder="Quantity"
                    value={rateQty}
                    onChange={(e) => setRateQty(e.target.value)}
                    style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: '0.75rem', width: '100%', boxSizing: 'border-box' }}
                  />
                </div>
                <div style={{ marginTop: 7, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem' }}>
                  <span style={{ color: '#64748b' }}>Per Unit:</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <strong style={{ color: '#1d4ed8' }}>
                      {perUnitValue !== null ? `₹${perUnitValue.toFixed(2)}` : '—'}
                    </strong>
                    {perUnitValue !== null && (
                      <button
                        type="button"
                        onClick={() => handleCopy(perUnitValue.toFixed(2))}
                        style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 4, padding: '1px 6px', fontSize: '0.66rem', cursor: 'pointer', color: '#334155' }}
                      >
                        Copy
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Margin Helper */}
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 9 }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#166534', marginBottom: 6 }}>
                  Margin Quick Check
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input
                    type="number"
                    step="any"
                    placeholder="Buying Cost (₹)"
                    value={buyCost}
                    onChange={(e) => setBuyCost(e.target.value)}
                    style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: '0.75rem', width: '100%', boxSizing: 'border-box', background: '#fff' }}
                  />
                  <input
                    type="number"
                    step="any"
                    placeholder="Selling Price (₹)"
                    value={sellRate}
                    onChange={(e) => setSellRate(e.target.value)}
                    style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: '0.75rem', width: '100%', boxSizing: 'border-box', background: '#fff' }}
                  />
                </div>
                <div style={{ marginTop: 7, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem' }}>
                  <span style={{ color: '#166534' }}>Profit / Margin:</span>
                  <strong style={{ color: marginDiff !== null && marginDiff < 0 ? '#dc2626' : '#15803d' }}>
                    {marginDisplay}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </dialog>
      )}
    </>
  )
}
