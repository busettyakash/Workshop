import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Search, ArrowRight, Command } from 'lucide-react'
import { useAppSelector } from '../../redux/hooks'
import { selectUser } from '../../redux/slices/authSlice'
import { hasModulePermission } from '../../utils/permissionUtils'
import './CommandPalette.css'

const COMMANDS = [
  { id: 'home', label: 'Dashboard', hint: 'Go to workspace overview', path: '/dashboard', module: 'dashboard' },
  { id: 'billing', label: 'Billing', hint: 'View all GST invoices', path: '/billing', module: 'billing' },
  { id: 'new-bill', label: 'New Bill', hint: 'Create a GST invoice', path: '/billing/new', module: 'billing' },
  { id: 'quotes', label: 'Quotes', hint: 'Manage quotations', path: '/quotes', module: 'quotes' },
  { id: 'products', label: 'Products', hint: 'Inventory & stock SKUs', path: '/products', module: 'products' },
  { id: 'import-stock', label: 'Import Stock', hint: 'Purchase lots & stock entry', path: '/import-stock', module: 'import_stock' },
  { id: 'paid', label: 'Paid Bills', hint: 'Collected invoices', path: '/paid', module: 'paid' },
  { id: 'unpaid', label: 'Unpaid Bills', hint: 'Pending & overdue invoices', path: '/unpaid', module: 'unpaid' },
  { id: 'people', label: 'People', hint: 'Customers & suppliers', path: '/people', module: 'people' },
  { id: 'reports', label: 'Reports', hint: 'Sales, purchase & margin reports', path: '/reports', module: 'reports' },
  { id: 'workflows', label: 'Workflows', hint: 'Automations & triggers', path: '/workflows', module: 'workflows' },
  { id: 'emails', label: 'Emails', hint: 'Inbox & sent messages', path: '/emails', module: 'emails' },
  { id: 'notes', label: 'Notes', hint: 'Workspace notes', path: '/notes', module: 'notes' },
  { id: 'settings', label: 'Settings', hint: 'Shop profile, templates & team', path: '/settings', module: 'settings' },
]

export default function CommandPalette() {
  const navigate = useNavigate()
  const user = useAppSelector(selectUser)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef(null)
  const dialogRef = useRef(null)
  const openerRef = useRef(null)
  const optionRefs = useRef([])

  const accessibleCommands = useMemo(
    () => COMMANDS.filter((cmd) => !cmd.module || hasModulePermission(cmd.module, user?.permissions, user?.role)),
    [user]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return accessibleCommands
    return accessibleCommands.filter(
      (cmd) => cmd.label.toLowerCase().includes(q) || cmd.hint.toLowerCase().includes(q)
    )
  }, [accessibleCommands, query])

  useEffect(() => {
    setActiveIdx((i) => (filtered.length ? Math.min(i, filtered.length - 1) : 0))
  }, [filtered.length])

  const closePalette = useCallback((restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus && openerRef.current?.isConnected && typeof openerRef.current.focus === 'function') {
      const target = openerRef.current
      openerRef.current = null
      window.requestAnimationFrame(() => target.focus())
    } else {
      openerRef.current = null
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (open) {
          closePalette(true)
        } else {
          openerRef.current = document.activeElement
          setQuery('')
          setActiveIdx(0)
          setOpen(true)
        }
      } else if (e.key === 'Escape' && open && !e.isComposing) {
        e.preventDefault()
        closePalette(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, closePalette])

  useEffect(() => {
    if (open) {
      window.requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  useEffect(() => {
    if (!open || !filtered[activeIdx]) return
    optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIdx, filtered])

  if (!open) return null

  const activeCmd = filtered[activeIdx]
  const activeOptionId = activeCmd ? `ws-cmd-opt-${activeCmd.id}` : undefined

  const runCommand = (cmd) => {
    if (!cmd) return
    closePalette(false)
    navigate(cmd.path)
  }

  const handleDialogKeyDown = (e) => {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusables = dialogRef.current.querySelectorAll(
      'input:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'
    )
    if (focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const handleInputKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
    } else if (e.key === 'Enter' && activeCmd) {
      e.preventDefault()
      runCommand(activeCmd)
    }
  }

  return (
    <div
      className="ws-cmd-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePalette(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') closePalette(true)
      }}
    >
      <dialog
        ref={dialogRef}
        open
        className="ws-cmd-dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={handleDialogKeyDown}
      >
        <div className="ws-cmd-search">
          <Search size={16} color="#64748b" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="ws-cmd-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Jump to a page or action..."
            aria-label="Search commands"
          />
          <kbd className="ws-cmd-kbd">ESC</kbd>
        </div>

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          style={{
            position: 'absolute',
            width: 1,
            height: 1,
            padding: 0,
            margin: -1,
            overflow: 'hidden',
            clip: 'rect(0, 0, 0, 0)',
            whiteSpace: 'nowrap',
            border: 0,
          }}
        >
          {filtered.length === 0 ? 'No matching commands found.' : ''}
        </div>

        <ul id="ws-cmd-listbox" className="ws-cmd-list" role="listbox" aria-label="Workspace commands">
          {filtered.length === 0 ? (
            <li className="ws-cmd-empty" aria-hidden="true">No matching commands found.</li>
          ) : (
            filtered.map((cmd, idx) => (
              <li
                key={cmd.id}
                id={`ws-cmd-opt-${cmd.id}`}
                ref={(el) => { optionRefs.current[idx] = el }}
                role="option"
                aria-selected={idx === activeIdx}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  className={`ws-cmd-item ${idx === activeIdx ? 'is-active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => runCommand(cmd)}
                >
                  <div>
                    <div className="ws-cmd-label">{cmd.label}</div>
                    <div className="ws-cmd-hint">{cmd.hint}</div>
                  </div>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </li>
            ))
          )}
        </ul>

        <div className="ws-cmd-footer">
          <span className="ws-cmd-tip">
            <Command size={11} aria-hidden="true" />K to toggle
          </span>
          <span className="ws-cmd-tip">↑↓ navigate · ↵ open</span>
        </div>
      </dialog>
    </div>
  )
}
