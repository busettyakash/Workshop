import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react'
import WorkshopLogo from '../../components/WorkshopLogo'
import {
  ArrowRight,
  FileCode2,
  FileText,
  Store,
  Users,
  Workflow,
} from 'lucide-react'

/* Friendly business names and icons for the data used in each AI answer. */
const SOURCE_META = {
  bills: { label: 'Invoices', Icon: BillingIcon },
  shop_profiles: { label: 'Business profile', Icon: Store },
  people: { label: 'Customers', Icon: PeopleIcon },
  products: { label: 'Products', Icon: ProductsIcon },
  product_stock_history: { label: 'Stock history', Icon: PriceHistoryIcon },
  quotes: { label: 'Quotations', Icon: QuotesIcon },
  bill_templates: { label: 'Invoice templates', Icon: FileCode2 },
}
import {
  BillingIcon,
  PeopleIcon,
  PriceHistoryIcon,
  ProductsIcon,
  QuotesIcon,
} from '../../components/icons/SidebarIcons'
import './PlatformShowcase.css'

const MATRIX_GLYPHS = [
  '1   =   %   +   <       ₹   0   2   :   1       =   *',
  '  0   >   /   1 | 2   +   :   0   .   %   1   =   >',
  '₹   +   :   1   0   =   %   /   2   0   -   <   :',
  '  -   0   <   =   1   :   0   .   *   1   0   %   +',
  '%   :   1   >   |   2   +   0   *   1   ₹   =   <',
  '  1   0   +   2   :   0   .   /   =   %   1   2   >',
]

const LEDGER_QUERIES = [
  {
    key: 'gst',
    label: 'GST & Invoices',
    prompt: 'Calculate GST breakdown and pending balance for Northstar Retail.',
    title: '₹46,000 taxable · ₹8,280 GST (18%)',
    desc: '9% CGST (₹4,140) + 9% SGST (₹4,140) applied automatically. Prior invoice INV-10482 is paid — credit balance ₹0.',
    sources: ['bills', 'shop_profiles', 'people'],
    badge: 'Verified',
    badgeTone: 'green',
  },
  {
    key: 'stock',
    label: 'Live Stock',
    prompt: 'Can we fulfill 50 bags of Organic Coffee from current warehouse batches?',
    title: '120 Bags on hand · 50 auto-reserved',
    desc: 'Sufficient stock available in Batch #B-204. Remaining post-order inventory: 70 Bags (above reorder threshold of 25).',
    sources: ['products', 'product_stock_history'],
    badge: 'In stock',
    badgeTone: 'blue',
  },
  {
    key: 'quotes',
    label: 'Quotes → Bills',
    prompt: 'Which accepted quotations are ready to convert into invoices today?',
    title: '3 accepted quotes · ₹1.42L ready',
    desc: 'QT-9204 (Harborview Market), QT-9209 (Crestline Foods), and QT-9211 (Westgate Market) can be converted in one click.',
    sources: ['quotes', 'bill_templates'],
    badge: 'Action ready',
    badgeTone: 'amber',
  },
]

const REPORT_TABS = {
  billing: {
    label: 'Billing',
    kpis: [
      { label: 'Billed value', val: '₹4.9L', sub: '37 invoices' },
      { label: 'Collected', val: '₹4.1L', sub: '84.2% rate' },
      { label: 'Unpaid due', val: '₹77.4K', sub: '2 overdue' },
      { label: 'GST collected', val: '₹74.8K', sub: 'CGST + SGST' },
    ],
    bars: [
      { label: 'Jul', pct: 48 },
      { label: 'Aug', pct: 64 },
      { label: 'Sep', pct: 86 },
      { label: 'Oct', pct: 58 },
      { label: 'Nov', pct: 74 },
      { label: 'Dec', pct: 94 },
    ],
  },
  inventory: {
    label: 'Inventory',
    kpis: [
      { label: 'Stock value', val: '₹18.4L', sub: '1,240 SKUs' },
      { label: 'Healthy SKUs', val: '1,182', sub: '95.3% available' },
      { label: 'Low stock', val: '42', sub: 'Reorder soon' },
      { label: 'Out of stock', val: '16', sub: 'Draft PO ready' },
    ],
    bars: [
      { label: 'Grains', pct: 88 },
      { label: 'Oils', pct: 62 },
      { label: 'Coffee', pct: 44 },
      { label: 'Spices', pct: 76 },
      { label: 'Dairy', pct: 54 },
      { label: 'Pack', pct: 92 },
    ],
  },
  quotes: {
    label: 'Quotes',
    kpis: [
      { label: 'Quoted value', val: '₹9.6L', sub: '28 quotes' },
      { label: 'Accepted', val: '₹6.2L', sub: '64.5% win rate' },
      { label: 'Pending', val: '₹2.8L', sub: '7 awaiting reply' },
      { label: 'Avg quote', val: '₹34.2K', sub: '+8.4% MoM' },
    ],
    bars: [
      { label: 'Jul', pct: 52 },
      { label: 'Aug', pct: 68 },
      { label: 'Sep', pct: 60 },
      { label: 'Oct', pct: 80 },
      { label: 'Nov', pct: 72 },
      { label: 'Dec', pct: 90 },
    ],
  },
}

