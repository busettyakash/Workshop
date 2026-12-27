import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Hash, MoreVertical, Plus, Trash2 } from 'lucide-react'
import { DEFAULT_FILTER_OPERATORS } from './filterRuleUtils'
import './ToolbarControls.css'

let nextRuleSeq = 1

function BlueCheckBadge() {
  return (
    <span className="ws-frb-check" aria-hidden="true">
      <Check size={11} strokeWidth={3} />
    </span>
  )
}

function FilterRulePill({
  rule,
  fields,
  operators,
  searchPlaceholder,
  valuePlaceholder,
  registerTrigger,
  onChange,
  onDelete,
}) {
  const [openMenu, setOpenMenu] = useState(null) // 'field' | 'operator' | 'value' | 'actions' | null
  const [fieldQuery, setFieldQuery] = useState('')
  const pillRef = useRef(null)
  const searchInputRef = useRef(null)
  const valueInputRef = useRef(null)
  const fieldTriggerRef = useRef(null)
  const opTriggerRef = useRef(null)
  const valueTriggerRef = useRef(null)
  const moreTriggerRef = useRef(null)

  const getTriggerFor = (menu) => {
    if (menu === 'field') return fieldTriggerRef.current
    if (menu === 'operator') return opTriggerRef.current
    if (menu === 'value') return valueTriggerRef.current
    if (menu === 'actions') return moreTriggerRef.current
    return null
  }

  useEffect(() => {
    registerTrigger(rule.id, fieldTriggerRef.current)
    return () => registerTrigger(rule.id, null)
  }, [rule.id, registerTrigger])

  const activeField = useMemo(
    () => fields.find((f) => f.key === rule.field) || fields[0] || null,
    [fields, rule.field],
  )
  const fieldOperators = useMemo(
    () => (Array.isArray(activeField?.operators) && activeField.operators.length > 0 ? activeField.operators : operators),
    [activeField, operators],
  )
  const activeOp = useMemo(
    () => fieldOperators.find((o) => o.value === rule.operator) || fieldOperators[0],
    [fieldOperators, rule.operator],
  )
  const filteredFields = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase()
    if (!q) return fields
    return fields.filter((f) => f.label.toLowerCase().includes(q))
  }, [fields, fieldQuery])

  const closeAndRestoreFocus = (menu) => {
    const trigger = getTriggerFor(menu)
    setOpenMenu(null)
    if (trigger) {
      requestAnimationFrame(() => trigger.focus())
    }
  }

  useEffect(() => {
    if (!openMenu) return undefined
    const handleOutside = (e) => {
      if (pillRef.current && !pillRef.current.contains(e.target)) {
        // Dismiss without stealing focus from whatever the user clicked
        setOpenMenu(null)
      }
    }
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeAndRestoreFocus(openMenu)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [openMenu])

  useEffect(() => {
    if (openMenu === 'field') {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    } else if (openMenu === 'value') {
      requestAnimationFrame(() => valueInputRef.current?.focus())
    }
  }, [openMenu])

  const FieldIcon = activeField?.icon || Hash
  const displayValue = String(rule.value ?? '')

  const toggleMenu = (menu) => {
    setOpenMenu((prev) => {
      const next = prev === menu ? null : menu
      if (next === 'field') setFieldQuery('')
      return next
    })
  }

  return (
    <div className="ws-frb-pill" ref={pillRef}>
      {/* Attribute segment */}
      <div className="ws-frb-seg-wrap">
        <button
          ref={fieldTriggerRef}
          type="button"
          className={`ws-frb-seg ws-frb-seg-field ${openMenu === 'field' ? 'is-open' : ''}`}
          onClick={() => toggleMenu('field')}
          aria-expanded={openMenu === 'field'}
          aria-label={`Filter attribute: ${activeField?.label || 'Field'}`}
        >
          <FieldIcon size={13} className="ws-frb-seg-icon" />
          <span className="ws-frb-seg-label">{activeField?.label || 'Field'}</span>
        </button>

        {openMenu === 'field' && (
          <div className="ws-frb-popover ws-frb-popover-fields" aria-label="Filter attributes">
            <input
              ref={searchInputRef}
              type="text"
              className="ws-frb-search"
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              value={fieldQuery}
              onChange={(e) => setFieldQuery(e.target.value)}
            />
            <div className="ws-frb-list">
              {filteredFields.length === 0 ? (
                <div className="ws-frb-empty">No matching attributes</div>
              ) : (
                filteredFields.map((field) => {
                  const Icon = field.icon || Hash
                  const selected = field.key === activeField?.key
                  return (
                    <button
                      key={field.key}
                      type="button"
                      aria-pressed={selected}
                      className={`ws-frb-item ${selected ? 'is-selected' : ''}`}
                      onClick={() => {
                        const nextOps = Array.isArray(field.operators) && field.operators.length > 0 ? field.operators : operators
                        const keepOp = nextOps.some((o) => o.value === rule.operator)
                        onChange({
                          ...rule,
                          field: field.key,
                          operator: keepOp ? rule.operator : (nextOps[0]?.value || 'contains'),
                        })
                        closeAndRestoreFocus('field')
                      }}
                    >
                      <span className="ws-frb-item-left">
                        <Icon size={14} className="ws-frb-item-icon" />
                        <span>{field.label}</span>
                      </span>
                      {selected && <BlueCheckBadge />}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Operator segment */}
      <div className="ws-frb-seg-wrap">
        <button
          ref={opTriggerRef}
          type="button"
          className={`ws-frb-seg ws-frb-seg-op ${openMenu === 'operator' ? 'is-open' : ''}`}
          onClick={() => toggleMenu('operator')}
          aria-expanded={openMenu === 'operator'}
          aria-label={`Filter operator: ${activeOp.label}`}
        >
          <span>{activeOp.label}</span>
        </button>

        {openMenu === 'operator' && (
          <div className="ws-frb-popover ws-frb-popover-ops" aria-label="Filter operators">
            <div className="ws-frb-list">
              {fieldOperators.map((op) => {
                const selected = op.value === activeOp.value
                return (
                  <button
                    key={op.value}
                    type="button"
                    aria-pressed={selected}
                    className={`ws-frb-item ${selected ? 'is-selected' : ''}`}
                    onClick={() => {
                      const nextValue = op.needsValue === false ? '' : rule.value
                      onChange({ ...rule, operator: op.value, value: nextValue })
                      closeAndRestoreFocus('operator')
                    }}
                  >
                    <span>{op.label}</span>
                    {selected && <BlueCheckBadge />}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Value segment */}
      {activeOp.needsValue !== false && (
        <div className="ws-frb-seg-wrap">
          <button
            ref={valueTriggerRef}
            type="button"
            className={`ws-frb-seg ws-frb-seg-value ${displayValue ? 'has-value' : ''} ${openMenu === 'value' ? 'is-open' : ''}`}
            onClick={() => toggleMenu('value')}
            aria-expanded={openMenu === 'value'}
            aria-label={`Filter value: ${displayValue || 'empty'}`}
          >
            <span className="ws-frb-value-text">{displayValue || valuePlaceholder}</span>
          </button>

          {openMenu === 'value' && (
            <div className="ws-frb-popover ws-frb-popover-value">
              <input
                ref={valueInputRef}
                type="text"
                className="ws-frb-value-input"
                placeholder={valuePlaceholder}
                aria-label={valuePlaceholder}
                value={displayValue}
                onChange={(e) => onChange({ ...rule, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    closeAndRestoreFocus('value')
                  }
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Three-dots actions menu */}
      <div className="ws-frb-seg-wrap">
        <button
          ref={moreTriggerRef}
          type="button"
          className={`ws-frb-seg ws-frb-seg-more ${openMenu === 'actions' ? 'is-open' : ''}`}
          aria-label="Filter options"
          aria-expanded={openMenu === 'actions'}
          onClick={() => toggleMenu('actions')}
        >
          <MoreVertical size={13} />
        </button>

        {openMenu === 'actions' && (
          <div className="ws-frb-popover ws-frb-popover-actions" aria-label="Filter actions">
            <button
              type="button"
              className="ws-frb-delete-btn"
              onClick={() => {
                setOpenMenu(null)
                onDelete()
              }}
            >
              <Trash2 size={14} />
              <span>Delete filter</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function FilterRuleBar({
  fields = [],
  rules = [],
  onChange,
  operators = DEFAULT_FILTER_OPERATORS,
  searchPlaceholder = 'Search attributes...',
  valuePlaceholder = 'enter text...',
  addLabel = 'Add filter',
  className = '',
  firstRuleByDefault = true,
  onLastDelete,
}) {
  const addBtnRef = useRef(null)
  const triggerRefs = useRef(new Map())
  const seededRef = useRef(false)

  // Seed one empty rule when the filter bar first appears so the bar does not
  // start as a lone "+" button. This runs only once per mounted bar, so
  // deleting every rule does not bring the empty rule back.
  useEffect(() => {
    if (!firstRuleByDefault || seededRef.current) return
    if (!Array.isArray(fields) || fields.length === 0) return
    seededRef.current = true
    if (Array.isArray(rules) && rules.length > 0) return
    const firstOps = Array.isArray(fields[0].operators) && fields[0].operators.length > 0 ? fields[0].operators : operators
    onChange([
      {
        id: `flt_${Date.now()}_${nextRuleSeq++}`,
        field: fields[0].key,
        operator: firstOps[0]?.value || 'contains',
        value: '',
      },
    ])
  }, [firstRuleByDefault, fields, rules, operators, onChange])

  const registerTrigger = (id, node) => {
    if (node) {
      triggerRefs.current.set(id, node)
    } else {
      triggerRefs.current.delete(id)
    }
  }

  if (!Array.isArray(fields) || fields.length === 0) return null

  const handleAddRule = () => {
    const id = `flt_${Date.now()}_${nextRuleSeq}`
    nextRuleSeq += 1
    const firstOps = Array.isArray(fields[0].operators) && fields[0].operators.length > 0 ? fields[0].operators : operators
    const nextRule = {
      id,
      field: fields[0].key,
      operator: firstOps[0]?.value || 'contains',
      value: '',
    }
    onChange([...(rules || []), nextRule])
  }

  const handleUpdateRule = (id, updated) => {
    onChange((rules || []).map((r) => (r.id === id ? updated : r)))
  }

  const handleDeleteRule = (id) => {
    const current = rules || []
    const idx = current.findIndex((r) => r.id === id)
    const remaining = current.filter((r) => r.id !== id)
    onChange(remaining)
    if (remaining.length === 0) {
      if (typeof onLastDelete === 'function') {
        onLastDelete()
        return
      }
      requestAnimationFrame(() => addBtnRef.current?.focus())
      return
    }
    requestAnimationFrame(() => {
      const fallback = remaining[Math.min(idx, remaining.length - 1)]
      const node = triggerRefs.current.get(fallback.id)
      if (node) {
        node.focus()
        return
      }
      addBtnRef.current?.focus()
    })
  }

  return (
    <div className={`ws-frb-bar ${className}`.trim()}>
      {(rules || []).map((rule) => (
        <FilterRulePill
          key={rule.id}
          rule={rule}
          fields={fields}
          operators={operators}
          searchPlaceholder={searchPlaceholder}
          valuePlaceholder={valuePlaceholder}
          registerTrigger={registerTrigger}
          onChange={(updated) => handleUpdateRule(rule.id, updated)}
          onDelete={() => handleDeleteRule(rule.id)}
        />
      ))}

      <button
        ref={addBtnRef}
        type="button"
        className="ws-frb-add-btn"
        onClick={handleAddRule}
        title={addLabel}
        aria-label={addLabel}
      >
        <Plus size={14} />
      </button>
    </div>
  )
}
