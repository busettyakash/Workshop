import React from 'react'
import { Link } from 'react-router'
import { preloadRoute } from '../../routes/routeLoaders'
import WorkshopLogo from '../../components/WorkshopLogo'
import CustomerStoriesSection from './CustomerStoriesSection'
import TestimonialWall from '../../components/ui/TestimonialWall'
import FinalCTASection from './FinalCTASection'
import LandingFooter from './LandingFooter'
import './Landing.css'
import './LandingFixes.css'

const WORKSHOP_TESTIMONIALS = [
  {
    quote: 'Quotation-to-invoice used to take our counter team half an hour per order. Now the customer clicks Accept in their email and the GST invoice and stock deduction happen automatically.',
    name: 'Ramesh Kulkarni',
    role: 'Proprietor',
    company: 'Kulkarni Agro Traders',
    rating: 5,
    verified: true,
  },
  {
    quote: 'Tracking bags and loose kilograms separately finally stopped our inventory mismatches. Cancelling a bill puts back the exact deducted quantity.',
    name: 'Suresh Reddy',
    role: 'Operations Lead',
    company: 'Sri Balaji Wholesale',
    rating: 5,
    verified: true,
  },
  {
    quote: 'We uploaded our own Tally-style tax invoice template once. Every bill and quotation PDF now fills our bank details, GSTIN, and dispatch fields automatically.',
    name: 'Ananya Nair',
    role: 'Managing Partner',
    company: 'Nair Electricals & Hardware',
    rating: 5,
    verified: true,
  },
  {
    quote: 'Asking the built-in assistant for top-selling products or profit margins on recent imports saves us hours of spreadsheet work every week.',
    name: 'Vikram Patel',
    role: 'Director',
    company: 'Patel Building Supply',
    rating: 5,
    verified: true,
  },
  {
    quote: 'Staff permissions are straightforward. Counter clerks can raise bills and check stock without seeing purchase costs or margin reports.',
    name: 'Meena Iyer',
    role: 'Finance Manager',
    company: 'Iyer Provisions',
    rating: 5,
    verified: true,
  },
  {
    quote: 'Having GST and Non-GST billing summaries side by side makes monthly reconciliation effortless.',
    name: 'Karthik Shetty',
    role: 'Owner',
    company: 'Shetty Grains & Oils',
    rating: 5,
    verified: true,
  },
]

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
        <section data-theme="dark" style={{ maxWidth: 1120, margin: '0 auto', padding: '48px 20px 72px', background: 'transparent' }}>
          <div style={{ textAlign: 'center', marginBottom: 32 }}>
            <h2 style={{ margin: '0 0 8px', fontSize: '1.75rem', fontWeight: 600, color: '#f8fafc', letterSpacing: '-0.02em' }}>
              Trusted by growing wholesale &amp; retail teams
            </h2>
            <p style={{ margin: 0, fontSize: '0.95rem', color: '#94a3b8' }}>
              Real workflows running daily billing, stock tracking, and quotations on Workshop.
            </p>
          </div>
          <TestimonialWall items={WORKSHOP_TESTIMONIALS} label="Customer testimonials" />
        </section>
        <FinalCTASection />
      </main>

      <LandingFooter />
    </div>
  )
}
