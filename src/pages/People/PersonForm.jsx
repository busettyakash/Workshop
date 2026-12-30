import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation, useSearchParams } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { PeopleIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Loader2 } from 'lucide-react'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import { canEditModule } from '../../utils/permissionUtils'
import LogoLoader from '../../components/ui/LogoLoader'

const PERSONA_OPTIONS = ['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other']
const STATUS_OPTIONS  = ['active', 'inactive']

const PERSONA_USAGE = {
  Customer: {
    title: 'Best used for buyers',
    points: [
      'Appears in Quotes when creating proposals',
      'Appears in Billing when generating invoices',
      'Tracks Paid / Unpaid balance in reports',
    ],
  },
  Vendor: {
    title: 'Best used for suppliers',
    points: [
      'Appears in Import Stock when recording purchases',
      'Linked to supplier Payments & Balance Due',
      'Included in Purchase Report summaries',
    ],
  },
  Lead: {
    title: 'Best used for new inquiries',
    points: [
      'First-touch contacts not yet quoted or billed',
      'Keep notes, phone, and follow-up details here',
      'Switch to Customer once they place an order',
    ],
  },
  Prospect: {
    title: 'Best used for active follow-ups',
    points: [
      'Qualified contacts evaluating your pricing',
      'Track conversation history in Notes & Emails',
      'Convert to Customer before creating invoices',
    ],
  },
  Partner: {
    title: 'Best used for collaborators',
    points: [
      'Distributors, agents, or referral contacts',
      'Store shop/company details and contact info',
      'Easily reachable from the People directory',
    ],
  },
  Other: {
    title: 'General contact',
    points: [
      'Staff, transport, or misc. business contacts',
      'Saved in the People directory for quick lookup',
      'Reassign persona anytime if they buy or supply',
    ],
  },
}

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
  const location = useLocation()
  const isEditRoute = location.pathname === '/people/edit'
  const id = location.state?.personId || null
  const [searchParams] = useSearchParams()
  const returnUrl = searchParams.get('returnUrl')
  const defaultPersona = searchParams.get('persona') || 'Lead'
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const canEdit = canEditModule('people')

  const [loading, setLoading] = useState(Boolean(id))
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState({})
  const [focus, setFocus] = useState(null)

  const [form, setForm] = useState({
    name: '', company: '', email: '', phone: '', address: '', gstin: '', persona: defaultPersona, status: 'active', notes: ''
  })
  const isCustomerOrVendor = ['customer', 'vendor'].includes(String(form.persona || '').toLowerCase())

  useEffect(() => {
    if (!canEdit) {
      dispatch(addToast({ message: 'You do not have permission to create or edit people', type: 'error' }))
      navigate('/people', { replace: true })
      return
    }
    if (isEditRoute && !id) {
      navigate('/people', { replace: true })
      return
    }
    dispatch(setActiveNav('People'))
    if (id) fetchPerson()
  }, [id, isEditRoute, dispatch, canEdit, navigate])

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
          gstin: item.gstin || '',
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
      const payload = {
        ...form,
        company_name: form.company,
        address: isCustomerOrVendor ? form.address.trim() : '',
        gstin: isCustomerOrVendor ? String(form.gstin || '').trim().toUpperCase().slice(0, 15) : '',
      }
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
        <Topbar
          breadcrumbs={[
            { label: 'People', icon: <PeopleIcon size={15} />, to: '/people' },
            ...(id && form.name ? [{ label: form.name, to: `/people/${id}` }] : []),
            { label: id ? 'Edit' : 'Add Person' },
          ]}
        />
        <main className="ws-dash-body ws-form-page">

          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 24 }}>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', letterSpacing: '-0.02em', margin: 0 }}>
              {id ? 'Edit Person' : 'Add Person'}
            </h1>
          </div>

          {loading ? (
            <LogoLoader className="ws-logo-loader-section" size={36} label="Loading contact details..." showLabel />
          ) : (
            <form onSubmit={handleSubmit} className="ws-person-form" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: 32, alignItems: 'start', width: '100%' }}>

              {/* Left Column: Input Fields */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                <div style={{ padding: '0 0 10px', borderBottom: '1px solid #f1f5f9', marginBottom: 18 }}>
                  <p style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.9rem', margin: 0 }}>Contact Information</p>
                </div>

                <div className="ws-person-top-grid" style={{ display: 'grid', gridTemplateColumns: isCustomerOrVendor ? '1fr 1fr' : '1fr', gap: 16, marginBottom: 16 }}>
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

                <div className="ws-form-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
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
                  <>
                    <div style={{ marginBottom: 16 }}>
                      <label htmlFor="person-gstin" style={S.label}>GST Number (GSTIN)</label>
                      <input
                        id="person-gstin"
                        name="gstin"
                        type="text"
                        value={form.gstin}
                        onChange={(e) => {
                          const val = e.target.value.trim().toUpperCase().slice(0, 15)
                          setForm(prev => ({ ...prev, gstin: val }))
                          if (errors.gstin) setErrors(prev => ({ ...prev, gstin: '' }))
                        }}
                        placeholder="e.g. 22AAAAA0000A1Z5 (optional)"
                        style={{ ...inp('gstin'), textTransform: 'uppercase' }}
                        onFocus={() => setFocus('gstin')}
                        onBlur={() => setFocus(null)}
                      />
                    </div>
                    <div style={{ marginBottom: 16 }}>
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
                  </>
                )}

                <div>
                  <label style={S.label}>Notes</label>
                  <textarea name="notes" value={form.notes} onChange={handleChange} placeholder="Add optional details or history..." rows={4} style={{ ...inp('notes'), height: 'auto', padding: '10px 12px', resize: 'vertical' }} onFocus={() => setFocus('notes')} onBlur={() => setFocus(null)} />
                </div>

                {PERSONA_USAGE[form.persona] && (
                  <div style={{ marginTop: 20, padding: '14px 16px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <span style={{
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        color: '#1d4ed8',
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        padding: '2px 8px',
                        borderRadius: 999,
                      }}>
                        {form.persona}
                      </span>
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#0f172a' }}>
                        {PERSONA_USAGE[form.persona].title}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
                      {PERSONA_USAGE[form.persona].points.map((pt) => (
                        <div key={pt} style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: '0.76rem', color: '#475569', lineHeight: 1.45 }}>
                          <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#2563eb', flexShrink: 0, marginTop: 6 }} aria-hidden="true" />
                          <span>{pt}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Attributes & Actions */}
              <div className="ws-person-side" style={{ display: 'flex', flexDirection: 'column', gap: 18, borderLeft: '1px solid #f1f5f9', paddingLeft: 24 }}>
                <div>
                  <div style={{ padding: '0 0 10px', borderBottom: '1px solid #f1f5f9', marginBottom: 16 }}>
                    <p style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.9rem', margin: 0 }}>Attributes</p>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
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

                {/* Actions */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 14, borderTop: '1px solid #f1f5f9' }}>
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
                    style={{ width: '100%', height: 36, border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff', color: '#475569', fontSize: '0.84rem', fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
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