export default function PlatformShowcase() {
  const prefersReducedMotion = useReducedMotion()
  const [ledgerTab, setLedgerTab] = useState('gst')
  const [reportTab, setReportTab] = useState('billing')
  const [activePillar, setActivePillar] = useState('context')
  const [activeHub, setActiveHub] = useState('billing')
  const [activeRayIdx, setActiveRayIdx] = useState(0)
  const [hubTicks, setHubTicks] = useState({ billing: 0, stock: 0, quotes: 0 })
  const cycleHub = (key, rayIdx) => {
    setActiveHub(key)
    if (typeof rayIdx === 'number') setActiveRayIdx(rayIdx)
    setHubTicks((prev) => ({
      billing: prev.billing + 1,
      stock: prev.stock + 1,
      quotes: prev.quotes + 1,
    }))
  }
  const [isCompact, setIsCompact] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(max-width: 680px)').matches
  })
  const ledgerTabRefs = useRef({})
  const reportTabRefs = useRef({})
  const ledgerBandRef = useRef(null)
  const pillarsTrackRef = useRef(null)
  const globeTrackRef = useRef(null)
  const lastLedgerChapterRef = useRef(0)
  const ledgerTablistFocusedRef = useRef(false)
  const ledgerHoveredRef = useRef(false)
  const reportKeys = Object.keys(REPORT_TABS)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const mql = window.matchMedia('(max-width: 680px)')
    const onChange = (e) => setIsCompact(e.matches)
    setIsCompact(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  const useScrollCards = !prefersReducedMotion

  const { scrollYProgress: globeScroll } = useScroll({
    target: globeTrackRef,
    offset: ['start start', 'end end'],
    layoutEffect: false,
  })

  const globeRotateRaw = useTransform(globeScroll, [0, 1], [0, 180])
  const globeRotate = useSpring(globeRotateRaw, { stiffness: 90, damping: 24, mass: 0.4 })

  useMotionValueEvent(globeScroll, 'change', (latest) => {
    if (!useScrollCards) return
    if (latest < 0.30) setReportTab('billing')
    else if (latest < 0.62) setReportTab('inventory')
    else setReportTab('quotes')
  })

  const { scrollYProgress: pillarsScroll } = useScroll({
    target: pillarsTrackRef,
    offset: ['start start', 'end end'],
    layoutEffect: false,
  })

  useMotionValueEvent(pillarsScroll, 'change', (latest) => {
    if (!useScrollCards) return
    if (latest < 0.32) setActivePillar('context')
    else if (latest < 0.65) setActivePillar('orchestration')
    else setActivePillar('ecosystem')
  })

  // Card 1: Context — enters center first, then fans left as Orchestration arrives
  const card1Opacity = useTransform(pillarsScroll, [0, 0.14, 1], [0.25, 1, 1])
  const card1X = useTransform(pillarsScroll, [0, 0.28, 0.56, 0.88, 1], isCompact ? [0, 0, -26, -42, -42] : [0, 0, -185, -245, -245])
  const card1Y = useTransform(pillarsScroll, [0, 0.2, 0.56, 0.88, 1], isCompact ? [70, 0, 10, 14, 14] : [90, 0, 18, 28, 28])
  const card1Rotate = useTransform(pillarsScroll, [0, 0.28, 0.56, 0.88, 1], isCompact ? [0, 0, -4, -6, -6] : [0, 0, -7, -10, -10])
  const card1Scale = useTransform(pillarsScroll, [0, 0.22, 0.56, 1], isCompact ? [0.94, 1, 0.97, 0.97] : [0.92, 1, 0.96, 0.96])

  // Card 2: Orchestration — slides up into center on second scroll, stays proud in the middle
  const card2Opacity = useTransform(pillarsScroll, [0.18, 0.34, 1], [0, 1, 1])
  const card2X = useTransform(pillarsScroll, [0.18, 0.5, 1], [0, 0, 0])
  const card2Y = useTransform(pillarsScroll, [0.18, 0.42, 0.88, 1], isCompact ? [80, -6, -8, -8] : [120, -10, -14, -14])
  const card2Rotate = useTransform(pillarsScroll, [0.18, 0.42, 1], [2, 0, 0])
  const card2Scale = useTransform(pillarsScroll, [0.18, 0.42, 1], isCompact ? [0.92, 1.01, 1.01] : [0.9, 1.02, 1.02])

  // Card 3: Ecosystem — slides up and fans right on final scroll so all 3 form the fanned deck
  const card3Opacity = useTransform(pillarsScroll, [0.46, 0.64, 1], [0, 1, 1])
  const card3X = useTransform(pillarsScroll, [0.46, 0.72, 0.92, 1], isCompact ? [8, 32, 42, 42] : [40, 210, 245, 245])
  const card3Y = useTransform(pillarsScroll, [0.46, 0.72, 0.92, 1], isCompact ? [80, 14, 16, 16] : [130, 22, 26, 26])
  const card3Rotate = useTransform(pillarsScroll, [0.46, 0.72, 0.92, 1], isCompact ? [2, 5, 6, 6] : [3, 8, 10, 10])
  const card3Scale = useTransform(pillarsScroll, [0.46, 0.72, 1], isCompact ? [0.92, 0.97, 0.97] : [0.9, 0.96, 0.96])

  const { scrollYProgress: ledgerScroll } = useScroll({
    target: ledgerBandRef,
    offset: ['start start', 'end end'],
    layoutEffect: false,
  })

  useMotionValueEvent(ledgerScroll, 'change', (latest) => {
    if (!useScrollCards || ledgerTablistFocusedRef.current) return
    let chapter = 2
    if (latest < 0.34) {
      chapter = 0
    } else if (latest < 0.67) {
      chapter = 1
    }
    if (chapter === lastLedgerChapterRef.current) return
    lastLedgerChapterRef.current = chapter
    const chapterKeys = ['gst', 'stock', 'quotes']
    setLedgerTab(chapterKeys[chapter])
  })

  // Auto-cycle the 3 ledger tabs so they advance smoothly even without clicking or deep scrolling
  useEffect(() => {
    if (prefersReducedMotion) return undefined
    const chapterKeys = ['gst', 'stock', 'quotes']
    const timer = window.setInterval(() => {
      if (ledgerHoveredRef.current || ledgerTablistFocusedRef.current) return
      setLedgerTab((prev) => {
        const nextIdx = (chapterKeys.indexOf(prev) + 1) % chapterKeys.length
        lastLedgerChapterRef.current = nextIdx
        return chapterKeys[nextIdx]
      })
    }, 3400)
    return () => window.clearInterval(timer)
  }, [prefersReducedMotion, ledgerTab])

  const movieScale = useTransform(ledgerScroll, [0, 0.25], [0.96, 1])
  const movieY = useTransform(ledgerScroll, [0, 0.25], [24, 0])
  const movieOpacity = useTransform(ledgerScroll, [0, 0.2], [0.85, 1])

  const handleRovingKeyDown = (event, keys, currentKey, setKey, refs) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const idx = keys.indexOf(currentKey)
    const dir = event.key === 'ArrowRight' ? 1 : -1
    const nextKey = keys[(idx + dir + keys.length) % keys.length]
    setKey(nextKey)
    refs.current[nextKey]?.focus()
  }

  const activeLedger = LEDGER_QUERIES.find((q) => q.key === ledgerTab) || LEDGER_QUERIES[0]

  const pillarItems = [
    {
      key: 'context',
      theme: 'light',
      icon: Users,
      title: 'Context',
      desc: 'Every customer, GSTIN, invoice, email thread, and payment history linked on one live record.',
      chipType: 'light',
      chipContent: (
        <>
          <span className="ws-ps-live-dot" />
          <span><strong>#billing-alerts</strong> · INV-2041 verified</span>
        </>
      ),
      rows: [
        { label: 'Northstar Retail', pill: 'Verified', tone: 'green' },
        { label: 'Harborview Market', pill: '₹42.8K due', tone: 'amber' },
        { label: 'Crestline Foods', pill: '24 bills', tone: 'blue' },
      ],
      motionStyle: { opacity: card1Opacity, x: card1X, y: card1Y, rotate: card1Rotate, scale: card1Scale, zIndex: 1 },
    },
    {
      key: 'orchestration',
      theme: 'dark',
      icon: Workflow,
      title: 'Orchestration',
      desc: 'Turn accepted quotations into deducted inventory, GST PDF invoices, and email follow-ups automatically.',
      chipType: 'invoice-dark',
      chipContent: (
        <>
          <span><strong>INV-10482</strong> · ₹54,200</span>
          <span className="ws-ps-pill ws-ps-pill--green-dark">Stock deducted</span>
        </>
      ),
      rows: [
        { label: 'Quote accepted', pill: 'Trigger', tone: 'blue-dark' },
        { label: 'Batch stock deducted', pill: 'Done', tone: 'green-dark' },
        { label: 'PDF invoice emailed', pill: 'Sent', tone: 'green-dark' },
      ],
      motionStyle: { opacity: card2Opacity, x: card2X, y: card2Y, rotate: card2Rotate, scale: card2Scale, zIndex: 3 },
    },
    {
      key: 'ecosystem',
      theme: 'blue',
      icon: FileCode2,
      title: 'Ecosystem',
      desc: 'Upload custom HTML invoice templates and connect AI tools over live MCP endpoints securely.',
      chipType: 'dark',
      chipContent: (
        <>
          <span>&gt; workshop-mcp</span>
          <span className="ws-ps-chip-ok">4 tools ready</span>
        </>
      ),
      rows: [
        { label: 'Custom GST templates', pill: 'Up to 10', tone: 'glass' },
        { label: 'Live MCP server', pill: 'Active', tone: 'glass' },
        { label: 'Role-based access', pill: 'Multi-team', tone: 'glass' },
      ],
      motionStyle: { opacity: card3Opacity, x: card3X, y: card3Y, rotate: card3Rotate, scale: card3Scale, zIndex: 2 },
    },
  ]

  return (
    <div className="ws-ps-root">
      {/* ── A. Connected 3-Pillar System (white & blue fanned card deck) ── */}
      <div className="ws-ps-pillars-band">
        <section className="ws-ps-section ws-ps-pillars-section" aria-labelledby="ws-pillars-heading">
          <div className="ws-ps-head ws-ps-head--center">
            <h2 id="ws-pillars-heading" className="ws-ps-title ws-ps-title--xl">
              Everything you run.<br />
              All connected.
            </h2>
            <div className="ws-ps-head-actions">
              <Link to="/signup" className="ws-ps-pill-cta ws-ps-pill-cta--primary">
                <span>Start for free</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link to="/login" className="ws-ps-pill-cta ws-ps-pill-cta--soft">
                <span>Sign in</span>
              </Link>
            </div>
          </div>

          <div
            ref={pillarsTrackRef}
            className={`ws-ps-pillars-track ${useScrollCards ? 'is-scroll-driven' : ''}`}
          >
            <div className={`ws-ps-pillars-sticky ${useScrollCards ? 'is-scroll-driven' : ''}`}>
              <div className={`ws-ps-pillars-stage ${useScrollCards ? 'is-scroll-driven' : ''}`}>
                {pillarItems.map((item, idx) => {
                  const Icon = item.icon
                  return (
                    <motion.article
                      key={item.key}
                      tabIndex={useScrollCards ? 0 : undefined}
                      className={`ws-ps-pillar ws-ps-pillar--${item.theme} ws-ps-pillar--float-${idx + 1} ${useScrollCards ? 'ws-ps-pillar--deck' : ''} ${activePillar === item.key ? 'is-focused' : ''}`}
                      style={useScrollCards ? item.motionStyle : undefined}
                      onMouseEnter={() => setActivePillar(item.key)}
                      onFocus={() => setActivePillar(item.key)}
                    >
                      <div>
                        <div className="ws-ps-pillar-top">
                          <span className="ws-ps-pillar-icon"><Icon size={28} aria-hidden="true" /></span>
                        </div>
                        <h3>{item.title}</h3>
                        <p>{item.desc}</p>
                      </div>
                      <div className={`ws-ps-float-chip ws-ps-float-chip--${item.chipType}`} aria-hidden="true">
                        {item.chipContent}
                      </div>
                      <div className="ws-ps-mini-list">
                        {item.rows.map((row) => {
                          const pillClass = row.tone ? `ws-ps-pill ws-ps-pill--${row.tone}` : 'ws-ps-pill'
                          return (
                            <div key={row.label} className="ws-ps-mini-row">
                              <span>{row.label}</span>
                              <span className={pillClass}>
                                {row.pill}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </motion.article>
                  )
                })}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* ── B. Full-width White & Blue "Feed the ledger machine" (scroll-driven tabs) ── */}
      <section
        ref={ledgerBandRef}
        className={`ws-ps-ledger-band ${useScrollCards ? 'is-scroll-driven' : ''}`}
        aria-labelledby="ws-ledger-heading"
      >
        <div className="ws-ps-matrix" aria-hidden="true">
          {MATRIX_GLYPHS.map((row, idx) => (
            <div key={`ps-mx-${idx}`} className="ws-ps-matrix-row">{row}</div>
          ))}
        </div>
        <div className={`ws-ps-ledger-band-inner ${useScrollCards ? 'is-scroll-driven' : ''}`}>
          <motion.div
            className="ws-ps-ledger-hero ws-ps-ledger-hero--left"
            initial={false}
          >
            <h2 id="ws-ledger-heading" className="ws-ps-ledger-title ws-ps-ledger-title--band ws-ps-ledger-title--left">
              <span className="ws-ps-ledger-line">
                <span>Feed</span>
                <span className="ws-ps-printer" aria-hidden="true">
                  <svg viewBox="0 0 110 98" width="136" height="120" fill="none">
                    <defs>
                      <linearGradient id="ws-pr-top" x1="18" y1="8" x2="90" y2="34" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#f8fafc" />
                        <stop offset="1" stopColor="#cbd5e1" />
                      </linearGradient>
                      <linearGradient id="ws-pr-body" x1="12" y1="30" x2="96" y2="86" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#e2e8f0" />
                        <stop offset="0.55" stopColor="#cbd5e1" />
                        <stop offset="1" stopColor="#94a3b8" />
                      </linearGradient>
                      <linearGradient id="ws-pr-side" x1="68" y1="32" x2="98" y2="86" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#cbd5e1" />
                        <stop offset="1" stopColor="#94a3b8" />
                      </linearGradient>
                      <linearGradient id="ws-pr-paper" x1="30" y1="54" x2="54" y2="90" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#f8fafc" />
                        <stop offset="1" stopColor="#e2e8f0" />
                      </linearGradient>
                    </defs>
                    {/* Angled top paper feeder tray */}
                    <path d="M24 22L44 8L82 14L66 28Z" fill="url(#ws-pr-top)" stroke="#94a3b8" strokeWidth="1.2" strokeLinejoin="round" />
                    <path d="M40 16L88 12L74 28L30 28Z" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.1" strokeLinejoin="round" />
                    {/* Isometric 3D printer body */}
                    <path d="M12 36C12 30 16 26 22 25L68 22C74 22 80 25 84 30L94 42V74C94 79 90 83 84 84L68 88L18 82C14 81 12 78 12 73V36Z" fill="url(#ws-pr-body)" stroke="#64748b" strokeWidth="1.3" strokeLinejoin="round" />
                    {/* Right shaded side panel */}
                    <path d="M70 34L94 42V74C94 79 90 83 84 84L70 88V34Z" fill="url(#ws-pr-side)" opacity="0.65" />
                    <rect x="78" y="66" width="10" height="5" rx="2" fill="#475569" opacity="0.7" />
                    {/* Recessed front paper slot */}
                    <path d="M18 46L60 50V66L18 60V46Z" fill="#334155" stroke="#1e293b" strokeWidth="1.1" strokeLinejoin="round" />
                    {/* Curved paper rolling out */}
                    <g className="ws-ps-paper">
                      <path d="M24 52L58 55L44 85C42 88 38 89 34 88L8 82C14 74 20 63 24 52Z" fill="url(#ws-pr-paper)" stroke="#cbd5e1" strokeWidth="1.2" strokeLinejoin="round" />
                      <path d="M24 62L46 65M20 69L40 72M16 76L34 79" stroke="#94a3b8" strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
                    </g>
                    {/* Big glossy googly eyes */}
                    <g>
                      <ellipse cx="32" cy="36" rx="11" ry="11.5" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.2" />
                      <circle cx="34.5" cy="38.5" r="5.6" fill="#0f172a" />
                      <circle cx="36.2" cy="36.2" r="1.8" fill="#ffffff" />
                    </g>
                    <g>
                      <ellipse cx="59" cy="39" rx="11.5" ry="12" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.2" />
                      <circle cx="57" cy="41.5" r="5.8" fill="#0f172a" />
                      <circle cx="59" cy="39" r="1.9" fill="#ffffff" />
                    </g>
                  </svg>
                </span>
                <span>the</span>
              </span>
              <span className="ws-ps-ledger-line ws-ps-ledger-accent">ledger machine</span>
            </h2>
            <div className="ws-ps-ledger-actions ws-ps-ledger-actions--left">
              <Link to="/signup" className="ws-ps-band-cta">
                <span>Explore AI workspace</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </motion.div>

          <motion.div
            className="ws-ps-ledger-window"
            onMouseEnter={() => { ledgerHoveredRef.current = true }}
            onMouseLeave={() => { ledgerHoveredRef.current = false }}
            onFocus={() => { ledgerTablistFocusedRef.current = true }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) {
                ledgerTablistFocusedRef.current = false
              }
            }}
            style={
              prefersReducedMotion
                ? undefined
                : { scale: movieScale, y: movieY, opacity: movieOpacity, transformOrigin: 'center bottom' }
            }
          >
            <div className="ws-ps-window-chrome">
              <div className="ws-ps-window-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div
                className="ws-ps-tabs"
                role="tablist"
                tabIndex={-1}
                aria-label="Ledger query examples"
                onKeyDown={(e) => handleRovingKeyDown(
                  e,
                  LEDGER_QUERIES.map((q) => q.key),
                  ledgerTab,
                  setLedgerTab,
                  ledgerTabRefs
                )}
              >
                {LEDGER_QUERIES.map((item) => (
                  <button
                    key={item.key}
                    id={`ws-ps-ledger-tab-${item.key}`}
                    ref={(el) => { ledgerTabRefs.current[item.key] = el }}
                    type="button"
                    role="tab"
                    tabIndex={ledgerTab === item.key ? 0 : -1}
                    aria-selected={ledgerTab === item.key}
                    aria-controls="ws-ps-ledger-panel"
                    className={`ws-ps-tab ws-ps-tab--band ${ledgerTab === item.key ? 'is-active' : ''}`}
                    onClick={() => setLedgerTab(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="ws-ps-pill ws-ps-pill--blue">Live MCP</span>
            </div>

            <div
              id="ws-ps-ledger-panel"
              className="ws-ps-query-box ws-ps-query-box--band"
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`ws-ps-ledger-tab-${ledgerTab}`}
            >
              <motion.div
                key={ledgerTab}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="ws-ps-query-inner"
              >
                <div className="ws-ps-prompt">
                  <WorkshopLogo size={17} color="#2563eb" />
                  <span>{activeLedger.prompt}</span>
                </div>

                <div className="ws-ps-answer-card ws-ps-answer-card--band">
                  <div className="ws-ps-answer-head">
                    <span className="ws-ps-answer-title ws-ps-answer-title--band">{activeLedger.title}</span>
                    <span className={`ws-ps-pill ws-ps-pill--${activeLedger.badgeTone}`}>
                      {activeLedger.badge}
                    </span>
                  </div>
                  <p className="ws-ps-answer-desc ws-ps-answer-desc--band">{activeLedger.desc}</p>
                  <div className="ws-ps-sources" aria-label="Data sources cited">
                    {activeLedger.sources.map((src) => {
                      const meta = SOURCE_META[src] || { label: src, Icon: FileText }
                      const SrcIcon = meta.Icon
                      return (
                        <span key={src} className="ws-ps-pill ws-ps-pill--source" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <SrcIcon size={12} aria-hidden="true" />
                          <span>{meta.label}</span>
                        </span>
                      )
                    })}
                  </div>
                </div>
              </motion.div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ── C. Radial Starburst Network Hub (big left copy + interactive signal hub right) ── */}
      <section className="ws-ps-section ws-ps-hub-section" aria-labelledby="ws-bento-heading">
        <div className="ws-ps-hub-layout">
          <div className="ws-ps-hub-copy">
            <h2 id="ws-bento-heading" className="ws-ps-title ws-ps-hub-title">
              Designed for the speed of real retail.
            </h2>
            <p className="ws-ps-hub-desc">
              Billing, GST calculations, batch inventory, quotations, custom HTML templates, team permissions, and AI agents all radiate from one live ledger.
            </p>
          </div>

          <div className="ws-ps-starburst">
            <svg viewBox="0 0 460 420" className="ws-ps-starburst-svg" fill="none" aria-label="Interactive retail signal rays">
              {Array.from({ length: 48 }).map((_, i) => {
                const angle = (i / 48) * Math.PI * 2
                const isPrimary = i % 6 === 0
                const hubKeys = ['billing', 'stock', 'quotes']
                const hubKey = hubKeys[(i / 6) % hubKeys.length]
                const isActiveRay = isPrimary && (activeRayIdx === i || activeHub === hubKey)
                const r1 = 50
                const r2 = isPrimary ? 168 : 114 + (i % 5) * 18
                const x1 = 230 + Math.cos(angle) * r1
                const y1 = 210 + Math.sin(angle) * r1
                const x2 = 230 + Math.cos(angle) * r2
                const y2 = 210 + Math.sin(angle) * r2
                const rayLabelMap = {
                  billing: 'Show GST Billing context',
                  stock: 'Show Batch Stock context',
                  quotes: 'Show Quotes context',
                }
                let groupClass
                if (isPrimary) {
                  groupClass = isActiveRay ? 'ws-ps-ray-group is-active' : 'ws-ps-ray-group'
                }
                let strokeColor = '#cbd5e1'
                let strokeWidth = '1'
                let lineOpacity = 0.65
                let circleRadius = 2.5
                let circleFill = '#94a3b8'
                if (isPrimary) {
                  strokeColor = isActiveRay ? '#1d4ed8' : '#2563eb'
                  strokeWidth = isActiveRay ? '2.4' : '1.6'
                  lineOpacity = isActiveRay ? 1 : 0.72
                  circleRadius = isActiveRay ? 5.6 : 4.4
                  circleFill = isActiveRay ? '#1d4ed8' : '#2563eb'
                }
                return (
                  <g
                    key={`ray-${i}`}
                    className={groupClass}
                    role={isPrimary ? 'button' : undefined}
                    tabIndex={isPrimary ? 0 : undefined}
                    aria-hidden={isPrimary ? undefined : true}
                    aria-label={isPrimary ? rayLabelMap[hubKey] : undefined}
                    onClick={isPrimary ? () => cycleHub(hubKey, i) : undefined}
                    onKeyDown={isPrimary ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        cycleHub(hubKey, i)
                      }
                    } : undefined}
                  >
                    {isPrimary && (
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="transparent"
                        strokeWidth="18"
                        className="ws-ps-ray-hit"
                      />
                    )}
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={strokeColor}
                      strokeWidth={strokeWidth}
                      strokeDasharray={isPrimary ? undefined : '4 5'}
                      opacity={lineOpacity}
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r={circleRadius}
                      fill={circleFill}
                    />
                    {isPrimary && (
                      <circle r="4" fill="#2563eb" className="ws-ps-ray-travel">
                        <animateMotion
                          dur={`${3.4 + (i % 4) * 0.45}s`}
                          repeatCount="indefinite"
                          begin={`${(i / 48) * 3}s`}
                          path={`M${x1},${y1} L${x2},${y2}`}
                        />
                        <animate
                          attributeName="opacity"
                          values="0;1;1;0"
                          dur={`${3.4 + (i % 4) * 0.45}s`}
                          repeatCount="indefinite"
                          begin={`${(i / 48) * 3}s`}
                        />
                      </circle>
                    )}
                  </g>
                )
              })}
              <circle cx="230" cy="210" r="50" fill="#ffffff" stroke="#dbeafe" strokeWidth="1.5" />
              <circle cx="230" cy="210" r="39" fill="#eff6ff" />
              <text
                x="230"
                y="221"
                textAnchor="middle"
                fill="#2563eb"
                fontSize="28"
                fontWeight="800"
                fontFamily="var(--font-display, Inter, sans-serif)"
              >
                W
              </text>
            </svg>

            {/* Clickable signal cards using Workshop's real sidebar icons */}
            {[
              {
                key: 'billing',
                Icon: BillingIcon,
                kicker: 'GST Billing',
                messages: [
                  '₹46,000 taxable · ₹8,280 GST verified',
                  'INV-10482 paid · ₹54,200 settled',
                  'CGST 9% + SGST 9% auto-matched',
                  'INV-10489 issued · ₹28,450 billed',
                  'GSTR-1 export synced · 37 invoices',
                  'INV-10492 reminder sent · ₹19,800',
                ],
                cls: 'ws-ps-signal-card--1',
              },
              {
                key: 'stock',
                Icon: ProductsIcon,
                kicker: 'Batch Stock',
                messages: [
                  '42 SKUs checked · 8 low',
                  'Batch #B-204 synced across 2 stores',
                  'Arabica Coffee · 8 bags to reorder',
                  'Organic Oat Flour · 48 bags ready',
                  'Hardware Things · Heavy things',
                  'Batch #B-211 received · +120 units',
                ],
                cls: 'ws-ps-signal-card--2',
              },
              {
                key: 'quotes',
                Icon: QuotesIcon,
                kicker: 'Quotes',
                messages: [
                  'QT-9204 accepted · ready to bill',
                  'QT-9209 sent to Crestline Foods',
                  'QT-9211 converted → INV-10485',
                  'QT-9215 drafted · ₹62,400 estimate',
                  'QT-9220 approved by Northstar Retail',
                  'QT-9224 revised · 12% bulk discount',
                ],
                cls: 'ws-ps-signal-card--3',
              },
            ].map(({ key, Icon, kicker, messages, cls }) => {
              const isSelected = activeHub === key
              const displayMsg = messages[hubTicks[key] % messages.length]
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => cycleHub(key)}
                  className={`ws-ps-signal-card ${cls} ${isSelected ? 'is-active' : ''}`}
                >
                  <span className="ws-ps-signal-icon"><Icon size={16} /></span>
                  <div>
                    <div className="ws-ps-signal-kicker">{kicker}</div>
                    <div className="ws-ps-signal-text">{displayMsg}</div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* ── D. Scroll-Driven Orbital Globe Reporting Showcase (white & blue) ── */}
      <section
        ref={globeTrackRef}
        className={`ws-ps-globe-track ${useScrollCards ? 'is-scroll-driven' : ''}`}
        aria-labelledby="ws-report-heading"
      >
        <div className={`ws-ps-section ws-ps-report-section ${useScrollCards ? 'is-scroll-driven' : ''}`}>
          <div className="ws-ps-globe-layout">
            {/* Left: stationary wireframe globe + orbiting outer ring & dots */}
            <div className="ws-ps-globe-wrap" aria-hidden="true">
              <svg viewBox="0 0 380 380" className="ws-ps-globe-svg" fill="none">
                <circle cx="190" cy="190" r="136" stroke="#93c5fd" strokeWidth="1.2" />
                <ellipse cx="190" cy="112" rx="112" ry="26" stroke="#dbeafe" strokeWidth="1.1" />
                <ellipse cx="190" cy="150" rx="132" ry="34" stroke="#bfdbfe" strokeWidth="1.1" />
                <ellipse cx="190" cy="190" rx="136" ry="38" stroke="#93c5fd" strokeWidth="1.2" />
                <ellipse cx="190" cy="230" rx="132" ry="34" stroke="#bfdbfe" strokeWidth="1.1" />
                <ellipse cx="190" cy="268" rx="112" ry="26" stroke="#dbeafe" strokeWidth="1.1" />
                <ellipse cx="190" cy="190" rx="44" ry="136" stroke="#dbeafe" strokeWidth="1.1" />
                <ellipse cx="190" cy="190" rx="92" ry="136" stroke="#bfdbfe" strokeWidth="1.1" />
                <line x1="190" y1="54" x2="190" y2="326" stroke="#dbeafe" strokeWidth="1.1" />
              </svg>
              <motion.svg
                viewBox="0 0 380 380"
                className="ws-ps-globe-orbit"
                fill="none"
                style={useScrollCards ? { rotate: globeRotate } : undefined}
              >
                <circle cx="190" cy="190" r="172" stroke="#bfdbfe" strokeWidth="1.2" strokeDasharray="3 5" />
                <circle cx="190" cy="18" r="6" fill="#2563eb" />
                <circle cx="312" cy="68" r="3" fill="#60a5fa" />
                <circle cx="362" cy="190" r="4.5" fill="#3b82f6" />
                <circle cx="312" cy="312" r="2.8" fill="#60a5fa" />
                <circle cx="190" cy="362" r="5" fill="#2563eb" />
                <circle cx="68" cy="312" r="3" fill="#93c5fd" />
                <circle cx="18" cy="190" r="4" fill="#3b82f6" />
                <circle cx="68" cy="68" r="2.8" fill="#60a5fa" />
              </motion.svg>
            </div>

            {/* Right: scroll-driven chapters matching Image 1, Image 2, and wave report */}
            <div className="ws-ps-globe-right">
              {!useScrollCards && (
                <div className="ws-ps-tabs" role="tablist" tabIndex={-1} aria-label="Report chapters">
                  {Object.entries(REPORT_TABS).map(([key, cfg]) => (
                    <button
                      key={key}
                      id={`ws-ps-report-tab-${key}`}
                      ref={(el) => { reportTabRefs.current[key] = el }}
                      type="button"
                      role="tab"
                      tabIndex={reportTab === key ? 0 : -1}
                      aria-selected={reportTab === key}
                      aria-controls="ws-ps-report-panel"
                      className={`ws-ps-tab ${reportTab === key ? 'is-active' : ''}`}
                      onClick={() => setReportTab(key)}
                      onKeyDown={(e) => handleRovingKeyDown(e, reportKeys, reportTab, setReportTab, reportTabRefs)}
                    >
                      {cfg.label}
                    </button>
                  ))}
                </div>
              )}

              <div
                id={!useScrollCards ? 'ws-ps-report-panel' : undefined}
                role={!useScrollCards ? 'tabpanel' : undefined}
                aria-labelledby={!useScrollCards ? `ws-ps-report-tab-${reportTab}` : undefined}
                tabIndex={!useScrollCards ? 0 : undefined}
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={useScrollCards ? reportTab : 'static'}
                    initial={prefersReducedMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                    transition={{ duration: 0.22, ease: 'easeOut' }}
                    className="ws-ps-chapter"
                  >
                    {reportTab === 'billing' && (
                      <>
                        <div className="ws-ps-story-stack">
                          <div className="ws-ps-story-base">
                            <p className="ws-ps-story-lead">
                              This workspace tracks <span className="ws-ps-num-pill">37</span> invoices worth{' '}
                              <span className="ws-ps-num-pill">₹4.9L</span> from{' '}
                              <span className="ws-ps-num-pill">2</span> GST ledgers with active focus on:
                            </p>
                            <ul className="ws-ps-story-list">
                              <li>Collections rate reached <span className="ws-ps-trend ws-ps-trend--up">↑ 84.2%</span></li>
                              <li>Overdue invoices dropped <span className="ws-ps-trend ws-ps-trend--down">↓ 12.1%</span></li>
                            </ul>
                          </div>
                          <div className="ws-ps-story-overlay">
                            {[
                              { label: 'Collected', val: '₹4.1L', pct: 86 },
                              { label: 'GST Filed', val: '₹74.8K', pct: 64 },
                              { label: 'Pending Due', val: '₹58.2K', pct: 46 },
                              { label: 'Overdue', val: '₹19.2K', pct: 28 },
                            ].map((row) => (
                              <div key={row.label} className="ws-ps-rank-row">
                                <div
                                  className="ws-ps-rank-fill"
                                  style={{ width: `${row.pct}%` }}
                                  aria-hidden="true"
                                />
                                <div className="ws-ps-rank-content">
                                  <span>{row.label}</span>
                                  <span>{row.val}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="ws-ps-report-caption">
                          <h2 id="ws-report-heading" className="ws-ps-title">Stack ranked receivables</h2>
                          <p className="ws-ps-report-copy">
                            Turn raw invoices into prioritized payment visibility — see exactly what is collected, due, and overdue in real time.
                          </p>
                        </div>
                      </>
                    )}

                    {reportTab === 'inventory' && (
                      <>
                        <div className="ws-ps-story-stack">
                          <div className="ws-ps-story-base">
                            <p className="ws-ps-story-title">Batch #B-204 &amp; warehouse health</p>
                            <p className="ws-ps-story-sub">
                              1,182 of 1,240 SKUs are healthy across active batches. Auto-reorder alerts trigger before shelf stock hits zero.
                            </p>
                          </div>
                          <div className="ws-ps-story-overlay ws-ps-story-overlay--media">
                            <div className="ws-ps-media-head">
                              <span className="ws-ps-pill ws-ps-pill--blue">Live Batch Feed</span>
                              <span className="ws-ps-media-meta">95.3% healthy</span>
                            </div>
                            <div className="ws-ps-media-row">
                              <span>Arabica Coffee</span>
                              <span className="ws-ps-pill ws-ps-pill--amber">8 bags left</span>
                            </div>
                            <div className="ws-ps-media-row">
                              <span>Organic Oat Flour</span>
                              <span className="ws-ps-pill ws-ps-pill--green">48 bags</span>
                            </div>
                            <div className="ws-ps-progress-bar">
                              <div className="ws-ps-progress-fill" style={{ width: '78%' }} />
                            </div>
                          </div>
                        </div>
                        <div className="ws-ps-report-caption">
                          <h2 id="ws-report-heading" className="ws-ps-title">Faster batch visibility</h2>
                          <p className="ws-ps-report-copy">
                            Track container units, loose quantities, and reorder thresholds with every invoice and import lot updated automatically.
                          </p>
                        </div>
                      </>
                    )}

                    {reportTab === 'quotes' && (
                      <>
                        <div className="ws-ps-story-stack">
                          <div className="ws-ps-story-base">
                            <p className="ws-ps-story-lead">
                              Your team quoted <span className="ws-ps-num-pill">28</span> proposals totaling{' '}
                              <span className="ws-ps-num-pill">₹9.6L</span> with a{' '}
                              <span className="ws-ps-num-pill">64.5%</span> win rate across workspaces:
                            </p>
                            <ul className="ws-ps-story-list">
                              <li>Average ticket grew <span className="ws-ps-trend ws-ps-trend--up">↑ 8.4% MoM</span></li>
                              <li>7 quotes awaiting final approval</li>
                            </ul>
                          </div>
                          <div className="ws-ps-story-overlay ws-ps-story-overlay--quote">
                            <div className="ws-ps-media-head">
                              <span className="ws-ps-pill ws-ps-pill--blue">QT-9204 → INV-10482</span>
                              <span className="ws-ps-pill ws-ps-pill--green">Converted</span>
                            </div>
                            <div className="ws-ps-quote-metrics">
                              <div className="ws-ps-quote-metric">
                                <span>Accepted</span>
                                <strong>₹6.2L</strong>
                              </div>
                              <div className="ws-ps-quote-metric">
                                <span>Pending</span>
                                <strong>₹2.8L</strong>
                              </div>
                              <div className="ws-ps-quote-metric">
                                <span>Avg Quote</span>
                                <strong>₹34.2K</strong>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="ws-ps-report-caption">
                          <h2 id="ws-report-heading" className="ws-ps-title">Clear numbers across every workspace.</h2>
                          <p className="ws-ps-report-copy">
                            Every metric stays synced to the same live ledger — from accepted quotation to paid GST invoice.
                          </p>
                        </div>
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
