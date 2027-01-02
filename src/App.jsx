import React, { Suspense, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router'

import {
  Landing,
  CustomersPage,
  PricingPage,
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
  PersonOverview,
  PriceHistory,
  ProfitMargin,
  Quotes,
  Notes,
  Emails,
  GstPage,
  Settings,
  Observability,
  scheduleWorkspacePrefetch,
} from './routes/routeLoaders'

// UI
import ToastContainer from './components/ui/Toast'
import ResponsiveTableLabels from './components/ui/ResponsiveTableLabels'
import CookieBanner from './components/ui/CookieBanner'
import ErrorBoundary from './components/ui/ErrorBoundary'
import CommandPalette from './components/ui/CommandPalette'
import LogoLoader from './components/ui/LogoLoader'
import RouteMeta from './seo/RouteMeta'

// Redux
import { useAppSelector } from './redux/hooks'
import { selectIsAuth, selectUser } from './redux/slices/authSlice'
import { hasModulePermission, getFirstAccessibleRoute } from './utils/permissionUtils'
import { syncBillingPreferencesFromServer } from './utils/billingPreferences'

/* ── Private Route Guard ── */
function PrivateRoute({ children, module }) {
  const isAuth = useAppSelector(selectIsAuth)
  const user = useAppSelector(selectUser)
  const { pathname } = useLocation()
  if (!isAuth) return <Navigate to="/login" replace />
  if (user?.needsProfileCompletion) return <Navigate to="/complete-profile" replace />
  if (module && !hasModulePermission(module)) {
    const fallback = getFirstAccessibleRoute() || '/dashboard'
    if (fallback && fallback !== pathname) {
      return <Navigate to={fallback} replace />
    }
    return null
  }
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
    <Suspense fallback={<LogoLoader className="ws-logo-loader-page" size={44} label="Loading page..." showLabel />}>
      <Routes>
        {/* Public */}
        <Route path="/"               element={<Landing />} />
        <Route path="/customers"      element={<CustomersPage />} />
        <Route path="/pricing"        element={<PricingPage />} />
        <Route path="/privacy"        element={<PrivacyPolicy />} />
        <Route path="/terms"          element={<TermsOfService />} />
        <Route path="/login"            element={<Login />} />
        <Route path="/signup"           element={<Signup />} />
        <Route path="/auth/google/callback" element={<GoogleCallback />} />
        <Route path="/complete-profile" element={<CompleteProfile />} />
        <Route path="/forgot-password"  element={<ForgotPassword />} />
        <Route path="/observability"    element={<Observability />} />

        {/* Private App Routes */}
        <Route path="/dashboard"   element={<PrivateRoute><Dashboard /></PrivateRoute>} />
        <Route path="/products"    element={<PrivateRoute module="products"><Products /></PrivateRoute>} />
        <Route path="/price-history" element={<PrivateRoute module="products"><PriceHistory /></PrivateRoute>} />
        <Route path="/billing"     element={<PrivateRoute module="billing"><Billing /></PrivateRoute>} />
        <Route path="/billing/new"  element={<PrivateRoute module="billing"><BillForm /></PrivateRoute>} />
        <Route path="/billing/add"  element={<PrivateRoute module="billing"><BillForm /></PrivateRoute>} />
        <Route path="/billing/edit/:id" element={<PrivateRoute module="billing"><BillForm /></PrivateRoute>} />
        <Route path="/quotes"      element={<PrivateRoute module="quotes"><Quotes /></PrivateRoute>} />
        <Route path="/workflows"   element={<PrivateRoute module="workflows"><Workflows /></PrivateRoute>} />
        <Route path="/reports"          element={<PrivateRoute module="reports"><ReportsPage /></PrivateRoute>} />
        <Route path="/reports/sales"    element={<PrivateRoute module="sales_report"><SalesReport /></PrivateRoute>} />
        <Route path="/reports/purchase" element={<PrivateRoute module="purchase_report"><PurchaseReport /></PrivateRoute>} />
        <Route path="/notes"       element={<PrivateRoute module="notes"><Notes /></PrivateRoute>} />
        <Route path="/emails"      element={<PrivateRoute module="emails"><Emails /></PrivateRoute>} />
        <Route path="/gst"         element={<PrivateRoute module="billing"><GstPage /></PrivateRoute>} />
        <Route path="/settings"           element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/account-settings"   element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/workspace-settings" element={<PrivateRoute><Settings /></PrivateRoute>} />
        <Route path="/profit-margin"      element={<PrivateRoute module="profit_margin"><ProfitMargin /></PrivateRoute>} />
        <Route path="/import-stock"          element={<PrivateRoute module="import_stock"><ImportStock /></PrivateRoute>} />
        <Route path="/import-stock/add"      element={<PrivateRoute module="import_stock"><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/edit/:id" element={<PrivateRoute module="import_stock"><ImportStockForm /></PrivateRoute>} />
        <Route path="/import-stock/:id/pricing" element={<PrivateRoute module="import_stock"><ImportStockPricing /></PrivateRoute>} />
        <Route path="/import-stock/:id/view" element={<PrivateRoute module="import_stock"><ImportStockPricing /></PrivateRoute>} />
        <Route path="/payments" element={<PrivateRoute module="import_stock"><PurchasePayments /></PrivateRoute>} />
        <Route path="/payments/:id" element={<PrivateRoute module="import_stock"><PaymentDetails /></PrivateRoute>} />
        <Route path="/paid"      element={<PrivateRoute module="paid"><Paid /></PrivateRoute>} />
        <Route path="/unpaid"    element={<PrivateRoute module="unpaid"><Unpaid /></PrivateRoute>} />
        <Route path="/people"    element={<PrivateRoute module="people"><People /></PrivateRoute>} />
        <Route path="/people/add" element={<PrivateRoute module="people"><PersonForm /></PrivateRoute>} />
        <Route path="/people/edit" element={<PrivateRoute module="people"><PersonForm /></PrivateRoute>} />
        <Route path="/people/:id" element={<PrivateRoute module="people"><PersonOverview /></PrivateRoute>} />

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
    void syncBillingPreferencesFromServer()
    return scheduleWorkspacePrefetch()
  }, [isAuth])

  return (
    <BrowserRouter>
      <RouteMeta />
      <ScrollToTop />
      <ErrorBoundary>
        <ToastContainer />
        <ResponsiveTableLabels />
        <CookieBanner />
        {isAuth && <CommandPalette />}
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
