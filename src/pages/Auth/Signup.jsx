import React, { useState, useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Mail, Lock, ArrowLeft, ChevronLeft, Phone, CreditCard, User } from 'lucide-react'
import OtpInput from '../../components/auth/OtpInput'
import GoogleSignInButton from '../../components/auth/GoogleSignInButton'
import WorkshopLogo from '../../components/WorkshopLogo'
import Notification from '../../components/Notification'
import AuthLayout from '../../components/layout/AuthLayout'
import Input from '../../components/ui/Input'
import { authApi } from '../../services/authApi'
import { useAppDispatch } from '../../redux/hooks'
import { googleLoginThunk, registerThunk } from '../../redux/slices/authSlice'
import { addToast } from '../../redux/slices/uiSlice'
import { getFirstAccessibleRoute } from '../../utils/permissionUtils'
import { preloadRoutes } from '../../routes/routeLoaders'
import './Auth.css'

export default function Signup() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const [searchParams] = useSearchParams()
  const fileInputRef = useRef(null)

  const getParam = (key) => searchParams.get(key) || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get(key) : '') || ''

  const inviteEmail = getParam('invite_email') || getParam('email') || getParam('to') || ''
  const inviteFrom = getParam('invite_from') || ''
  const inviteWorkspace = getParam('workspace') || ''
  const inviteToken = getParam('invite_token') || ''
  const isInviteFlow = Boolean(inviteToken || inviteFrom || inviteWorkspace || inviteEmail)

  const [step, setStep] = useState(1) // 1 to 5
  const [verificationToken, setVerificationToken] = useState('')
  const [form, setForm] = useState({
    email: inviteEmail || '', password: '', confirmPassword: '',
    companyName: '', workspaceHandle: '', workspaceHandleManual: false,
    billingCountry: 'India', referralSource: '',
    firstName: '', lastName: '', phone: '', gstin: '',
    usageType: 'Sales', inviteEmail: '', otp: '', companyLogo: ''
  })
  const [logoUrl, setLogoUrl] = useState('')

  useEffect(() => {
    // Ensure fresh signup never inherits previously cached avatars
    localStorage.removeItem('ws_avatar_url')
    preloadRoutes(['/complete-profile', '/dashboard'])
  }, [])
  const [errors, setErrors] = useState({})
  const [isLoading, setIsLoading] = useState(false)
  const [notification, setNotification] = useState(null) // { message, type }
  const [resendCooldown, setResendCooldown] = useState(0)

  const showNotif = (message, type = 'info') => setNotification({ message, type })
  const clearNotif = () => setNotification(null)

  const handleGoogleSignup = async (googlePayload) => {
    setIsLoading(true)
    clearNotif()
    try {
      const resultAction = await dispatch(
        googleLoginThunk({ ...googlePayload, inviteToken: inviteToken || undefined })
      )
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
        const targetRoute = needsProfile ? '/complete-profile' : getFirstAccessibleRoute(perms, role)
        navigate(targetRoute, { replace: true })
      } else {
        showNotif(resultAction.payload || 'Google sign-in failed.', 'error')
      }
    } catch (err) {
      console.error(err)
      showNotif('Google sign-in failed. Please try again.', 'error')
    } finally {
      setIsLoading(false)
    }
  }

  const normalizeEmail = (value) => value.trim().toLowerCase()
  const formatCountdown = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

  const handleLogoChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > 10 * 1024 * 1024) {
      showNotif('Logo image must be less than 10MB.', 'error')
      return
    }

    if (!file.type.startsWith('image/')) {
      showNotif('Please upload a valid image file (*.png, *.jpeg, *.webp).', 'error')
      return
    }

    const reader = new FileReader()
    reader.onloadend = () => {
      if (reader.result) {
        setLogoUrl(reader.result)
        setForm(prev => ({ ...prev, companyLogo: reader.result }))
      }
    }
    reader.readAsDataURL(file)
  }

  const handleRemoveLogo = () => {
    setLogoUrl('')
    localStorage.removeItem('ws_avatar_url')
    setForm(prev => ({ ...prev, companyLogo: '' }))
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // Sync invite email if search params load after initial render
  useEffect(() => {
    const rawEmail = searchParams.get('invite_email') || searchParams.get('email') || searchParams.get('to') || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('invite_email') || new URLSearchParams(window.location.search).get('email') : '') || ''
    if (rawEmail) {
      setForm(prev => ({ ...prev, email: rawEmail }))
    }
  }, [searchParams])

  // Auto-generate workspace handle from company name
  useEffect(() => {
    if (!form.workspaceHandleManual && form.companyName) {
      const slug = form.companyName.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
      setForm(prev => ({ ...prev, workspaceHandle: slug }))
    }
  }, [form.companyName, form.workspaceHandleManual])

  // Resend OTP countdown
  useEffect(() => {
    if (resendCooldown <= 0) return
    const t = setInterval(() => setResendCooldown(c => c - 1), 1000)
    return () => clearInterval(t)
  }, [resendCooldown])

  const handleChange = (e) => {
    const { name, value } = e.target
    const next = name === 'email' ? normalizeEmail(value) : value
    setForm(prev => ({ ...prev, [name]: next }))
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: '' }))
  }

  const handleHandleChange = (e) => {
    setForm(prev => ({ ...prev, workspaceHandle: e.target.value, workspaceHandleManual: true }))
  }

  // Password strength evaluation
  const passRules = {
    length: form.password.length >= 8,
    hasUpper: /[A-Z]/.test(form.password),
    hasLower: /[a-z]/.test(form.password),
    hasNumber: /\d/.test(form.password),
    hasSpecial: /[^A-Za-z0-9]/.test(form.password)
  }
  const score = Object.values(passRules).filter(Boolean).length
  const getPassStrength = () => {
    if (!form.password) return { label: '', percent: '0%', color: '#e2e8f0', textColor: '#94a3b8' }
    if (score <= 2) return { label: 'Weak', percent: '33%', color: '#ef4444', textColor: '#dc2626' }
    if (score <= 4) return { label: 'Medium (Neutral)', percent: '66%', color: '#f59e0b', textColor: '#d97706' }
    return { label: 'Strong', percent: '100%', color: '#10b981', textColor: '#16a34a' }
  }
  const passStrength = getPassStrength()

  // ── Single-Step Invite Acceptance Handler ──
  const handleInviteJoin = async (e) => {
    e.preventDefault()
    clearNotif()
    const newErrors = {}
    if (!form.email || !/^[^\s@]+@[^\s@.]+\.[^\s@.]+$/.test(form.email)) newErrors.email = 'Valid email is required.'
    if (!form.password || form.password.length < 8) newErrors.password = 'Password must be at least 8 characters.'
    if (score < 3) newErrors.password = 'Password is too weak. Please meet more criteria below.'
    if (form.password !== form.confirmPassword) newErrors.confirmPassword = 'Passwords do not match.'
    if (Object.keys(newErrors).length) { setErrors(newErrors); return }

    setIsLoading(true)
    try {
      const payload = {
        email: form.email,
        password: form.password,
        firstName: form.firstName || form.email.split('@')[0],
        lastName: form.lastName || 'Member',
        first_name: form.firstName || form.email.split('@')[0],
        last_name: form.lastName || 'Member',
        shopName: inviteWorkspace || 'Workshop',
        companyName: inviteWorkspace || 'Workshop',
        isInvite: true,
        inviteFrom,
        inviteToken,
      }
      const resultAction = await dispatch(registerThunk(payload))
      if (registerThunk.fulfilled.match(resultAction)) {
        showNotif(`Welcome to ${inviteWorkspace || 'Workshop'}! Redirecting…`, 'success')
        const role = resultAction.payload?.activeRole
        const perms = resultAction.payload?.activePermissions
        const targetRoute = getFirstAccessibleRoute(perms, role)
        navigate(targetRoute)
      } else {
        const errMsg = resultAction.payload || 'Failed to join workspace. Please try again.'
        showNotif(errMsg, 'error')
      }
    } catch {
      showNotif('Something went wrong. Please try again.', 'error')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Step 1: Validate & send OTP (Normal multi-step flow) ──
  const handleStep1 = async (e) => {
    e.preventDefault()
    clearNotif()
    const newErrors = {}
    if (!form.email || !/^[^\s@]+@[^\s@.]+\.[^\s@.]+$/.test(form.email)) newErrors.email = 'Valid email is required.'
    if (!form.password || form.password.length < 8) newErrors.password = 'Password must be at least 8 characters.'
    if (score < 3) newErrors.password = 'Password is too weak. Please meet more criteria below.'
    if (form.password !== form.confirmPassword) newErrors.confirmPassword = 'Passwords do not match.'
    if (Object.keys(newErrors).length) { setErrors(newErrors); return }

    setIsLoading(true)
    try {
      await authApi.sendOtp(form.email)
      setForm(prev => ({ ...prev, otp: '' }))
      showNotif(`Verification code sent to ${form.email}`, 'success')
      setStep(2)
      setResendCooldown(30)
    } catch (err) {
      showNotif(err?.response?.data?.message || 'Failed to send OTP. Please try again.', 'error')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Step 2: Verify OTP ──
  const handleStep2 = async (e) => {
    e.preventDefault()
    clearNotif()
    if (!form.otp || form.otp.length !== 6) {
      setErrors(prev => ({ ...prev, otp: 'Please enter the 6-digit OTP.' }))
      return
    }
    setIsLoading(true)
    try {
      const verifyRes = await authApi.verifyOtp(form.email, form.otp)
      if (verifyRes?.verificationToken) {
        setVerificationToken(verifyRes.verificationToken)
      }
      showNotif('Email verified successfully! Continue to set up your workspace.', 'success')
      setStep(3)
    } catch (err) {
      const msg = err?.response?.data?.message || 'Invalid or expired OTP. Please try again.'
      setErrors(prev => ({ ...prev, otp: msg }))
      showNotif(msg, 'error')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Resend OTP ──
  const handleResendOtp = async () => {
    if (resendCooldown > 0) return
    clearNotif()
    setIsLoading(true)
    try {
      await authApi.sendOtp(form.email)
      showNotif(`New code sent to ${form.email}`, 'info')
      setForm(prev => ({ ...prev, otp: '' }))
      setResendCooldown(30)
      setErrors(prev => ({ ...prev, otp: '' }))
    } catch {
      showNotif('Failed to resend OTP. Please try again.', 'error')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Step 3: Workspace ──
  const handleStep3 = (e) => {
    e.preventDefault()
    clearNotif()
    if (!form.companyName?.trim()) {
      setErrors(prev => ({ ...prev, companyName: 'Company name is required.' }))
      return
    }
    setStep(4)
  }

  // ── Step 4: Personal & Business details ──
  const handleStep4 = (e) => {
    e.preventDefault()
    clearNotif()
    const newErrors = {}
    if (!form.firstName?.trim()) {
      newErrors.firstName = 'First name is required.'
    }
    if (!form.lastName?.trim()) {
      newErrors.lastName = 'Last name is required.'
    }
    if (!form.phone) {
      newErrors.phone = 'Phone number is required.'
    } else if (!/^[+\d\s\-()]{7,15}$/.test(form.phone)) {
      newErrors.phone = 'Enter a valid phone number.'
    }
    if (!form.gstin) {
      newErrors.gstin = 'GSTIN is required.'
    } else if (form.gstin.length !== 15) {
      newErrors.gstin = 'GSTIN must be exactly 15 characters.'
    }
    if (Object.keys(newErrors).length) {
      setErrors(newErrors)
      showNotif('Please fill in all 4 required details (First Name, Last Name, Phone Number, GSTIN).', 'warning')
      return
    }
    setStep(5)
  }

  // ── Step 5: Final submit ──
  const handleSubmit = async (e) => {
    if (e) e.preventDefault()
    clearNotif()
    setIsLoading(true)
    try {
      const derivedShopName = (form.companyName || form.workspaceHandle || (form.firstName ? `${form.firstName}'s Workshop` : '') || (form.email ? form.email.split('@')[0] : '') || 'My Workshop').trim()

      const payload = {
        email: form.email,
        password: form.password,
        firstName: form.firstName,
        lastName: form.lastName,
        first_name: form.firstName,
        last_name: form.lastName,
        shopName: derivedShopName,
        companyName: derivedShopName,
        companyLogo: logoUrl,
        logoUrl: logoUrl,
        phone: form.phone,
        gstin: form.gstin,
        billingCountry: form.billingCountry,
        referralSource: form.referralSource,
        usageType: form.usageType,
        verificationToken,
        workspaceHandle: form.workspaceHandle || derivedShopName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
        inviteEmail: form.inviteEmail,
      }
      const resultAction = await dispatch(registerThunk(payload))
      if (registerThunk.fulfilled.match(resultAction)) {
        if (logoUrl) {
          localStorage.setItem('ws_workspace_logo', logoUrl)
          sessionStorage.setItem('ws_active_workspace_logo', logoUrl)
          localStorage.removeItem('ws_avatar_url')
          localStorage.removeItem('ws_user_avatar')
        }
        showNotif('Workspace created! Redirecting to dashboard…', 'success')
        setTimeout(() => navigate('/dashboard'), 1200)
      } else {
        const errMsg = resultAction.payload || 'Registration failed. Please try again.'
        showNotif(errMsg, 'error')
      }
    } catch {
      showNotif('Something went wrong. Please try again.', 'error')
    } finally {
      setIsLoading(false)
    }
  }

  // ── Right preview panel ──
  const rightPanel = step === 1 ? null : (
    <div className="ws-onboarding-preview">
      <div className="ws-preview-window">
        {step <= 4 ? (
          <>
            <div className="ws-preview-sidebar">
              <div className="ws-preview-item ws-active">
                <div className="ws-preview-avatar" style={{ overflow: 'hidden' }}>
                  {logoUrl ? (
                    <img src={logoUrl} alt="Logo" width={20} height={20} decoding="async" style={{ width: 20, height: 20, objectFit: 'cover', display: 'block' }} />
                  ) : (
                    <WorkshopLogo size={18} />
                  )}
                </div>
                <span className="ws-preview-text">{form.companyName || 'Workspace title'}</span>
                <ArrowLeft size={12} style={{ transform: 'rotate(-90deg)', marginLeft: 'auto', opacity: 0.5 }} />
              </div>
              <div className="ws-preview-search"><div className="ws-preview-search-icon" /></div>
              <div className="ws-preview-nav">
                {[1, 2, 3, 4, 5].map(i => (
                  <div key={i} className="ws-preview-nav-item"
                    style={{ width: i === 1 ? '70%' : '50%', background: step === 4 && i === 1 ? 'var(--color-blue)' : '#eee' }} />
                ))}
              </div>
            </div>
            <div className="ws-preview-content">
              <div className="ws-preview-header">
                <div className="ws-preview-header-icon" />
                <div className="ws-preview-header-text" />
              </div>
              <div className="ws-preview-grid">
                {[1, 2, 3, 4].map(i => (
                  <div key={i} className="ws-preview-cell" style={{
                    opacity: step >= 3 ? 1 : 0.5,
                    border: step === 4 ? '1px solid var(--color-blue)' : '1px solid #f0f0f0'
                  }} />
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="ws-preview-team-view">
            <div className="ws-preview-header" style={{ padding: '20px' }}>
              <div style={{ width: '120px', height: '10px', background: '#eee', borderRadius: '5px' }} />
            </div>
            <div className="ws-preview-table" style={{ padding: '0 20px' }}>
              {[1, 2, 3].map(i => (
                <div key={i} style={{ display: 'flex', gap: '12px', padding: '12px 0', borderBottom: '1px solid #f0f0f0' }}>
                  <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: '#f0f0f0' }} />
                  <div style={{ width: '100px', height: '8px', background: '#f9f9f9', borderRadius: '4px', marginTop: '8px' }} />
                  <div style={{ marginLeft: 'auto', width: '60px', height: '8px', background: '#f9f9f9', borderRadius: '4px', marginTop: '8px' }} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="ws-preview-highlight" />
    </div>
  )

  return (
    <AuthLayout rightPanel={rightPanel}>

      {/* Single notification — uses your existing Notification component */}
      {notification && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={clearNotif}
        />
      )}

      <div className="ws-auth-form-wrap">

        {/* ── INVITATION FLOW: Single Step Join ── */}
        {isInviteFlow ? (
          <>
            {/* Invite context banner */}
            <div style={{
              background: 'linear-gradient(135deg, #eff6ff, #f0fdf4)',
              borderRadius: '12px',
              padding: '14px 18px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              border: '1px solid #bfdbfe',
            }}>
              <div style={{
                width: '38px', height: '38px', borderRadius: '50%',
                background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', fontWeight: 700, fontSize: '15px', flexShrink: 0
              }}>
                {(inviteFrom[0] || 'W').toUpperCase()}
              </div>
              <div style={{ fontSize: '13px', color: '#1e293b', lineHeight: 1.45 }}>
                {inviteFrom ? <strong>{inviteFrom}</strong> : 'You have been'} invited you to join
                <strong style={{ color: '#2563eb' }}> {inviteWorkspace || 'the workspace'}</strong>.
                Set your password below to complete setup.
              </div>
            </div>

            <h1 className="ws-auth-step-title" style={{ fontSize: '1.6rem', marginBottom: '6px' }}>
              Join {inviteWorkspace || 'Workspace'}
            </h1>
            <p className="ws-auth-step-subtitle" style={{ marginBottom: '20px' }}>
              Create your account to collaborate as a team member.
            </p>

            <form className="ws-auth-form" onSubmit={handleInviteJoin} noValidate>
              {/* Pre-filled Work Email Address */}
              <Input
                name="email"
                type="email"
                placeholder="Work email address"
                icon={Mail}
                value={form.email}
                onChange={handleChange}
                error={errors.email}
                readOnly={Boolean(inviteEmail)}
                style={inviteEmail ? { background: '#f8fafc', color: '#0f172a', fontWeight: 600 } : {}}
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <Input
                  name="firstName"
                  placeholder="First name"
                  icon={User}
                  value={form.firstName}
                  onChange={handleChange}
                  error={errors.firstName}
                />
                <Input
                  name="lastName"
                  placeholder="Last name"
                  value={form.lastName}
                  onChange={handleChange}
                  error={errors.lastName}
                />
              </div>

              <Input
                name="password"
                type="password"
                placeholder="Create a password (min 8 chars)"
                icon={Lock}
                value={form.password}
                onChange={handleChange}
                error={errors.password}
              />

              {/* Password Strength Meter & Live Checklist */}
              {form.password && (
                <div style={{ margin: '2px 0 8px', background: '#f8fafc', padding: '8px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#475467' }}>Password Strength:</span>
                    <span style={{
                      fontSize: '0.72rem', fontWeight: 700,
                      color: passStrength.textColor
                    }}>
                      {passStrength.label}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div style={{ width: '100%', height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden', marginBottom: 6 }}>
                    <div style={{
                      width: passStrength.percent, height: '100%',
                      background: passStrength.color, transition: 'all 0.3s ease'
                    }} />
                  </div>

                  {/* Checklist */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, fontSize: '0.68rem' }}>
                    <div style={{ color: passRules.length ? '#16a34a' : '#94a3b8', fontWeight: passRules.length ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                      {passRules.length ? '✔' : '○'} Min 8 chars
                    </div>
                    <div style={{ color: passRules.hasUpper ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasUpper ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                      {passRules.hasUpper ? '✔' : '○'} 1 Capital (A-Z)
                    </div>
                    <div style={{ color: passRules.hasLower ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasLower ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                      {passRules.hasLower ? '✔' : '○'} 1 Small (a-z)
                    </div>
                    <div style={{ color: passRules.hasNumber ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasNumber ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                      {passRules.hasNumber ? '✔' : '○'} 1 Number (0-9)
                    </div>
                    <div style={{ color: passRules.hasSpecial ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasSpecial ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3, gridColumn: 'span 2' }}>
                      {passRules.hasSpecial ? '✔' : '○'} 1 Special (@, #, $, %, etc.)
                    </div>
                  </div>
                </div>
              )}

              <Input
                name="confirmPassword"
                type="password"
                placeholder="Confirm your password"
                icon={Lock}
                value={form.confirmPassword}
                onChange={handleChange}
                error={errors.confirmPassword}
              />

              <button
                type="submit"
                className="ws-auth-submit-btn"
                disabled={isLoading}
                style={{ marginTop: '8px', background: '#2563eb' }}
              >
                {isLoading ? 'Joining Workspace…' : `Join ${inviteWorkspace || 'Workspace'}`}
              </button>
            </form>

            <div className="ws-auth-divider" style={{ margin: '10px 0 4px' }}>
              <div className="ws-auth-divider-line" />
              <span className="ws-auth-divider-text">or</span>
              <div className="ws-auth-divider-line" />
            </div>
            <GoogleSignInButton
              onCredential={handleGoogleSignup}
              onError={(msg) => showNotif(msg, 'error')}
              disabled={isLoading}
              text="continue_with"
            />

            <div className="ws-auth-switch" style={{ marginTop: '14px' }}>
              Already have an account? <Link to={`/login?email=${encodeURIComponent(form.email)}`}>Log in</Link>
            </div>
            <p className="ws-auth-legal" style={{ marginTop: '12px' }}>
              By joining, you agree to Workshop&apos;s{' '}
              <Link to="/terms" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Terms of Service</Link>{' '}
              and{' '}
              <Link to="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Privacy Policy</Link>.
            </p>
          </>
        ) : (
          /* ── STANDARD FLOW: STEP 1 Create account ── */
          <>
            {step === 1 && (
              <>
                <div className="ws-auth-stepper">1/5</div>
                <h1 className="ws-auth-step-title">Create your account</h1>
                <p className="ws-auth-step-subtitle">Start your journey with Workshop today.</p>
                <form className="ws-auth-form" onSubmit={handleStep1} noValidate>
                  <Input name="email" type="email" placeholder="Work email address" icon={Mail}
                    value={form.email} onChange={handleChange} error={errors.email} autoFocus />
                  <Input name="password" type="password" placeholder="Create a password (min 8 chars)" icon={Lock}
                    value={form.password} onChange={handleChange} error={errors.password} />

                  {/* Password Strength Meter & Live Checklist */}
                  {form.password && (
                    <div style={{ margin: '2px 0 8px', background: '#f8fafc', padding: '8px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#475467' }}>Password Strength:</span>
                        <span style={{
                          fontSize: '0.72rem', fontWeight: 700,
                          color: passStrength.textColor
                        }}>
                          {passStrength.label}
                        </span>
                      </div>

                      {/* Progress Bar */}
                      <div style={{ width: '100%', height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden', marginBottom: 6 }}>
                        <div style={{
                          width: passStrength.percent, height: '100%',
                          background: passStrength.color, transition: 'all 0.3s ease'
                        }} />
                      </div>

                      {/* Checklist */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, fontSize: '0.68rem' }}>
                        <div style={{ color: passRules.length ? '#16a34a' : '#94a3b8', fontWeight: passRules.length ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                          {passRules.length ? '✔' : '○'} Min 8 chars
                        </div>
                        <div style={{ color: passRules.hasUpper ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasUpper ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                          {passRules.hasUpper ? '✔' : '○'} 1 Capital (A-Z)
                        </div>
                        <div style={{ color: passRules.hasLower ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasLower ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                          {passRules.hasLower ? '✔' : '○'} 1 Small (a-z)
                        </div>
                        <div style={{ color: passRules.hasNumber ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasNumber ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3 }}>
                          {passRules.hasNumber ? '✔' : '○'} 1 Number (0-9)
                        </div>
                        <div style={{ color: passRules.hasSpecial ? '#16a34a' : '#94a3b8', fontWeight: passRules.hasSpecial ? 600 : 400, display: 'flex', alignItems: 'center', gap: 3, gridColumn: 'span 2' }}>
                          {passRules.hasSpecial ? '✔' : '○'} 1 Special (@, #, $, %, etc.)
                        </div>
                      </div>
                    </div>
                  )}

                  <Input name="confirmPassword" type="password" placeholder="Confirm your password" icon={Lock}
                    value={form.confirmPassword} onChange={handleChange} error={errors.confirmPassword} />
                  <button type="submit" className="ws-auth-submit-btn" disabled={isLoading}>
                    {isLoading ? 'Sending code…' : 'Continue'}
                  </button>
                </form>
                <div className="ws-auth-divider" style={{ margin: '10px 0 4px' }}>
                  <div className="ws-auth-divider-line" />
                  <span className="ws-auth-divider-text">or</span>
                  <div className="ws-auth-divider-line" />
                </div>
                <GoogleSignInButton
                  onCredential={handleGoogleSignup}
                  onError={(msg) => showNotif(msg, 'error')}
                  disabled={isLoading}
                  text="signup_with"
                />
                <div className="ws-auth-switch">
                  Already have an account? <Link to="/login">Log in</Link>
                </div>
                <p className="ws-auth-legal">
                  By continuing, you agree to Workshop&apos;s{' '}
                  <Link to="/terms" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Terms of Service</Link>{' '}
                  and{' '}
                  <Link to="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>Privacy Policy</Link>.
                </p>
              </>
            )}
          </>
        )}

        {/* ── STEP 2: Verify OTP ── */}
        {step === 2 && (
          <form
            className="ws-auth-form"
            onSubmit={handleStep2}
            noValidate
            style={{ minHeight: 420, display: 'flex', flexDirection: 'column', gap: '16px' }}
          >
            <h1 className="ws-auth-step-title" style={{ textAlign: 'left', marginBottom: 0 }}>Verify your email</h1>
            <p className="ws-auth-step-subtitle" style={{ textAlign: 'left', marginTop: 0 }}>
              First, let's verify your email. We've sent an email with a verification code to{' '}
              <strong>{form.email}</strong>
            </p>

            <div>
              <OtpInput
                value={form.otp}
                onChange={(otp) => {
                  setForm(prev => ({ ...prev, otp }))
                  if (errors.otp) setErrors(prev => ({ ...prev, otp: '' }))
                }}
                disabled={isLoading}
                autoFocus
              />
              {errors.otp && <p className="ws-input-error">{errors.otp}</p>}
            </div>

            <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--color-text-secondary, #6b7280)' }}>
              Didn't receive a code?{' '}
              {resendCooldown > 0 ? (
                <span>Resend in {formatCountdown(resendCooldown)}</span>
              ) : (
                <button type="button" className="ws-text-btn" onClick={handleResendOtp} disabled={isLoading}>
                  Resend
                </button>
              )}
            </p>

            <div
              style={{
                marginTop: 'auto',
                paddingTop: 40,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <button
                type="button"
                onClick={() => setStep(1)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--color-text-secondary, #6b7280)',
                  fontSize: '0.875rem',
                  cursor: 'pointer',
                }}
              >
                <ChevronLeft size={16} /> Back
              </button>

              <button
                type="submit"
                disabled={isLoading || form.otp.length !== 6}
                style={{
                  minWidth: 96,
                  height: 40,
                  padding: '0 20px',
                  border: 'none',
                  borderRadius: 8,
                  background: 'var(--color-blue, #2563eb)',
                  color: '#fff',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  cursor: isLoading || form.otp.length !== 6 ? 'not-allowed' : 'pointer',
                  opacity: isLoading || form.otp.length !== 6 ? 0.6 : 1,
                }}
              >
                {isLoading ? 'Verifying…' : 'Confirm'}
              </button>
            </div>
          </form>
        )}

        {/* ── STEP 3: Workspace ── */}
        {step === 3 && (
          <form className="ws-auth-form" onSubmit={handleStep3} noValidate style={{ gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <div className="ws-auth-stepper" style={{ margin: 0 }}>3/5</div>
              <button type="button" onClick={() => setStep(2)} className="ws-auth-back-btn" style={{ padding: '4px' }}>
                <ArrowLeft size={16} />
              </button>
            </div>
            <h1 className="ws-auth-step-title" style={{ textAlign: 'left' }}>Create your workspace</h1>

            <div className="ws-logo-upload-section">
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: 'none' }}
                accept="image/png, image/jpeg, image/jpg, image/webp"
                onChange={handleLogoChange}
              />
              <div className="ws-logo-preview" style={{ overflow: 'hidden' }}>
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Company logo preview"
                    width={64}
                    height={64}
                    decoding="async"
                    style={{ width: 64, height: 64, objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <WorkshopLogo size={28} />
                )}
              </div>
              <div className="ws-logo-actions">
                <span className="ws-logo-label">Company logo</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="ws-logo-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace image
                  </button>
                  <button
                    type="button"
                    className="ws-logo-btn ws-remove"
                    onClick={handleRemoveLogo}
                  >
                    Remove
                  </button>
                </div>
                <p className="ws-logo-hint">*.png, *.jpeg files up to 10MB at least 400px by 400px</p>
              </div>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Company name</label>
              <Input name="companyName" placeholder="Enter your company name..."
                value={form.companyName} onChange={handleChange} error={errors.companyName} autoFocus />
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Workspace handle</label>
              <div className="ws-handle-input-wrap">
                <span className="ws-handle-prefix">app.workshop.com/</span>
                <input className="ws-handle-input" value={form.workspaceHandle} onChange={handleHandleChange} />
              </div>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Billing country</label>
              <select className="ws-styled-select" name="billingCountry" value={form.billingCountry} onChange={handleChange}>
                <option value="India">India</option>
                <option value="United States of America">United States of America</option>
                <option value="United Kingdom">United Kingdom</option>
                <option value="Canada">Canada</option>
              </select>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">How did you hear about us?</label>
              <textarea className="ws-styled-textarea" name="referralSource"
                placeholder="Share how you heard about Workshop..."
                value={form.referralSource} onChange={handleChange} />
            </div>

            <button type="submit" className="ws-auth-submit-btn" style={{ marginTop: '8px' }}>
              Continue
            </button>
          </form>
        )}

        {/* ── STEP 4: Business details ── */}
        {step === 4 && (
          <form className="ws-auth-form" onSubmit={handleStep4} noValidate style={{ gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <div className="ws-auth-stepper" style={{ margin: 0 }}>4/5</div>
              <button type="button" onClick={() => setStep(3)} className="ws-auth-back-btn" style={{ padding: '4px' }}>
                <ArrowLeft size={16} />
              </button>
            </div>
            <h1 className="ws-auth-step-title" style={{ textAlign: 'left' }}>Customize your workspace</h1>
            <p className="ws-auth-step-subtitle" style={{ textAlign: 'left' }}>Tell us how you'll use Workshop and add your business details.</p>

            <div className="ws-form-field">
              <label className="ws-field-label">What will you be using it for?</label>
              <div className="ws-custom-chips">
                {['Sales', 'Inventory', 'Billing', 'Customers', 'Marketing', 'E-commerce', 'Wholesale', 'Other'].map(option => (
                  <button key={option} type="button"
                    className={`ws-chip ${form.usageType === option ? 'ws-active' : ''}`}
                    onClick={() => setForm(prev => ({ ...prev, usageType: option }))}>
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <div className="ws-step4-divider"><span>Personal & Business identity</span></div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="ws-form-field">
                <label className="ws-field-label">First name <span style={{ color: '#dc2626' }}>*</span></label>
                <Input name="firstName" type="text" placeholder="Enter first name" icon={User}
                  value={form.firstName} onChange={handleChange} error={errors.firstName} />
              </div>
              <div className="ws-form-field">
                <label className="ws-field-label">Last name <span style={{ color: '#dc2626' }}>*</span></label>
                <Input name="lastName" type="text" placeholder="Enter last name" icon={User}
                  value={form.lastName} onChange={handleChange} error={errors.lastName} />
              </div>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Phone number <span style={{ color: '#dc2626' }}>*</span></label>
              <Input name="phone" type="tel" placeholder="Enter phone number" icon={Phone}
                value={form.phone} onChange={handleChange} error={errors.phone} />
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">GSTIN <span style={{ color: '#dc2626' }}>*</span></label>
              <Input name="gstin" type="text" placeholder="Enter GST number" icon={CreditCard}
                value={form.gstin}
                onChange={e => {
                  const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15)
                  setForm(prev => ({ ...prev, gstin: v }))
                  if (errors.gstin) setErrors(prev => ({ ...prev, gstin: '' }))
                }}
                error={errors.gstin} />
              <p className="ws-field-hint">15-character GST Identification Number</p>
            </div>

            <button type="submit" className="ws-auth-submit-btn" style={{ marginTop: '8px' }}>
              Continue
            </button>
          </form>
        )}

        {/* ── STEP 5: Team invite ── */}
        {step === 5 && (
          <form className="ws-auth-form" onSubmit={handleSubmit} noValidate style={{ gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <div className="ws-auth-stepper" style={{ margin: 0 }}>5/5</div>
              <button type="button" onClick={() => setStep(4)} className="ws-auth-back-btn" style={{ padding: '4px' }}>
                <ArrowLeft size={16} />
              </button>
            </div>
            <h1 className="ws-auth-step-title" style={{ textAlign: 'left' }}>Collaborate with your team</h1>
            <p className="ws-auth-step-subtitle" style={{ textAlign: 'left' }}>The more your teammates use Workshop, the more powerful it becomes.</p>

            <div className="ws-form-field">
              <label className="ws-field-label">Invite people to collaborate</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Input placeholder="example@email.com" value={form.inviteEmail}
                  onChange={e => setForm(prev => ({ ...prev, inviteEmail: e.target.value }))}
                  style={{ flex: 1 }} />
                <select className="ws-styled-select" style={{ width: '100px' }}>
                  <option>Member</option>
                  <option>Admin</option>
                </select>
              </div>
            </div>

            <button type="submit" className="ws-auth-submit-btn" disabled={isLoading} style={{ marginTop: '8px' }}>
              {isLoading ? 'Setting up workspace…' : 'Send invites'}
            </button>
            <button type="button" onClick={handleSubmit} disabled={isLoading} className="ws-auth-skip-btn">
              {isLoading ? 'Setting up…' : 'Skip for now'}
            </button>
          </form>
        )}

      </div>
    </AuthLayout>
  )
}
