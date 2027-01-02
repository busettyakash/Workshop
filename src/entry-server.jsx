import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { Provider } from 'react-redux'
import { store } from './redux/store'
import Landing from './pages/Landing/index'
import Login from './pages/Auth/Login'
import Signup from './pages/Auth/Signup'
import ForgotPassword from './pages/Auth/ForgotPassword'
import PrivacyPolicy from './pages/Legal/PrivacyPolicy'
import TermsOfService from './pages/Legal/TermsOfService'
import BillForm from './pages/Billing/BillForm'

const PAGES = {
  '/': Landing,
  '/login': Login,
  '/signup': Signup,
  '/forgot-password': ForgotPassword,
  '/privacy': PrivacyPolicy,
  '/terms': TermsOfService,
  '/billing/new': BillForm,
}

export function renderPage(route) {
  const Page = PAGES[route]
  if (!Page) return ''

  return renderToString(
    <Provider store={store}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path={route} element={<Page />} />
        </Routes>
      </MemoryRouter>
    </Provider>
  )
}
