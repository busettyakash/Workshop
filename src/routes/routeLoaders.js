import { lazy } from 'react'
import api from '../api/client'

const CHUNK_RELOAD_KEY = 'ws_chunk_reload_ts'
const preloadedPromises = new Map()
const warmedDataTs = new Map()

const ROUTE_DATA_WARMERS = {
  '/products': () => api.get('/products?page=1&limit=20&search=&sort=&category=&status=active'),
  '/import-stock': () => api.get('/import-stock?page=1&limit=20&search=&sort=&status=all'),
  '/people': () => api.get('/people?page=1&limit=20&search=&sort=&persona=all&status=all'),
  '/price-history': () => api.get('/products?page=1&limit=20&search=&sort=&category=&status=active'),
  '/billing': () => Promise.all([
    api.get('/billing?page=1&limit=20'),
    api.get('/billing/summary?'),
  ]),
  '/paid': () => api.get('/billing?status=paid&page=1&limit=20&search=&sort='),
  '/unpaid': () => api.get('/billing?status=unpaid&page=1&limit=20&search=&sort='),
  '/reports': () => api.get('/reports/overview', { params: { tab: 'billing', dayFilter: 'Last 6 months' } }),
  '/reports/sales': () => api.get('/reports/sales-report', { params: { dayFilter: 'Last 6 months' } }),
  '/reports/purchase': () => api.get('/reports/purchase-report', { params: { dayFilter: 'Last 6 months' } }),
  '/workflows': () => api.get('/workflows'),
  '/notes': () => api.get('/notes'),
  '/emails': () => api.get('/emails?direction=inbox'),
}

function warmRouteData(key) {
  if (!key || typeof window === 'undefined') return
  const token = sessionStorage.getItem('ws_token')
  const warmer = ROUTE_DATA_WARMERS[key]
  if (!token || !warmer) return

  const lastWarmed = warmedDataTs.get(key) || 0
  if (Date.now() - lastWarmed < 12000) return
  warmedDataTs.set(key, Date.now())
  Promise.resolve(warmer()).catch(() => {
    warmedDataTs.delete(key)
  })
}

function importWithCache(key, importer) {
  const existing = preloadedPromises.get(key)
  if (existing) return existing
  const promise = importer().catch((err) => {
    preloadedPromises.delete(key)
    throw err
  })
  preloadedPromises.set(key, promise)
  return promise
}

function lazyWithRetry(key, importer) {
  return lazy(() =>
    importWithCache(key, importer).catch((err) => {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
          window.location.reload()
          return new Promise(() => {})
        }
      } catch {
        // Ignore storage errors
      }
      throw err
    })
  )
}

const ROUTE_IMPORTERS = {
  '/': () => import('../pages/Landing/index'),
  '/customers': () => import('../pages/Landing/CustomersPage'),
  '/pricing': () => import('../pages/Landing/PricingPage'),
  '/login': () => import('../pages/Auth/Login'),
  '/signup': () => import('../pages/Auth/Signup'),
  '/auth/google/callback': () => import('../pages/Auth/GoogleCallback'),
  '/complete-profile': () => import('../pages/Auth/CompleteProfile'),
  '/forgot-password': () => import('../pages/Auth/ForgotPassword'),
  '/privacy': () => import('../pages/Legal/PrivacyPolicy'),
  '/terms': () => import('../pages/Legal/TermsOfService'),
  '/dashboard': () => import('../pages/Dashboard/index'),
  '/products': () => import('../pages/Products/index'),
  '/price-history': () => import('../pages/Products/ProductHistory'),
  '/billing': () => import('../pages/Billing/index'),
  '/billing/form': () => import('../pages/Billing/BillForm'),
  '/quotes': () => import('../pages/Quotes/index'),
  '/workflows': () => import('../pages/Workflows/index'),
  '/reports': () => import('../pages/Reports/index'),
  '/reports/sales': () => import('../pages/Reports/SalesReport'),
  '/reports/purchase': () => import('../pages/Reports/PurchaseReport'),
  '/notes': () => import('../pages/Notes/index'),
  '/emails': () => import('../pages/Emails/index'),
  '/gst': () => import('../pages/Gst/index'),
  '/settings': () => import('../pages/Settings/index'),
  '/profit-margin': () => import('../pages/Reports/ProfitMarginReport'),
  '/import-stock': () => import('../pages/ImportStock/index'),
  '/import-stock/form': () => import('../pages/ImportStock/ImportStockForm'),
  '/import-stock/pricing': () => import('../pages/ImportStock/ImportStockPricing'),
  '/payments': () => import('../pages/Payments/index'),
  '/payments/details': () => import('../pages/Payments/PaymentDetails'),
  '/paid': () => import('../pages/Reports/PaidBillsReport'),
  '/unpaid': () => import('../pages/Reports/UnpaidBillsReport'),
  '/people': () => import('../pages/People/index'),
  '/people/form': () => import('../pages/People/PersonForm'),
  '/people/overview': () => import('../pages/People/PersonOverview'),
  '/chat-drawer': () => import('../components/chat/AiChatDrawer'),
  '/observability': () => import('../pages/Observability/index'),
  '/404': () => import('../pages/NotFound/index'),
}

