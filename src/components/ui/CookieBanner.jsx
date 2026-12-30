import { useState } from 'react'
import { Link } from 'react-router'
import './CookieBanner.css'

const CONSENT_KEY = 'ws_cookie_consent'

export default function CookieBanner() {
  const [visible, setVisible] = useState(() => {
    try {
      return !sessionStorage.getItem(CONSENT_KEY)
    } catch {
      return true
    }
  })

  if (!visible) return null

  const choose = (value) => {
    try {
      sessionStorage.setItem(CONSENT_KEY, value)
    } catch {
      // ignore storage errors
    }
    setVisible(false)
  }

  return (
    <aside className="ws-cookie-banner" role="region" aria-label="Cookie preferences">
      <p className="ws-cookie-text">
        We use essential browser storage to remember your preferences and keep your session working smoothly. No third-party tracking cookies are loaded. Read our{' '}
        <Link to="/privacy">privacy policy</Link>.
      </p>
      <div className="ws-cookie-actions">
        <button type="button" onClick={() => choose('accepted')} className="ws-cookie-btn">
          Accept all
        </button>
        <button type="button" onClick={() => choose('rejected')} className="ws-cookie-btn">
          Reject all
        </button>
      </div>
    </aside>
  )
}
