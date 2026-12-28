import React from 'react'
import { Link } from 'react-router'
import { preloadRoute } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import PricingSection from './PricingSection'
import LandingFooter from './LandingFooter'
import './Landing.css'
import './LandingFixes.css'

export default function PricingPage() {
  return (
    <div className="ws-landing ws-pricing-page">
      <nav className="ws-nav">
        <div className="ws-nav-inner">
          <Link to="/" className="ws-nav-brand">
            <WorkshopLogo size={28} />
            <span className="ws-nav-brand-name">workshop</span>
          </Link>

          <div className="ws-nav-links">
            <Link to="/#platform" className="ws-nav-link">Platform</Link>
            <Link
              to="/customers"
              className="ws-nav-link"
              onMouseEnter={() => preloadRoute('/customers')}
              onFocus={() => preloadRoute('/customers')}
            >
              Customers
            </Link>
            <Link to="/pricing" className="ws-nav-link" aria-current="page">Pricing</Link>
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
        <PricingSection />
      </main>

      <LandingFooter />
    </div>
  )
}
