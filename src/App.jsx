import React, { Suspense, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router'

import {
  Landing,
  Login,
  AiChatDrawer,
  Signup,
  GoogleCallback,
  CompleteProfile,
  ForgotPassword,
  PrivacyPolicy,
  TermsOfService,
  NotFound,
  Dashboard,
  Products,
  Billing,
  BillForm,
  Workflows,
  ReportsPage,
  SalesReport,
  PurchaseReport,
  ImportStock,
  ImportStockForm,
  ImportStockPricing,
  PurchasePayments,
  PaymentDetails,
  Paid,
  Unpaid,
  People,
  PersonForm,
  PriceHistory,
  ProfitMargin,
  Quotes,
  Orders,
  Notes,
  Emails,
  Settings,
  scheduleWorkspacePrefetch,
} from './routes/routeLoaders'

// UI
import ToastContainer from './components/ui/Toast'
import ErrorBoundary from './components/ui/ErrorBoundary'
import PageLoader from './components/ui/PageLoader'

// Redux
import { useAppSelector } from './redux/hooks'
import { selectIsAuth, selectUser } from './redux/slices/authSlice'

/* ── Private Route Guard ── */
function PrivateRoute({ children }) {
  const isAuth = useAppSelector(selectIsAuth)
  const user = useAppSelector(selectUser)
  if (!isAuth) return <Navigate to="/login" replace />
  if (user?.needsProfileCompletion) return <Navigate to="/complete-profile" replace />
  return children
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

function AppRoutes() {
  return (
    <Suspense fallback={<PageLoader variant="page" label="Loading page..." />}>
      <Routes>
        {/* Public */}
        <Route path="/"               element={<Landing />} />
        <Route path="/privacy"        element={<PrivacyPolicy />} />
        <Route path="/terms"          element={<TermsOfService />} />
        <Route path="/login"            element={<Login />} />
        <Route path="/signup"           element={<Signup />} />
        <Route path="/auth/google/callback" element={<GoogleCallback />} />
        <Route path="/complete-profile" element={<CompleteProfile />} />
        <Route path="/forgot-password"  element={<ForgotPassword />} />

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
        <Route path="/reports"          element={<PrivateRoute><ReportsPage /></PrivateRoute>} />
        <Route path="/reports/sales"    element={<PrivateRoute><SalesReport /></PrivateRoute>} />
        <Route path="/reports/purchase" element={<PrivateRoute><PurchaseReport /></PrivateRoute>} />
        <Route path="/notes"       element={<PrivateRoute><Notes /></PrivateRoute>} />
        <Route path="/emails"      element={<PrivateRoute><Emails /></PrivateRoute>} />
        <Route path="/settings"           element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/account-settings"   element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/workspace-settings" element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/profit-margin"      element={<PrivateRoute><ProfitMargin /></PrivateRoute>} />
        <Route path="/import-stock"          element={<PrivateRoute><ImportStock /></PrivateRoute>} />
        <Route path="/import-stock/add"      element={<PrivateRoute><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/edit/:id" element={<PrivateRoute><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/:id/pricing" element={<PrivateRoute><ImportStockPricing /></PrivateRoute>} />
        <Route path="/import-stock/:id/view" element={<PrivateRoute><ImportStockPricing /></PrivateRoute>} />
        <Route path="/payments" element={<PrivateRoute><PurchasePayments /></PrivateRoute>} />
        <Route path="/payments/:id" element={<PrivateRoute><PaymentDetails /></PrivateRoute>} />
        <Route path="/paid"      element={<PrivateRoute><Paid /></PrivateRoute>} />
        <Route path="/unpaid"    element={<PrivateRoute><Unpaid /></PrivateRoute>} />
        <Route path="/people"    element={<PrivateRoute><People /></PrivateRoute>} />
        <Route path="/people/add" element={<PrivateRoute><PersonForm /></PrivateRoute>} />
        <Route path="/people/edit/:id" element={<PrivateRoute><PersonForm /></PrivateRoute>} />

        {/* 404 */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  )
}

export default function App() {
  const isAuth = useAppSelector(selectIsAuth)

  useEffect(() => {
    if (!isAuth) return undefined
    return scheduleWorkspacePrefetch()
  }, [isAuth])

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
        <AppRoutes />
      </ErrorBoundary>
    </BrowserRouter>
  )
}
