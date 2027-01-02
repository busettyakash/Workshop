import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'

/*
 * TestimonialWall – self-contained scrolling masonry wall of customer quotes (adapted from affectUI).
 * Deals quotes into 3/2/1 columns measured on the container, wraps seamlessly via requestAnimationFrame,
 * pauses on hover/focus, supports pointer drag with inertia and touch hold-to-read.
 */

const PACE = [1, -0.84, 1.12]
const START = [0, 0.42, 0.18]
const SUFFIX = /^(jr|sr|i{1,3}|iv|v|vi|phd|md|esq)\.?,?$/i

const mod = (n, m) => (m > 0 ? ((n % m) + m) % m : 0)
const clamp = (n, a, b) => Math.min(b, Math.max(a, n))
const fit = (width, max) => {
  let target = 1
  if (width >= 740) target = 3
  else if (width >= 480) target = 2
  return Math.min(max, target)
}

const firstChar = (word) => (
  (typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter().segment(word)[Symbol.iterator]().next().value?.segment
    : Array.from(word)[0]) ?? ''
)

const initials = (name) => {
  const words = String(name || '').split(/\s+/).filter(Boolean)
  const named = words.filter((w) => /^\p{L}/u.test(w))
  const list = named.length ? named : words
  const core = list.length > 1 ? list.filter((w, i) => i === 0 || !SUFFIX.test(w)) : list
  const picked = core.length > 1 ? [core[0], core.at(-1)] : core
  return picked.map((p) => firstChar(p).toUpperCase()).join('') || '?'
}

const showFull = (e) => {
  const el = e.currentTarget
  const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
  el.title = cut ? (el.textContent ?? '') : ''
}

function ensureStyles() {
  if (typeof document === 'undefined') return
  if (document.getElementById('ui-testimonial-wall-styles')) return
  const style = document.createElement('style')
  style.id = 'ui-testimonial-wall-styles'
  style.textContent = css
  document.head.appendChild(style)
}

