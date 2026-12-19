import React, { useState, useEffect } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { ArrowLeft, Loader2, Info } from 'lucide-react'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import { canEditModule } from '../../utils/permissionUtils'
import PageLoader from '../../components/ui/PageLoader'

const PERSONA_OPTIONS = ['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other']
const STATUS_OPTIONS  = ['active', 'inactive']

const S = {
  input: {
    width: '100%',
    boxSizing: 'border-box',
    height: '40px',
    padding: '0 12px',
    border: '1px solid #d1d5db',
    borderRadius: '8px',
    fontSize: '0.875rem',
    color: '#111827',
    background: '#fff',
    outline: 'none',
    fontFamily: 'inherit',
    transition: 'border-color 0.15s, box-shadow 0.15s',
  },
  inputFocus: {
    borderColor: '#3d68f5',
    boxShadow: '0 0 0 3px rgba(61,104,245,0.1)',
  },
  inputError: {
    borderColor: '#dc2626',
    boxShadow: '0 0 0 3px rgba(220,38,38,0.08)',
  },
  label: {
    display: 'block',
    fontSize: '0.8125rem',
    fontWeight: 600,
    color: '#374151',
    marginBottom: '6px',
  },
  error: {
    color: '#dc2626',
    fontSize: '0.75rem',
    marginTop: '4px',
    display: 'block',
  },
  field: { marginBottom: '20px' },
}

