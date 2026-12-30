import React, { Suspense, lazy } from 'react'
import { Link } from 'react-router'
import { preloadRoute } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import ErrorBoundary from '../../components/ui/ErrorBoundary'
import HeroSection from './HeroSection'
import GridBackground from '../../components/ui/GridBackground'
import { ScrollProgressBar, RevealSection } from './LandingMotion'
import './Landing.css'
import './LandingFixes.css'

const LiveContextMcpSection = lazy(() => import('./LiveContextMcpSection'))
const PlatformShowcase = lazy(() => import('./PlatformShowcase'))
const FinalCTASection = lazy(() => import('./FinalCTASection'))
const LandingFooter = lazy(() => import('./LandingFooter'))

export default function Landing() {
  return (
    <div className="ws-landing">
      <ScrollProgressBar />
      {/* ── Navbar ── */}
      <nav className="ws-nav">
        <div className="ws-nav-inner">
          <Link to="/" className="ws-nav-brand">
            <WorkshopLogo size={28} />
            <span className="ws-nav-brand-name">workshop</span>
          </Link>

          <div className="ws-nav-links">
            <a href="#platform" className="ws-nav-link">Platform</a>
            <Link to="/customers" className="ws-nav-link" onMouseEnter={() => preloadRoute('/customers')} onFocus={() => preloadRoute('/customers')}>Customers</Link>
            <Link to="/pricing" className="ws-nav-link" onMouseEnter={() => preloadRoute('/pricing')} onFocus={() => preloadRoute('/pricing')}>Pricing</Link>
          </div>

          <div className="ws-nav-cta">
            <Link
              to="/login"
              className="ws-nav-signin"
              onMouseEnter={() => preloadRoute('/login')}
              onFocus={() => preloadRoute('/login')}
            >
              Sign in
            </Link>
            <Link
              to="/signup"
              className="ws-nav-start"
              onMouseEnter={() => preloadRoute('/signup')}
              onFocus={() => preloadRoute('/signup')}
            >
              Start for free
            </Link>
          </div>
        </div>
      </nav>

      <main>
        {/* ── 1. Hero with live moving grid behind navbar & hero ── */}
        <GridBackground className="ws-hero-grid-bg" size={48} speed={2.8} direction="diagonal" fade={96} reveal={false}>
          <HeroSection />
        </GridBackground>

        {/* ── 1b. Live Context & MCP Showcase ── */}
        <div id="platform" style={{ scrollMarginTop: 72 }}>
          <ErrorBoundary fallback={() => null}>
            <Suspense fallback={<div style={{ minHeight: '640px', background: '#ffffff' }} aria-hidden="true" />}>
              <LiveContextMcpSection />
            </Suspense>
          </ErrorBoundary>
        </div>

        {/* ── 2–5. New Attio × Dovetail Platform Showcase ── */}
        <ErrorBoundary fallback={() => null}>
          <Suspense fallback={<div style={{ minHeight: '1200px', background: '#ffffff' }} aria-hidden="true" />}>
            <RevealSection>
              <PlatformShowcase />
            </RevealSection>
          </Suspense>
        </ErrorBoundary>

        <ErrorBoundary fallback={() => null}>
          <Suspense fallback={null}>
            {/* ── 6. Final CTA ── */}
            <RevealSection>
              <FinalCTASection />
            </RevealSection>
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* ── 9. Footer ── */}
      <ErrorBoundary fallback={() => null}>
        <Suspense fallback={null}>
          <LandingFooter />
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}
