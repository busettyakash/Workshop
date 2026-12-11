import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Store, Phone, CreditCard, User } from 'lucide-react'
import AuthLayout from '../../components/layout/AuthLayout'
import Input from '../../components/ui/Input'
import Notification from '../../components/Notification'
import { authApi } from '../../services/authApi'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { selectUser, updateUser } from '../../redux/slices/authSlice'
import { addToast } from '../../redux/slices/uiSlice'
import './Auth.css'

/** Finish the workshop setup after a Google sign-up. */
export default function CompleteProfile() {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const user = useAppSelector(selectUser)

  const [form, setForm] = useState({
    shopName: '',
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    phone: user?.phone || '',
    gstin: user?.gstin || '',
  })
  const [errors, setErrors] = useState({})
  const [notification, setNotification] = useState(null)
  const [saving, setSaving] = useState(false)

  const setField = (name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }))
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: '' }))
  }

  const validate = () => {
    const next = {}
    if (!form.shopName.trim()) next.shopName = 'Workshop name is required.'
    if (!form.firstName.trim()) next.firstName = 'First name is required.'
    if (!form.lastName.trim()) next.lastName = 'Last name is required.'
    if (!form.phone.trim()) next.phone = 'Phone number is required.'
    if (!form.gstin.trim()) next.gstin = 'GSTIN is required.'
    else if (form.gstin.length !== 15) next.gstin = 'GSTIN must be exactly 15 characters.'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setNotification(null)
    if (!validate()) return

    setSaving(true)
    try {
      const data = await authApi.completeProfile({
        shopName: form.shopName.trim(),
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        phone: form.phone.trim(),
        gstin: form.gstin.trim().toUpperCase(),
      })

      const userObj = {
        shopName: data.user.shopName,
        email: data.user.email,
        firstName: data.user.firstName || '',
        lastName: data.user.lastName || '',
        phone: data.user.phone || '',
        gstin: data.user.gstin || '',
      }
      sessionStorage.setItem('ws_token', data.token)
      sessionStorage.setItem('ws_user', JSON.stringify(userObj))
      sessionStorage.setItem('ws_active_workspace_name', data.user.shopName)
      dispatch(updateUser(userObj))
      dispatch(addToast({ message: 'Workshop details saved.', type: 'success' }))

      navigate('/dashboard')
    } catch (err) {
      setNotification({
        message: err.response?.data?.message || 'Could not save your details. Please try again.',
        type: 'error',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <AuthLayout>
      {notification && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={() => setNotification(null)}
        />
      )}

      <div className="ws-auth-form-wrap">
        <h1 className="ws-auth-step-title">Finish your workshop setup</h1>
        <p className="ws-auth-step-subtitle">
          Add your business details. You can change them later in Settings.
        </p>

        <form className="ws-auth-form" onSubmit={handleSubmit} noValidate style={{ gap: '16px' }}>
          <div className="ws-form-field">
            <label className="ws-field-label">Workshop name *</label>
            <Input
              name="shopName"
              type="text"
              placeholder="Enter workshop name"
              icon={Store}
              value={form.shopName}
              onChange={(e) => setField('shopName', e.target.value)}
              error={errors.shopName}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="ws-form-field">
              <label className="ws-field-label">First name *</label>
              <Input
                name="firstName"
                type="text"
                placeholder="First name"
                icon={User}
                value={form.firstName}
                onChange={(e) => setField('firstName', e.target.value)}
                error={errors.firstName}
              />
            </div>
            <div className="ws-form-field">
              <label className="ws-field-label">Last name *</label>
              <Input
                name="lastName"
                type="text"
                placeholder="Last name"
                icon={User}
                value={form.lastName}
                onChange={(e) => setField('lastName', e.target.value)}
                error={errors.lastName}
              />
            </div>
          </div>

          <div className="ws-form-field">
            <label className="ws-field-label">Phone number *</label>
            <Input
              name="phone"
              type="tel"
              placeholder="Enter phone number"
              icon={Phone}
              value={form.phone}
              onChange={(e) => setField('phone', e.target.value)}
              error={errors.phone}
            />
          </div>

          <div className="ws-form-field">
            <label className="ws-field-label">GSTIN *</label>
            <Input
              name="gstin"
              type="text"
              placeholder="Enter GST number"
              icon={CreditCard}
              value={form.gstin}
              onChange={(e) => setField('gstin', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15))}
              error={errors.gstin}
            />
            <p className="ws-field-hint">15-character GST Identification Number</p>
          </div>

          <button
            type="submit"
            className={`ws-auth-btn-submit${saving ? ' loading' : ''}`}
            disabled={saving}
            style={{ marginTop: '8px' }}
          >
            {saving ? 'Saving…' : 'Save and continue'}
          </button>
        </form>
      </div>
    </AuthLayout>
  )
}
