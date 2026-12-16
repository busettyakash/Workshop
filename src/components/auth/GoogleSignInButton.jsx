import { useEffect, useRef, useState } from 'react'

const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()

const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'
let gsiLoadPromise = null

function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In is only available in browser'))
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google)
  }
  if (!gsiLoadPromise) {
    gsiLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${GSI_SCRIPT_SRC}"]`)
      if (existing && existing.dataset.gsiStatus !== 'loading') {
        existing.remove()
      }

      let timeoutId = null
      const cleanup = (scriptEl) => {
        if (timeoutId) {
          clearTimeout(timeoutId)
          timeoutId = null
        }
        if (scriptEl && !window.google?.accounts?.oauth2) {
          scriptEl.dataset.gsiStatus = 'error'
          scriptEl.remove()
        }
      }

      const targetScript = document.querySelector(`script[src="${GSI_SCRIPT_SRC}"]`)
      if (targetScript) {
        timeoutId = setTimeout(() => {
          gsiLoadPromise = null
          cleanup(targetScript)
          reject(new Error('Google Sign-In timed out. Please try again.'))
        }, 10000)
        targetScript.addEventListener('load', () => {
          clearTimeout(timeoutId)
          if (window.google?.accounts?.oauth2) {
            resolve(window.google)
          } else {
            gsiLoadPromise = null
            cleanup(targetScript)
            reject(new Error('Google Sign-In failed to initialize'))
          }
        }, { once: true })
        targetScript.addEventListener('error', () => {
          gsiLoadPromise = null
          cleanup(targetScript)
          reject(new Error('Unable to load Google Sign-In script'))
        }, { once: true })
        return
      }

      const script = document.createElement('script')
      script.src = GSI_SCRIPT_SRC
      script.async = true
      script.defer = true
      script.dataset.gsiStatus = 'loading'

      timeoutId = setTimeout(() => {
        gsiLoadPromise = null
        cleanup(script)
        reject(new Error('Google Sign-In timed out. Please try again.'))
      }, 10000)

      script.onload = () => {
        clearTimeout(timeoutId)
        if (window.google?.accounts?.oauth2) {
          script.dataset.gsiStatus = 'loaded'
          resolve(window.google)
        } else {
          gsiLoadPromise = null
          cleanup(script)
          reject(new Error('Google Sign-In failed to initialize'))
        }
      }
      script.onerror = () => {
        gsiLoadPromise = null
        cleanup(script)
        reject(new Error('Unable to reach Google Sign-In service'))
      }
      document.head.appendChild(script)
    })
  }
  return gsiLoadPromise
}

export default function GoogleSignInButton({
  onCredential,
  disabled = false,
  text = 'continue_with',
  onError,
}) {
  const tokenClientRef = useRef(null)
  const callbackRef = useRef(onCredential)
  const errorCallbackRef = useRef(onError)
  const [openingPopup, setOpeningPopup] = useState(false)

  useEffect(() => {
    callbackRef.current = onCredential
  }, [onCredential])

  useEffect(() => {
    errorCallbackRef.current = onError
  }, [onError])

  useEffect(() => {
    if (GOOGLE_CLIENT_ID) {
      loadGoogleIdentityScript().catch(() => {})
    }
  }, [])

  const label = text === 'signup_with' ? 'Sign up with Google' : 'Sign in with Google'

  const handleClick = async () => {
    if (disabled || openingPopup) return
    if (!GOOGLE_CLIENT_ID) {
      errorCallbackRef.current?.('Google Sign-In is not configured (missing VITE_GOOGLE_CLIENT_ID).')
      return
    }
    setOpeningPopup(true)
    try {
      const google = await loadGoogleIdentityScript()
      if (!tokenClientRef.current) {
        tokenClientRef.current = google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: 'openid email profile',
          callback: (tokenResponse) => {
            setOpeningPopup(false)
            if (tokenResponse?.error) {
              if (tokenResponse.error !== 'access_denied') {
                errorCallbackRef.current?.(tokenResponse.error_description || 'Google sign-in was cancelled.')
              }
              return
            }
            if (tokenResponse?.access_token) {
              callbackRef.current?.({ accessToken: tokenResponse.access_token })
            } else {
              errorCallbackRef.current?.('Google did not return an access token.')
            }
          },
          error_callback: (err) => {
            setOpeningPopup(false)
            if (err?.type !== 'popup_closed') {
              errorCallbackRef.current?.(err?.message || 'Unable to open Google sign-in window.')
            }
          },
        })
      }
      tokenClientRef.current.requestAccessToken({ prompt: 'select_account' })
    } catch (err) {
      setOpeningPopup(false)
      errorCallbackRef.current?.(err?.message || 'Google Sign-In could not load.')
    }
  }

  return (
    <button
      type="button"
      className="ws-auth-google-btn"
      onClick={handleClick}
      disabled={disabled || openingPopup}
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
      <span>{openingPopup ? 'Connecting to Google…' : label}</span>
    </button>
  )
}
