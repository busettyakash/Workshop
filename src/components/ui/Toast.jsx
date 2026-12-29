import React, { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { useAppDispatch } from '../../redux/hooks'
import { selectToasts, removeToast, addToast } from '../../redux/slices/uiSlice'
import { CheckCircle2, XCircle, AlertTriangle, Info, Loader2, X } from 'lucide-react'
import './Toast.css'

const ICONS = {
  success: <CheckCircle2 size={16} strokeWidth={2} />,
  error: <XCircle size={16} strokeWidth={2} />,
  warning: <AlertTriangle size={16} strokeWidth={2} />,
  info: <Info size={16} strokeWidth={2} />,
  loading: <Loader2 size={16} strokeWidth={2} className="ws-toast-spin" />,
}

function Toast({ toast, index, total, expanded }) {
  const dispatch = useAppDispatch()

  useEffect(() => {
    if (toast.type === 'loading' && !toast.duration) return undefined
    const timer = setTimeout(() => dispatch(removeToast(toast.id)), toast.duration || 4000)
    return () => clearTimeout(timer)
  }, [dispatch, toast.id, toast.duration, toast.type])

  const depth = total - 1 - index
  const clampedDepth = Math.min(depth, 3)
  const scale = expanded ? 1 : 1 - clampedDepth * 0.045
  const translateY = expanded ? -depth * 76 : -clampedDepth * 9
  let opacity = 1
  if (!expanded) {
    opacity = depth > 2 ? 0 : 1 - clampedDepth * 0.18
  }

  const title = toast.title || toast.message
  const description = toast.title ? toast.message : toast.description
  const Wrapper = toast.type === 'error' ? 'div' : 'output'
  const roleAttr = toast.type === 'error' ? { role: 'alert' } : {}

  return (
    <Wrapper
      className={`ws-toast ws-toast--${toast.type || 'info'}`}
      {...roleAttr}
      style={{
        zIndex: total - depth,
        transform: `translate3d(0, ${translateY}px, 0) scale(${scale})`,
        opacity,
        pointerEvents: expanded || depth === 0 ? 'auto' : 'none',
      }}
    >
      <span className="ws-toast-icon" aria-hidden="true">
        {ICONS[toast.type] || ICONS.info}
      </span>
      <div className="ws-toast-body">
        <p className="ws-toast-title">{title}</p>
        {description && <p className="ws-toast-desc">{description}</p>}
      </div>
      <button
        type="button"
        className="ws-toast-close"
        onClick={() => dispatch(removeToast(toast.id))}
        aria-label="Dismiss notification"
      >
        <X size={13} />
      </button>
    </Wrapper>
  )
}

export default function ToastContainer() {
  const dispatch = useAppDispatch()
  const toasts = useSelector(selectToasts)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    try {
      const flash = sessionStorage.getItem('flash_toast')
      if (flash) {
        sessionStorage.removeItem('flash_toast')
        const parsed = JSON.parse(flash)
        if (parsed?.message) {
          dispatch(addToast(parsed))
        }
      }
    } catch (e) {
      console.warn('Could not parse flash toast', e)
    }
  }, [dispatch])

  if (!toasts.length) return null

  return (
    <div
      className="ws-toast-container"
      aria-live="polite"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={() => setExpanded(false)}
    >
      {toasts.map((t, i) => (
        <Toast
          key={t.id}
          toast={t}
          index={i}
          total={toasts.length}
          expanded={expanded}
        />
      ))}
    </div>
  )
}
