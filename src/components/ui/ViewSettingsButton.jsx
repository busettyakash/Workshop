import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import './ToolbarControls.css'

const ViewSettingsButton = forwardRef(function ViewSettingsButton({
  label = 'View settings',
  active = false,
  onClick,
  children,
}, ref) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  const triggerRef = useRef(null)

  useImperativeHandle(ref, () => ({
    open() {
      if (children) setOpen(true)
      requestAnimationFrame(() => triggerRef.current?.focus())
    },
    focus() {
      triggerRef.current?.focus()
    },
  }), [children])

  useEffect(() => {
    if (!open) return undefined
    const handleOutside = (e) => {
      if (e.target?.closest?.('.ui-dpkc__panel')) return
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('focusin', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('focusin', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [open])

  const handleToggle = () => {
    if (children) {
      setOpen((prev) => !prev)
    } else if (typeof onClick === 'function') {
      onClick()
    }
  }

  return (
    <div className="ws-vs-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`ws-vs-btn ${active || open ? 'is-active' : ''}`}
        aria-expanded={children ? open : undefined}
        onClick={handleToggle}
      >
        <SlidersHorizontal size={14} />
        <span>{label}</span>
        {active && <span className="ws-vs-dot" aria-hidden="true" />}
      </button>

      {children && open && (
        <div className="ws-vs-popover">
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  )
})

export default ViewSettingsButton
