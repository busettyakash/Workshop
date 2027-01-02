import React from 'react'
import { Check, X, ArrowLeft } from 'lucide-react'
import './WorkflowJourneyHeader.css'

function getStatusClass(status) {
  const s = String(status || '').toLowerCase()
  if (s === 'accepted' || s === 'active' || s === 'completed') return 'green'
  if (s === 'sent' || s === 'in progress') return 'blue'
  if (s === 'declined' || s === 'rejected' || s === 'cancelled' || s === 'send failed' || s === 'failed' || s === 'error') return 'red'
  if (s === 'pending') return 'amber'
  return ''
}

export default function WorkflowJourneyHeader({
  eyebrow,
  title,
  status = 'Draft',
  chips = [],
  journeyLabel,
  rightDateLabel,
  milestones = [],
  onStepSelect,
  primaryAction,
  secondaryAction,
  extraActions,
  onBack,
  backLabel = 'Back',
  compact = false
}) {
  return (
    <header className={`ws-wjh-wrap ${compact ? 'compact' : ''}`}>
      <div className="ws-wjh-card">
        <div className="ws-wjh-top">
          <div className="ws-wjh-heading">
            {eyebrow && <div className="ws-wjh-eyebrow">{eyebrow}</div>}

            <div className="ws-wjh-title-row">
              <h2 className="ws-wjh-title">{title}</h2>
              {status && (
                <span className={`ws-wjh-status-pill ${getStatusClass(status)}`}>
                  {status}
                </span>
              )}
            </div>

            {(chips.length > 0 || journeyLabel || rightDateLabel) && (
              <div className="ws-wjh-meta-row">
                {chips.map((chip, idx) => (
                  <React.Fragment key={`${chip.label}-${idx}`}>
                    {idx > 0 && <span className="ws-wjh-dot" aria-hidden="true">·</span>}
                    <span className="ws-wjh-meta-item">{chip.label}</span>
                  </React.Fragment>
                ))}
                {(journeyLabel || rightDateLabel) && (
                  <>
                    {chips.length > 0 && <span className="ws-wjh-dot" aria-hidden="true">·</span>}
                    {journeyLabel && <span className="ws-wjh-meta-muted">{journeyLabel}</span>}
                    {journeyLabel && rightDateLabel && <span className="ws-wjh-dot" aria-hidden="true">·</span>}
                    {rightDateLabel && <span className="ws-wjh-meta-muted">{rightDateLabel}</span>}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="ws-wjh-btn-group">
            {extraActions}

            {onBack && (
              <button type="button" className="ws-wjh-secondary-btn" onClick={onBack}>
                <ArrowLeft size={13} aria-hidden="true" />
                <span>{backLabel}</span>
              </button>
            )}

            {secondaryAction && (
              <button
                type="button"
                className="ws-wjh-secondary-btn"
                onClick={secondaryAction.onClick}
                disabled={secondaryAction.disabled}
              >
                {secondaryAction.icon}
                <span>{secondaryAction.label}</span>
              </button>
            )}

            {primaryAction && (
              <button
                type="button"
                className="ws-wjh-primary-btn"
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
              >
                {primaryAction.icon || null}
                <span>{primaryAction.label}</span>
              </button>
            )}
          </div>
        </div>

        {milestones.length > 0 && (
          <nav className="ws-wjh-steps-bar" aria-label="Workflow steps">
            {milestones.map((m, idx) => {
              const isError = Boolean(m.error)
              const isDone = !isError && Boolean(m.done)
              const isCurrent = !isError && !isDone && Boolean(m.current)
              const isLast = idx === milestones.length - 1
              let stateClass = 'upcoming'
              let stateText = 'Upcoming'
              if (isError) {
                stateClass = 'error'
                stateText = 'Failed'
              } else if (isDone) {
                stateClass = 'done'
                stateText = 'Completed'
              } else if (isCurrent) {
                stateClass = 'current'
                stateText = 'Current step'
              }

              let stepIcon = idx + 1
              if (isError) stepIcon = <X size={10} strokeWidth={2.5} />
              else if (isDone) stepIcon = <Check size={10} strokeWidth={2.5} />

              return (
                <React.Fragment key={m.id || m.label}>
                  <button
                    type="button"
                    className={`ws-wjh-step-tab ${stateClass}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    disabled={!m.stepNumber}
                    onClick={() => { if (m.stepNumber) onStepSelect?.(m.stepNumber) }}
                  >
                    <span className={`ws-wjh-step-index ${stateClass}`} aria-hidden="true">
                      {stepIcon}
                    </span>
                    <span className="ws-wjh-step-label">{m.label}</span>
                    <span className="ws-wjh-sr-only"> — {m.stateLabel || stateText}</span>
                  </button>
                  {!isLast && (
                    <span className={`ws-wjh-pipe ${isDone ? 'done' : ''}`} aria-hidden="true" />
                  )}
                </React.Fragment>
              )
            })}
          </nav>
        )}
      </div>
    </header>
  )
}
