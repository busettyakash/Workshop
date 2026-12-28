import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AnimatePresence, motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { ArrowRight, CheckCircle2, Clock, MessageSquare } from 'lucide-react'
import {
  HomeIcon,
  NotesIcon,
  EmailsIcon,
  ReportsIcon,
  AutomationsIcon,
  ProductsIcon,
  PeopleIcon,
  PriceHistoryIcon,
  QuotesIcon,
  OrdersIcon,
  ImportStockIcon,
  PaymentsIcon,
  ProfitMarginIcon,
  BillingIcon,
} from '../../components/icons/SidebarIcons'
import WorkshopLogo from '../../components/WorkshopLogo'
import { preloadRoute } from '../../routes/routeLoaders'
import './Landing.css'
import './HeroShowcase.css'

const HOME_PROMPTS = [
  {
    key: 'overdue',
    label: 'Overdue GST invoices',
    dot: '#2563eb',
    prompt: 'Which GST invoices are overdue today, and what is pending?',
    resultTitle: '2 overdue invoices · ₹77,400 pending',
    resultDesc: 'INV-2041 (Harborview Market · ₹42,800) overdue by 2 days. INV-2045 (Crestline Foods · ₹34,600) follow-up scheduled.',
    time: 'Updated just now',
  },
  {
    key: 'stock',
    label: 'Low-stock SKUs',
    dot: '#10b981',
    prompt: 'List products below reorder level and suggest import quantity.',
    resultTitle: '3 SKUs below reorder level',
    resultDesc: 'Arabica Coffee (8 bags left), Organic Oat Flour (12 bags), and Sunflower Oil (6 tins). Draft restock quote ready.',
    time: 'Live stock ledger',
  },
  {
    key: 'margin',
    label: 'Monthly sales margin',
    dot: '#f59e0b',
    prompt: 'Compare this month billed revenue and net profit margin.',
    resultTitle: '₹4.9L billed · 84.2% collected',
    resultDesc: 'Gross GST ₹74.8K across 37 invoices. Average net margin stands at 18.6% (+2.1% vs last month).',
    time: 'Reports summary',
  },
]

const SIDEBAR_MAIN = [
  { key: 'home', label: 'Home', Icon: HomeIcon },
  { key: 'notes', label: 'Notes', Icon: NotesIcon },
  { key: 'emails', label: 'Emails', Icon: EmailsIcon },
  { key: 'reports', label: 'Reports', Icon: ReportsIcon, chevron: true },
  { key: 'automations', label: 'Automations', Icon: AutomationsIcon, chevron: true },
]

const SIDEBAR_RECORDS = [
  { key: 'products', label: 'Products', Icon: ProductsIcon },
  { key: 'people', label: 'People', Icon: PeopleIcon },
  { key: 'history', label: 'Product History', Icon: PriceHistoryIcon },
  { key: 'quotes', label: 'Quotes', Icon: QuotesIcon },
  { key: 'orders', label: 'Orders', Icon: OrdersIcon },
  { key: 'import', label: 'Import Stock', Icon: ImportStockIcon },
  { key: 'payments', label: 'Payments', Icon: PaymentsIcon },
  { key: 'margin', label: 'Profit Margin', Icon: ProfitMarginIcon },
]

const HERO_ROTATING_WORDS = ['faster.', 'smarter.', 'together.']

function RealSidebar({ activeKey = 'home' }) {
  return (
    <aside className="ws-win-sidebar" aria-hidden="true">
      <div className="ws-win-ws">
        <span className="ws-win-ws-badge">W</span>
        <span>Main Store</span>
      </div>
      <div className="ws-win-search">
        <span>Quick Actions</span>
        <kbd>⌘K</kbd>
      </div>
      {SIDEBAR_MAIN.map(({ key, label, Icon, chevron }) => (
        <div key={key} className={`ws-win-nav-item ${activeKey === key ? 'is-active' : ''}`}>
          <Icon size={13} />
          <span>{label}</span>
          {chevron && <span className="ws-win-nav-chevron">›</span>}
        </div>
      ))}
      <div className="ws-win-nav-section">Records</div>
      {SIDEBAR_RECORDS.map(({ key, label, Icon }) => (
        <div key={key} className={`ws-win-nav-item ${activeKey === key ? 'is-active' : ''}`}>
          <Icon size={14} />
          <span>{label}</span>
        </div>
      ))}
      <div className={`ws-win-nav-item ${activeKey === 'billing' ? 'is-active' : ''}`} style={{ marginTop: 4 }}>
        <BillingIcon size={14} />
        <span>Billing</span>
        <span className="ws-win-nav-chevron">›</span>
      </div>
    </aside>
  )
}

