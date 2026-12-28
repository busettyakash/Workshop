import React, { useState } from 'react'
import { Link } from 'react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowRight, Plus, ShieldCheck } from 'lucide-react'
import './LiveContextMcp.css'

const CONTEXT_ITEMS = [
  {
    key: 'ingest',
    label: 'Turn every invoice into live context',
    desc: 'Capture bills, quotes, purchase lots, and supplier emails once — Workshop structures them into one live ledger any team or AI can query.',
    ctaLabel: 'Explore AI workspace',
    ctaTo: '/signup',
  },
  {
    key: 'dedupe',
    label: 'Keep stock and GST always in sync',
    desc: 'Every sale auto-deducts batch quantities and splits CGST/SGST at write time so your billing desk and reports never drift apart.',
    ctaLabel: 'Start free trial',
    ctaTo: '/signup',
  },
  {
    key: 'mcp',
    label: 'Bring live context into your AI tools',
    desc: 'Use Model Context Protocol (MCP) to connect Workshop to Claude, Cursor, ChatGPT, and Copilot — equip every agent with live retail facts.',
    ctaLabel: 'Explore MCP connectors',
    ctaTo: '/signup',
  },
  {
    key: 'stack',
    label: 'Build AI workflows on one open stack',
    desc: 'Upload up to 10 custom HTML GST templates, assign role-based permissions, and ship automations across your entire workspace.',
    ctaLabel: 'Open workspace',
    ctaTo: '/login',
  },
]

/* Recognizable full-color inline brand & developer language marks */
function ClaudeMark({ size = 15 }) {
  return (
    <svg viewBox="0 0 36 36" width={size} height={size} fill="none" aria-hidden="true">
      {Array.from({ length: 12 }).map((_, i) => (
        <rect
          key={`c-${i}`}
          x="16.4"
          y="2.5"
          width="3.2"
          height="13.5"
          rx="1.6"
          fill="#D97757"
          transform={`rotate(${i * 30} 18 18)`}
        />
      ))}
      <circle cx="18" cy="18" r="4.6" fill="#D97757" />
    </svg>
  )
}

function CursorMark() {
  return (
    <svg viewBox="0 0 24 24" width="32" height="32" fill="none" aria-hidden="true">
      <path d="M12 2L20.66 7V17L12 22L3.34 17V7L12 2Z" fill="#0f172a" />
      <path d="M12 2L20.66 7L12 12L3.34 7L12 2Z" fill="#334155" />
      <path d="M12 12L20.66 7V17L12 22V12Z" fill="#64748b" />
      <path d="M8.5 7.4L17.4 10.6L13 12.6L11 17L8.5 7.4Z" fill="#ffffff" />
    </svg>
  )
}

function ChatGptMark() {
  return (
    <svg viewBox="0 0 24 24" width="32" height="32" fill="#0f172a" aria-hidden="true">
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.493zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.896zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
    </svg>
  )
}

function CopilotMark() {
  return (
    <svg viewBox="0 0 24 24" width="34" height="34" fill="#0f172a" aria-hidden="true">
      <path d="M23.922 16.992c-.861 1.495-5.859 5.023-11.922 5.023-6.063 0-11.061-3.528-11.922-5.023A.641.641 0 0 1 0 16.736v-2.869a.841.841 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.195 10.195 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952 1.399-1.136 3.392-2.093 6.122-2.093 2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.832.832 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256ZM12.172 11h-.344a4.323 4.323 0 0 1-.355.508C10.703 12.455 9.555 13 7.965 13c-1.725 0-2.989-.359-3.782-1.259a2.005 2.005 0 0 1-.085-.104L4 11.741v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.323 4.323 0 0 1-.355-.508Zm2.328 2.25a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 1 .75-.75Zm-5 0a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 1 .75-.75Z" />
    </svg>
  )
}

