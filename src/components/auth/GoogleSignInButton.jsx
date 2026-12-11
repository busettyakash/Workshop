import { useEffect, useRef, useState } from 'react'

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
const SCRIPT_ID = 'google-identity-services'

/** Load the Google Identity Services script once. */
function loadGoogleScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve()

    const existing = document.getElementById(SCRIPT_ID)
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('Google script failed')))
      return
    }

    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Google script failed'))
    document.head.appendChild(script)
  })
}

function GoogleGIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.6 12.2c0-.7-.1-1.2-.2-1.7H12v3.3h5.4c-.1.9-.7 2.2-1.9 3.1l3 2.3c1.8-1.6 3.1-4.1 3.1-7z" />
      <path d="M12 22c2.7 0 4.9-.9 6.5-2.4l-3-2.3c-.9.6-2 1-3.5 1-2.7 0-4.9-1.8-5.7-4.2l-3.1 2.4C4.8 19.8 8.1 22 12 22z" />
      <path d="M6.3 14.1c-.2-.6-.3-1.3-.3-2.1s.1-1.5.3-2.1L3.2 7.5C2.4 9 2 10.4 2 12s.4 3 1.2 4.5l3.1-2.4z" />
      <path d="M12 5.7c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3 14.7 2 12 2 8.1 2 4.8 4.2 3.2 7.5l3.1 2.4C7.1 7.5 9.3 5.7 12 5.7z" />
    </svg>
  )
}

/**
 * Blue "Sign in with Google" button in the Workshop style.
 * Calls onToken(googleAccessToken) after the user picks an account.
 */
export default function GoogleSignInButton({ onToken, disabled = false }) {
  const clientRef = useRef(null)
  const tokenRef = useRef(onToken)
  const [status, setStatus] = useState('loading') // loading | ready | failed
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    tokenRef.current = onToken
  }, [onToken])

  useEffect(() => {
    if (!CLIENT_ID) {
      setStatus('unconfigured')
      return undefined
    }
    let cancelled = false

    loadGoogleScript()
      .then(() => {
        if (cancelled) return
        clientRef.current = window.google.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID,
          scope: 'openid email',
          callback: (response) => {
            setOpening(false)
            if (response?.access_token) tokenRef.current?.(response.access_token)
          },
          error_callback: () => setOpening(false),
        })
        setStatus('ready')
      })
      .catch(() => {
        if (!cancelled) setStatus('failed')
      })

    return () => { cancelled = true }
  }, [])

  const handleClick = () => {
    if (!clientRef.current) return
    setOpening(true)
    clientRef.current.requestAccessToken({ prompt: 'select_account' })
  }

  const busy = disabled || opening || status !== 'ready'

  return (
    <div style={{ marginTop: 12 }}>
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        style={{
          width: '100%',
          height: 40,
          padding: '0 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          border: 'none',
          borderRadius: 8,
          background: 'var(--blue, var(--color-blue, #2563eb))',
          color: '#fff',
          fontSize: '0.875rem',
          fontWeight: 600,
          cursor: busy ? 'default' : 'pointer',
          opacity: busy ? 0.7 : 1,
          transition: 'opacity 0.15s ease',
        }}
      >
        <GoogleGIcon />
        {opening ? 'Signing in…' : 'Sign in with Google'}
      </button>
      {status === 'failed' && (
        <p style={{ margin: '6px 0 0', textAlign: 'center', fontSize: '0.75rem', color: '#dc2626' }}>
          Google sign-in did not load. Check your connection and reload the page.
        </p>
      )}
      {status === 'unconfigured' && (
        <p style={{ margin: '6px 0 0', textAlign: 'center', fontSize: '0.75rem', color: '#dc2626' }}>
          Google sign-in is not set up. Add VITE_GOOGLE_CLIENT_ID to .env.local and restart the dev server.
        </p>
      )}
    </div>
  )
}
