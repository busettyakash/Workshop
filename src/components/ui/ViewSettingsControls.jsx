import React from 'react'
import { ArrowUpDown, Filter } from 'lucide-react'
import DatePicker from './DatePicker'
import './ToolbarControls.css'

export default function ViewSettingsControls({
  title = 'View settings',
  sortLabel,
  onCycleSort,
  showFilterBar = false,
  onToggleFilters,
  dateValue = '',
  onDateChange,
  dateLabel = 'Date',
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
      {onDateChange && (
        <div className="ws-vs-row">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="ws-vs-label">{dateLabel}</span>
            {dateValue && (
              <button
                type="button"
                onClick={() => onDateChange('')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  fontSize: '0.72rem',
                  fontWeight: 500,
                  color: '#2563eb',
                  cursor: 'pointer',
                }}
              >
                Clear
              </button>
            )}
          </div>
          <DatePicker
            value={dateValue}
            onChange={(_d, isoStr) => onDateChange(isoStr)}
            placeholder="Select date"
            size="sm"
            aria-label={dateLabel}
          />
        </div>
      )}
    </>
  )
}
