import { useEffect, useRef } from 'react'

const DEFAULT_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Shared accessible modal/dialog keyboard behavior:
 * - Sets initial focus when opened
 * - Traps Tab / Shift+Tab inside dialogRef
 * - Closes on Escape
 * - Cleans up listeners and restores focus to the trigger/opener on close
 */
export function useDialogA11y({
  isOpen,
  dialogRef,
  initialFocusRef,
  restoreFocusRef,
  onClose,
  focusableSelector = DEFAULT_FOCUSABLE,
}) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])
  const openerRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    openerRef.current = document.activeElement
    const focusTimer = window.setTimeout(() => {
      initialFocusRef?.current?.focus()
    }, 0)

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current?.()
        return
      }
      if (e.key === 'Tab' && dialogRef?.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll(focusableSelector))
          .filter(el => el.offsetParent !== null)
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (!dialogRef.current.contains(document.activeElement)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKeyDown)
      const target = restoreFocusRef?.current || openerRef.current
      if (target && typeof target.focus === 'function') {
        target.focus()
      }
    }
  }, [isOpen, dialogRef, initialFocusRef, restoreFocusRef, focusableSelector])
}
