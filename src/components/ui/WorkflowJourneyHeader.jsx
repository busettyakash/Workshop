import React, { useState } from 'react'
import { Check, X, ArrowLeft, ChevronUp, ChevronDown } from 'lucide-react'
import './WorkflowJourneyHeader.css'

function getStatusPillClass(status) {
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
  const [showJourney, setShowJourney] = useState(true)

  return (
    <div className={`ws-wjh-wrap ${compact ? 'compact' : ''}`}>
      <div className="ws-wjh-card">
        <div className="ws-wjh-deco" aria-hidden="true" />

        {/* ── Top Hero Row ── */}
        <div className="ws-wjh-top">
          <div>
            {eyebrow && <div className="ws-wjh-eyebrow">{eyebrow}</div>}

            <div className="ws-wjh-title-row">
              <h2 className="ws-wjh-title">{title}</h2>
              {status && (
                <span className={`ws-wjh-status-pill ${getStatusPillClass(status)}`}>
                  {status}
                </span>
              )}
            </div>

            {chips.length > 0 && (
              <div className="ws-wjh-chips">
                {chips.map((chip, idx) => (
                  <span key={`${chip.label}-${idx}`} className="ws-wjh-chip">
                    {chip.badge && (
                      <span className="ws-wjh-chip-badge" aria-hidden="true">
                        {chip.badge}
                      </span>
                    )}
                    <span>{chip.label}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="ws-wjh-actions">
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

            <button
              type="button"
              className="ws-wjh-toggle-btn"
              onClick={() => setShowJourney(v => !v)}
            >
              {showJourney ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
              <span>{showJourney ? 'Hide journey' : 'Show journey'}</span>
            </button>
          </div>
        </div>

        {/* ── Journey Timeline ── */}
        {showJourney && milestones.length > 0 && (
          <div className="ws-wjh-journey">
            <div className="ws-wjh-journey-meta">
              <span>{journeyLabel}</span>
              <span>{rightDateLabel}</span>
            </div>

            <div className="ws-wjh-track-wrap">
              <div className="ws-wjh-steps">
                {milestones.map((m, idx) => {
                  const isFirst = idx === 0
                  const isLast = idx === milestones.length - 1
                  const isError = Boolean(m.error)
                  const isDone = !isError && Boolean(m.done)
                  const isCurrent = !isError && !isDone && Boolean(m.current)
                  const prevMilestone = idx > 0 ? milestones[idx - 1] : null
                  const nextMilestone = idx < milestones.length - 1 ? milestones[idx + 1] : null
                  const leftDone = !isFirst && !isError && (isDone || isCurrent || Boolean(prevMilestone?.done))
                  const leftError = !isFirst && isError
                  const rightDone = !isLast && isDone && (Boolean(nextMilestone?.done) || Boolean(nextMilestone?.current))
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

                  let leftLineClass = ''
                  if (leftError) leftLineClass = 'error'
                  else if (leftDone) leftLineClass = 'done'

                  return (
                    <button
                      key={m.id || m.label}
                      type="button"
                      className={`ws-wjh-step-btn ${stateClass}`}
                      disabled={!m.stepNumber}
                      onClick={() => { if (m.stepNumber) onStepSelect?.(m.stepNumber) }}
                    >
                      <div className="ws-wjh-step-node-row">
                        {!isFirst && <span className={`ws-wjh-line-left ${leftLineClass}`} />}
                        <span className={`ws-wjh-node ${stateClass}`}>
                          {isError && <X size={9} strokeWidth={3} aria-hidden="true" />}
                          {isDone && <Check size={9} strokeWidth={3} aria-hidden="true" />}
                        </span>
                        {!isLast && <span className={`ws-wjh-line-right ${rightDone ? 'done' : ''}`} />}
                      </div>
                      <span className="ws-wjh-step-label">{m.label}</span>
                      <span className="ws-wjh-step-state">{m.stateLabel || stateText}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
