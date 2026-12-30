import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { List, Kanban } from 'lucide-react'
import './ListLayoutToggle.css'

const STORAGE_PREFIX = 'ws_list_layout:'

const OPTIONS = [
  { value: 'table', label: 'List', Icon: List },
  { value: 'cards', label: 'Board', Icon: Kanban },
]

function getInitialLayout(storageKey) {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved === 'table' || saved === 'cards') return saved
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) {
    return 'cards'
  }
  return 'table'
}

/* Smooth sliding-pill List / Board switch (per-page persisted).
   Shows only on pages that render table.attio-table.ws-mobile-cards. */
export default function ListLayoutToggle() {
  const { pathname } = useLocation()
  const storageKey = `${STORAGE_PREFIX}${pathname}`
  const [layoutState, setLayoutState] = useState(() => ({
    key: storageKey,
    value: getInitialLayout(storageKey),
  }))
  const layout = layoutState.key === storageKey ? layoutState.value : getInitialLayout(storageKey)
  const [hasList, setHasList] = useState(false)

  const trackRef = useRef(null)
  const pillRef = useRef(null)
  const btnRefs = useRef({})
  const placedRef = useRef(false)

  useEffect(() => {
    setLayoutState((prev) => (prev.key === storageKey ? prev : {
      key: storageKey,
      value: getInitialLayout(storageKey),
    }))
  }, [storageKey])

  useEffect(() => {
    document.body.classList.toggle('ws-list-view-cards', layout === 'cards')
    if (layoutState.key !== storageKey) return
    try {
      localStorage.setItem(layoutState.key, layoutState.value)
    } catch {
      // ignore storage errors
    }
  }, [layout, layoutState.key, layoutState.value, storageKey])

  useEffect(() => {
    const check = () => {
      const found = Boolean(document.querySelector('table.attio-table.ws-mobile-cards'))
      setHasList((prev) => (prev === found ? prev : found))
    }
    check()
    const root = document.getElementById('root') || document.body
    const observer = new MutationObserver(check)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!hasList) {
      placedRef.current = false
      return
    }
    const track = trackRef.current
    const pill = pillRef.current
    const activeBtn = btnRefs.current[layout]
    if (!track || !pill || !activeBtn) return

    const x = activeBtn.offsetLeft
    const w = activeBtn.offsetWidth
    const instant = !placedRef.current
    const prevLeft = Number.parseFloat(pill.style.left) || 0

    if (!instant && x !== prevLeft) {
      pill.dataset.dir = x > prevLeft ? 'right' : 'left'
    }
    if (instant) {
      pill.style.transition = 'none'
    }
    pill.style.opacity = '1'
    pill.style.left = `${x}px`
    pill.style.right = `${track.clientWidth - x - w}px`

    if (instant) {
      placedRef.current = true
      pill.getBoundingClientRect()
      pill.style.transition = ''
    }
  }, [layout, hasList])

  const selectLayout = (nextValue) => {
    setLayoutState({ key: storageKey, value: nextValue })
  }

  const onKeyDown = (e) => {
    const focusedValue = e.target?.getAttribute?.('data-layout-value') || layout
    const currentIdx = Math.max(0, OPTIONS.findIndex((o) => o.value === focusedValue))
    let nextIdx = null
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (currentIdx - 1 + OPTIONS.length) % OPTIONS.length
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (currentIdx + 1) % OPTIONS.length
    } else if (e.key === 'Home') {
      nextIdx = 0
    } else if (e.key === 'End') {
      nextIdx = OPTIONS.length - 1
    }
    if (nextIdx === null) return
    e.preventDefault()
    const nextValue = OPTIONS[nextIdx].value
    selectLayout(nextValue)
    btnRefs.current[nextValue]?.focus()
  }

  if (!hasList) return null

  return (
    <div className="ws-list-layout-toggle" role="radiogroup" aria-label="View layout">
      <div ref={trackRef} className="ws-list-layout-track" onKeyDown={onKeyDown}>
        <span ref={pillRef} className="ws-list-layout-pill" aria-hidden="true" />
        {OPTIONS.map(({ value, label, Icon }) => {
          const active = layout === value
          return (
            <button
              key={value}
              ref={(el) => { btnRefs.current[value] = el }}
              type="button"
              role="radio"
              aria-checked={active}
              data-layout-value={value}
              tabIndex={active ? 0 : -1}
              className={`ws-list-layout-btn ${active ? 'is-active' : ''}`}
              onClick={() => selectLayout(value)}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
