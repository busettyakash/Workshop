import React, { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router'

const CHUNK_RELOAD_KEY = 'ws_chunk_reload_ts'

function lazyWithRetry(importer) {
  return lazy(() =>
    importer().catch((err) => {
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

// Lazy route chunks for faster initial load and automatic transition spinner
const Landing            = lazyWithRetry(() => import('./pages/Landing/index'))
const Login              = lazyWithRetry(() => import('./pages/Auth/Login'))
const AiChatDrawer       = lazyWithRetry(() => import('./components/chat/AiChatDrawer'))
const Signup             = lazyWithRetry(() => import('./pages/Auth/Signup'))
const ForgotPassword     = lazyWithRetry(() => import('./pages/Auth/ForgotPassword'))
const PrivacyPolicy      = lazyWithRetry(() => import('./pages/Legal/PrivacyPolicy'))
const TermsOfService     = lazyWithRetry(() => import('./pages/Legal/TermsOfService'))
const NotFound           = lazyWithRetry(() => import('./pages/NotFound/index'))
const Dashboard          = lazyWithRetry(() => import('./pages/Dashboard/index'))
const Products           = lazyWithRetry(() => import('./pages/Products/index'))
const Billing            = lazyWithRetry(() => import('./pages/Billing/index'))
const BillForm           = lazyWithRetry(() => import('./pages/Billing/BillForm'))
const Workflows          = lazyWithRetry(() => import('./pages/Workflows/index'))
const ReportsPage        = lazyWithRetry(() => import('./pages/Reports/index'))
const ImportStock        = lazyWithRetry(() => import('./pages/ImportStock/index'))
const ImportStockForm    = lazyWithRetry(() => import('./pages/ImportStock/ImportStockForm'))
const ImportStockNote    = lazyWithRetry(() => import('./pages/ImportStock/ImportStockNote'))
const ImportStockPricing = lazyWithRetry(() => import('./pages/ImportStock/ImportStockPricing'))
const Paid               = lazyWithRetry(() => import('./pages/Paid/index'))
const Unpaid             = lazyWithRetry(() => import('./pages/Unpaid/index'))
const People             = lazyWithRetry(() => import('./pages/People/index'))
const PersonForm         = lazyWithRetry(() => import('./pages/People/PersonForm'))
const PriceHistory       = lazyWithRetry(() => import('./pages/PriceHistory/index'))
const ProfitMargin       = lazyWithRetry(() => import('./pages/ProfitMargin/index'))
const Quotes             = lazyWithRetry(() => import('./pages/Quotes/index'))
const Orders             = lazyWithRetry(() => import('./pages/Orders/index'))
const Notes              = lazyWithRetry(() => import('./pages/Notes/index'))
const Emails             = lazyWithRetry(() => import('./pages/Emails/index'))
const Settings           = lazyWithRetry(() => import('./pages/Settings/index'))

// UI
import ToastContainer from './components/ui/Toast'
import ErrorBoundary from './components/ui/ErrorBoundary'
import PageLoader from './components/ui/PageLoader'

// Redux
import { useAppSelector } from './redux/hooks'
import { selectIsAuth } from './redux/slices/authSlice'

/* ── Private Route Guard ── */
function PrivateRoute({ children }) {
  const isAuth = useAppSelector(selectIsAuth)
  return isAuth ? children : <Navigate to="/login" replace />
}

/* ── Scroll To Top On Route Change ── */
function ScrollToTop() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0)
    }
  }, [pathname, hash])

  return null
}

export default function App() {
  const isAuth = useAppSelector(selectIsAuth)

  return (
    <BrowserRouter>
      <ScrollToTop />
      <ErrorBoundary>
        <ToastContainer />
        {isAuth && (
          <Suspense fallback={null}>
            <AiChatDrawer />
          </Suspense>
        )}
        <Suspense fallback={<PageLoader variant="page" label="Loading page..." />}>
        <Routes>
        {/* Public */}
        <Route path="/"               element={<Landing />} />
        <Route path="/privacy"        element={<PrivacyPolicy />} />
        <Route path="/terms"          element={<TermsOfService />} />
        <Route path="/login"          element={<Login />} />
        <Route path="/signup"         element={<Signup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* Private App Routes */}
        <Route path="/dashboard"   element={<PrivateRoute><Dashboard /></PrivateRoute>} />
        <Route path="/products"    element={<PrivateRoute><Products /></PrivateRoute>} />
        <Route path="/price-history" element={<PrivateRoute><PriceHistory /></PrivateRoute>} />
        <Route path="/billing"     element={<PrivateRoute><Billing /></PrivateRoute>} />
        <Route path="/billing/new"  element={<PrivateRoute><BillForm /></PrivateRoute>} />
        <Route path="/billing/add"  element={<PrivateRoute><BillForm /></PrivateRoute>} />
        <Route path="/billing/edit/:id" element={<PrivateRoute><BillForm /></PrivateRoute>} />
        <Route path="/quotes"      element={<PrivateRoute><Quotes /></PrivateRoute>} />
        <Route path="/orders"      element={<PrivateRoute><Orders /></PrivateRoute>} />
        <Route path="/workflows"   element={<PrivateRoute><Workflows /></PrivateRoute>} />
        <Route path="/reports"     element={<PrivateRoute><ReportsPage /></PrivateRoute>} />
        <Route path="/notes"       element={<PrivateRoute><Notes /></PrivateRoute>} />
        <Route path="/emails"      element={<PrivateRoute><Emails /></PrivateRoute>} />
        <Route path="/settings"           element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/account-settings"   element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/workspace-settings" element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/profit-margin"      element={<PrivateRoute><ProfitMargin /></PrivateRoute>} />
        <Route path="/import-stock"          element={<PrivateRoute><ImportStock /></PrivateRoute>} />
        <Route path="/import-stock/add"      element={<PrivateRoute><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/edit/:id" element={<PrivateRoute><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/:id/note" element={<PrivateRoute><ImportStockNote /></PrivateRoute>} />
        <Route path="/import-stock/:id/pricing" element={<PrivateRoute><ImportStockPricing /></PrivateRoute>} />
        <Route path="/import-stock/:id/view" element={<PrivateRoute><ImportStockPricing /></PrivateRoute>} />
        <Route path="/paid"      element={<PrivateRoute><Paid /></PrivateRoute>} />
        <Route path="/unpaid"    element={<PrivateRoute><Unpaid /></PrivateRoute>} />
        <Route path="/people"    element={<PrivateRoute><People /></PrivateRoute>} />
        <Route path="/people/add" element={<PrivateRoute><PersonForm /></PrivateRoute>} />
        <Route path="/people/edit/:id" element={<PrivateRoute><PersonForm /></PrivateRoute>} />

        {/* 404 */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  )
}
