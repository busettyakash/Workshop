import React from 'react'
import { ArrowUpDown, Filter } from 'lucide-react'
import './ToolbarControls.css'

export default function ViewSettingsControls({
  title = 'View settings',
  sortLabel,
  onCycleSort,
  showFilterBar = false,
  onToggleFilters,
}) {
  return (
    <>
      <div className="ws-vs-title">{title}</div>
      {onCycleSort && (
        <div className="ws-vs-row">
          <span className="ws-vs-label">Sort</span>
          <button
            type="button"
            className="ws-vs-action-btn"
            onClick={onCycleSort}
          >
            <span className="ws-vs-action-label">
              <ArrowUpDown size={13} /> Order
            </span>
            <span className="ws-vs-action-value">{sortLabel || 'Default'}</span>
          </button>
        </div>
      )}
      {onToggleFilters && (
        <div className="ws-vs-row">
          <span className="ws-vs-label">Filters</span>
          <button
            type="button"
            className="ws-vs-action-btn"
            onClick={onToggleFilters}
          >
            <span className="ws-vs-action-label">
              <Filter size={13} /> {showFilterBar ? 'Hide filters' : 'Show filters'}
            </span>
          </button>
        </div>
      )}
    </>
  )
}