function Avatar({ src, name }) {
  const [broken, setBroken] = useState(null)
  return src && broken !== src ? (
    <img
      className="ui-tw__avatar"
      src={src}
      alt=""
      width={36}
      height={36}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setBroken(src)}
    />
  ) : (
    <span className="ui-tw__avatar ui-tw__avatar--initials" aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export default function TestimonialWall({
  items = [],
  columns = 3,
  speed = 28,
  pauseOnHover = true,
  label = 'What customers say',
  className,
}) {
  useEffect(() => {
    ensureStyles()
  }, [])

  const root = useRef(null)
  const cols = useRef([])
  const tracks = useRef([])
  const sets = useRef([])
  const state = useRef([])
  const hover = useRef([])
  const hold = useRef([])
  const focus = useRef([])
  const [fitCount, setFitCount] = useState(columns)
  const count = Math.max(1, Math.min(fitCount, items.length || 1))
  const [copies, setCopies] = useState([])
  const [reduced, setReduced] = useState(false)

  const dealt = Array.from({ length: count }, (_, c) => items.filter((_, i) => i % count === c))

  const live = useRef({ speed, pauseOnHover, count })
  useEffect(() => {
    live.current = { speed, pauseOnHover, count }
  }, [speed, pauseOnHover, count])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useLayoutEffect(() => {
    const el = root.current
    if (!el) return undefined
    const measure = () => setFitCount(fit(el.clientWidth, columns))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [columns])

  useEffect(() => {
    if (reduced || !items.length) return undefined
    const measure = () => {
      const next = dealt.map((_, i) => {
        const set = sets.current[i]
        const col = cols.current[i]
        if (!set || !col) return 2
        const scale = col.getBoundingClientRect().height / (col.offsetHeight || 1) || 1
        const h = set.getBoundingClientRect().height / scale
        const s = (state.current[i] ??= { y: h * (START[i] ?? 0), v: 0, h, drag: null, seek: 0 })
        if (s.h > 0 && h > 0 && s.h !== h) s.y = (s.y / s.h) * h
        s.h = h
        return h > 0 ? Math.min(12, Math.ceil(col.clientHeight / h) + 1) : 2
      })
      state.current.length = dealt.length
      setCopies((prev) => (prev.length === next.length && prev.every((c, i) => c === next[i]) ? prev : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    for (const el of [...sets.current.slice(0, count), ...cols.current.slice(0, count)]) {
      if (el) ro.observe(el)
    }
    return () => ro.disconnect()
  }, [reduced, count, items])

  useEffect(() => {
    const el = root.current
    if (reduced || !el || !items.length) return undefined
    let raf = 0
    let last = 0
    let visible = false

    const frame = (now) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      const { speed: spd, pauseOnHover: poh, count: cnt } = live.current
      for (let i = 0; i < cnt; i++) {
        const s = state.current[i]
        const track = tracks.current[i]
        if (!s || !track || s.h <= 0) continue
        const pace = cnt === 1 ? 1 : PACE[i % 3]
        const stopped = hold.current[i] || focus.current[i] || (poh && hover.current[i])
        if (!s.drag) {
          const target = stopped ? 0 : spd * pace
          const fling = Math.abs(s.v - target) > Math.max(120, spd * 2)
          let tau = 0.7
          if (fling) tau = 0.55
          else if (stopped) tau = 0.32
          s.v += (target - s.v) * (1 - Math.exp(-dt / tau))
          s.y += s.v * dt
          if (s.seek) {
            const step = s.seek * (1 - Math.exp(-dt / 0.12))
            s.y += step
            s.seek = Math.abs(s.seek - step) < 0.5 ? 0 : s.seek - step
          }
        }
        s.y = focus.current[i] ? clamp(s.y, -s.h, s.h * 2) : mod(s.y, s.h)
        track.style.transform = `translate3d(0, ${-(s.h + s.y)}px, 0)`
      }
      raf = visible ? requestAnimationFrame(frame) : 0
    }

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible && !raf) {
        last = 0
        raf = requestAnimationFrame(frame)
      }
    })
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [reduced, items.length])

  const onPointerDown = (i) => (e) => {
    const s = state.current[i]
    if (!s) return
    if (e.pointerType === 'touch') {
      hold.current[i] = true
      return
    }
    if (e.button !== 0) return
    s.drag = { id: e.pointerId, lastY: e.clientY, lastT: e.timeStamp, moved: 0, captured: false }
    s.v = 0
  }

  const onPointerMove = (i) => (e) => {
    const s = state.current[i]
    const d = s?.drag
    if (!s || !d || d.id !== e.pointerId) return
    const col = e.currentTarget
    const scale = col.getBoundingClientRect().height / (col.offsetHeight || 1) || 1
    const dy = (e.clientY - d.lastY) / scale
    const dt = Math.max(1, e.timeStamp - d.lastT) / 1000
    d.moved += Math.abs(dy)
    if (!d.captured && d.moved > 4) {
      d.captured = true
      col.setPointerCapture(e.pointerId)
      col.dataset.dragging = ''
    }
    s.y -= dy
    s.v = s.v * 0.6 + (-dy / dt) * 0.4
    d.lastY = e.clientY
    d.lastT = e.timeStamp
  }

  const onPointerUp = (i) => (e) => {
    hold.current[i] = false
    const s = state.current[i]
    const d = s?.drag
    if (!s || !d || d.id !== e.pointerId) return
    if (e.timeStamp - d.lastT > 80) s.v = 0
    s.v = clamp(s.v, -2400, 2400)
    s.drag = null
    delete e.currentTarget.dataset.dragging
    if (d.captured) {
      const col = e.currentTarget
      const stop = (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      }
      col.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => col.removeEventListener('click', stop, { capture: true }), 0)
    }
  }

  const onFocusCard = (i) => (e) => {
    const s = state.current[i]
    const col = cols.current[i]
    if (reduced || !s || !col || s.h <= 0 || !e.currentTarget.matches(':focus-visible')) return
    const li = e.currentTarget.parentElement
    const top = li.offsetTop
    const h = e.currentTarget.offsetHeight
    const viewH = col.clientHeight
    const pad = Math.min(56, viewH * 0.12)
    s.y = [s.y - s.h, s.y, s.y + s.h].reduce((best, y) => (
      Math.abs(top - y - viewH / 2) < Math.abs(top - best - viewH / 2) ? y : best
    ), s.y)
    const at = top - s.y
    if (h > viewH - pad * 2 || at < pad) s.seek = at - pad
    else if (at + h > viewH - pad) s.seek = at + h - (viewH - pad)
    else s.seek = 0
  }

  const card = (t, i, interactive, key) => {
    const meta = [t.role?.trim(), t.company?.trim()].filter(Boolean).join('\u00a0· ')
    const stars = t.rating ? clamp(Math.round(t.rating), 1, 5) : 0
    return (
      <li key={key} className="ui-tw__item">
        <figure
          className="ui-tw__card"
          tabIndex={interactive ? 0 : undefined}
          onFocus={interactive ? onFocusCard(i) : undefined}
        >
          {stars && Number.isFinite(stars) ? (
            <div className="ui-tw__stars" role="img" aria-label={`Rated ${stars} out of 5`}>
              {Array.from({ length: 5 }, (_, n) => (
                <svg key={n} viewBox="0 0 16 16" aria-hidden="true" data-on={n < stars || undefined}>
                  <path d="M8 1.6l1.9 3.95 4.35.6-3.17 3.03.78 4.32L8 11.43 4.14 13.5l.78-4.32L1.75 6.15l4.35-.6L8 1.6z" />
                </svg>
              ))}
            </div>
          ) : null}
          {t.quote?.trim() && (
            <blockquote className="ui-tw__quote">
              <p dir="auto" onPointerEnter={showFull}>{t.quote.trim()}</p>
            </blockquote>
          )}
          <figcaption className="ui-tw__who">
            <Avatar src={t.avatar} name={t.name} />
            <span className="ui-tw__id">
              <span className="ui-tw__name">
                <span className="ui-tw__name-text" dir="auto" onPointerEnter={showFull}>{String(t.name || '').trim()}</span>
                {t.verified ? (
                  <svg className="ui-tw__verified" viewBox="0 0 16 16" role="img" aria-label="Verified customer">
                    <circle cx="8" cy="8" r="7" />
                    <path d="M5.2 8.1l1.9 1.9 3.7-3.8" fill="none" stroke="var(--ui-tw-card)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : null}
              </span>
              {meta ? <span className="ui-tw__meta" dir="auto" onPointerEnter={showFull}>{meta}</span> : null}
            </span>
          </figcaption>
        </figure>
      </li>
    )
  }

  const cls = ['ui-tw', className].filter(Boolean).join(' ')

  return (
    <section
      ref={root}
      className={cls}
      aria-label={label}
      data-cols={count}
      data-static={reduced || undefined}
      style={{ '--ui-tw-cols': count }}
      data-empty={items.length === 0 || undefined}
    >
      {items.length === 0 && <p className="ui-tw__empty">No quotes yet</p>}
      {items.length > 0 && dealt.map((list, i) => {
        const colKey = `col-${count}-${i}`
        return reduced ? (
          <div key={colKey} className="ui-tw__col">
            <ul className="ui-tw__set">{list.map((t, n) => card(t, i, true, `${t.name}-${n}`))}</ul>
          </div>
        ) : (
          <div
            key={colKey}
            ref={(n) => { cols.current[i] = n }}
            className="ui-tw__col"
            onPointerEnter={(e) => { if (e.pointerType !== 'touch') hover.current[i] = true }}
            onPointerLeave={() => { hover.current[i] = false }}
            onPointerDown={onPointerDown(i)}
            onPointerMove={onPointerMove(i)}
            onPointerUp={onPointerUp(i)}
            onPointerCancel={onPointerUp(i)}
            onFocus={(e) => { focus.current[i] = e.target.matches(':focus-visible') }}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) focus.current[i] = false }}
          >
            <div
              ref={(n) => { tracks.current[i] = n }}
              className="ui-tw__track"
              style={{ transform: 'translate3d(0, 0, 0)' }}
            >
              {Array.from({ length: 1 + Math.max(2, copies[i] ?? 2) }, (_, c) => {
                const real = c === 1
                return (
                  <ul
                    key={real ? 'real' : c}
                    ref={real ? (n) => { sets.current[i] = n } : undefined}
                    className="ui-tw__set"
                    aria-hidden={!real || undefined}
                    inert={!real || undefined}
                  >
                    {list.map((t, n) => card(t, i, real, `${c}-${n}`))}
                  </ul>
                )
              })}
            </div>
          </div>
        )
      })}
    </section>
  )
}

