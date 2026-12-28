import { useState } from 'react'
import { Link } from 'react-router'

const CONSENT_KEY = 'ws_cookie_consent'

const PLATFORM_FONT = "var(--font-body, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif)"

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
    <aside
      aria-label="Cookie preferences"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 120,
        width: 'min(320px, calc(100vw - 32px))',
        padding: '14px 16px',
        borderRadius: 12,
        background: 'rgba(255, 255, 255, 0.98)',
        border: '1px solid #e2e8f0',
        boxShadow: '0 14px 32px -14px rgba(15, 23, 42, 0.22)',
        backdropFilter: 'blur(10px)',
        fontFamily: PLATFORM_FONT,
        letterSpacing: '-0.01em',
      }}
    >
      <p style={{ margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.5, color: '#334155', fontFamily: PLATFORM_FONT }}>
        We use essential browser storage to remember your preferences and keep your session working smoothly. No third-party tracking cookies are loaded. Read our{' '}
        <Link to="/privacy" style={{ color: '#2563eb', textDecoration: 'underline', fontWeight: 500 }}>
          privacy policy
        </Link>
        .
      </p>
      <div style={{ display: 'flex', gap: 10 }}>
        <button
          type="button"
          onClick={() => choose('accepted')}
          style={{
            flex: 1,
            padding: '8px 14px',
            borderRadius: 8,
            border: '1px solid #c7d2fe',
            background: '#ffffff',
            color: '#2563eb',
            fontSize: 13,
            fontWeight: 600,
            fontFamily: PLATFORM_FONT,
            cursor: 'pointer',
          }}
        >
          Accept all
        </button>
        <button
          type="button"
          onClick={() => choose('rejected')}
          style={{
            flex: 1,
            padding: '8px 14px',
            borderRadius: 8,
            border: '1px solid #c7d2fe',
            background: '#ffffff',
            color: '#2563eb',
            fontSize: 13,
            fontWeight: 600,
            fontFamily: PLATFORM_FONT,
            cursor: 'pointer',
          }}
        >
          Reject all
        </button>
      </div>
    </aside>
  )
}
