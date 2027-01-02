import React, { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router'
import { useAppDispatch } from '../../redux/hooks'
import { addToast, setActiveNav } from '../../redux/slices/uiSlice'
import { updateUser, logout } from '../../redux/slices/authSlice'
import { useAuth } from '../../hooks/useAuth'
import {
  ChevronLeft, Search, User, LayoutGrid, Scale, Users, DollarSign, Info, Camera, HelpCircle, Trash2, Copy, X, Loader2
} from 'lucide-react'
import api from '../../api/client'
import { authApi } from '../../services/authApi'
import UomManager from '../../components/settings/UomManager'
import MembersManager from '../../components/settings/MembersManager'
import ConfirmModal from '../../components/ui/ConfirmModal'
import EditIconButton from '../../components/ui/EditIconButton'
import { usePermissions, isOwnerOrAdmin } from '../../utils/permissionUtils'
import {
  BILLING_PREFERENCES_KEY,
  BILLING_PREFERENCES_OWNER_KEY,
  DEFAULT_BILLING_PREFERENCES,
  getActiveWorkspaceId,
  getScopedBillingPreferencesKey,
  bumpBillingPreferencesRevision,
  getBillingPreferencesRevision,
  waitForPendingBillingSave,
  trackBillingPreferencesSave,
} from '../../utils/billingPreferences'
import '../Dashboard/Dashboard.css'

function getSanitizedImageUrl(url) {
  if (!url || typeof url !== 'string') return ''
  const trimmed = url.trim()
  const isSafeProtocol = /^(blob:|data:image\/(png|jpeg|jpg|gif|webp);base64,|https?:\/\/)/i.test(trimmed)
  if (!isSafeProtocol) return ''
  try {
    return encodeURI(decodeURI(trimmed))
  } catch {
    return encodeURI(trimmed)
  }
}

export default function Settings() {
  const navigate = useNavigate()
  const location = useLocation()
  const dispatch = useAppDispatch()
  const { user, shopName } = useAuth()

  const { role } = usePermissions()
  const isOwnerAdmin = isOwnerOrAdmin(role)

  const VALID_SECTIONS = isOwnerAdmin ? ['profile', 'general', 'uom', 'members', 'billing'] : ['profile']

  // Determine initial active section based on URL or pathname or localStorage
  const [activeSection, setActiveSection] = useState(() => {
    if (!isOwnerAdmin) return 'profile'
    if (location.pathname === '/workspace-settings') return 'general'
    if (location.pathname === '/account-settings') return 'profile'
    const searchParams = new URLSearchParams(location.search)
    const tab = searchParams.get('tab')
    if (tab && VALID_SECTIONS.includes(tab)) return tab
    const saved = localStorage.getItem('ws_active_settings_tab')
    if (saved && VALID_SECTIONS.includes(saved)) return saved
    return 'profile'
  })

  useEffect(() => {
    dispatch(setActiveNav('Settings'))
  }, [dispatch])

  useEffect(() => {
    if (!isOwnerAdmin) {
      if (activeSection !== 'profile') {
        setActiveSection('profile')
      }
      if (location.pathname === '/workspace-settings' || (location.pathname === '/settings' && location.search)) {
        navigate('/account-settings', { replace: true })
      }
      return
    }
    if (location.pathname === '/workspace-settings') {
      setActiveSection('general')
    } else if (location.pathname === '/account-settings') {
      setActiveSection('profile')
    } else {
      const searchParams = new URLSearchParams(location.search)
      const tab = searchParams.get('tab')
      if (tab && VALID_SECTIONS.includes(tab)) {
        setActiveSection(tab)
      } else if (!VALID_SECTIONS.includes(activeSection)) {
        setActiveSection('profile')
      }
    }
  }, [location.pathname, location.search, isOwnerAdmin])

  const selectSection = (key) => {
    if (!isOwnerAdmin) {
      setActiveSection('profile')
      navigate('/account-settings', { replace: true })
      return
    }
    const validKey = VALID_SECTIONS.includes(key) ? key : 'profile'
    setActiveSection(validKey)
    localStorage.setItem('ws_active_settings_tab', validKey)
    if (validKey === 'general') {
      navigate('/workspace-settings', { replace: true })
    } else if (validKey === 'profile') {
      navigate('/account-settings', { replace: true })
    } else {
      navigate(`/settings?tab=${validKey}`, { replace: true })
    }
  }

  const profileInputRef = useRef(null)
  const logoInputRef = useRef(null)

  // Profile Form state
  const [firstName, setFirstName] = useState(() => {
    const saved = localStorage.getItem('ws_profile_settings')
    if (saved) {
      try { return JSON.parse(saved).firstName || '' } catch { }
    }
    return user?.firstName || user?.name?.split(' ')[0] || ''
  })
  const [lastName, setLastName] = useState(() => {
    const saved = localStorage.getItem('ws_profile_settings')
    if (saved) {
      try { return JSON.parse(saved).lastName || '' } catch { }
    }
    return user?.lastName || user?.name?.split(' ').slice(1).join(' ') || ''
  })
  const [email, setEmail] = useState(() => {
    const saved = localStorage.getItem('ws_profile_settings')
    if (saved) {
      try { return JSON.parse(saved).email || '' } catch { }
    }
    return user?.email || ''
  })
  const [profileAvatarUrl, setProfileAvatarUrl] = useState(() => {
    return localStorage.getItem('ws_user_avatar') || ''
  })
  const [workspaceLogoUrl, setWorkspaceLogoUrl] = useState(() => {
    return sessionStorage.getItem('ws_active_workspace_logo') || localStorage.getItem('ws_workspace_logo') || localStorage.getItem('ws_avatar_url') || ''
  })

  // Workspace Form state
  const [workspaceForm, setWorkspaceForm] = useState(() => {
    const saved = localStorage.getItem('ws_workspace_settings')
    if (saved) {
      try {
        const parsed = JSON.parse(saved)
        return {
          shopName: parsed.shopName || shopName || user?.shopName || '',
          phone: parsed.phone || user?.phone || '',
          gstin: parsed.gstin || user?.gstin || '',
          address: parsed.address || user?.address || ''
        }
      } catch { }
    }
    return {
      shopName: shopName || user?.shopName || '',
      phone: user?.phone || '',
      gstin: user?.gstin || '',
      address: user?.address || ''
    }
  })

  // Billing Preferences state (scoped per active workspace)
  const activeWorkspaceId = getActiveWorkspaceId()
  const ownUserId = (() => {
    try {
      const u = JSON.parse(sessionStorage.getItem('ws_user') || '{}')
      return String(u?.id || u?.userId || '')
    } catch { return '' }
  })()
  const isLegacyOwnWorkspace = Boolean(!activeWorkspaceId || (ownUserId && activeWorkspaceId === ownUserId))
  const scopedBillingPrefsKey = getScopedBillingPreferencesKey(activeWorkspaceId)
  const dirtyBillingFieldsRef = useRef(new Set())
  const billingSavedRef = useRef(false)
  const importedDraftRef = useRef(false)
  const savingBillingPrefsRef = useRef(false)
  const [billingPrefsLoaded, setBillingPrefsLoaded] = useState(false)
  const [savingBillingPrefs, setSavingBillingPrefs] = useState(false)

  const safeSetStorage = (storageKey, value) => {
    try {
      localStorage.setItem(storageKey, value)
    } catch {
      // Ignore storage quota/access errors so API sync continues cleanly.
    }
  }

  const [billingPrefsLoadError, setBillingPrefsLoadError] = useState('')

  const readLocalBillingPrefs = (key, allowLegacyMigration) => {
    const readObj = (storageKey) => {
      let raw = null
      try { raw = localStorage.getItem(storageKey) } catch { return null }
      if (!raw) return null
      try {
        const parsed = JSON.parse(raw)
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null
      } catch {
        return null
      }
    }
    const scoped = readObj(key)
    if (scoped) return scoped
    if (allowLegacyMigration && key !== BILLING_PREFERENCES_KEY) {
      let legacyOwner = ''
      try { legacyOwner = localStorage.getItem(BILLING_PREFERENCES_OWNER_KEY) || '' } catch { legacyOwner = '' }
      if (ownUserId && legacyOwner && legacyOwner === ownUserId) {
        const legacy = readObj(BILLING_PREFERENCES_KEY)
        if (legacy) {
          safeSetStorage(key, JSON.stringify(legacy))
          return legacy
        }
      }
    }
    return null
  }

  const getUnownedLegacyPrefs = () => {
    if (!isLegacyOwnWorkspace || scopedBillingPrefsKey === BILLING_PREFERENCES_KEY) return null
    try {
      if (localStorage.getItem(scopedBillingPrefsKey)) return null
      if (localStorage.getItem(BILLING_PREFERENCES_OWNER_KEY)) return null
      const raw = localStorage.getItem(BILLING_PREFERENCES_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null
    } catch {
      return null
    }
  }

  const [unownedLegacyPrefs, setUnownedLegacyPrefs] = useState(() => getUnownedLegacyPrefs())

  const handleImportLegacyPrefs = () => {
    if (!unownedLegacyPrefs) return
    const nextPrefs = { ...DEFAULT_BILLING_PREFERENCES, ...unownedLegacyPrefs }
    importedDraftRef.current = true
    Object.keys(nextPrefs).forEach(k => dirtyBillingFieldsRef.current.add(k))
    setBillingForm(nextPrefs)
    setUnownedLegacyPrefs(null)
    dispatch(addToast({ message: 'Imported saved browser billing preferences. Click Save to apply to your workspace.', type: 'info' }))
  }

  const handleDismissLegacyPrefs = () => {
    try { localStorage.removeItem(BILLING_PREFERENCES_KEY) } catch { /* ignore */ }
    setUnownedLegacyPrefs(null)
  }

  const [billingForm, setBillingForm] = useState(() => ({
    ...DEFAULT_BILLING_PREFERENCES,
    ...readLocalBillingPrefs(scopedBillingPrefsKey, isLegacyOwnWorkspace),
  }))

  useEffect(() => {
    dirtyBillingFieldsRef.current.clear()
    billingSavedRef.current = false
    importedDraftRef.current = false
    setBillingPrefsLoaded(false)
    setUnownedLegacyPrefs(getUnownedLegacyPrefs())
    setBillingForm({
      ...DEFAULT_BILLING_PREFERENCES,
      ...readLocalBillingPrefs(scopedBillingPrefsKey, isLegacyOwnWorkspace),
    })
  }, [scopedBillingPrefsKey, isLegacyOwnWorkspace])

  const updateBillingField = (field, value) => {
    dirtyBillingFieldsRef.current.add(field)
    setBillingForm(prev => ({ ...prev, [field]: value }))
  }

  const handleSaveBillingPreferences = async (e) => {
    e.preventDefault()
    if (!billingPrefsLoaded) {
      dispatch(addToast({ message: 'Please wait for billing preferences to finish loading.', type: 'info' }))
      return
    }
    if (savingBillingPrefsRef.current) return
    savingBillingPrefsRef.current = true
    setSavingBillingPrefs(true)
    const wasImportedDraft = importedDraftRef.current
    billingSavedRef.current = true
    importedDraftRef.current = false
    bumpBillingPreferencesRevision(scopedBillingPrefsKey)
    const nextPrefs = { ...billingForm }
    try {
      safeSetStorage(scopedBillingPrefsKey, JSON.stringify(nextPrefs))
      setUnownedLegacyPrefs(null)
      const savePromise = api.put('/auth/workspace', { billingPreferences: nextPrefs })
      void trackBillingPreferencesSave(scopedBillingPrefsKey, savePromise)
      await savePromise
      if (wasImportedDraft && ownUserId) {
        safeSetStorage(BILLING_PREFERENCES_OWNER_KEY, ownUserId)
      }
      bumpBillingPreferencesRevision(scopedBillingPrefsKey)
      dispatch(addToast({ message: 'Billing preferences saved successfully!', type: 'success' }))
    } catch (err) {
      dispatch(addToast({ message: err.response?.data?.error || 'Saved locally, failed to sync billing preferences to server.', type: 'error' }))
    } finally {
      savingBillingPrefsRef.current = false
      setSavingBillingPrefs(false)
    }
  }

  // Password state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Settings Search state
  const [settingsSearch, setSettingsSearch] = useState('')

  const personalMenuItems = [
    { key: 'profile', label: 'Profile', icon: User }
  ]

  const workspaceMenuItems = isOwnerAdmin ? [
    { key: 'general', label: 'General', icon: LayoutGrid },
    { key: 'uom', label: 'Unit of Measure (UOM)', icon: Scale },
    { key: 'members', label: 'Members & Teams', icon: Users },
    { key: 'billing', label: 'Billing', icon: DollarSign }
  ] : []

  const filteredPersonal = personalMenuItems.filter(item =>
    item.label.toLowerCase().includes(settingsSearch.toLowerCase().trim())
  )

  const filteredWorkspace = workspaceMenuItems.filter(item =>
    item.label.toLowerCase().includes(settingsSearch.toLowerCase().trim())
  )

  useEffect(() => {
    let active = true
    let billingRevisionBefore = 0
    void waitForPendingBillingSave(scopedBillingPrefsKey).then(() => {
      if (!active) return null
      billingRevisionBefore = getBillingPreferencesRevision(scopedBillingPrefsKey)
      return api.get('/auth/profile')
    })
      .then(async res => {
        if (!active || !res) return
        if (res.data) {
          const fName = res.data.firstName || res.data.first_name || ''
          const lName = res.data.lastName || res.data.last_name || ''
          if (fName) setFirstName(fName)
          if (lName) setLastName(lName)
          if (res.data.email) setEmail(res.data.email)
          if (res.data.avatarUrl) {
            setProfileAvatarUrl(res.data.avatarUrl)
            safeSetStorage('ws_user_avatar', res.data.avatarUrl)
          }
          if (res.data.logoUrl) {
            setWorkspaceLogoUrl(res.data.logoUrl)
            try { sessionStorage.setItem('ws_active_workspace_logo', res.data.logoUrl) } catch { /* ignore */ }
            safeSetStorage('ws_workspace_logo', res.data.logoUrl)
          }
          const serverBilling = res.data.billingPreferences
          const isStaleBilling =
            billingSavedRef.current ||
            getBillingPreferencesRevision(scopedBillingPrefsKey) !== billingRevisionBefore
          if (!isStaleBilling && serverBilling && typeof serverBilling === 'object' && !Array.isArray(serverBilling)) {
            const hasServerKeys = Object.keys(serverBilling).length > 0
            const localFallback = !hasServerKeys ? readLocalBillingPrefs(scopedBillingPrefsKey, isLegacyOwnWorkspace) : null
            const baseBillingPrefs = {
              ...DEFAULT_BILLING_PREFERENCES,
              ...localFallback,
              ...serverBilling,
            }
            // Cache server-authoritative or migrated prefs without hiding unowned legacy prefs under defaults.
            if (hasServerKeys || (localFallback && !importedDraftRef.current)) {
              safeSetStorage(scopedBillingPrefsKey, JSON.stringify(baseBillingPrefs))
            }
            if (hasServerKeys) {
              setUnownedLegacyPrefs(null)
            }
            // Persist migrated legacy local prefs conditionally only if server prefs are still empty
            // and the value is not an unsaved imported draft.
            let effectiveBase = baseBillingPrefs
            if (!hasServerKeys && localFallback && !importedDraftRef.current) {
              try {
                const migRes = await api.put('/auth/workspace', { billingPreferences: baseBillingPrefs, migrateIfEmpty: true })
                if (migRes.data?.migrated === false && migRes.data?.billingPreferences && typeof migRes.data.billingPreferences === 'object') {
                  effectiveBase = { ...DEFAULT_BILLING_PREFERENCES, ...migRes.data.billingPreferences }
                  safeSetStorage(scopedBillingPrefsKey, JSON.stringify(effectiveBase))
                }
              } catch {
                // Keep local fallback in state; user can save again explicitly.
              }
              if (!active || billingSavedRef.current) return
            }
            setBillingForm(prev => {
              const merged = { ...effectiveBase }
              for (const field of dirtyBillingFieldsRef.current) {
                merged[field] = prev[field]
              }
              return merged
            })
          }
          setBillingPrefsLoadError('')
          setBillingPrefsLoaded(true)
          const nextWorkspace = {
            shopName: res.data.shopName || '',
            phone: res.data.phone || '',
            gstin: res.data.gstin || '',
            address: res.data.address || ''
          }
          dispatch(updateUser({
            firstName: fName,
            lastName: lName,
            email: res.data.email,
            ...(nextWorkspace.shopName ? { shopName: nextWorkspace.shopName } : {}),
            ...(nextWorkspace.phone ? { phone: nextWorkspace.phone } : {}),
            ...(nextWorkspace.gstin ? { gstin: nextWorkspace.gstin } : {}),
            ...(nextWorkspace.address ? { address: nextWorkspace.address } : {}),
          }))
          setWorkspaceForm(prev => {
            const merged = {
              ...prev,
              shopName: nextWorkspace.shopName || prev.shopName || '',
              phone: nextWorkspace.phone || prev.phone || '',
              gstin: nextWorkspace.gstin || prev.gstin || '',
              address: nextWorkspace.address || prev.address || ''
            }
            localStorage.setItem('ws_workspace_settings', JSON.stringify(merged))
            return merged
          })
        }
      })
      .catch(() => {
        if (active) {
          setBillingPrefsLoaded(false)
          setBillingPrefsLoadError('Could not load billing preferences from server. Refresh to retry before saving.')
        }
      })
    return () => { active = false }
  }, [dispatch, scopedBillingPrefsKey, isLegacyOwnWorkspace])

  const handleProfileAvatarChange = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      const allowedImageTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']
      if (!allowedImageTypes.includes(file.type)) {
        dispatch(addToast({ message: 'Invalid file type. Please upload a PNG, JPEG, GIF, or WEBP image.', type: 'error' }))
        return
      }
      const prevAvatar = profileAvatarUrl
      const prevStoredAvatar = localStorage.getItem('ws_user_avatar')
      const reader = new FileReader()
      reader.onloadend = () => {
        if (reader.result) {
          setProfileAvatarUrl(reader.result)
          localStorage.setItem('ws_user_avatar', reader.result)
          dispatch(addToast({ message: 'Profile picture updated successfully!', type: 'success' }))
          api.put('/auth/profile', { firstName, lastName, email, avatarUrl: reader.result })
            .catch((err) => {
              setProfileAvatarUrl(prevAvatar)
              if (prevStoredAvatar !== null) localStorage.setItem('ws_user_avatar', prevStoredAvatar)
              else localStorage.removeItem('ws_user_avatar')
              dispatch(addToast({ message: err.response?.data?.error || 'Failed to save profile picture. Reverted.', type: 'error' }))
            })
        }
      }
      reader.readAsDataURL(file)
    }
  }

  const handleWorkspaceLogoChange = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      const allowedImageTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']
      if (!allowedImageTypes.includes(file.type)) {
        dispatch(addToast({ message: 'Invalid file type. Please upload a PNG, JPEG, GIF, or WEBP image.', type: 'error' }))
        return
      }
      const prevLogo = workspaceLogoUrl
      const prevSessionLogo = sessionStorage.getItem('ws_active_workspace_logo')
      const prevLocalLogo = localStorage.getItem('ws_workspace_logo')
      const reader = new FileReader()
      reader.onloadend = () => {
        if (reader.result) {
          setWorkspaceLogoUrl(reader.result)
          sessionStorage.setItem('ws_active_workspace_logo', reader.result)
          localStorage.setItem('ws_workspace_logo', reader.result)
          window.dispatchEvent(new CustomEvent('workspace_updated', { detail: { logoUrl: reader.result } }))
          dispatch(addToast({ message: 'Workspace logo updated successfully!', type: 'success' }))
          api.put('/auth/workspace', {
            shopName: workspaceForm.shopName,
            phone: workspaceForm.phone,
            address: workspaceForm.address,
            logoUrl: reader.result,
          })
            .catch((err) => {
              setWorkspaceLogoUrl(prevLogo)
              if (prevSessionLogo !== null) sessionStorage.setItem('ws_active_workspace_logo', prevSessionLogo)
              else sessionStorage.removeItem('ws_active_workspace_logo')
              if (prevLocalLogo !== null) localStorage.setItem('ws_workspace_logo', prevLocalLogo)
              else localStorage.removeItem('ws_workspace_logo')
              window.dispatchEvent(new CustomEvent('workspace_updated', { detail: { logoUrl: prevLogo } }))
              dispatch(addToast({ message: err.response?.data?.error || 'Failed to save workspace logo. Reverted.', type: 'error' }))
            })
        }
      }
      reader.readAsDataURL(file)
    }
  }

  const [wsSaveStatus, setWsSaveStatus] = useState('idle') // 'idle' | 'saving' | 'saved' | 'error'
  const latestUserPhoneRef = useRef(user?.phone || '')
  useEffect(() => {
    latestUserPhoneRef.current = user?.phone || ''
  }, [user?.phone])

  const handleWorkspaceNameChange = (val) => {
    setWorkspaceForm(prev => ({ ...prev, shopName: val }))
  }

  const handleWorkspaceNameSave = () => {
    const trimmed = workspaceForm.shopName?.trim() || 'My Workspace'
    const trimmedAddress = workspaceForm.address?.trim() || ''
    if (!trimmedAddress) {
      dispatch(addToast({ message: 'Business address is required.', type: 'error' }))
      return
    }
    const updated = { ...workspaceForm, shopName: trimmed, address: trimmedAddress }
    const savePayload = { shopName: trimmed, address: trimmedAddress, phone: updated.phone }
    const prevForm = workspaceForm
    const prevShopName = shopName
    const prevAddress = user?.address || ''
    const prevPhone = user?.phone || ''
    const prevSessionName = sessionStorage.getItem('ws_active_workspace_name')
    const prevLocalName = localStorage.getItem('ws_workspace_name')
    const prevLocalSettings = localStorage.getItem('ws_workspace_settings')

    setWorkspaceForm(updated)
    setWsSaveStatus('saving')
    sessionStorage.setItem('ws_active_workspace_name', trimmed)
    localStorage.setItem('ws_workspace_name', trimmed)
    localStorage.setItem('ws_workspace_settings', JSON.stringify(updated))
    dispatch(updateUser({ shopName: trimmed, address: trimmedAddress, phone: updated.phone }))
    window.dispatchEvent(new CustomEvent('workspace_updated', { detail: savePayload }))

    api.put('/auth/workspace', savePayload)
      .then(() => {
        setWsSaveStatus('saved')
        dispatch(addToast({ message: 'Workspace settings updated successfully!', type: 'success' }))
      })
      .catch((err) => {
        setWorkspaceForm(prevForm)
        setWsSaveStatus('error')
        if (prevSessionName !== null) sessionStorage.setItem('ws_active_workspace_name', prevSessionName)
        else sessionStorage.removeItem('ws_active_workspace_name')
        if (prevLocalName !== null) localStorage.setItem('ws_workspace_name', prevLocalName)
        else localStorage.removeItem('ws_workspace_name')
        if (prevLocalSettings !== null) localStorage.setItem('ws_workspace_settings', prevLocalSettings)
        else localStorage.removeItem('ws_workspace_settings')
        const rollbackPhone = latestUserPhoneRef.current === updated.phone ? prevPhone : latestUserPhoneRef.current
        dispatch(updateUser({ shopName: prevShopName, address: prevAddress, phone: rollbackPhone }))
        window.dispatchEvent(new CustomEvent('workspace_updated', { detail: { shopName: prevShopName, address: prevAddress, phone: rollbackPhone } }))
        dispatch(addToast({ message: err.response?.data?.error || 'Failed to update workspace settings. Reverted.', type: 'error' }))
      })
  }

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  const handleDeleteWorkspace = () => {
    setConfirmDeleteOpen(true)
  }

  const handleConfirmDeleteWorkspace = async () => {
    setConfirmDeleteOpen(false)
    try {
      await authApi.deleteWorkspace()
      dispatch(logout())
      sessionStorage.clear()
      localStorage.clear()
      sessionStorage.setItem('flash_toast', JSON.stringify({
        message: 'Workspace deleted successfully',
        type: 'success',
        duration: 4500
      }))
      window.location.href = '/'
    } catch (err) {
      console.error('[Delete Workspace Error]', err)
      dispatch(addToast({ message: err?.response?.data?.error || 'Failed to delete workspace.', type: 'error' }))
    }
  }

  const handleSaveProfile = async (e) => {
    e.preventDefault()
    if (newPassword || currentPassword) {
      if (!currentPassword) {
        dispatch(addToast({ message: 'Please enter current password', type: 'error' }))
        return
      }
      if (newPassword.length < 6) {
        dispatch(addToast({ message: 'New password must be at least 6 characters', type: 'error' }))
        return
      }
      if (newPassword !== confirmPassword) {
        dispatch(addToast({ message: 'Passwords do not match', type: 'error' }))
        return
      }

      try {
        await api.post('/auth/update-password', { currentPassword, newPassword })
        dispatch(addToast({ message: 'Password updated successfully!', type: 'success' }))
      } catch (err) {
        dispatch(addToast({ message: err.response?.data?.message || 'Failed to update password', type: 'error' }))
        return
      }

      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    }

    const prevStoredProfile = localStorage.getItem('ws_profile_settings')
    const prevUserFields = {
      firstName: user?.firstName || user?.first_name || '',
      lastName: user?.lastName || user?.last_name || '',
      email: user?.email || ''
    }
    const updated = { firstName, lastName, email }
    localStorage.setItem('ws_profile_settings', JSON.stringify(updated))
    dispatch(updateUser({ firstName, lastName, email }))
    dispatch(addToast({ message: 'Profile details saved successfully!', type: 'success' }))

    try {
      await api.put('/auth/profile', updated)
    } catch (err) {
      if (prevStoredProfile !== null) localStorage.setItem('ws_profile_settings', prevStoredProfile)
      else localStorage.removeItem('ws_profile_settings')
      setFirstName(prevUserFields.firstName)
      setLastName(prevUserFields.lastName)
      setEmail(prevUserFields.email)
      dispatch(updateUser(prevUserFields))
      dispatch(addToast({ message: err.response?.data?.error || 'Failed to save profile details. Reverted.', type: 'error' }))
    }
  }

  return (
    <div className="ws-settings-page" style={{
      display: 'flex',
      flexDirection: 'column',
      width: '100vw',
      height: '100vh',
      overflow: 'hidden',
      background: '#ffffff',
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    }}>

      {/* Settings Top Header Bar (Matching Image 3) */}
      <div className="ws-settings-topbar" style={{
        height: 44,
        borderBottom: '1px solid #e2e8f0',
        background: '#ffffff',
        display: 'flex',
        alignItems: 'center',
        flexShrink: 0
      }}>
        {/* Left header zone (aligned with left Settings sidebar) */}
        <div className="ws-settings-topbar-left" style={{
          width: 235,
          height: '100%',
          borderRight: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '0 12px',
          boxSizing: 'border-box',
          flexShrink: 0
        }}>
          <button
            onClick={() => navigate('/dashboard')}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              color: '#0f172a',
              padding: 0,
              fontFamily: 'inherit'
            }}
          >
            <ChevronLeft size={16} style={{ color: '#64748b' }} />
            <span style={{ fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>Settings</span>
          </button>
        </div>

        {/* Right header zone (aligned with content area - NO profile icon matching Image 3!) */}
        <div className="ws-settings-topbar-right" style={{
          flex: 1,
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          boxSizing: 'border-box'
        }}>
          <span style={{ fontSize: '0.95rem', fontWeight: 600, color: '#0f172a' }}>
            {(() => {
              if (!isOwnerAdmin || activeSection === 'profile') return 'Profile'
              const titles = {
                general: 'General',
                uom: 'Unit of Measure (UOM)',
                members: 'Members & Teams',
                billing: 'Billing'
              }
              return titles[activeSection] || 'Settings'
            })()}
          </span>

          <button
            onClick={() => dispatch(addToast({ message: 'Help center opened', type: 'info' }))}
            style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, color: '#64748b', fontSize: '0.78rem', fontFamily: 'inherit' }}
          >
            <HelpCircle size={15} />
            <span>Help</span>
          </button>
        </div>
      </div>

      {/* Settings Inner Body */}
      <div className="ws-settings-body" style={{ flex: 1, display: 'flex', overflow: 'hidden', background: '#ffffff' }}>

        {/* Unified Left Settings Sidebar containing ALL Personal & Workspace Sections */}
        <div className="ws-settings-nav" style={{
          width: 235,
          borderRight: '1px solid #e2e8f0',
          background: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          padding: '10px 8px',
          overflowY: 'auto',
          flexShrink: 0,
          fontFamily: 'inherit'
        }}>
          {/* Search Box */}
          <div className="ws-settings-nav-search" style={{ padding: '2px 0 8px' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              height: 27,
              padding: '0 8px',
              borderRadius: 7,
              border: '1px solid #e2e8f0',
              background: '#ffffff'
            }}>
              <Search size={13} style={{ color: '#64748b', flexShrink: 0 }} />
              <input
                type="text"
                placeholder="Search settings..."
                value={settingsSearch}
                onChange={e => setSettingsSearch(e.target.value)}
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  width: '100%',
                  fontSize: '0.77rem',
                  color: '#0f172a',
                  fontFamily: 'inherit'
                }}
              />
              {settingsSearch && (
                <button
                  type="button"
                  onClick={() => setSettingsSearch('')}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0, display: 'flex' }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Section: Personal */}
          {filteredPersonal.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div className="ws-settings-nav-title" style={{
                fontSize: '0.68rem',
                fontWeight: 600,
                color: '#94a3b8',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '8px 8px 4px'
              }}>
                Personal
              </div>

              {filteredPersonal.map(item => {
                const IconComponent = item.icon
                const isActive = activeSection === item.key
                return (
                  <button
                    key={item.key}
                    onClick={() => selectSection(item.key)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '5px 8px',
                      borderRadius: 6,
                      border: 'none',
                      background: isActive ? '#f1f5f9' : 'transparent',
                      color: isActive ? '#0f172a' : '#344054',
                      fontWeight: isActive ? 600 : 500,
                      fontSize: '0.78rem',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      marginBottom: 1
                    }}
                  >
                    <IconComponent size={14} style={{ color: isActive ? '#0f172a' : '#64748b' }} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          )}

          {/* Section: WORKSPACE */}
          {filteredWorkspace.length > 0 && (
            <div>
              <div className="ws-settings-nav-title" style={{
                fontSize: '0.68rem',
                fontWeight: 600,
                color: '#94a3b8',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '8px 8px 4px'
              }}>
                WORKSPACE
              </div>

              {filteredWorkspace.map(item => {
                const IconComponent = item.icon
                const isActive = activeSection === item.key
                return (
                  <button
                    key={item.key}
                    onClick={() => selectSection(item.key)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '5px 8px',
                      borderRadius: 6,
                      border: 'none',
                      background: isActive ? '#f1f5f9' : 'transparent',
                      color: isActive ? '#0f172a' : '#344054',
                      fontWeight: isActive ? 600 : 500,
                      fontSize: '0.78rem',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      marginBottom: 1
                    }}
                  >
                    <IconComponent size={14} style={{ color: isActive ? '#0f172a' : '#64748b' }} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          )}

          {filteredPersonal.length === 0 && filteredWorkspace.length === 0 && (
            <div style={{ padding: '16px 8px', textAlign: 'center', fontSize: '0.78rem', color: '#94a3b8' }}>
              No settings found
            </div>
          )}
        </div>

        {/* Main Content Area */}
        <div className="ws-settings-content" style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: (activeSection === 'uom' || activeSection === 'members') ? 'stretch' : 'center',
          justifyContent: 'flex-start',
          padding: (activeSection === 'uom' || activeSection === 'members') ? '20px 16px' : '36px 24px 20px',
          overflowY: 'auto',
          background: '#ffffff'
        }}>


          {/* PROFILE SECTION */}
          {(activeSection === 'profile' || !VALID_SECTIONS.includes(activeSection)) && (
            <div style={{ width: '100%', maxWidth: 640 }}>

              {/* Header Title & Subtitle */}
              <div style={{ marginBottom: 12 }}>
                <h1 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#0f172a', margin: '0 0 4px', letterSpacing: '-0.02em' }}>
                  Profile
                </h1>
                <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                  Manage your personal details.{' '}
                  <a href="#" style={{ color: '#64748b', textDecoration: 'none', fontWeight: 500 }} onClick={e => e.preventDefault()}>
                    Learn more ↗
                  </a>
                </p>
              </div>

              {/* Info Alert Box */}
              <div style={{
                background: '#f8fafc',
                border: '1px solid #f1f5f9',
                borderRadius: 10,
                padding: '9px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginBottom: 16,
                color: '#475569',
                fontSize: '0.79rem'
              }}>
                <Info size={15} style={{ color: '#64748b', flexShrink: 0 }} />
                <span>Changes to your profile will apply to all of your workspaces.</span>
              </div>

              {/* Profile Picture Section */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
                {getSanitizedImageUrl(profileAvatarUrl) ? (
                  <img src={getSanitizedImageUrl(profileAvatarUrl)} alt="Profile" width={52} height={52} decoding="async" style={{ width: 52, height: 52, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                ) : (
                  <div style={{
                    width: 52,
                    height: 52,
                    borderRadius: '50%',
                    background: '#10b981',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.4rem',
                    fontWeight: 700,
                    flexShrink: 0
                  }}>
                    {(firstName || 'A')[0].toUpperCase()}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a' }}>Profile Picture</span>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>We only support PNGs, JPEGs and GIFs under 10MB</span>
                  <div style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      onClick={() => profileInputRef.current?.click()}
                      style={{
                        background: '#2563eb',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: 7,
                        padding: '4px 12px',
                        fontSize: '0.76rem',
                        fontWeight: 500,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        fontFamily: 'inherit'
                      }}
                    >
                      <Camera size={13} />
                      Upload Image
                    </button>
                    <input ref={profileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleProfileAvatarChange} />
                  </div>
                </div>
              </div>

              {/* Form Fields: First Name & Last Name */}
              <form onSubmit={handleSaveProfile}>
                <div className="ws-settings-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 12 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>First Name</label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={e => setFirstName(e.target.value)}
                      style={{
                        width: '100%',
                        height: 36,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Last Name</label>
                    <input
                      type="text"
                      value={lastName}
                      onChange={e => setLastName(e.target.value)}
                      style={{
                        width: '100%',
                        height: 36,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                </div>

                {/* Primary email address */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Primary email address</label>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    height: 36,
                    border: '1px solid #e2e8f0',
                    borderRadius: 7,
                    padding: '0 6px 0 12px',
                    background: '#ffffff',
                    boxSizing: 'border-box'
                  }}>
                    <input
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      style={{
                        flex: 1,
                        border: 'none',
                        outline: 'none',
                        background: 'transparent',
                        fontSize: '0.84rem',
                        color: '#0f172a'
                      }}
                    />
                    <EditIconButton
                      onClick={() => dispatch(addToast({ message: 'Email edit requested', type: 'info' }))}
                      title="Edit Email"
                    />
                  </div>
                </div>

                {/* Password Reset Section (Replacing Time Preferences) */}
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #f1f5f9' }}>
                  <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: '#0f172a', margin: '0 0 2px' }}>
                    Password Reset
                  </h2>
                  <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '0 0 12px' }}>
                    Update your account password
                  </p>

                  <div className="ws-settings-grid-3" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Current Password</label>
                      <input
                        type="password"
                        value={currentPassword}
                        onChange={e => setCurrentPassword(e.target.value)}
                        style={{
                          width: '100%',
                          height: 36,
                          padding: '0 12px',
                          border: '1px solid #e2e8f0',
                          borderRadius: 7,
                          fontSize: '0.84rem',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>New Password</label>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                        style={{
                          width: '100%',
                          height: 36,
                          padding: '0 12px',
                          border: '1px solid #e2e8f0',
                          borderRadius: 7,
                          fontSize: '0.84rem',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Confirm Password</label>
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={e => setConfirmPassword(e.target.value)}
                        style={{
                          width: '100%',
                          height: 36,
                          padding: '0 12px',
                          border: '1px solid #e2e8f0',
                          borderRadius: 7,
                          fontSize: '0.84rem',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Save button */}
                <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    style={{
                      background: '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 7,
                      padding: '7px 18px',
                      fontSize: '0.8rem',
                      fontWeight: 500,
                      cursor: 'pointer',
                      fontFamily: 'inherit'
                    }}
                  >
                    Save Profile
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* GENERAL WORKSPACE SECTION */}
          {isOwnerAdmin && activeSection === 'general' && (
            <div style={{ width: '100%', maxWidth: 720 }}>

              {/* Header Title & Subtitle */}
              <div style={{ marginBottom: 24, paddingBottom: 16, borderBottom: '1px solid #f1f5f9' }}>
                <h1 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#0f172a', margin: '0 0 4px', letterSpacing: '-0.02em' }}>
                  General
                </h1>
                <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                  Change the settings for your current workspace.{' '}
                  <a href="#" style={{ color: '#64748b', textDecoration: 'none', fontWeight: 500 }} onClick={e => e.preventDefault()}>
                    Learn more ↗
                  </a>
                </p>
              </div>

              {/* Workspace Logo Section */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
                {getSanitizedImageUrl(workspaceLogoUrl) ? (
                  <img src={getSanitizedImageUrl(workspaceLogoUrl)} alt="Workspace Logo" width={52} height={52} loading="lazy" decoding="async" style={{ width: 52, height: 52, borderRadius: 12, objectFit: 'cover', flexShrink: 0 }} />
                ) : (
                  <div style={{
                    width: 52,
                    height: 52,
                    borderRadius: 12,
                    background: '#2563eb',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.4rem',
                    fontWeight: 700,
                    flexShrink: 0
                  }}>
                    {(workspaceForm.shopName || 'W')[0].toUpperCase()}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a' }}>Workspace logo</span>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>We only support PNGs, JPEGs and GIFs under 10MB</span>
                  <div style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      style={{
                        background: '#2563eb',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: 7,
                        padding: '5px 14px',
                        fontSize: '0.76rem',
                        fontWeight: 500,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        fontFamily: 'inherit'
                      }}
                    >
                      <Camera size={13} />
                      Upload logo
                    </button>
                    <input ref={logoInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleWorkspaceLogoChange} />
                  </div>
                </div>
              </div>

              {/* Fields: Name & Slug */}
              <form onSubmit={e => { e.preventDefault(); handleWorkspaceNameSave(); }}>
                <div className="ws-settings-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 14 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Name</label>
                    <input
                      type="text"
                      required
                      value={workspaceForm.shopName}
                      onChange={e => handleWorkspaceNameChange(e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>Slug</label>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      height: 38,
                      border: '1px solid #e2e8f0',
                      borderRadius: 7,
                      padding: '0 10px',
                      background: '#f8fafc',
                      boxSizing: 'border-box'
                    }}>
                      <span style={{ flex: 1, fontSize: '0.84rem', color: '#0f172a', fontWeight: 500 }}>
                        {(workspaceForm.shopName || 'workspace').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const slug = (workspaceForm.shopName || 'workspace').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
                          navigator.clipboard.writeText(slug).catch(() => { })
                          dispatch(addToast({ message: 'Slug copied to clipboard!', type: 'success' }))
                        }}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 2 }}
                        title="Copy slug"
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                  </div>
                </div>

                <div style={{ marginBottom: 18 }}>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                    Business address <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <textarea
                    rows={3}
                    required
                    placeholder="Shop / Office address for invoices"
                    value={workspaceForm.address}
                    onChange={e => setWorkspaceForm(prev => ({ ...prev, address: e.target.value }))}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: '1px solid #e2e8f0',
                      borderRadius: 7,
                      fontSize: '0.84rem',
                      color: '#0f172a',
                      outline: 'none',
                      background: '#ffffff',
                      boxSizing: 'border-box',
                      resize: 'vertical',
                      fontFamily: 'inherit'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28 }}>
                  <button
                    type="submit"
                    disabled={wsSaveStatus === 'saving'}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 7,
                      padding: '7px 18px',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      cursor: wsSaveStatus === 'saving' ? 'not-allowed' : 'pointer',
                      opacity: wsSaveStatus === 'saving' ? 0.75 : 1,
                      fontFamily: 'inherit',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {wsSaveStatus === 'saving' ? (
                      <>
                        <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <span>Save changes</span>
                    )}
                  </button>
                </div>

                {/* Danger Zone Section */}
                <div>
                  <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: '#0f172a', margin: '0 0 10px' }}>
                    Danger zone
                  </h2>

                  <div className="ws-settings-danger" style={{
                    border: '1px solid #fee2e2',
                    borderRadius: 10,
                    padding: '14px 18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: '#ffffff'
                  }}>
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a', marginBottom: 2 }}>
                        Delete workspace
                      </div>
                      <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                        Once deleted, your workspace cannot be recovered
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleDeleteWorkspace}
                      style={{
                        background: '#ef4444',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: 7,
                        padding: '7px 16px',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        cursor: 'pointer',
                        fontFamily: 'inherit'
                      }}
                    >
                      <Trash2 size={14} />
                      Delete workspace
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {/* UOM SECTION */}
          {isOwnerAdmin && activeSection === 'uom' && (
            <UomManager />
          )}

          {/* MEMBERS & TEAMS SECTION */}
          {isOwnerAdmin && activeSection === 'members' && (
            <MembersManager />
          )}

          {/* BILLING SECTION */}
          {isOwnerAdmin && activeSection === 'billing' && (
            <div style={{ width: '100%', maxWidth: 720 }}>
              <div style={{ marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid #f1f5f9' }}>
                <h1 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#0f172a', margin: '0 0 4px', letterSpacing: '-0.02em' }}>
                  Billing
                </h1>
                <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                  Manage currency, tax defaults, and invoice preferences for your workspace.
                </p>
              </div>

              <form onSubmit={handleSaveBillingPreferences}>
                {unownedLegacyPrefs && (
                  <div style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 7, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <span>Saved browser billing preferences were found without an owner marker. Import them into this workspace?</span>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={handleImportLegacyPrefs}
                        style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #93c5fd', background: '#ffffff', color: '#1d4ed8', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                      >
                        Import
                      </button>
                      <button
                        type="button"
                        onClick={handleDismissLegacyPrefs}
                        style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: 'transparent', color: '#475569', fontSize: '0.78rem', fontWeight: 500, cursor: 'pointer' }}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
                {billingPrefsLoadError && (
                  <div style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 7, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.8rem' }}>
                    {billingPrefsLoadError}
                  </div>
                )}
                <div className="ws-settings-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                      Currency Symbol
                    </label>
                    <input
                      type="text"
                      value={billingForm.currencySymbol}
                      onChange={e => updateBillingField('currencySymbol', e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                      Default GST Rate (%)
                    </label>
                    <input
                      type="text"
                      value={billingForm.defaultGstRate}
                      onChange={e => updateBillingField('defaultGstRate', e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                      Invoice Number Prefix
                    </label>
                    <input
                      type="text"
                      value={billingForm.invoicePrefix}
                      maxLength={44}
                      placeholder="e.g. TAX-"
                      onChange={e => updateBillingField('invoicePrefix', e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                      Default Payment Terms
                    </label>
                    <input
                      type="text"
                      value={billingForm.paymentTerms}
                      onChange={e => updateBillingField('paymentTerms', e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        padding: '0 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: 7,
                        fontSize: '0.84rem',
                        color: '#0f172a',
                        outline: 'none',
                        background: '#ffffff',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                </div>

                <div style={{ marginBottom: 20 }}>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 500, color: '#64748b', marginBottom: 4 }}>
                    Invoice Terms & Conditions Footer Note
                  </label>
                  <textarea
                    rows={3}
                    value={billingForm.footerNote}
                    onChange={e => updateBillingField('footerNote', e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      border: '1px solid #e2e8f0',
                      borderRadius: 7,
                      fontSize: '0.84rem',
                      color: '#0f172a',
                      outline: 'none',
                      background: '#ffffff',
                      boxSizing: 'border-box',
                      resize: 'vertical',
                      fontFamily: 'inherit',
                      lineHeight: 1.5
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    disabled={!billingPrefsLoaded || savingBillingPrefs}
                    style={{
                      background: '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 7,
                      padding: '7px 18px',
                      fontSize: '0.8rem',
                      fontWeight: 500,
                      cursor: (!billingPrefsLoaded || savingBillingPrefs) ? 'not-allowed' : 'pointer',
                      opacity: (!billingPrefsLoaded || savingBillingPrefs) ? 0.65 : 1,
                      fontFamily: 'inherit'
                    }}
                  >
                    Save Preferences
                  </button>
                </div>
              </form>
            </div>
          )}

        </div>

      </div>

      {/* Delete Workspace Confirmation Modal */}
      <ConfirmModal
        isOpen={confirmDeleteOpen}
        title="Delete Workspace"
        message={`Are you sure you want to delete "${workspaceForm.shopName || 'this workspace'}"? All workspace settings and local data will be permanently removed.`}
        confirmLabel="Delete Workspace"
        cancelLabel="Keep Workspace"
        confirmBg="#ef4444"
        confirmHoverBg="#dc2626"
        onConfirm={handleConfirmDeleteWorkspace}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  )
}
