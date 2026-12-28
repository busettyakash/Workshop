import React from 'react'
import { Link } from 'react-router'
import { Check } from 'lucide-react'
import { preloadRoute } from '../../routes/routeLoaders'
import './PricingSection.css'

/* Isometric 2x2 cube cluster icon — all 4 cubes highlighted in Workshop blue */
function TierCubeIcon({ activeCount = 4 }) {
  const cubes = [
    { id: 'back', dx: 12, dy: 0, active: activeCount >= 4 },
    { id: 'left', dx: 6, dy: 3.5, active: activeCount >= 3 },
    { id: 'right', dx: 18, dy: 3.5, active: activeCount >= 2 },
    { id: 'front', dx: 12, dy: 7, active: activeCount >= 1 },
  ]
  return (
    <svg
      width="28"
      height="26"
      viewBox="0 0 28 24"
      fill="none"
      className="ws-pricing-cube-svg"
      aria-hidden="true"
    >
      {cubes.map(({ id, dx, dy, active }) => {
        const stroke = active ? '#2563eb' : '#cbd5e1'
        const strokeWidth = active ? '1.35' : '1'
        const topFill = active ? '#eff6ff' : '#ffffff'
        const leftFill = active ? '#dbeafe' : '#ffffff'
        const rightFill = active ? '#eff6ff' : '#f8fafc'
        return (
          <g key={id} transform={`translate(${dx - 12}, ${dy})`}>
            <polygon
              points="14,3 20,6.5 14,10 8,6.5"
              fill={topFill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
            <polygon
              points="8,6.5 14,10 14,16 8,12.5"
              fill={leftFill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
            <polygon
              points="14,10 20,6.5 20,12.5 14,16"
              fill={rightFill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
          </g>
        )
      })}
    </svg>
  )
}

const ALL_FEATURES = [
  'Ask Workshop, your AI retail agent',
  'Autonomous AI agent actions & queries',
  'GST & non-GST invoice builder',
  'Custom HTML bill & quote templates',
  'Quotations with one-click bill conversion',
  'Live product, batch & stock tracking',
  'Price history & stock movement logs',
  'Import stock & supplier dues ledger',
  'Profit margin & GST reports',
  'Automated quote-to-invoice workflows',
  'Email quotes & invoice PDF dispatches',
  'Team roles & module permissions',
  'MCP server access for Claude & Cursor',
  'Multi-workspace team management',
  'Full request & query observability',
]

export default function PricingSection() {
  return (
    <section className="ws-pricing-section" aria-labelledby="ws-pricing-heading">
      <div className="ws-pricing-inner">
        <div className="ws-pricing-header">
          <span className="ws-pricing-pill">Early Access · Free for all users</span>
          <h1 id="ws-pricing-heading" className="ws-pricing-title">
            Free today. Subscription plans coming later.
          </h1>
          <p className="ws-pricing-subtitle">
            Every Workshop feature and AI agent is completely free for all users right now. Subscription billing will be introduced in the future.
          </p>
        </div>

        <div className="ws-pricing-single-wrap">
          <article className="ws-pricing-card is-featured">
            <div className="ws-pricing-card-top">
              <div className="ws-pricing-name-row">
                <div className="ws-pricing-name-wrap">
                  <TierCubeIcon activeCount={4} />
                  <h2 className="ws-pricing-plan-name">Free</h2>
                </div>
                <span className="ws-pricing-badge">All features included</span>
              </div>
              <p className="ws-pricing-desc">
                Complete access to billing, inventory, workflows, reports, MCP integrations, and the Workshop AI agent.
              </p>

              <div className="ws-pricing-price-row">
                <span className="ws-pricing-price">₹0</span>
                <span className="ws-pricing-price-suffix">free for all users today</span>
              </div>
              <p className="ws-pricing-future-note">
                No credit card required. Subscription pricing will launch in the future.
              </p>

              <Link
                to="/signup"
                className="ws-pricing-btn ws-pricing-btn--primary"
                onMouseEnter={() => preloadRoute('/signup')}
                onFocus={() => preloadRoute('/signup')}
              >
                Start for free
              </Link>
            </div>

            <div className="ws-pricing-features-wrap">
              <div className="ws-pricing-features-title">Everything included:</div>
              <ul className="ws-pricing-features">
                {ALL_FEATURES.map((feat) => (
                  <li key={feat} className="ws-pricing-feature">
                    <Check size={14} className="ws-pricing-check" aria-hidden="true" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}