const css = `
.ui-tw {
  --ui-tw-card: var(--aui-surface, #ffffff);
  --ui-tw-line: var(--aui-border, #ececec);
  --ui-tw-ink: var(--aui-ink, #171717);
  --ui-tw-text: var(--aui-ink, #404040);
  --ui-tw-muted: var(--aui-muted, #8f8f8f);
  --ui-tw-faint: var(--aui-placeholder, #b5b5b5);
  --ui-tw-star: #a3a3a8;
  --ui-tw-star-off: #e2e2e5;
  --ui-tw-initials: #f0f0f1;
  --ui-tw-shadow: var(--aui-shadow-card, 0 0 0 1px var(--ui-tw-line), 0 1px 2px rgba(0, 0, 0, 0.04));
  --ui-tw-lift: 0 0 0 1px var(--ui-tw-line), 0 2px 4px rgba(0, 0, 0, 0.03), 0 12px 28px -10px rgba(0, 0, 0, 0.14);
  --ui-tw-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --ui-tw-gap: 16px;
  --ui-tw-fade: 96px;
  --ui-tw-dim: 0.62;
  --ui-tw-ease: var(--aui-ease, cubic-bezier(0.22, 1, 0.36, 1));
  container-type: inline-size;
  display: grid;
  grid-template-columns: repeat(var(--ui-tw-cols, 3), minmax(0, 1fr));
  grid-template-rows: minmax(0, 1fr);
  gap: var(--ui-tw-gap);
  width: 100%;
  min-width: 0;
  height: var(--ui-tw-height, 600px);
  padding-inline: 12px;
  box-sizing: border-box;
  overflow: hidden;
  contain: layout paint style;
  -webkit-mask-image: linear-gradient(180deg, transparent, #000 var(--ui-tw-fade), #000 calc(100% - var(--ui-tw-fade)), transparent);
  mask-image: linear-gradient(180deg, transparent, #000 var(--ui-tw-fade), #000 calc(100% - var(--ui-tw-fade)), transparent);
  font-family: var(--font-body, "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  -webkit-font-smoothing: antialiased;
}
.ui-tw[data-empty] { display: grid; place-items: center; height: auto; min-height: 160px; -webkit-mask-image: none; mask-image: none; }
.ui-tw__empty { margin: 0; font-size: 14px; color: var(--ui-tw-muted); }
.ui-tw__col { position: relative; min-width: 0; min-height: 0; height: 100%; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ui-tw__col[data-dragging] { cursor: grabbing; }
.ui-tw__track { will-change: transform; backface-visibility: hidden; -webkit-backface-visibility: hidden; transform: translate3d(0, 0, 0); }
.ui-tw__set { position: relative; display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.ui-tw__item { margin-bottom: var(--ui-tw-gap); }
.ui-tw__card { display: flex; flex-direction: column; gap: 14px; margin: 0; padding: 18px 20px 18px; border-radius: var(--aui-radius-lg, 16px); background: var(--ui-tw-card); box-shadow: var(--ui-tw-shadow); color: var(--ui-tw-text); backface-visibility: hidden; -webkit-backface-visibility: hidden; transition: box-shadow 220ms var(--ui-tw-ease), opacity 220ms var(--ui-tw-ease); }
.ui-tw__card:focus { outline: none; }
.ui-tw__card:focus-visible { outline: 2px solid var(--ui-tw-focus); outline-offset: 2px; }
.ui-tw__stars { display: flex; gap: 2px; margin-bottom: -4px; }
.ui-tw__stars svg { width: 13px; height: 13px; fill: var(--ui-tw-star-off); }
.ui-tw__stars svg[data-on] { fill: var(--ui-tw-star); }
.ui-tw__quote { margin: 0; }
.ui-tw__quote p { margin: 0; font-size: 14px; line-height: 1.6; letter-spacing: -0.006em; text-wrap: pretty; overflow-wrap: break-word; white-space: pre-line; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 10; line-clamp: 10; overflow: hidden; }
.ui-tw__who { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ui-tw__avatar { flex: none; width: 36px; height: 36px; border-radius: 50%; object-fit: cover; background: var(--ui-tw-initials); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.05); pointer-events: none; }
.ui-tw__avatar--initials { display: grid; place-items: center; font-size: 12.5px; font-weight: 600; letter-spacing: 0.01em; color: var(--ui-tw-muted); }
.ui-tw__id { display: grid; gap: 1px; min-width: 0; }
.ui-tw__name { display: flex; align-items: flex-start; gap: 5px; min-width: 0; font-size: 13.5px; font-weight: 500; line-height: 18px; color: var(--ui-tw-ink); }
.ui-tw__name-text { display: -webkit-box; min-width: 0; overflow: hidden; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
.ui-tw__verified { flex: none; margin-top: 2px; width: 14px; height: 14px; fill: var(--ui-tw-faint); }
.ui-tw__meta { min-width: 0; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; font-size: 12.5px; line-height: 17px; color: var(--ui-tw-muted); }
@media (hover: hover) {
  .ui-tw__col:not([data-dragging]) .ui-tw__card:hover { box-shadow: var(--ui-tw-lift); }
  .ui-tw:has(.ui-tw__col:not([data-dragging]) .ui-tw__card:hover) .ui-tw__card:not(:hover) { opacity: var(--ui-tw-dim); }
}
.ui-tw__card:focus-visible { box-shadow: var(--ui-tw-lift); }
@container (max-width: 479px) {
  .ui-tw__card { padding: 18px 18px 18px; }
  .ui-tw__quote p { font-size: 15px; line-height: 1.58; }
}
@container (max-width: 739px) {
  .ui-tw__col { --ui-tw-gap: 14px; }
}
.ui-tw[data-static] { height: auto; grid-template-rows: auto; overflow: visible; -webkit-mask-image: none; mask-image: none; }
.ui-tw[data-static] .ui-tw__col { height: auto; cursor: auto; user-select: auto; -webkit-user-select: auto; }
@media (prefers-reduced-motion: reduce) { .ui-tw__card { transition: none; } }
:where(.dark, [data-theme="dark"]) .ui-tw {
  --ui-tw-card: var(--aui-surface, #19191b);
  --ui-tw-line: var(--aui-border, #2a2a2e);
  --ui-tw-ink: var(--aui-ink, #ededed);
  --ui-tw-text: var(--aui-ink, #c8c8cc);
  --ui-tw-muted: var(--aui-muted, #8b8b92);
  --ui-tw-faint: var(--aui-placeholder, #6b6b72);
  --ui-tw-star: #7a7a82;
  --ui-tw-star-off: #2f2f34;
  --ui-tw-initials: #232327;
  --ui-tw-shadow: var(--aui-shadow-card, 0 0 0 1px var(--ui-tw-line));
  --ui-tw-lift: 0 0 0 1px #34343a, 0 12px 28px -10px rgba(0, 0, 0, 0.6);
  --ui-tw-focus: var(--aui-focus, rgba(77, 141, 255, 0.8));
}
:where(.dark, [data-theme="dark"]) .ui-tw__avatar { box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.06); }
`