export const Landing            = lazyWithRetry('/', ROUTE_IMPORTERS['/'])
export const CustomersPage      = lazyWithRetry('/customers', ROUTE_IMPORTERS['/customers'])
export const PricingPage        = lazyWithRetry('/pricing', ROUTE_IMPORTERS['/pricing'])
export const Login              = lazyWithRetry('/login', ROUTE_IMPORTERS['/login'])
export const AiChatDrawer       = lazyWithRetry('/chat-drawer', ROUTE_IMPORTERS['/chat-drawer'])
export const Signup             = lazyWithRetry('/signup', ROUTE_IMPORTERS['/signup'])
export const GoogleCallback     = lazyWithRetry('/auth/google/callback', ROUTE_IMPORTERS['/auth/google/callback'])
export const CompleteProfile    = lazyWithRetry('/complete-profile', ROUTE_IMPORTERS['/complete-profile'])
export const ForgotPassword     = lazyWithRetry('/forgot-password', ROUTE_IMPORTERS['/forgot-password'])
export const PrivacyPolicy      = lazyWithRetry('/privacy', ROUTE_IMPORTERS['/privacy'])
export const TermsOfService     = lazyWithRetry('/terms', ROUTE_IMPORTERS['/terms'])
export const NotFound           = lazyWithRetry('/404', ROUTE_IMPORTERS['/404'])
export const Dashboard          = lazyWithRetry('/dashboard', ROUTE_IMPORTERS['/dashboard'])
export const Products           = lazyWithRetry('/products', ROUTE_IMPORTERS['/products'])
export const Billing            = lazyWithRetry('/billing', ROUTE_IMPORTERS['/billing'])
export const BillForm           = lazyWithRetry('/billing/form', ROUTE_IMPORTERS['/billing/form'])
export const Workflows          = lazyWithRetry('/workflows', ROUTE_IMPORTERS['/workflows'])
export const ReportsPage        = lazyWithRetry('/reports', ROUTE_IMPORTERS['/reports'])
export const SalesReport        = lazyWithRetry('/reports/sales', ROUTE_IMPORTERS['/reports/sales'])
export const PurchaseReport     = lazyWithRetry('/reports/purchase', ROUTE_IMPORTERS['/reports/purchase'])
export const ImportStock        = lazyWithRetry('/import-stock', ROUTE_IMPORTERS['/import-stock'])
export const ImportStockForm    = lazyWithRetry('/import-stock/form', ROUTE_IMPORTERS['/import-stock/form'])
export const ImportStockPricing = lazyWithRetry('/import-stock/pricing', ROUTE_IMPORTERS['/import-stock/pricing'])
export const PurchasePayments   = lazyWithRetry('/payments', ROUTE_IMPORTERS['/payments'])
export const PaymentDetails     = lazyWithRetry('/payments/details', ROUTE_IMPORTERS['/payments/details'])
export const Paid               = lazyWithRetry('/paid', ROUTE_IMPORTERS['/paid'])
export const Unpaid             = lazyWithRetry('/unpaid', ROUTE_IMPORTERS['/unpaid'])
export const People             = lazyWithRetry('/people', ROUTE_IMPORTERS['/people'])
export const PersonForm         = lazyWithRetry('/people/form', ROUTE_IMPORTERS['/people/form'])
export const PersonOverview     = lazyWithRetry('/people/overview', ROUTE_IMPORTERS['/people/overview'])
export const PriceHistory       = lazyWithRetry('/price-history', ROUTE_IMPORTERS['/price-history'])
export const ProfitMargin       = lazyWithRetry('/profit-margin', ROUTE_IMPORTERS['/profit-margin'])
export const Quotes             = lazyWithRetry('/quotes', ROUTE_IMPORTERS['/quotes'])
export const Notes              = lazyWithRetry('/notes', ROUTE_IMPORTERS['/notes'])
export const Emails             = lazyWithRetry('/emails', ROUTE_IMPORTERS['/emails'])
export const GstPage            = lazyWithRetry('/gst', ROUTE_IMPORTERS['/gst'])
export const Settings           = lazyWithRetry('/settings', ROUTE_IMPORTERS['/settings'])
export const Observability      = lazyWithRetry('/observability', ROUTE_IMPORTERS['/observability'])

