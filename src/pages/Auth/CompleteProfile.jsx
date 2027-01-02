import { useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { ArrowLeft, CreditCard, LogOut, MapPin, Phone, User } from 'lucide-react'
import AuthLayout from '../../components/layout/AuthLayout'
import Input from '../../components/ui/Input'
import WorkshopLogo from '../../components/WorkshopLogo'
import Notification from '../../components/Notification'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { completeProfileThunk, logout, selectIsAuth, selectUser } from '../../redux/slices/authSlice'
import { addToast } from '../../redux/slices/uiSlice'
import { getFirstAccessibleRoute } from '../../utils/permissionUtils'
import './Auth.css'

const USAGE_OPTIONS = ['Sales', 'Inventory', 'Billing', 'Customers', 'Marketing', 'E-commerce', 'Wholesale', 'Other']

const COUNTRY_OPTIONS = [
  'India',
  'United States of America',
  'United Kingdom',
  'Canada',
  'Australia',
  'United Arab Emirates',
  'Singapore',
]

function slugifyShopName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export default function CompleteProfile() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const isAuth = useAppSelector(selectIsAuth)
  const user = useAppSelector(selectUser)
  const fileInputRef = useRef(null)

  const activeRole = sessionStorage.getItem('ws_active_role') || 'Owner'
  const isOwnerSession = activeRole.toLowerCase() === 'owner'
  const activePermissions = (() => {
    try {
      const raw = sessionStorage.getItem('ws_active_permissions')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })()

  const [step, setStep] = useState(isOwnerSession ? 1 : 2)
  const [form, setForm] = useState({
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    phone: user?.phone || '',
    shopName: user?.shopName || '',
    workspaceHandle: user?.workspaceHandle || '',
    gstin: user?.gstin || '',
    address: user?.address || '',
    billingCountry: user?.billingCountry || 'India',
    usageType: user?.usageType || 'Sales',
    referralSource: '',
  })
  const [logoUrl, setLogoUrl] = useState(user?.logoUrl || '')
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [notification, setNotification] = useState(null)

  if (!isAuth) {
    return <Navigate to="/login" replace />
  }

  if (!user?.needsProfileCompletion) {
    return <Navigate to={getFirstAccessibleRoute(activePermissions, activeRole)} replace />
  }

  const updateField = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value }
      if (field === 'shopName' && (!prev.workspaceHandle || prev.workspaceHandle === slugifyShopName(prev.shopName))) {
        next.workspaceHandle = slugifyShopName(value)
      }
      return next
    })
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: '' }))
    }
  }

  const handleLogoChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 500 * 1024) {
      setNotification({ message: 'Please upload a logo smaller than 500 KB.', type: 'error' })
      return
    }
    if (!file.type.startsWith('image/')) {
      setNotification({ message: 'Please upload a valid PNG, JPEG, or WebP image.', type: 'error' })
      return
    }
    const reader = new FileReader()
    reader.onloadend = () => {
      setLogoUrl(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.readAsDataURL(file)
  }

  const handleStep1Continue = (e) => {
    e.preventDefault()
    if (!form.shopName.trim()) {
      setErrors({ shopName: 'Company name is required' })
      return
    }
    setErrors({})
    setStep(2)
  }

  const validateFinal = () => {
    const nextErrors = {}
    if (!form.firstName.trim()) nextErrors.firstName = 'First name is required'
    if (!form.lastName.trim()) nextErrors.lastName = 'Last name is required'
    if (!/^[+\d\s\-()]{7,15}$/.test(form.phone.trim())) {
      nextErrors.phone = 'Valid 7-15 digit phone required'
    }
    if (isOwnerSession) {
      if (!form.shopName.trim()) nextErrors.shopName = 'Company name is required'
      if (!/^[A-Za-z0-9]{15}$/.test(form.gstin.trim())) {
        nextErrors.gstin = 'Valid 15-char GSTIN required'
      }
      if (!form.address.trim()) {
        nextErrors.address = 'Business address is required'
      }
    }
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!validateFinal()) return
    setSaving(true)
    setNotification(null)
    try {
      const resolvedHandle = form.workspaceHandle.trim() || slugifyShopName(form.shopName)
      await dispatch(
        completeProfileThunk({
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          phone: form.phone.trim(),
          shopName: form.shopName.trim(),
          workspaceHandle: resolvedHandle,
          gstin: form.gstin.trim().toUpperCase(),
          address: form.address.trim(),
          billingCountry: form.billingCountry,
          usageType: form.usageType,
          referralSource: form.referralSource.trim() || 'Google Sign-In',
          logoUrl: logoUrl || null,
        })
      ).unwrap()
      dispatch(addToast({ message: 'Workspace setup complete! Welcome to Workshop.', type: 'success' }))
      navigate(getFirstAccessibleRoute(activePermissions, activeRole), { replace: true })
    } catch (err) {
      const msg = typeof err === 'string' ? err : 'Could not save details. Please try again.'
      setNotification({ message: msg, type: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const welcomeRightPanel = (
    <>
      <h2 className="ws-auth-right-title">Welcome to Workshop.</h2>
      <p className="ws-auth-right-body">
        Workshop is a radically new type of retail platform. Built on an
        entirely new data architecture, you&apos;ll have profiles and records for
        every interaction within your store in minutes, always updated in
        real-time.
      </p>
      <p className="ws-auth-right-body" style={{ marginTop: 12 }}>
        You&apos;ll be able to customize and build your platform{' '}
        <em>exactly</em> as you want it.
      </p>
      <p className="ws-auth-right-body" style={{ marginTop: 20, fontWeight: 500, color: 'var(--color-text-primary)' }}>
        Let&apos;s begin.
      </p>

      <div
        style={{
          marginTop: 28,
          paddingTop: 20,
          borderTop: '1px solid var(--color-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={form.firstName || 'Google user'}
              width={32}
              height={32}
              referrerPolicy="no-referrer"
              style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
            />
          ) : (
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: '#eff6ff',
                color: '#1d4ed8',
                fontSize: '0.8rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {(form.firstName?.[0] || user?.email?.[0] || 'W').toUpperCase()}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-tertiary)', fontWeight: 500 }}>
              Signed in with Google
            </div>
            <div
              style={{
                fontSize: '0.84rem',
                fontWeight: 600,
                color: 'var(--color-text-primary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={user?.email}
            >
              {user?.email}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            dispatch(logout())
            navigate('/login', { replace: true })
          }}
          style={{
            background: '#fff',
            border: '1px solid var(--color-border)',
            borderRadius: 8,
            padding: '6px 10px',
            fontSize: '0.76rem',
            fontWeight: 500,
            color: 'var(--color-text-secondary)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            flexShrink: 0,
          }}
        >
          <LogOut size={12} />
          Switch
        </button>
      </div>
    </>
  )

  return (
    <AuthLayout rightPanel={welcomeRightPanel}>
      {notification && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={() => setNotification(null)}
        />
      )}

      <div className="ws-auth-form-wrap ws-two-step-profile">
        {/* ── STEP 1: Create your workspace (matches Signup Step 3) ── */}
        {step === 1 && isOwnerSession && (
          <form className="ws-auth-form ws-onboarding-form" onSubmit={handleStep1Continue} noValidate>
            <div className="ws-onboarding-progress" aria-label="Step 1 of 2">
              <div className="ws-onboarding-bars">
                <span className="ws-onboarding-bar is-active" />
                <span className="ws-onboarding-bar" />
              </div>
              <span className="ws-onboarding-step-label">Step 1 of 2</span>
            </div>
            <div className="ws-onboarding-head">
              <h1 className="ws-auth-step-title">Create your workspace</h1>
              <p className="ws-auth-step-subtitle">Set up your company name, handle, and brand logo.</p>
            </div>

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
                    width={52}
                    height={52}
                    decoding="async"
                    style={{ width: 52, height: 52, objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <WorkshopLogo size={24} />
                )}
              </div>
              <div className="ws-logo-actions">
                <span className="ws-logo-label" style={{ fontSize: '0.82rem' }}>Company logo</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="ws-logo-btn"
                    style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {logoUrl ? 'Replace image' : 'Upload image'}
                  </button>
                  {logoUrl && (
                    <button
                      type="button"
                      className="ws-logo-btn ws-remove"
                      style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                      onClick={() => setLogoUrl('')}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p className="ws-logo-hint" style={{ marginTop: '2px', fontSize: '0.7rem' }}>
                  *.png, *.jpeg files up to 500 KB (optional)
                </p>
              </div>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Company name</label>
              <Input
                name="shopName"
                placeholder="Enter your company name..."
                value={form.shopName}
                onChange={(e) => updateField('shopName', e.target.value)}
                error={errors.shopName}
                autoFocus
              />
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Workspace handle</label>
              <div className="ws-handle-input-wrap">
                <span className="ws-handle-prefix">app.workshop.com/</span>
                <input
                  className="ws-handle-input"
                  value={form.workspaceHandle}
                  placeholder={slugifyShopName(form.shopName) || 'your-business'}
                  onChange={(e) => updateField('workspaceHandle', slugifyShopName(e.target.value))}
                />
              </div>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">Billing country</label>
              <select
                className="ws-styled-select"
                name="billingCountry"
                value={form.billingCountry}
                onChange={(e) => updateField('billingCountry', e.target.value)}
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="ws-form-field">
              <label className="ws-field-label">How did you hear about us?</label>
              <textarea
                className="ws-styled-textarea"
                name="referralSource"
                placeholder="Share how you heard about Workshop..."
                value={form.referralSource}
                onChange={(e) => updateField('referralSource', e.target.value)}
              />
            </div>

            <button type="submit" className="ws-auth-submit-btn" style={{ marginTop: '4px' }}>
              Continue
            </button>
          </form>
        )}

        {/* ── STEP 2: Customize your workspace (matches Signup Step 4) ── */}
        {step === 2 && (
          <form className="ws-auth-form ws-onboarding-form" onSubmit={handleSubmit} noValidate>
            {isOwnerSession && (
              <div className="ws-onboarding-progress" aria-label="Step 2 of 2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="ws-onboarding-back"
                  title="Back to workspace details"
                  aria-label="Back to step 1"
                >
                  <ArrowLeft size={15} />
                </button>
                <div className="ws-onboarding-bars">
                  <span className="ws-onboarding-bar is-active" />
                  <span className="ws-onboarding-bar is-active" />
                </div>
                <span className="ws-onboarding-step-label">Step 2 of 2</span>
              </div>
            )}

            <div className="ws-onboarding-head">
              <h1 className="ws-auth-step-title">
                {isOwnerSession ? 'Customize your workspace' : 'Complete your profile'}
              </h1>
              <p className="ws-auth-step-subtitle">
                {isOwnerSession
                  ? "Tell us how you'll use Workshop and add your business details."
                  : 'Add your contact details to join the workspace.'}
              </p>
            </div>

            {isOwnerSession && (
              <div className="ws-form-field">
                <label className="ws-field-label">What will you be using it for?</label>
                <div className="ws-custom-chips" style={{ gap: '6px' }}>
                  {USAGE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`ws-chip ${form.usageType === option ? 'ws-active' : ''}`}
                      onClick={() => updateField('usageType', option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="ws-step4-divider" style={{ margin: '2px 0' }}>
              <span>{isOwnerSession ? 'Personal & Business identity' : 'Personal identity'}</span>
            </div>

            <div className="ws-auth-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="ws-form-field">
                <label className="ws-field-label">First name <span style={{ color: '#dc2626' }}>*</span></label>
                <Input
                  name="firstName"
                  type="text"
                  placeholder="First name"
                  icon={User}
                  value={form.firstName}
                  onChange={(e) => updateField('firstName', e.target.value)}
                  error={errors.firstName}
                />
              </div>
              <div className="ws-form-field">
                <label className="ws-field-label">Last name <span style={{ color: '#dc2626' }}>*</span></label>
                <Input
                  name="lastName"
                  type="text"
                  placeholder="Last name"
                  icon={User}
                  value={form.lastName}
                  onChange={(e) => updateField('lastName', e.target.value)}
                  error={errors.lastName}
                />
              </div>
            </div>

            {isOwnerSession ? (
              <>
                <div className="ws-auth-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div className="ws-form-field">
                    <label className="ws-field-label">Phone number <span style={{ color: '#dc2626' }}>*</span></label>
                    <Input
                      name="phone"
                      type="tel"
                      placeholder="Phone number"
                      icon={Phone}
                      value={form.phone}
                      onChange={(e) => updateField('phone', e.target.value)}
                      error={errors.phone}
                    />
                  </div>
                  <div className="ws-form-field">
                    <label className="ws-field-label">GSTIN <span style={{ color: '#dc2626' }}>*</span></label>
                    <Input
                      name="gstin"
                      type="text"
                      placeholder="15-char GSTIN"
                      icon={CreditCard}
                      value={form.gstin}
                      onChange={(e) => {
                        const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15)
                        updateField('gstin', v)
                      }}
                      error={errors.gstin}
                    />
                  </div>
                </div>

                <div className="ws-form-field">
                  <label className="ws-field-label">
                    Business address <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <Input
                    name="address"
                    type="text"
                    placeholder="Shop / Office address for invoices"
                    icon={MapPin}
                    value={form.address}
                    onChange={(e) => updateField('address', e.target.value)}
                    error={errors.address}
                  />
                </div>
              </>
            ) : (
              <div className="ws-form-field">
                <label className="ws-field-label">Phone number <span style={{ color: '#dc2626' }}>*</span></label>
                <Input
                  name="phone"
                  type="tel"
                  placeholder="Enter phone number"
                  icon={Phone}
                  value={form.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  error={errors.phone}
                />
              </div>
            )}

            <button type="submit" disabled={saving} className="ws-auth-submit-btn" style={{ marginTop: '4px' }}>
              {saving ? 'Saving workspace…' : 'Continue to Dashboard'}
            </button>
          </form>
        )}
      </div>
    </AuthLayout>
  )
}
