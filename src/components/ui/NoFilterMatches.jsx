import React from 'react'
import { ListFilter, SearchX } from 'lucide-react'
import './ToolbarControls.css'

export default function NoFilterMatches({
  entity = 'records',
  onClear,
  icon: Icon = SearchX,
}) {
  return (
    <div className="ws-frb-no-match">
      <div className="ws-frb-no-match-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={1.75} />
      </div>
      <h3 className="ws-frb-no-match-title">No {entity} match that filter</h3>
      <p className="ws-frb-no-match-desc">
        None of the {entity} on this page match the filter that&apos;s been set.
      </p>
      {typeof onClear === 'function' && (
        <button
          type="button"
          className="ws-frb-clear-btn"
          onClick={onClear}
        >
          <ListFilter size={14} />
          <span>Clear Filter</span>
        </button>
      )}
    </div>
  )
}
