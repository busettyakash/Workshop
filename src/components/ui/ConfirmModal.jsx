import React, { useEffect, useRef } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import './ConfirmModal.css'

export default function ConfirmModal({
  isOpen,
  title = 'Confirm Action',
  message = 'Are you sure you want to perform this action?',
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  confirmBg = '#dc2626',
  confirmHoverBg = '#b91c1c',
  icon = null,
  onConfirm,
  onCancel,
}) {
  const dialogRef = useRef(null)
  const previousFocusRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    previousFocusRef.current = document.activeElement
    dialogRef.current?.focus()
    return () => previousFocusRef.current?.focus?.()
  }, [isOpen])

  if (!isOpen) return null

  return (
    <dialog
      open
      className="ws-modal-backdrop ws-confirm-modal-backdrop"
      aria-labelledby="confirm-modal-title"
      onClick={onCancel}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
    >
      <div
        className="ws-modal-card ws-confirm-modal-card"
        aria-modal="true"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
      >
        <div className="ws-cm-header">
          <div className="ws-cm-title-row">
            {icon || <AlertTriangle size={16} strokeWidth={1.9} className="ws-cm-icon" aria-hidden="true" />}
            <h3 id="confirm-modal-title" className="ws-cm-title">{title}</h3>
          </div>
          <button
            type="button"
            className="ws-cm-close"
            onClick={onCancel}
            aria-label={cancelLabel}
          >
            <X size={15} />
          </button>
        </div>

        <div className="ws-cm-body">
          {message}
        </div>

        <div className="ws-cm-footer">
          <button
            type="button"
            className="ws-cm-btn ws-cm-btn--cancel"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="ws-cm-btn ws-cm-btn--confirm"
            style={{ background: confirmBg }}
            onMouseEnter={(e) => { e.currentTarget.style.background = confirmHoverBg }}
            onMouseLeave={(e) => { e.currentTarget.style.background = confirmBg }}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
