import React, { Suspense, lazy } from 'react'
import { Link } from 'react-router'
import { MotionConfig } from 'motion/react'
import { preloadRoute } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import ErrorBoundary from '../../components/ui/ErrorBoundary'
import HeroSection from './HeroSection'
import { ScrollProgressBar, RevealSection } from './LandingMotion'
import './Landing.css'
import './LandingFixes.css'

const LiveContextMcpSection = lazy(() => import('./LiveContextMcpSection'))
const AutomateSection = lazy(() => import('./AutomateSection'))
const AskWorkshopSection = lazy(() => import('./AskWorkshopSection'))
const ConnectDataSection = lazy(() => import('./ConnectDataSection'))
const ReportingSection = lazy(() => import('./ReportingSection'))
const BuildFastSection = lazy(() => import('./BuildFastSection'))
const FinalCTASection = lazy(() => import('./FinalCTASection'))
const LandingFooter = lazy(() => import('./LandingFooter'))

export default function Landing() {
  return (
    <MotionConfig reducedMotion="user">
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

          {/* ── 1b. Live Context & MCP Showcase ── */}
          <div id="platform" style={{ scrollMarginTop: 72 }}>
            <ErrorBoundary fallback={() => null}>
              <Suspense fallback={<div style={{ minHeight: '640px', background: '#ffffff' }} aria-hidden="true" />}>
                <LiveContextMcpSection />
              </Suspense>
            </ErrorBoundary>
          </div>

          {/* ── UNIFIED PLATFORM SHOWCASE ── */}
          <section className="cds-section">
            <div className="cds-inner">

              {/* Big headline */}
              <RevealSection className="ws-big-headline ws-automate-headline" >
                <div style={{ marginBottom: '40px', maxWidth: '850px' }}>
                  <h2 className="ws-big-headline-title" style={{ fontSize: '1.8rem', lineHeight: '1.3' }}>
                    <strong style={{ color: '#0a0a0a', fontWeight: 700 }}>Retail at full throttle.</strong>{' '}
                    <span style={{ color: '#666', fontWeight: 500 }}>
                      Execute your revenue strategy with precision. Design powerful workflows,
                      deploy AI, integrate your data and build detailed reports — all in one platform.
                    </span>
                  </h2>
                </div>
              </RevealSection>

              <ErrorBoundary fallback={() => null}>
                <Suspense fallback={<div style={{ minHeight: '1600px' }} aria-hidden="true" />}>
                  <div className="cds-unified-wrapper">
                    {/* ── 2. "Retail at full throttle" + Automate workflow ── */}
                    <RevealSection>
                      <AutomateSection />
                    </RevealSection>

                    {/* ── 3. Deploy AI / Ask Workshop ── */}
                    <RevealSection delay={0.05}>
                      <AskWorkshopSection />
                    </RevealSection>

                    {/* ── 4. Connect any type of data ── */}
                    <RevealSection delay={0.05}>
                      <ConnectDataSection />
                    </RevealSection>
                  </div>
                </Suspense>
              </ErrorBoundary>

            </div>
          </section>

          <ErrorBoundary fallback={() => null}>
            <Suspense fallback={null}>
              {/* ── 6. Business Metrics Reporting ── */}
              <RevealSection>
                <ReportingSection />
              </RevealSection>

              {/* ── 7. Build fast ── */}
              <RevealSection>
                <BuildFastSection />
              </RevealSection>

              {/* ── 8. Final CTA ── */}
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
    </MotionConfig>
  )
}
