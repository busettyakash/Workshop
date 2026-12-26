import React, { useRef, useState } from 'react'
import { Link } from 'react-router'
import { motion, AnimatePresence } from 'motion/react'
import {
  ArrowRight,
  Terminal,
  Sparkles,
  Workflow,
} from 'lucide-react'
import {
  HomeIcon,
  NotesIcon,
  EmailsIcon,
  ReportsIcon,
  AutomationsIcon,
} from '../../components/icons/SidebarIcons'
import './LiveContextMcp.css'

const ATTIO_EASE = [0.22, 1, 0.36, 1]

const FEATURE_STRIP = [
  {
    icon: EmailsIcon,
    title: 'It logs itself.',
    desc: 'Bills, quotes, stock movements & emails captured automatically.',
  },
  {
    icon: AutomationsIcon,
    title: 'Your tools finally talk.',
    desc: 'Native workshop-mcp server connects Claude, Cursor & ChatGPT.',
  },
  {
    icon: NotesIcon,
    title: 'Gets to know you.',
    desc: 'Learns your GST rates, prefixes, units & supplier pricing.',
  },
  {
    icon: ReportsIcon,
    title: "Ask, and it's there.",
    desc: 'Any invoice, any margin, any stock count — in a second.',
  },
  {
    icon: HomeIcon,
    title: 'No agent left guessing.',
    desc: 'Scoped workspace access ensures every AI reads live facts.',
  },
]

const MCP_TABS = [
  {
    key: 'context',
    label: 'Context',
    badge: 'Live Context',
    heading: 'All of your signals, none of the noise.',
    headingMuted: 'Ready to act on.',
    desc: 'Every bill, quote, supplier payment, and stock ledger entry stays indexed and ready for instant lookup by your team or AI.',
    icon: Sparkles,
    nodes: [
      { label: 'Bills & GST', angle: -52, radius: 112 },
      { label: 'Stock Ledger', angle: 28, radius: 148 },
      { label: 'Quotes & Orders', angle: 145, radius: 118 },
      { label: 'Payments', angle: 222, radius: 152 },
    ],
  },
  {
    key: 'agents',
    label: 'Agents + automations',
    badge: 'MCP Automations',
    heading: 'An always-on operations engine.',
    headingMuted: 'Running 24/7.',
    desc: 'Accept quotes, deduct stock, generate invoices from your custom template, and email PDFs automatically through QStash workflows.',
    icon: Workflow,
    nodes: [
      { label: 'add-new-stock', angle: -38, radius: 130 },
      { label: 'Quote → Bill', angle: 44, radius: 115 },
      { label: 'Auto Email PDF', angle: 162, radius: 146 },
      { label: 'Low Stock Alert', angle: 238, radius: 118 },
    ],
  },
  {
    key: 'mcp',
    label: 'MCP Server',
    badge: 'workshop-mcp v1.0',
    heading: 'Connect any AI client via',
    headingMuted: 'Model Context Protocol.',
    desc: 'Expose workspace-scoped tools over stdio or HTTP so Claude, Cursor, and custom agents can query business data and manage stock safely.',
    icon: Terminal,
    nodes: [
      { label: 'get_workspace_info', angle: -60, radius: 142 },
      { label: 'list_uoms', angle: 18, radius: 112 },
      { label: 'create_uom', angle: 128, radius: 138 },
      { label: 'queryBusinessData', angle: 215, radius: 122 },
    ],
  },
]