export default function HeroSection() {
  const prefersReducedMotion = useReducedMotion()
  const [promptIdx, setPromptIdx] = useState(0)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const [wordIdx, setWordIdx] = useState(0)
  const [isFocusWithin, setIsFocusWithin] = useState(false)
  const [isDesktop, setIsDesktop] = useState(
    () => (typeof window === 'undefined' ? true : window.matchMedia('(min-width: 861px)').matches)
  )
  const [homeHidden, setHomeHidden] = useState(false)
  const [showcaseHidden, setShowcaseHidden] = useState(true)

  const trackRef = useRef(null)
  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start 18%', 'end end'],
  })

  const isPromptPaused = isFocusWithin

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const mq = window.matchMedia('(min-width: 861px)')
    const sync = () => setIsDesktop(mq.matches)
    sync()
    mq.addEventListener?.('change', sync)
    return () => mq.removeEventListener?.('change', sync)
  }, [])

  useEffect(() => {
    const unsubscribe = scrollYProgress.on('change', (v) => {
      setHomeHidden(v > 0.42)
      setShowcaseHidden(v < 0.35)
    })
    return () => unsubscribe()
  }, [scrollYProgress])

  // Stay strictly on Home dashboard and silently rotate prompts + answers
  useEffect(() => {
    if (isPromptPaused || prefersReducedMotion) return undefined
    const timer = window.setInterval(() => {
      setPromptIdx((p) => (p + 1) % HOME_PROMPTS.length)
    }, 950)
    return () => window.clearInterval(timer)
  }, [isPromptPaused, prefersReducedMotion])

  // Headline completes one cycle and settles cleanly on "faster."
  useEffect(() => {
    if (prefersReducedMotion) return undefined
    const wordTimer = window.setInterval(() => {
      setWordIdx((step) => (step + 1) % HERO_ROTATING_WORDS.length)
    }, 2200)
    return () => window.clearInterval(wordTimer)
  }, [prefersReducedMotion])

  const selectPromptManually = (nextIdx) => {
    setPromptIdx(nextIdx)
    const next = HOME_PROMPTS[nextIdx]
    setLiveAnnouncement(`${next.label}: ${next.resultTitle}. ${next.resultDesc}`)
  }

  // Home window stays clearly clickable until scroll fades it out
  const homeOpacity = useTransform(scrollYProgress, [0, 0.45], [1, 0])
  const homeScale = useTransform(scrollYProgress, [0, 0.5], [1, 0.95])
  const homeY = useTransform(scrollYProgress, [0, 0.5], [0, -24])
  const homePointerEvents = useTransform(scrollYProgress, (v) => (v > 0.42 ? 'none' : 'auto'))

  // Multi-window Hero Showcase emerges smoothly as Home disappears
  const showcaseOpacity = useTransform(scrollYProgress, [0.3, 0.72], [0, 1])
  const showcaseScale = useTransform(scrollYProgress, [0.3, 0.78], [0.95, 1])
  const showcaseY = useTransform(scrollYProgress, [0.3, 0.78], [28, 0])
  const showcasePointerEvents = useTransform(scrollYProgress, (v) => (v < 0.35 ? 'none' : 'auto'))

  const activePrompt = HOME_PROMPTS[promptIdx]
  const isHomeInert = isDesktop && homeHidden
  const isShowcaseInert = isDesktop && showcaseHidden

  return (
    <section className="ws-hero">
      {/* Editorial white & blue CRM hero (subtle corner grid + tactile blue keycap accent) */}
      <div className="ws-crm-hero">
        <div className="ws-crm-hero-grid" aria-hidden="true" />
        <div className="ws-crm-hero-inner">
          <div className="ws-crm-hero-pill">
            <span>GST Billing · Inventory · Workflows · Live MCP</span>
          </div>

          <h1 className="ws-crm-hero-title">
            <span className="ws-crm-hero-line">Run with clarity,</span>
            <span className="ws-crm-hero-line ws-crm-hero-line--accent">
              <span>move</span>
              <span className="ws-crm-keycap" aria-hidden="true">
                <WorkshopLogo size={42} color="#2563eb" />
              </span>
              <span className="ws-crm-hero-mono">
                <span className="ws-hero-rotate-wrap" aria-live="off">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={HERO_ROTATING_WORDS[wordIdx]}
                      style={{ display: 'inline-block' }}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {HERO_ROTATING_WORDS[wordIdx]}
                    </motion.span>
                  </AnimatePresence>
                </span>
              </span>
            </span>
          </h1>

          <p className="ws-crm-hero-sub">
            One workspace for every customer, invoice, and stock movement. Workshop turns billing, quotations, and follow-ups into clear action your whole team can run on.
          </p>

          <div className="ws-crm-hero-actions">
            <Link
              to="/signup"
              className="ws-crm-btn-primary"
              onMouseEnter={() => preloadRoute('/signup')}
              onFocus={() => preloadRoute('/signup')}
            >
              <span>Start for free</span>
              <ArrowRight size={15} className="ws-hero-btn-arrow" aria-hidden="true" />
            </Link>
            <Link
              to="/login"
              className="ws-crm-btn-secondary"
              onMouseEnter={() => preloadRoute('/login')}
              onFocus={() => preloadRoute('/login')}
            >
              Sign in
            </Link>
          </div>
        </div>
      </div>

      {/* Scroll-linked transition: Home window disappears → Multi-window Showcase appears */}
      <div ref={trackRef} className="ws-hero-scroll-track">
        <div className="ws-hero-sticky">
          {/* 1. Interactive Home App Preview (stays strictly on Home, static sidebar) */}
          <motion.div
            className="ws-hero-layer ws-hero-layer--home"
            aria-hidden={isHomeInert ? true : undefined}
            inert={isHomeInert}
            style={{
              opacity: homeOpacity,
              scale: prefersReducedMotion ? 1 : homeScale,
              y: prefersReducedMotion ? 0 : homeY,
              pointerEvents: homePointerEvents,
            }}
          >
            <section
              className="ws-home-preview-wrap"
              aria-label="Workshop home workspace preview"
              onFocus={() => setIsFocusWithin(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setIsFocusWithin(false)
                }
              }}
            >
              <div className="ws-home-win">
                <div className="ws-win-chrome">
                  <div className="ws-win-dots" aria-hidden="true">
                    <span className="ws-win-dot ws-win-dot--r" />
                    <span className="ws-win-dot ws-win-dot--y" />
                    <span className="ws-win-dot ws-win-dot--g" />
                  </div>
                  <div className="ws-win-breadcrumb">
                    <strong>Home</strong>
                  </div>
                  <span className="ws-home-topbar-right" aria-hidden="true">
                    <span>Configure</span>
                    <span>Help</span>
                  </span>
                </div>

                <div className="ws-home-body">
                  <RealSidebar activeKey="home" />

                  <div>
                    <div className="ws-home-topbar">
                      <span className="ws-home-topbar-left">
                        <HomeIcon size={13} /> Home
                      </span>
                      <span className="ws-home-topbar-right" aria-hidden="true">
                        <span>Main Store · Live</span>
                      </span>
                    </div>

                    <div className="ws-home-main-inner">
                      <h2 className="ws-home-greeting">What do you want to check?</h2>

                      {/* Persistent polite live region updated ONLY by manual query actions */}
                      <div className="ws-sr-only" aria-live="polite" aria-atomic="true">
                        {liveAnnouncement}
                      </div>

                      {/* Clay-style rounded prompt tray with chips & send button outside keyed subtree */}
                      <div className="ws-clay-prompt-tray">
                        <div className="ws-clay-prompt-input">
                          <AnimatePresence mode="wait">
                            <motion.div
                              key={activePrompt.key}
                              className="ws-home-prompt-text"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                            >
                              {activePrompt.prompt}
                              <span className="ws-clay-prompt-caret" aria-hidden="true" />
                            </motion.div>
                          </AnimatePresence>
                        </div>

                        <div className="ws-clay-prompt-bar">
                          <div className="ws-clay-prompt-chips">
                            {HOME_PROMPTS.map((item, idx) => (
                              <button
                                key={item.key}
                                type="button"
                                aria-pressed={idx === promptIdx}
                                className={`ws-home-chip ${idx === promptIdx ? 'is-active' : ''}`}
                                onClick={() => selectPromptManually(idx)}
                              >
                                <span className="ws-home-chip-dot" style={{ background: item.dot }} />
                                {item.label}
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            className="ws-home-prompt-send"
                            aria-label="Cycle sample query"
                            onClick={() => selectPromptManually((promptIdx + 1) % HOME_PROMPTS.length)}
                          >
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      </div>

                      <div className="ws-home-agenda-head">
                        <span>Live Answer</span>
                        <span className="ws-home-agenda-date">{activePrompt.time}</span>
                      </div>

                      <AnimatePresence mode="wait">
                        <motion.div
                          key={`res-${activePrompt.key}`}
                          className="ws-home-agenda-card"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                        >
                          <div className="ws-home-agenda-card-top">
                            <span className="ws-home-agenda-left">
                              <span className="ws-home-agenda-dot" style={{ background: activePrompt.dot }} />
                              {activePrompt.resultTitle}
                            </span>
                            <span className="ws-home-agenda-date">Today</span>
                          </div>
                          <div className="ws-home-agenda-desc">{activePrompt.resultDesc}</div>
                        </motion.div>
                      </AnimatePresence>

                      <div className="ws-home-agenda-row" style={{ marginTop: 14 }}>
                        <span className="ws-home-agenda-left">
                          <span className="ws-home-agenda-dot" style={{ background: '#f59e0b' }} />
                          {' '}Harborview Market · Payment follow-up
                        </span>
                        <span>10:00 – 10:30 AM</span>
                      </div>
                      <div className="ws-home-agenda-row">
                        <span className="ws-home-agenda-left">
                          <span className="ws-home-agenda-dot" style={{ background: '#94a3b8' }} />
                          {' '}Supplier restock · Oakridge Supply Co.
                        </span>
                        <span>11:15 – 11:45 AM</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </motion.div>

          {/* 2. Multi-window Workshop platform showcase revealed as Home disappears */}
          <motion.div
            className="ws-hero-layer ws-hero-layer--showcase"
            aria-hidden={isShowcaseInert ? true : undefined}
            inert={isShowcaseInert}
            style={{
              opacity: showcaseOpacity,
              scale: prefersReducedMotion ? 1 : showcaseScale,
              y: prefersReducedMotion ? 0 : showcaseY,
              pointerEvents: showcasePointerEvents,
            }}
          >
            <section className="ws-showcase-stage" aria-label="Workshop platform workspace preview">
              {/* Top-left floating team alert */}
              <div className="ws-float-card ws-float-alert" aria-hidden="true">
                <div className="ws-float-alert-head"># billing-alerts</div>
                <div className="ws-float-msg">
                  <span className="ws-float-avatar">R</span>
                  <div>
                    <strong>Daniel</strong> <span style={{ color: '#94a3b8' }}>10:24</span>
                    <div>
                      <span className="ws-float-mention">@Workshop</span> which invoices need follow-up today?
                    </div>
                  </div>
                </div>
                <div className="ws-float-msg">
                  <span className="ws-float-avatar ws-float-avatar--bot">W</span>
                  <div>
                    <strong>Workshop</strong> <span style={{ color: '#94a3b8' }}>BOT</span>
                    <div>INV-2041 (₹42,800) overdue &amp; QT-8204 accepted.</div>
                  </div>
                </div>
              </div>

              {/* Center main app window */}
              <div className="ws-main-win">
                <div className="ws-win-chrome">
                  <div className="ws-win-dots" aria-hidden="true">
                    <span className="ws-win-dot ws-win-dot--r" />
                    <span className="ws-win-dot ws-win-dot--y" />
                    <span className="ws-win-dot ws-win-dot--g" />
                  </div>
                  <div className="ws-win-breadcrumb">
                    <span>Automations</span>
                    <span>›</span>
                    <strong>Quote-to-Invoice</strong>
                  </div>
                  <span className="ws-win-ask">
                    <MessageSquare size={11} aria-hidden="true" />
                    Ask Workshop
                  </span>
                </div>

                <div className="ws-win-body">
                  <RealSidebar activeKey="automations" />

                  {/* Center workflow canvas */}
                  <div className="ws-win-canvas">
                    <div className="ws-win-subtabs">
                      <span className="ws-win-subtab">Editor</span>
                      <span className="ws-win-subtab is-active">
                        Runs <span className="ws-win-subtab-count">13</span>
                      </span>
                      <span className="ws-win-subtab">Settings</span>
                      <span className="ws-win-subtabs-spacer" />
                      <span className="ws-win-live">
                        <span className="ws-win-live-dot" />
                        {' '}Live
                      </span>
                    </div>

                    <div className="ws-win-flow">
                      <div className="ws-win-run-chip">
                        <strong>Run #14</strong>
                        <span>QT-8204 · Accepted</span>
                      </div>

                      <div className="ws-win-node-row">
                        <div className="ws-win-node ws-win-node--accent">
                          <span className="ws-win-node-icon"><QuotesIcon size={14} /></span>
                          <div>
                            <div className="ws-win-node-title">Deduct Stock &amp; Reserve</div>
                            <div className="ws-win-node-sub">100 bags reserved from Main Warehouse ledger.</div>
                          </div>
                        </div>
                        <div className="ws-win-connector" aria-hidden="true" />
                        <div className="ws-win-node">
                          <span className="ws-win-node-icon"><BillingIcon size={14} /></span>
                          <div>
                            <div className="ws-win-node-title">Generate GST Invoice</div>
                            <div className="ws-win-node-sub">Issued INV-10482 using your default template.</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right run history panel */}
                  <div className="ws-win-history" aria-hidden="true">
                    <div className="ws-win-history-title">Run history</div>
                    <div className="ws-win-run-list">
                      <div className="ws-win-run-item is-running">
                        <span className="ws-win-run-left"><Clock size={11} color="#2563eb" /> Run #14</span>
                        <span className="ws-win-run-time">Running</span>
                      </div>
                      <div className="ws-win-run-item">
                        <span className="ws-win-run-left"><CheckCircle2 size={11} color="#10b981" /> Run #13</span>
                        <span className="ws-win-run-time">yesterday</span>
                      </div>
                      <div className="ws-win-run-item">
                        <span className="ws-win-run-left"><CheckCircle2 size={11} color="#10b981" /> Run #12</span>
                        <span className="ws-win-run-time">2 days ago</span>
                      </div>
                      <div className="ws-win-run-item">
                        <span className="ws-win-run-left"><CheckCircle2 size={11} color="#10b981" /> Run #11</span>
                        <span className="ws-win-run-time">4 days ago</span>
                      </div>
                    </div>

                    <div className="ws-win-history-title" style={{ marginTop: 4 }}>Overview</div>
                    <div className="ws-win-kpi-grid">
                      <div className="ws-win-kpi ws-win-kpi--ok">
                        <div className="ws-win-kpi-val">149</div>
                        <div className="ws-win-kpi-label">Completed</div>
                      </div>
                      <div className="ws-win-kpi ws-win-kpi--err">
                        <div className="ws-win-kpi-val">2</div>
                        <div className="ws-win-kpi-label">Failed</div>
                      </div>
                      <div className="ws-win-kpi">
                        <div className="ws-win-kpi-val">1</div>
                        <div className="ws-win-kpi-label">In progress</div>
                      </div>
                      <div className="ws-win-kpi">
                        <div className="ws-win-kpi-val">2s</div>
                        <div className="ws-win-kpi-label">Avg. run time</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom-left dark workshop-mcp terminal */}
              <div className="ws-float-card ws-float-terminal" aria-hidden="true">
                <div className="ws-float-term-head">
                  <div className="ws-win-dots">
                    <span className="ws-win-dot ws-win-dot--r" />
                    <span className="ws-win-dot ws-win-dot--y" />
                    <span className="ws-win-dot ws-win-dot--g" />
                  </div>
                  <span>workshop-mcp v1.0</span>
                </div>
                <div className="ws-float-term-body">
                  <div className="ws-float-term-prompt">
                    <span>&gt;</span>Check low stock items and prepare a restock quote.
                  </div>
                  <div className="ws-float-term-tools">
                    Ran 3 MCP tools:
                    <div>└ get_workspace_info</div>
                    <div>└ queryBusinessData</div>
                    <div>└ create_uom</div>
                  </div>
                  <div className="ws-float-term-done">
                    ✓ Found 4 low-stock SKUs · Draft quote ready.
                  </div>
                </div>
              </div>

              {/* Right floating Quote preview card */}
              <div className="ws-float-card ws-float-quote" aria-hidden="true">
                <div className="ws-float-quote-head">
                  <div className="ws-win-dots">
                    <span className="ws-win-dot ws-win-dot--r" />
                    <span className="ws-win-dot ws-win-dot--y" />
                    <span className="ws-win-dot ws-win-dot--g" />
                  </div>
                  <span style={{ fontSize: '0.62rem', color: '#64748b', fontWeight: 600 }}>INV-10482</span>
                </div>
                <div className="ws-float-quote-body">
                  <div className="ws-float-quote-title">Northstar Retail</div>
                  <div className="ws-float-quote-sub">GST Tax Invoice · QT-8204</div>
                  <div className="ws-float-quote-row">
                    <span>Taxable Value</span>
                    <strong>₹45,932</strong>
                  </div>
                  <div className="ws-float-quote-row">
                    <span>CGST (9%) + SGST (9%)</span>
                    <strong>₹8,268</strong>
                  </div>
                  <div className="ws-float-quote-total">
                    <span>Total</span>
                    <span>₹54,200</span>
                  </div>
                  <div className="ws-float-quote-badge">
                    <CheckCircle2 size={11} />
                    Stock deducted &amp; emailed
                  </div>
                </div>
              </div>
            </section>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
