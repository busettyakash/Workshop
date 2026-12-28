import React from 'react'
import { Link } from 'react-router'
import { preloadRoute } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import CustomerStoriesSection from './CustomerStoriesSection'
import FinalCTASection from './FinalCTASection'
import LandingFooter from './LandingFooter'
import './Landing.css'
import './LandingFixes.css'

export default function CustomersPage() {
  return (
    <div className="ws-landing ws-customers-page">
      <nav className="ws-nav">
        <div className="ws-nav-inner">
          <Link to="/" className="ws-nav-brand">
            <WorkshopLogo size={28} />
            <span className="ws-nav-brand-name">workshop</span>
          </Link>

          <div className="ws-nav-links">
            <Link to="/#platform" className="ws-nav-link">Platform</Link>
            <Link to="/customers" className="ws-nav-link" aria-current="page">Customers</Link>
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
        <CustomerStoriesSection />
        <FinalCTASection />
      </main>

      <LandingFooter />
    </div>
  )
}
