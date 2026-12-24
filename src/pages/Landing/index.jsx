import React, { useEffect } from 'react'
import { Link } from 'react-router'
import { preloadRoute, preloadRoutes } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import HeroSection from './HeroSection'
import AutomateSection from './AutomateSection'
import AskWorkshopSection from './AskWorkshopSection'
import ConnectDataSection from './ConnectDataSection'
import ReportingSection from './ReportingSection'
import BuildFastSection from './BuildFastSection'
import FinalCTASection from './FinalCTASection'
import LandingFooter from './LandingFooter'
import './Landing.css'
import './LandingFixes.css'

export default function Landing() {
  useEffect(() => {
    const prefetchAuthRoutes = () => preloadRoutes(['/signup', '/login', '/forgot-password'])
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(prefetchAuthRoutes, { timeout: 1200 })
      return () => window.cancelIdleCallback(idleId)
    }
    const timerId = setTimeout(prefetchAuthRoutes, 300)
    return () => clearTimeout(timerId)
  }, [])

  return (
    <div className="ws-landing">
      {/* ── Navbar ── */}
      <nav className="ws-nav">
        <div className="ws-nav-inner">
          <Link to="/" className="ws-nav-brand">
            <WorkshopLogo size={28} />
            <span className="ws-nav-brand-name">workshop</span>
          </Link>

          <div className="ws-nav-links">
            <a href="#platform" className="ws-nav-link">Platform</a>
            <a href="#resources" className="ws-nav-link">Resources</a>
            <a href="#customers" className="ws-nav-link">Customers</a>
            <a href="#pricing" className="ws-nav-link">Pricing</a>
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
        {/* ── 1. Hero ── */}
        <HeroSection />

      {/* ── UNIFIED PLATFORM SHOWCASE ── */}
      <section className="cds-section">
        <div className="cds-inner">

          {/* Big headline */}
          <div className="ws-big-headline ws-automate-headline" style={{ marginBottom: '40px', maxWidth: '850px' }}>
            <h2 className="ws-big-headline-title" style={{ fontSize: '1.8rem', lineHeight: '1.3' }}>
              <strong style={{ color: '#0a0a0a', fontWeight: 700 }}>Retail at full throttle.</strong>{' '}
              <span style={{ color: '#666', fontWeight: 500 }}>
                Execute your revenue strategy with precision. Design powerful workflows,
                deploy AI, integrate your data and build detailed reports — all in one platform.
              </span>
            </h2>
          </div>

          <div className="cds-unified-wrapper">
            {/* ── 2. "Retail at full throttle" + Automate workflow ── */}
            <AutomateSection />

            {/* ── 3. Deploy AI / Ask Workshop ── */}
            <AskWorkshopSection />

            {/* ── 4. Connect any type of data ── */}
            <ConnectDataSection />
          </div>

        </div>
      </section>

      {/* ── 6. Business Metrics Reporting ── */}
      <ReportingSection />

      {/* ── 7. Build fast ── */}
      <BuildFastSection />

        {/* ── 8. Final CTA ── */}
        <FinalCTASection />
      </main>

      {/* ── 9. Footer ── */}
      <LandingFooter />
    </div>
  )
}