export default function PersonForm() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const returnUrl = searchParams.get('returnUrl')
  const defaultPersona = searchParams.get('persona') || 'Lead'
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const canEdit = canEditModule('people')

  const [loading, setLoading] = useState(!!id)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState({})
  const [focus, setFocus] = useState(null)

  const [form, setForm] = useState({
    name: '', company: '', email: '', phone: '', address: '', persona: defaultPersona, status: 'active', notes: ''
  })
  const isCustomerOrVendor = ['customer', 'vendor'].includes(String(form.persona || '').toLowerCase())

  useEffect(() => {
    if (!canEdit) {
      dispatch(addToast({ message: 'You do not have permission to create or edit people', type: 'error' }))
      navigate('/people', { replace: true })
      return
    }
    dispatch(setActiveNav('People'))
    if (id) fetchPerson()
  }, [id, dispatch, canEdit])

  const fetchPerson = async () => {
    try {
      const res = await api.get(`/people/${id}`)
      const item = res.data?.data
      if (item) {
        setForm({
          name: item.name || '',
          company: item.company || item.company_name || '',
          email: item.email || '',
          phone: item.phone || '',
          address: item.address || '',
          persona: item.persona || 'Lead',
          status: item.status || 'active',
          notes: item.notes || ''
        })
      } else {
        dispatch(addToast({ message: 'Person not found', type: 'error' }))
        navigate('/people')
      }
    } catch {
      dispatch(addToast({ message: 'Failed to load person details', type: 'error' }))
    } finally {
      setLoading(false)
    }
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
    if (errors[name]) setErrors(prev => ({ ...prev, [name]: '' }))
    if (name === 'persona' && !['customer', 'vendor'].includes(String(value || '').toLowerCase()) && errors.address) {
      setErrors(prev => ({ ...prev, address: '' }))
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const err = {}
    if (!form.name.trim()) err.name = 'Full name is required'
    if (isCustomerOrVendor && !form.address.trim()) err.address = 'Address is required'
    if (Object.keys(err).length) { setErrors(err); return }

    setSaving(true)
    try {
      const payload = { ...form, company_name: form.company, address: isCustomerOrVendor ? form.address.trim() : '' }
      if (id) {
        await api.put(`/people/${id}`, payload)
        dispatch(addToast({ message: 'Person updated successfully!', type: 'success' }))
        navigate(returnUrl || '/people')
      } else {
        const res = await api.post('/people', payload)
        const newPerson = res.data?.data || res.data
        dispatch(addToast({ message: 'Person added successfully!', type: 'success' }))
        if (returnUrl) {
          const sep = returnUrl.includes('?') ? '&' : '?'
          navigate(newPerson?.id ? `${returnUrl}${sep}createdPersonId=${newPerson.id}` : returnUrl)
        } else {
          navigate('/people')
        }
      }
    } catch (err) {
      dispatch(addToast({ message: err?.response?.data?.error || 'Failed to save person details', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const inp = (field) => ({
    ...S.input,
    ...(focus === field ? S.inputFocus : {}),
    ...(errors[field] ? S.inputError : {}),
  })

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">

          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 28 }}>
            <div>
              <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', letterSpacing: '-0.02em', margin: 0 }}>
                {id ? 'Edit Person' : 'Add Person'}
              </h1>
              <p style={{ fontSize: '0.8125rem', color: '#6b7280', margin: '1px 0 0' }}>
                People / {id ? 'Edit' : 'Add'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate(returnUrl || '/people')}
              className="btn-blue"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
            >
              <ArrowLeft size={14} />
              Back to People
            </button>
          </div>

          {loading ? (
            <PageLoader label="Loading contact details..." rows={4} />
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20, alignItems: 'start' }}>

              {/* Left Column: Input Fields */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                
                {/* Basic Info & Contact */}
                <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '12px', overflow: 'hidden' }}>
                  <div style={{ padding: '16px 20px', borderBottom: '1px solid #f3f4f6' }}>
                    <p style={{ fontWeight: 600, color: '#111827', fontSize: '0.9375rem', margin: 0 }}>Contact Information</p>
                  </div>
                  <div style={{ padding: '20px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: isCustomerOrVendor ? '1fr 1fr' : '1fr', gap: 16, marginBottom: 20 }}>
                      <div>
                        <label style={S.label}>Full Name <span style={{ color: '#dc2626' }}>*</span></label>
                        <input name="name" value={form.name} onChange={handleChange} placeholder="Full Name" style={inp('name')} onFocus={() => setFocus('name')} onBlur={() => setFocus(null)} />
                        {errors.name && <span style={S.error}>{errors.name}</span>}
                      </div>

                      {isCustomerOrVendor && (
                        <div>
                          <label style={S.label}>Company / Shop Name</label>
                          <input name="company" value={form.company} onChange={handleChange} placeholder="Company / Shop Name" style={inp('company')} onFocus={() => setFocus('company')} onBlur={() => setFocus(null)} />
                        </div>
                      )}
                    </div>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 20 }}>
                      <div>
                        <label style={S.label}>Email Address</label>
                        <input name="email" type="email" value={form.email} onChange={handleChange} placeholder="Email Address" style={inp('email')} onFocus={() => setFocus('email')} onBlur={() => setFocus(null)} />
                      </div>
                      <div>
                        <label style={S.label}>Phone Number</label>
                        <input name="phone" type="tel" value={form.phone} onChange={handleChange} placeholder="Phone Number" style={inp('phone')} onFocus={() => setFocus('phone')} onBlur={() => setFocus(null)} />
                      </div>
                    </div>

                    {isCustomerOrVendor && (
                      <div style={{ marginBottom: 20 }}>
                        <label style={S.label}>Address <span style={{ color: '#dc2626' }}>*</span></label>
                        <textarea
                          name="address"
                          value={form.address}
                          onChange={handleChange}
                          placeholder="Street, City, State, Pincode"
                          rows={3}
                          style={{ ...inp('address'), height: 'auto', padding: '10px 12px', resize: 'vertical' }}
                          onFocus={() => setFocus('address')}
                          onBlur={() => setFocus(null)}
                        />
                        {errors.address && <span style={S.error}>{errors.address}</span>}
                      </div>
                    )}

                    <div>
                      <label style={S.label}>Notes</label>
                      <textarea name="notes" value={form.notes} onChange={handleChange} placeholder="Add optional details or history..." rows={5} style={{ ...inp('notes'), height: 'auto', padding: '10px 12px', resize: 'vertical' }} onFocus={() => setFocus('notes')} onBlur={() => setFocus(null)} />
                    </div>
                  </div>
                </div>

              </div>

              {/* Right Column: Status / Persona & Actions */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

                {/* Attributes (Persona & Status) */}
                <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '12px', overflow: 'hidden' }}>
                  <div style={{ padding: '16px 20px', borderBottom: '1px solid #f3f4f6' }}>
                    <p style={{ fontWeight: 600, color: '#111827', fontSize: '0.9375rem', margin: 0 }}>Attributes</p>
                  </div>
                  <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div>
                      <label style={S.label}>Persona</label>
                      <select name="persona" value={form.persona} onChange={handleChange} style={{ ...S.input, cursor: 'pointer' }}>
                        {PERSONA_OPTIONS.map(p => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label style={S.label}>Status</label>
                      <select name="status" value={form.status} onChange={handleChange} style={{ ...S.input, cursor: 'pointer' }}>
                        {STATUS_OPTIONS.map(s => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Information Card */}
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '16px' }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <Info size={16} color="#3b82f6" style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      <p style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#1e40af', margin: '0 0 4px' }}>People Directory</p>
                      <p style={{ fontSize: '0.7875rem', color: '#3b82f6', margin: 0, lineHeight: 1.5 }}>
                        People records saved here are used to manage contacts, assign ownership in deals, and link invoices in billing.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-blue"
                    style={{ width: '100%', justifyContent: 'center', background: saving ? '#9ca3af' : undefined, cursor: saving ? 'not-allowed' : 'pointer' }}
                  >
                    {saving && <Loader2 size={14} className="ws-chat-loader-spin" />}
                    {saving ? 'Saving...' : id ? 'Update Person' : 'Save Person'}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(returnUrl || '/people')}
                    style={{ width: '100%', height: 38, border: '1px solid #e5e7eb', borderRadius: '8px', background: '#fff', color: '#6b7280', fontSize: '0.875rem', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                    onMouseLeave={e => e.currentTarget.style.background = '#fff'}
                  >
                    Cancel
                  </button>
                </div>

              </div>

            </form>
          )}

        </main>
      </div>
    </div>
  )
}