function resolveImporterKey(path) {
  if (!path) return null
  let clean = String(path).split('?')[0].split('#')[0]
  while (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1)
  }
  if (!clean) clean = '/'
  if (ROUTE_IMPORTERS[clean]) return clean
  if (clean.startsWith('/billing/')) return '/billing/form'
  if (clean.startsWith('/people/')) return '/people/form'
  if (clean.startsWith('/import-stock/')) {
    if (clean.endsWith('/pricing') || clean.endsWith('/view')) return '/import-stock/pricing'
    return '/import-stock/form'
  }
  if (clean.startsWith('/payments/')) return '/payments/details'
  if (clean === '/account-settings' || clean === '/workspace-settings') return '/settings'
  return null
}

export function preloadRoute(path, { warmData = false } = {}) {
  const key = resolveImporterKey(path)
  if (!key) return null
  if (warmData) warmRouteData(key)
  return importWithCache(key, ROUTE_IMPORTERS[key]).catch(() => null)
}

export function preloadRoutes(paths = [], options = {}) {
  for (const p of paths) {
    preloadRoute(p, options)
  }
}

const CORE_WORKSPACE_PATHS = [
  '/workflows',
  '/quotes',
  '/products',
  '/billing',
  '/people',
  '/notes',
  '/emails',
  '/reports',
  '/reports/sales',
  '/reports/purchase',
  '/dashboard',
  '/price-history',
  '/import-stock',
  '/payments',
  '/profit-margin',
  '/paid',
  '/unpaid',
  '/settings',
]

let workspacePrefetchScheduled = false

export function scheduleWorkspacePrefetch() {
  if (workspacePrefetchScheduled || typeof window === 'undefined') return () => {}
  workspacePrefetchScheduled = true

  let timerId = null
  let idleId = null

  const runPrefetch = () => {
    const firstBatch = CORE_WORKSPACE_PATHS.slice(0, 6)
    const secondBatch = CORE_WORKSPACE_PATHS.slice(6)
    preloadRoutes(firstBatch, { warmData: false })
    timerId = setTimeout(() => {
      preloadRoutes(secondBatch, { warmData: false })
    }, 350)
  }

  const startTimer = setTimeout(() => {
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(runPrefetch, { timeout: 1500 })
    } else {
      runPrefetch()
    }
  }, 400)

  return () => {
    clearTimeout(startTimer)
    clearTimeout(timerId)
    if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleId)
    }
    workspacePrefetchScheduled = false
  }
}
