import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import LogoLoader from '../../components/ui/LogoLoader'
import AuthLayout from '../../components/layout/AuthLayout'
import { useAppDispatch } from '../../redux/hooks'
import { googleLoginThunk } from '../../redux/slices/authSlice'
import { addToast } from '../../redux/slices/uiSlice'
import { getFirstAccessibleRoute } from '../../utils/permissionUtils'
import './Auth.css'

const GOOGLE_OAUTH_STATE_KEY = 'ws_google_oauth_state'

function readAndClearStoredState() {
  let raw = null
  try {
    raw = sessionStorage.getItem(GOOGLE_OAUTH_STATE_KEY) || localStorage.getItem(GOOGLE_OAUTH_STATE_KEY)
    sessionStorage.removeItem(GOOGLE_OAUTH_STATE_KEY)
    localStorage.removeItem(GOOGLE_OAUTH_STATE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.expiresAt && Date.now() > parsed.expiresAt) return null
    return parsed
  } catch {
    return null
  }
}

export default function GoogleCallback() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const handledRef = useRef(false)

  useEffect(() => {
    if (handledRef.current) return
    handledRef.current = true

    const rawHash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : ''
    const rawSearch = window.location.search.startsWith('?') ? window.location.search.slice(1) : ''
    const hashParams = new URLSearchParams(rawHash)
    const searchParams = new URLSearchParams(rawSearch)

    const accessToken = hashParams.get('access_token') || ''
    const oauthError = hashParams.get('error') || searchParams.get('error') || ''
    const oauthErrorDesc = hashParams.get('error_description') || searchParams.get('error_description') || ''
    const returnedState = hashParams.get('state') || searchParams.get('state') || ''

    // Remove sensitive hash fragment immediately from address bar & history
    window.history.replaceState({}, '', '/auth/google/callback')

    const stored = readAndClearStoredState()
    const returnTo = stored?.returnTo || '/login'
    const inviteToken = stored?.inviteToken || undefined

    const backToAuth = (errorMessage = '') => {
      navigate(returnTo, {
        replace: true,
        state: errorMessage ? { googleError: errorMessage } : undefined,
      })
    }

    if (oauthError) {
      if (oauthError === 'access_denied') {
        backToAuth('')
      } else {
        backToAuth(oauthErrorDesc || 'Google sign-in could not be completed. Please try again.')
      }
      return
    }

    if (stored?.state && returnedState && stored.state !== returnedState) {
      backToAuth('Google sign-in security verification failed. Please try again.')
      return
    }

    if (!accessToken) {
      backToAuth('Google did not return an access token. Please try again.')
      return
    }

    void (async () => {
      try {
        const resultAction = await dispatch(googleLoginThunk({ accessToken, inviteToken }))
        if (googleLoginThunk.fulfilled.match(resultAction)) {
          dispatch(
            addToast({
              message: resultAction.payload?.successMessage || 'Signed in with Google!',
              type: 'success',
            })
          )
          const needsProfile = Boolean(resultAction.payload?.needsProfileCompletion)
          const role = resultAction.payload?.activeRole
          const perms = resultAction.payload?.activePermissions
          navigate(needsProfile ? '/complete-profile' : getFirstAccessibleRoute(perms, role), { replace: true })
        } else {
          backToAuth(resultAction.payload || 'Google sign-in failed. Please try again.')
        }
      } catch {
        backToAuth('Google sign-in failed. Please try again.')
      }
    })()
  }, [dispatch, navigate])

  return (
    <AuthLayout>
      <div className="ws-auth-form-wrap" style={{ alignItems: 'center', textAlign: 'center', padding: '48px 16px' }}>
        <div style={{ marginBottom: 14 }}>
          <LogoLoader size={48} label="Loading Google sign-in" />
        </div>
        <h1 className="ws-auth-step-title" style={{ textAlign: 'center', marginBottom: 6 }}>
          Completing Google Sign-In
        </h1>
        <p className="ws-auth-step-subtitle" style={{ textAlign: 'center', marginBottom: 0 }}>
          Please wait a moment while we sign you into Workshop…
        </p>
      </div>
    </AuthLayout>
  )
}
