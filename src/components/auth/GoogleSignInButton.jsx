import { useState } from 'react'

const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const GOOGLE_OAUTH_STATE_KEY = 'ws_google_oauth_state'

function generateOAuthState() {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  window.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function getGoogleRedirectUri() {
  const configured = String(import.meta.env.VITE_GOOGLE_REDIRECT_URI || '').trim()
  if (configured) return configured
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/auth/google/callback`
  }
  return ''
}

export default function GoogleSignInButton({
  disabled = false,
  text = 'continue_with',
  inviteToken = '',
  onError,
}) {
  const [redirecting, setRedirecting] = useState(false)
  const label = text === 'signup_with' ? 'Sign up with Google' : 'Sign in with Google'

  const handleClick = () => {
    if (disabled || redirecting) return
    if (!GOOGLE_CLIENT_ID) {
      onError?.('Google Sign-In is not configured (missing VITE_GOOGLE_CLIENT_ID).')
      return
    }
    const redirectUri = getGoogleRedirectUri()
    if (!redirectUri) {
      onError?.('Google Sign-In redirect URL could not be resolved.')
      return
    }

    setRedirecting(true)
    const state = generateOAuthState()
    const payload = JSON.stringify({
      state,
      returnTo: `${window.location.pathname}${window.location.search}`,
      inviteToken: inviteToken || '',
      expiresAt: Date.now() + 5 * 60 * 1000,
    })

    try {
      sessionStorage.setItem(GOOGLE_OAUTH_STATE_KEY, payload)
      localStorage.setItem(GOOGLE_OAUTH_STATE_KEY, payload)
    } catch {
      // Proceed even if storage is restricted
    }

    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'token',
      scope: 'openid email profile',
      include_granted_scopes: 'true',
      prompt: 'select_account',
      state,
    })

    window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`)
  }

  return (
    <button
      type="button"
      className="ws-auth-google-btn"
      onClick={handleClick}
      disabled={disabled || redirecting}
    >
      <svg className="ws-auth-google-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        />
        <path
          fill="#34A853"
          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        />
        <path
          fill="#FBBC05"
          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        />
        <path
          fill="#EA4335"
          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        />
      </svg>
      <span>{redirecting ? 'Redirecting to Google…' : label}</span>
    </button>
  )
}
