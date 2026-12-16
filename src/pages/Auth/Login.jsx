import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Mail, Lock, Eye, EyeOff } from 'lucide-react'
import Notification from '../../components/Notification'
import OtpInput from '../../components/auth/OtpInput'
import GoogleSignInButton from '../../components/auth/GoogleSignInButton'
import AuthLayout from '../../components/layout/AuthLayout'
import { authApi } from '../../services/authApi'
import { useAppDispatch } from '../../redux/hooks'
import { googleLoginThunk, loginThunk, loginWithOtpThunk } from '../../redux/slices/authSlice'
import { addToast } from '../../redux/slices/uiSlice'
import { getFirstAccessibleRoute } from '../../utils/permissionUtils'
import { preloadRoutes } from '../../routes/routeLoaders'
import './Auth.css'

export default function Login() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [authMethod, setAuthMethod] = useState('password') // 'password' | 'otp'
  const [otpSent, setOtpSent] = useState(false)
  const [otp, setOtp] = useState('')
  const [resendCooldown, setResendCooldown] = useState(0)
  const [loading, setLoading] = useState(false)
  const [notification, setNotification] = useState(null)

  const showError = (msg) => setNotification({ message: msg, type: 'error' })
  const showSuccess = (msg) => setNotification({ message: msg, type: 'success' })
  const clearNotification = () => setNotification(null)

  useEffect(() => {
    preloadRoutes(['/dashboard', '/chat-drawer'])
  }, [])

  useEffect(() => {
    if (resendCooldown <= 0) return undefined
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendCooldown])

  const completeAuthNavigation = (payload, defaultToastMsg) => {
    dispatch(addToast({ message: payload?.successMessage || defaultToastMsg, type: 'success' }))
    const needsProfile = Boolean(payload?.needsProfileCompletion)
    const role = payload?.activeRole
    const perms = payload?.activePermissions
    navigate(needsProfile ? '/complete-profile' : getFirstAccessibleRoute(perms, role))
  }

  const switchAuthMethod = (method) => {
    setAuthMethod(method)
    setOtpSent(false)
    setOtp('')
    clearNotification()
  }

  const handleLogin = async (e) => {
    e.preventDefault()
    if (!email || !password) return
    setLoading(true)
    clearNotification()
    try {
      const resultAction = await dispatch(loginThunk({ email, password }))
      if (loginThunk.fulfilled.match(resultAction)) {
        completeAuthNavigation(resultAction.payload, 'Welcome back! Login successful.')
      } else {
        showError(resultAction.payload || 'Invalid email or password. Please try again.')
      }
    } catch (err) {
      console.error(err)
      showError('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleSendLoginOtp = async (e) => {
    e?.preventDefault()
    if (!email) {
      showError('Please enter your email address.')
      return
    }
    setLoading(true)
    clearNotification()
    try {
      await authApi.sendLoginOtp(email)
      setOtp('')
      setOtpSent(true)
      setResendCooldown(60)
      showSuccess(`6-digit login code sent to ${email}`)
    } catch (err) {
      showError(err.response?.data?.message || 'Failed to send login OTP. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleOtpLogin = async (e) => {
    e.preventDefault()
    if (!email || otp.length !== 6) {
      showError('Please enter the 6-digit login code.')
      return
    }
    setLoading(true)
    clearNotification()
    try {
      const resultAction = await dispatch(loginWithOtpThunk({ email, otp }))
      if (loginWithOtpThunk.fulfilled.match(resultAction)) {
        completeAuthNavigation(resultAction.payload, 'Welcome back! Login successful.')
      } else {
        showError(resultAction.payload || 'Invalid or expired OTP code.')
      }
    } catch (err) {
      console.error(err)
      showError('OTP login failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleGoogleCredential = async (googlePayload) => {
    setLoading(true)
    clearNotification()
    try {
      const resultAction = await dispatch(googleLoginThunk(googlePayload || {}))
      if (googleLoginThunk.fulfilled.match(resultAction)) {
        completeAuthNavigation(resultAction.payload, 'Signed in with Google!')
      } else {
        showError(resultAction.payload || 'Google sign-in failed. Please try again.')
      }
    } catch (err) {
      console.error(err)
      showError('Google sign-in failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout>
      {notification && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={clearNotification}
        />
      )}

      <div className="ws-auth-form-wrap">
        <h1 className="ws-auth-step-title">Log in to Workshop</h1>
        <p className="ws-auth-step-subtitle">
          {authMethod === 'otp'
            ? (otpSent ? `Enter the 6-digit code sent to ${email}.` : 'Enter your registered email to receive a one-time code.')
            : 'Enter your email and password to sign in.'}
        </p>

        {/* Sign-in Method Toggle: Password | Email OTP */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 4,
            padding: 3,
            background: '#f1f5f9',
            borderRadius: 9,
            marginBottom: 16,
          }}
        >
          <button
            type="button"
            onClick={() => switchAuthMethod('password')}
            style={{
              height: 32,
              border: 'none',
              borderRadius: 7,
              fontSize: '0.8125rem',
              fontWeight: 600,
              cursor: 'pointer',
              background: authMethod === 'password' ? '#fff' : 'transparent',
              color: authMethod === 'password' ? '#0f172a' : '#64748b',
              boxShadow: authMethod === 'password' ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
              transition: 'all 0.15s',
            }}
          >
            Password
          </button>
          <button
            type="button"
            onClick={() => switchAuthMethod('otp')}
            style={{
              height: 32,
              border: 'none',
              borderRadius: 7,
              fontSize: '0.8125rem',
              fontWeight: 600,
              cursor: 'pointer',
              background: authMethod === 'otp' ? '#fff' : 'transparent',
              color: authMethod === 'otp' ? '#0f172a' : '#64748b',
              boxShadow: authMethod === 'otp' ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
              transition: 'all 0.15s',
            }}
          >
            Email OTP
          </button>
        </div>

        {authMethod === 'password' ? (
          <form className="ws-auth-form" onSubmit={handleLogin}>
            <div className="ws-auth-input-group">
              <div className="ws-auth-input-wrap">
                <Mail size={14} className="ws-auth-icon" />
                <input
                  type="email"
                  className="ws-auth-input"
                  placeholder="Enter your email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value.trim().toLowerCase())}
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="ws-auth-input-group">
              <div className="ws-auth-input-wrap" style={{ position: 'relative' }}>
                <Lock size={14} className="ws-auth-icon" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="ws-auth-input"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  style={{ paddingRight: 36 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                    background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 2
                  }}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className={`ws-auth-btn-submit${loading ? ' loading' : ''}`}
              disabled={loading}
            >
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        ) : !otpSent ? (
          <form className="ws-auth-form" onSubmit={handleSendLoginOtp}>
            <div className="ws-auth-input-group">
              <div className="ws-auth-input-wrap">
                <Mail size={14} className="ws-auth-icon" />
                <input
                  type="email"
                  className="ws-auth-input"
                  placeholder="Enter your registered email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value.trim().toLowerCase())}
                  required
                  autoFocus
                />
              </div>
            </div>

            <button
              type="submit"
              className={`ws-auth-btn-submit${loading ? ' loading' : ''}`}
              disabled={loading}
            >
              {loading ? 'Sending code…' : 'Send login OTP'}
            </button>
          </form>
        ) : (
          <form className="ws-auth-form" onSubmit={handleOtpLogin}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8125rem', color: '#475569' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{email}</span>
              <button
                type="button"
                className="ws-text-btn"
                onClick={() => { setOtpSent(false); setOtp(''); clearNotification() }}
                style={{ fontSize: '0.78rem', flexShrink: 0, marginLeft: 8 }}
              >
                Change
              </button>
            </div>

            <OtpInput value={otp} onChange={setOtp} length={6} disabled={loading} autoFocus />

            <button
              type="submit"
              className={`ws-auth-btn-submit${loading ? ' loading' : ''}`}
              disabled={loading || otp.length !== 6}
            >
              {loading ? 'Verifying…' : 'Verify & Sign in'}
            </button>

            <div style={{ textAlign: 'center', fontSize: '0.8125rem', color: '#64748b' }}>
              Didn&apos;t receive the code?{' '}
              <button
                type="button"
                className="ws-text-btn"
                disabled={resendCooldown > 0 || loading}
                onClick={handleSendLoginOtp}
                style={{ opacity: resendCooldown > 0 ? 0.55 : 1 }}
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </button>
            </div>
          </form>
        )}

        <div className="ws-auth-divider" style={{ margin: '18px 0 14px' }}>
          <div className="ws-auth-divider-line" />
          <span className="ws-auth-divider-text">or</span>
          <div className="ws-auth-divider-line" />
        </div>
        <GoogleSignInButton
          onCredential={handleGoogleCredential}
          onError={showError}
          disabled={loading}
          text="continue_with"
        />

        <div className="ws-auth-switch" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', marginTop: '16px' }}>
          <div>
            Don't have an account? <Link to="/signup">Sign up</Link>
          </div>
          <div>
            <Link to="/forgot-password" style={{ color: 'var(--color-blue)', fontWeight: 500, fontSize: '0.8125rem' }}>
              Forgot password?
            </Link>
          </div>
        </div>

        <p className="ws-auth-legal" style={{ marginTop: 'auto', paddingTop: 40 }}>
          By inserting your email you confirm you agree to Workshop contacting you about our
          product and services. You can opt out at any time. Find out more in our{' '}
          <a href="#">privacy policy</a>.
        </p>
      </div>
    </AuthLayout>
  )
}
