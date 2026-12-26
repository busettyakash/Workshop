import React from 'react'
import { Edit3 } from 'lucide-react'
import './EditIconButton.css'

export default function EditIconButton({ onClick, title = 'Edit', label, size = 13, className = '', ...props }) {
  const btnClass = ['ws-edit-icon-btn', label ? 'ws-edit-icon-btn--label' : '', className].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      className={btnClass}
      onClick={onClick}
      title={title}
      aria-label={title}
      {...props}
    >
      <Edit3 size={size} />
      {label ? <span>{label}</span> : null}
    </button>
  )
}
