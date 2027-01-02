import React, { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './ToolbarControls.css'

export default function ExpandableSearch({
  value = '',
  onChange,
  placeholder = 'Search...',
  className = '',
  inputClassName = '',
}) {
  const [expanded, setExpanded] = useState(Boolean(value))
  const inputRef = useRef(null)
  const buttonRef = useRef(null)
  const restoreFocusRef = useRef(false)

  useEffect(() => {
    if (value) setExpanded(true)
  }, [value])

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus()
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      buttonRef.current?.focus()
    }
  }, [expanded])

  const handleClear = () => {
    if (typeof onChange === 'function') {
      onChange({ target: { value: '' } })
    }
    setExpanded(false)
  }

  const handleBlur = () => {
    if (!value) {
      setExpanded(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      restoreFocusRef.current = true
      if (value) {
        handleClear()
      } else {
        setExpanded(false)
      }
    }
  }

  if (!expanded) {
    return (
      <div className={`ws-esearch-wrap ${className}`}>
        <button
          ref={buttonRef}
          type="button"
          className="ws-esearch-btn"
          aria-label={placeholder}
          title={placeholder}
          onClick={() => setExpanded(true)}
        >
          <Search size={14} />
        </button>
      </div>
    )
  }

  return (
    <div className={`ws-esearch-wrap ${className}`}>
      <div className="ws-esearch-input-box">
        <Search size={14} className="ws-esearch-icon" />
        <input
          ref={inputRef}
          type="text"
          className={`ws-esearch-input ${inputClassName}`}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  )
}
