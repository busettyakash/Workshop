import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import './ThinkingLoader.css'

const DEFAULT_PHASES = ['Thinking', 'Checking your data', 'Preparing details', 'Writing response']
const RAYS = Array.from({ length: 8 }, (_, i) => i)

const took = (s) => {
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

export default function ThinkingLoader({
  phases: phasesProp = DEFAULT_PHASES,
  interval: intervalProp = 2200,
  phase,
  loop = false,
  done = false,
  doneLabel = (s) => `Thought for ${took(s)}`,
  size = 'md',
  variant = 'pill',
  className,
}) {
  const given = Array.isArray(phasesProp) ? phasesProp.map((p) => String(p ?? '')) : []
  const phases = given.length ? given : DEFAULT_PHASES.slice(0, 1)
  const interval = Number.isFinite(intervalProp) && intervalProp > 0 ? Math.max(intervalProp, 200) : 2200
  const [step, setStep] = useState(0)
  const [started, setStarted] = useState(() => Date.now())
  const [seconds, setSeconds] = useState(null)
  const [liveSec, setLiveSec] = useState(0)

  const elapsed = seconds ?? Math.max(1, Math.round((Date.now() - started) / 1000))
  if (done && seconds === null) setSeconds(elapsed)
  if (!done && seconds !== null) {
    setSeconds(null)
    setStarted(Date.now())
    setLiveSec(0)
    setStep(0)
  }

  useEffect(() => {
    if (done) return undefined
    const tick = window.setInterval(() => {
      setLiveSec(Math.max(0, Math.floor((Date.now() - started) / 1000)))
    }, 1000)
    return () => window.clearInterval(tick)
  }, [done, started])

  useEffect(() => {
    if (done || (phase !== undefined && Number.isFinite(phase)) || phases.length < 2) return undefined
    const id = window.setInterval(() => {
      setStep((s) => {
        if (s + 1 < phases.length) return s + 1
        return loop ? 0 : s
      })
    }, interval)
    return () => window.clearInterval(id)
  }, [done, phase, phases.length, interval, loop])

  const wanted = phase !== undefined && Number.isFinite(phase) ? Math.floor(phase) : step
  const index = Math.min(Math.max(wanted, 0), Math.max(phases.length - 1, 0))
  const resolvedDoneLabel = typeof doneLabel === 'function' ? doneLabel(elapsed) : doneLabel
  const label = String((done ? resolvedDoneLabel : phases[index]) ?? '')

  const [shown, setShown] = useState({ key: 0, text: label })
  const [leaving, setLeaving] = useState(null)
  if (label !== shown.text) {
    setLeaving(shown)
    setShown({ key: shown.key + 1, text: label })
  }

  const root = useRef(null)
  const box = useRef(null)
  const current = useRef(null)
  const measured = useRef(false)
  const [doneAtMount] = useState(done)
  const still = doneAtMount && done && shown.key === 0
  const fit = useCallback(() => {
    const r = root.current
    const b = box.current
    const c = current.current
    if (!r || !b || !c) return
    const full = c.scrollWidth + 1
    const parent = r.parentElement
    const was = { width: b.style.width, transition: b.style.transition }
    b.style.transition = 'none'
    b.style.width = `${full}px`
    const pad = parent ? getComputedStyle(parent) : null
    const inner = parent && pad ? parent.clientWidth - Number.parseFloat(pad.paddingLeft) - Number.parseFloat(pad.paddingRight) : 0
    const room = parent ? Math.floor(inner - (r.offsetWidth - b.offsetWidth)) : full
    b.style.width = was.width
    b.getBoundingClientRect()
    b.style.transition = was.transition
    const cut = room > 0 && full > room
    r.toggleAttribute('data-cut', cut)
    b.style.width = `${cut ? room : full}px`
  }, [])

  useLayoutEffect(() => {
    const b = box.current
    if (!b || still) return
    if (!measured.current) b.style.transition = 'none'
    fit()
    if (!measured.current) {
      b.getBoundingClientRect()
      b.style.transition = ''
      measured.current = true
    }
  }, [shown.key, still, fit])

  useEffect(() => {
    const parent = root.current?.parentElement
    if (still || !parent || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => fit())
    ro.observe(parent)
    return () => ro.disconnect()
  }, [still, fit])

  return (
    <span
      ref={root}
      className={['ui-tlc', className].filter(Boolean).join(' ')}
      data-size={size}
      data-variant={variant}
      data-done={done || undefined}
      data-still={still || undefined}
      role="status"
      aria-live="polite"
    >
      <span className="ui-tlc__icon" aria-hidden="true">
        <svg className="ui-tlc__spinner" viewBox="0 0 16 16">
          {RAYS.map((i) => (
            <line
              key={i}
              x1="8"
              y1="1.75"
              x2="8"
              y2="4.75"
              transform={`rotate(${i * 45} 8 8)`}
              style={{ animationDelay: `${(i - 8) * 100}ms` }}
            />
          ))}
        </svg>
        <svg className="ui-tlc__check" viewBox="0 0 16 16">
          <path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength={1} />
        </svg>
      </span>

      <span ref={box} className="ui-tlc__text">
        {leaving && (
          <span
            key={leaving.key}
            className="ui-tlc__label ui-tlc__label--out"
            aria-hidden="true"
            dir="auto"
            onAnimationEnd={() => setLeaving(null)}
          >
            {leaving.text}
          </span>
        )}
        <span
          key={shown.key}
          ref={current}
          className={['ui-tlc__label', shown.key > 0 && 'ui-tlc__label--in', !done && 'ui-tlc__shine'].filter(Boolean).join(' ')}
          data-text={shown.text}
          title={shown.text}
          dir="auto"
        >
          {shown.text}
        </span>
      </span>
      {!done && (
        <span className="ui-tlc__timer" aria-hidden="true">
          {took(liveSec)}
        </span>
      )}
    </span>
  )
}
