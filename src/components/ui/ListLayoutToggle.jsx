import { useEffect, useState } from 'react'
import { LayoutGrid, Table2 } from 'lucide-react'
import './ListLayoutToggle.css'

const STORAGE_KEY = 'ws_list_layout'

function getInitialLayout() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'table' || saved === 'cards') return saved
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) {
    return 'cards'
  }
  return 'table'
}

/* Shared table / card switch. It sits beside the View settings button and
   shows only on pages that have a list table (attio-table.ws-mobile-cards). */
export default function ListLayoutToggle() {
  const [layout, setLayout] = useState(getInitialLayout)
  const [hasList, setHasList] = useState(false)

  useEffect(() => {
    document.body.classList.toggle('ws-list-view-cards', layout === 'cards')
    try {
      localStorage.setItem(STORAGE_KEY, layout)
    } catch {
      // ignore storage errors
    }
  }, [layout])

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

  if (!hasList) return null

  return (
    <div className="ws-list-layout-toggle" role="group" aria-label="List layout">
      <button
        type="button"
        className={`ws-list-layout-btn ${layout === 'table' ? 'is-active' : ''}`}
        aria-pressed={layout === 'table'}
        onClick={() => setLayout('table')}
      >
        <Table2 size={14} aria-hidden="true" />
        Table
      </button>
      <button
        type="button"
        className={`ws-list-layout-btn ${layout === 'cards' ? 'is-active' : ''}`}
        aria-pressed={layout === 'cards'}
        onClick={() => setLayout('cards')}
      >
        <LayoutGrid size={14} aria-hidden="true" />
        Cards
      </button>
    </div>
  )
}