function Html5Mark() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
      <path d="M4 3l1.5 16.5L12 21.5l6.5-2L20 3H4z" fill="#E34F26" />
      <path d="M12 4.5v15.4l5.2-1.6L18.4 4.5H12z" fill="#EF652A" />
      <path d="M7.5 8h9l-.3 2.2H9.9l.2 2h5.9l-.5 5-3.5 1-3.5-1-.2-2.6h2.1l.1 1.1 1.5.4 1.5-.4.2-1.8H8.2L7.5 8z" fill="#ffffff" />
    </svg>
  )
}

function JsonMark() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
      <path d="M8.5 5C6.8 5 6 6 6 7.8v2.2c0 1.1-.6 1.7-1.5 2 .9.3 1.5.9 1.5 2v2.2C6 18 6.8 19 8.5 19" stroke="#2563eb" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M15.5 5c1.7 0 2.5 1 2.5 2.8v2.2c0 1.1.6 1.7 1.5 2-.9.3-1.5.9-1.5 2v2.2c0 1.8-.8 2.8-2.5 2.8" stroke="#2563eb" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

function ContextVisual({ activeKey }) {
  if (activeKey === 'ingest') {
    return (
      <div className="ws-dev-stage">
        <div className="ws-dev-badges">
          <span className="ws-dev-badge"><Html5Mark />HTML Bills</span>
          <span className="ws-dev-badge"><JsonMark />Quotes JSON</span>
          <span className="ws-dev-badge"><ClaudeMark />AI Parse</span>
        </div>
        <div className="ws-dev-window">
          <div className="ws-dev-win-bar">
            <span className="ws-dev-win-title">Live Ingestion</span>
            <span className="ws-dev-icon-btn ws-dev-icon-btn--blue"><Plus size={13} aria-hidden="true" /></span>
          </div>
          <div className="ws-dev-bubble">Summarize today&apos;s GST invoices &amp; supplier lots.</div>
          <div className="ws-dev-status">
            <span className="ws-dev-pulse" aria-hidden="true" />
            <span>Indexing 14 invoices across 3 batches...</span>
          </div>
        </div>
        <div className="ws-dev-connector">
          <span className="ws-dev-logo-mark">W</span>
          <div>
            <div className="ws-dev-conn-title">Workshop Context Engine</div>
            <div className="ws-dev-conn-sub">Every bill, quote, and lot structured in real time.</div>
          </div>
        </div>
      </div>
    )
  }

  if (activeKey === 'dedupe') {
    return (
      <div className="ws-dev-stage">
        <div className="ws-dev-badges">
          <span className="ws-dev-badge"><JsonMark />CGST 9%</span>
          <span className="ws-dev-badge"><JsonMark />SGST 9%</span>
          <span className="ws-dev-badge"><ShieldCheck size={14} color="#059669" aria-hidden="true" />Verified</span>
        </div>
        <div className="ws-dev-window">
          <div className="ws-dev-win-bar">
            <span className="ws-dev-win-title">ledger.sync()</span>
            <span className="ws-dev-pill-ok">Balanced</span>
          </div>
          <div className="ws-dev-diff-row">
            <span>INV-10482 · Northstar Retail</span>
            <strong>₹54,200</strong>
          </div>
          <div className="ws-dev-diff-row ws-dev-diff-row--ok">
            <span>Batch #B-204 deducted</span>
            <strong>−50 bags</strong>
          </div>
        </div>
        <div className="ws-dev-connector">
          <span className="ws-dev-logo-mark">W</span>
          <div>
            <div className="ws-dev-conn-title">Zero Drift Ledger</div>
            <div className="ws-dev-conn-sub">Billing, stock, and GST math stay verified automatically.</div>
          </div>
        </div>
      </div>
    )
  }

  if (activeKey === 'stack') {
    return (
      <div className="ws-dev-stage">
        <div className="ws-dev-badges">
          <span className="ws-dev-badge"><Html5Mark />HTML5</span>
          <span className="ws-dev-badge"><ShieldCheck size={14} color="#2563eb" aria-hidden="true" />RBAC</span>
          <span className="ws-dev-badge"><JsonMark />REST API</span>
        </div>
        <div className="ws-dev-window">
          <div className="ws-dev-win-bar">
            <span className="ws-dev-win-title">workshop.config</span>
            <span className="ws-dev-pill-ok">Ready</span>
          </div>
          <div className="ws-dev-diff-row">
            <span>Custom GST Templates</span>
            <strong>10 active</strong>
          </div>
          <div className="ws-dev-diff-row">
            <span>Workspace Permissions</span>
            <strong>Role-scoped</strong>
          </div>
        </div>
        <div className="ws-dev-connector">
          <span className="ws-dev-logo-mark">W</span>
          <div>
            <div className="ws-dev-conn-title">Open Retail Platform</div>
            <div className="ws-dev-conn-sub">Built for teams and AI-powered developer workflows.</div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="ws-dev-stage">
      <div className="ws-dev-brands" aria-hidden="true">
        <span className="ws-dev-brand ws-dev-brand--claude"><ClaudeMark size={38} /></span>
        <span className="ws-dev-brand ws-dev-brand--chatgpt"><ChatGptMark /></span>
        <span className="ws-dev-brand ws-dev-brand--copilot"><CopilotMark /></span>
        <span className="ws-dev-brand ws-dev-brand--cursor"><CursorMark /></span>
      </div>
      <div className="ws-dev-window">
        <div className="ws-dev-win-bar">
          <span className="ws-dev-win-title">workshop-mcp</span>
          <span className="ws-dev-icon-btn ws-dev-icon-btn--blue"><Plus size={13} aria-hidden="true" /></span>
        </div>
        <div className="ws-dev-bubble">Which SKUs are low on stock today?</div>
        <div className="ws-dev-status">
          <span className="ws-dev-pulse" aria-hidden="true" />
          <span>Connecting to Workshop MCP...</span>
        </div>
      </div>
      <div className="ws-dev-connector">
        <span className="ws-dev-logo-mark">W</span>
        <div>
          <div className="ws-dev-conn-title">Workshop MCP</div>
          <div className="ws-dev-conn-sub">Put real retail data behind every AI answer.</div>
        </div>
      </div>
    </div>
  )
}

export default function LiveContextMcpSection() {
  const prefersReducedMotion = useReducedMotion()
  const [activeKey, setActiveKey] = useState('mcp')
  const [cycle, setCycle] = useState(0)
  const [focusPaused, setFocusPaused] = useState(false)
  const isAutoPaused = focusPaused || prefersReducedMotion

  const activeItem = CONTEXT_ITEMS.find((item) => item.key === activeKey) || CONTEXT_ITEMS[0]

  const advanceNext = () => {
    if (isAutoPaused) return
    const idx = CONTEXT_ITEMS.findIndex((item) => item.key === activeKey)
    const next = CONTEXT_ITEMS[(idx + 1) % CONTEXT_ITEMS.length]
    setActiveKey(next.key)
    setCycle((n) => n + 1)
  }

  const selectItem = (key) => {
    setActiveKey(key)
    setCycle((n) => n + 1)
  }

  return (
    <section
      className="ws-ctx-section"
      aria-labelledby="ws-ctx-heading"
      onFocus={() => setFocusPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocusPaused(false)
      }}
    >
      <div className="ws-ctx-divider" aria-hidden="true" />
      <div className="ws-ctx-inner">
        <h2 id="ws-ctx-heading" className="ws-ctx-heading">
          <span className="ws-ctx-line">
            <span>Build your</span>
            <span className="ws-ctx-accent">AI-ready</span>
          </span>
          <span className="ws-ctx-line">
            <span>context</span>
            <span className="ws-ctx-emblem" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="64" height="64" fill="none">
                <defs>
                  <linearGradient id="ws-mag-ring" x1="6" y1="6" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#f8fafc" />
                    <stop offset="0.35" stopColor="#cbd5e1" />
                    <stop offset="0.68" stopColor="#64748b" />
                    <stop offset="1" stopColor="#94a3b8" />
                  </linearGradient>
                  <linearGradient id="ws-mag-glass" x1="10" y1="9" x2="29" y2="29" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#eff6ff" stopOpacity="0.92" />
                    <stop offset="1" stopColor="#dbeafe" stopOpacity="0.62" />
                  </linearGradient>
                  <linearGradient id="ws-mag-grip" x1="29" y1="29" x2="43" y2="43" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#334155" />
                    <stop offset="0.5" stopColor="#0f172a" />
                    <stop offset="1" stopColor="#1e293b" />
                  </linearGradient>
                </defs>
                {/* Handle collar & beveled grip */}
                <path d="M27.8 27.8L31.4 31.4" stroke="#94a3b8" strokeWidth="4.6" strokeLinecap="round" />
                <path d="M31.6 31.6L41.2 41.2" stroke="url(#ws-mag-grip)" strokeWidth="6.4" strokeLinecap="round" />
                <path d="M32.4 31.2L39.6 38.4" stroke="#64748b" strokeWidth="1" strokeLinecap="round" opacity="0.6" />
                {/* Soft lens fill */}
                <circle cx="19.5" cy="19.5" r="10.8" fill="url(#ws-mag-glass)" />
                {/* Clean geometric data cross/nodes inside lens */}
                <g stroke="#2563eb" strokeWidth="1.3" strokeLinecap="round" opacity="0.7">
                  <path d="M13 21.5l3.8-4 3.1 2.8 4.6-5.2" />
                  <circle cx="13" cy="21.5" r="1.4" fill="#2563eb" stroke="none" />
                  <circle cx="16.8" cy="17.5" r="1.4" fill="#2563eb" stroke="none" />
                  <circle cx="19.9" cy="20.3" r="1.4" fill="#2563eb" stroke="none" />
                  <circle cx="24.5" cy="15.1" r="1.6" fill="#1d4ed8" stroke="none" />
                </g>
                {/* Crisp chrome bezel + inner specular arc */}
                <circle cx="19.5" cy="19.5" r="11.4" stroke="url(#ws-mag-ring)" strokeWidth="3.2" />
                <circle cx="19.5" cy="19.5" r="10" stroke="#ffffff" strokeWidth="0.8" opacity="0.85" />
                <path d="M12.5 14.8a8.6 8.6 0 0 1 8.5-4" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" opacity="0.9" />
              </svg>
            </span>
            <span>layer</span>
          </span>
        </h2>

        <div className="ws-ctx-grid">
          <div className="ws-ctx-left">
            <p className="ws-ctx-sub">
              From GST invoices to batch stock logs, Workshop turns every retail action into a live, developer-friendly context layer for teams and AI agents.
            </p>
            <div className="ws-ctx-ctas">
              <Link to="/signup" className="ws-ctx-btn ws-ctx-btn--primary">
                <span>Start for free</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link to="/login" className="ws-ctx-btn ws-ctx-btn--ghost">
                <span>Sign in</span>
              </Link>
            </div>

            <div
              className="ws-ctx-list"
              role="group"
              aria-label="Context capabilities"
            >
              {CONTEXT_ITEMS.map((item) => {
                const isActive = activeKey === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={isActive}
                    className={`ws-ctx-list-item ${isActive ? 'is-active' : ''}`}
                    onClick={() => selectItem(item.key)}
                  >
                    <span>{item.label}</span>
                    {isActive && (
                      <span
                        key={`${item.key}-${cycle}`}
                        className={`ws-ctx-progress ${isAutoPaused ? 'is-paused' : ''}`}
                        onAnimationEnd={isAutoPaused ? undefined : advanceNext}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="ws-ctx-right">
            <div className="ws-ctx-canvas" aria-hidden="true">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeItem.key}
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                >
                  <ContextVisual activeKey={activeItem.key} />
                </motion.div>
              </AnimatePresence>
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={`cap-${activeItem.key}`}
                initial={prefersReducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="ws-ctx-caption"
              >
                <p>{activeItem.desc}</p>
                <Link to={activeItem.ctaTo} className="ws-ctx-link">
                  <span>{activeItem.ctaLabel}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  )
}
