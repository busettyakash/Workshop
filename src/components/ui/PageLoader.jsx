import React from 'react'
import './PageLoader.css'

export default function PageLoader({
  variant = 'inline',
  label = 'Loading data...',
  rows = 5
}) {
  if (variant === 'page') {
    return (
      <div className="ws-page-loader-shell" role="status" aria-live="polite" aria-busy="true">
        <div className="ws-route-progress-bar" aria-hidden="true" />
        <div className="ws-page-loader-card">
          <div className="ws-loader-orb" aria-hidden="true">
            <span className="ws-loader-ring" />
            <span className="ws-loader-core" />
          </div>
          <span className="ws-page-loader-text">{label}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="ws-inline-loader" role="status" aria-live="polite" aria-busy="true">
      <div className="ws-inline-loader-head">
        <span className="ws-loader-spinner" aria-hidden="true" />
        <span className="ws-inline-loader-label">{label}</span>
      </div>
      <div className="ws-skeleton-rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, idx) => (
          <div
            key={`sk-row-${idx}`}
            className="ws-skeleton-row"
            style={{ animationDelay: `${idx * 70}ms` }}
          >
            <span className="ws-skeleton-bar ws-sk-w-lg" />
            <span className="ws-skeleton-bar ws-sk-w-sm" />
            <span className="ws-skeleton-bar ws-sk-w-md" />
            <span className="ws-skeleton-bar ws-sk-w-sm" />
          </div>
        ))}
      </div>
    </div>
  )
}