export default function LiveContextMcpSection() {
  const [activeKey, setActiveKey] = useState('mcp')
  const tabRefs = useRef([])
  const activeTab = MCP_TABS.find((t) => t.key === activeKey) || MCP_TABS[0]

  const handleTabKeyDown = (event, index) => {
    const lastIndex = MCP_TABS.length - 1
    let nextIndex = null
    if (event.key === 'ArrowDown') {
      nextIndex = index === lastIndex ? 0 : index + 1
    } else if (event.key === 'ArrowUp') {
      nextIndex = index === 0 ? lastIndex : index - 1
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = lastIndex
    }
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = MCP_TABS[nextIndex]
    setActiveKey(nextTab.key)
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <section className="ucm-section">
      <div className="ucm-shell">
        {/* ── Top Horizon Arc Block ── */}
        <div className="ucm-frame ucm-hero-block">
          <div className="ucm-arc-glow" aria-hidden="true" />
          <div className="ucm-arc-line" aria-hidden="true" />

          <motion.div
            className="ucm-hero-copy"
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, ease: ATTIO_EASE }}
          >
            <p className="ucm-eyebrow">The only retail platform with</p>
            <h2 className="ucm-title">
              Live Context<span className="ucm-tm">MCP</span>
            </h2>
          </motion.div>
        </div>

        {/* ── 5-Column Hairline Feature Strip ── */}
        <div className="ucm-frame ucm-strip">
          {FEATURE_STRIP.map((item, idx) => {
            const Icon = item.icon
            return (
              <motion.div
                key={item.title}
                className="ucm-strip-cell"
                initial={{ opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.05, ease: ATTIO_EASE }}
              >
                <Icon size={16} strokeWidth={1.6} className="ucm-strip-icon" aria-hidden="true" />
                <div className="ucm-strip-text">
                  <h3 className="ucm-strip-title">{item.title}</h3>
                  <p className="ucm-strip-desc">{item.desc}</p>
                </div>
              </motion.div>
            )
          })}
        </div>

        {/* ── 2-Column Split: Tabs + Animated MCP Radar ── */}
        <div className="ucm-frame ucm-split">
          <div className="ucm-split-left">
            <div
              className="ucm-tabs"
              role="tablist"
              aria-label="Live Context capabilities"
              aria-orientation="vertical"
            >
              {MCP_TABS.map((tab, index) => {
                const isActive = tab.key === activeKey
                return (
                  <button
                    key={tab.key}
                    ref={(el) => {
                      tabRefs.current[index] = el
                    }}
                    id={`ucm-tab-${tab.key}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls="ucm-panel"
                    tabIndex={isActive ? 0 : -1}
                    className={`ucm-tab-btn ${isActive ? 'is-active' : ''}`}
                    onClick={() => setActiveKey(tab.key)}
                    onKeyDown={(e) => handleTabKeyDown(e, index)}
                  >
                    <span className="ucm-tab-label">{tab.label}</span>
                    {isActive && (
                      <motion.span
                        layoutId="ucm-tab-indicator"
                        className="ucm-tab-indicator"
                        transition={{ duration: 0.28, ease: ATTIO_EASE }}
                      />
                    )}
                  </button>
                )
              })}
            </div>

            <div
              id="ucm-panel"
              role="tabpanel"
              aria-labelledby={`ucm-tab-${activeTab.key}`}
              tabIndex={0}
              className="ucm-split-top"
            >
              <span className="ucm-pill">{activeTab.badge}</span>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab.key}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: ATTIO_EASE }}
                >
                  <h3 className="ucm-split-heading">
                    {activeTab.heading}{' '}
                    <span className="ucm-split-muted">{activeTab.headingMuted}</span>
                  </h3>
                  <p className="ucm-split-desc">{activeTab.desc}</p>
                </motion.div>
              </AnimatePresence>

              <Link to="/signup" className="ucm-cta-btn">
                <span>Start with MCP</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          <div className="ucm-split-right" aria-hidden="true">
            <div className="ucm-radar">
              {/* Concentric dashed/solid rings */}
              <div className="ucm-ring ucm-ring-1" />
              <div className="ucm-ring ucm-ring-2" />
              <div className="ucm-ring ucm-ring-3" />
              <div className="ucm-ring ucm-ring-4" />
              <div className="ucm-crosshair ucm-crosshair-v" />
              <div className="ucm-crosshair ucm-crosshair-h" />

              {/* Subtle rotating sweep beam */}
              <motion.div
                className="ucm-sweep"
                animate={{ rotate: 360 }}
                transition={{ duration: 14, repeat: Infinity, ease: 'linear' }}
              />

              {/* Center pulsing core */}
              <motion.div
                className="ucm-core-pulse"
                animate={{ scale: [1, 1.85, 1], opacity: [0.45, 0, 0.45] }}
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
              />
              <div className="ucm-core-dot" />

              {/* Orbital tool nodes synced to active tab */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab.key}
                  className="ucm-nodes-layer"
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.04 }}
                  transition={{ duration: 0.35, ease: ATTIO_EASE }}
                >
                  {activeTab.nodes.map((node, i) => {
                    const rad = (node.angle * Math.PI) / 180
                    const x = Math.cos(rad) * node.radius
                    const y = Math.sin(rad) * node.radius
                    return (
                      <motion.div
                        key={node.label}
                        className="ucm-node"
                        style={{ transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))` }}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.08 + i * 0.06, duration: 0.3 }}
                      >
                        <span className="ucm-node-dot" />
                        <span className="ucm-node-label">{node.label}</span>
                      </motion.div>
                    )
                  })}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
