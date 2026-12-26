import React from 'react'
import WorkshopLogo from '../WorkshopLogo'
import './LogoLoader.css'

export default function LogoLoader({
  size = 40,
  label = 'Loading',
  showLabel = false,
  className = '',
}) {
  return (
    <div className={`ws-logo-loader ${className}`.trim()} role="status" aria-live="polite" aria-busy="true">
      <span className="ws-logo-loader-mark">
        <WorkshopLogo size={size} />
      </span>
      {showLabel ? (
        <span className="ws-logo-loader-label">{label}</span>
      ) : (
        <span className="ws-sr-only">{label}</span>
      )}
    </div>
  )
}
