import React from 'react'
import { Link } from 'react-router'
import { ArrowRight } from 'lucide-react'
import { preloadRoute } from '../../routes/routeLoaders'
import './Landing.css'

export default function FinalCTASection() {
  return (
    <section id="pricing" className="ws-cta-section" style={{ scrollMarginTop: 72 }}>
      <div className="ws-cta-inner">
        {/* Avatar bubbles */}
        <div className="ws-cta-avatars">
          {[
            { initials: 'RS', bg: '#4f46e5' },
            { initials: 'PM', bg: '#047857' },
            { initials: 'AK', bg: '#3d68f5' },
            { initials: 'SP', bg: '#b45309' },
            { initials: 'VS', bg: '#7c3aed' },
          ].map((a, i) => (
            <div
              key={i}
              className="ws-cta-avatar-bubble"
              style={{
                background: a.bg,
                animationDelay: `${i * 0.1}s`,
              }}
            >
              {a.initials}
            </div>
          ))}
        </div>

        <h2 className="ws-cta-headline">
          The platform behind<br />
          <span className="ws-text-muted">thousands of shops.</span>
        </h2>

        <p style={{ marginTop: 14, marginBottom: 24, fontSize: '0.94rem', color: '#64748b' }}>
          Free to start — no credit card required.
        </p>

        <div className="ws-cta-buttons">
          <Link
            to="/signup"
            className="ws-hero-btn-primary ws-hero-btn-primary--modern"
            onMouseEnter={() => preloadRoute('/signup')}
            onFocus={() => preloadRoute('/signup')}
          >
            <span>Start for free</span>
            <ArrowRight size={15} className="ws-hero-btn-arrow" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Layered soft sky-blue & cobalt SVG waves */}
      <div className="ws-cta-waves" aria-hidden="true">
        <svg viewBox="0 0 1440 160" preserveAspectRatio="none" className="ws-cta-wave-svg">
          <path
            d="M0,74 C220,128 460,26 720,76 C980,126 1220,38 1440,68 L1440,160 L0,160 Z"
            fill="rgba(191, 219, 254, 0.45)"
          />
          <path
            d="M0,98 C280,54 540,136 840,94 C1110,56 1290,118 1440,92 L1440,160 L0,160 Z"
            fill="rgba(147, 197, 253, 0.48)"
          />
          <path
            d="M0,122 C260,96 560,152 860,120 C1140,92 1320,138 1440,118 L1440,160 L0,160 Z"
            fill="rgba(59, 130, 246, 0.22)"
          />
        </svg>
      </div>
    </section>
  )
}
