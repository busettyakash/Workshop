import { useEffect, useState } from 'react'
import { useAppSelector } from '../../redux/hooks'
import { selectUser } from '../../redux/slices/authSlice'
import { getWorkspacesShared } from '../../utils/workspaceSync'
import WorkshopLogo from '../WorkshopLogo'

export const WELCOME_BANNER_KEY = 'ws_show_welcome_banner'
const WELCOME_SEEN_PREFIX = 'ws_welcome_seen:'

function getWelcomeSeenKey(user) {
  const identity = String(user?.email || user?.id || 'default').toLowerCase().trim()
  return `${WELCOME_SEEN_PREFIX}${identity}`
}

function hasSeenWelcome(user) {
  try {
    return localStorage.getItem(getWelcomeSeenKey(user)) === '1'
  } catch {
    return false
  }
}

function getSanitizedLogoUrl(url) {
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

function readStoredWorkspaceLogo(userLogo) {
  try {
    const activeLogo = sessionStorage.getItem('ws_active_workspace_logo')
    if (activeLogo) return activeLogo

    const activeId = sessionStorage.getItem('ws_active_workspace_id')
    const cachedRaw = sessionStorage.getItem('ws_cached_workspaces')
    if (cachedRaw) {
      const list = JSON.parse(cachedRaw)
      if (Array.isArray(list) && list.length > 0) {
        const matched = list.find((w) => String(w.id) === String(activeId)) || list[0]
        if (matched?.logoUrl) return matched.logoUrl
      }
    }
  } catch {
    // Ignore storage parse errors
  }
  return userLogo || ''
}

export default function WelcomeModal() {
  const user = useAppSelector(selectUser)
  const [open, setOpen] = useState(() => {
    try {
      return sessionStorage.getItem(WELCOME_BANNER_KEY) === '1' && !hasSeenWelcome(user)
    } catch {
      return false
    }
  })
  const [logoUrl, setLogoUrl] = useState(() => readStoredWorkspaceLogo(user?.logoUrl))

  useEffect(() => {
    const fromStorage = readStoredWorkspaceLogo(user?.logoUrl)
    if (fromStorage) {
      setLogoUrl(fromStorage)
      return
    }
    if (!open) return

    let active = true
    getWorkspacesShared()
      .then((list) => {
        if (!active || !Array.isArray(list) || list.length === 0) return
        const activeId = sessionStorage.getItem('ws_active_workspace_id')
        const matched = list.find((w) => String(w.id) === String(activeId)) || list[0]
        if (matched?.logoUrl) {
          sessionStorage.setItem('ws_active_workspace_logo', matched.logoUrl)
          setLogoUrl(matched.logoUrl)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [open, user?.logoUrl])

  useEffect(() => {
    const onWorkspaceUpdated = (e) => {
      if (e?.detail && Object.hasOwn(e.detail, 'logoUrl')) {
        setLogoUrl(e.detail.logoUrl || '')
      } else {
        setLogoUrl(readStoredWorkspaceLogo(user?.logoUrl))
      }
    }
    window.addEventListener('workspace_updated', onWorkspaceUpdated)
    return () => window.removeEventListener('workspace_updated', onWorkspaceUpdated)
  }, [user?.logoUrl])

  const handleClose = () => {
    try {
      sessionStorage.removeItem(WELCOME_BANNER_KEY)
      localStorage.setItem(getWelcomeSeenKey(user), '1')
    } catch {
      // Ignore storage failures
    }
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) return null

  const safeLogoUrl = getSanitizedLogoUrl(logoUrl)

  return (
    <dialog
      open
      aria-labelledby="ws-welcome-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        margin: 0,
        width: '100%',
        height: '100%',
        maxWidth: '100%',
        maxHeight: '100%',
        border: 'none',
        zIndex: 1200,
        background: 'rgba(15, 23, 42, 0.16)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        boxSizing: 'border-box',
      }}
    >
      <button
        type="button"
        aria-label="Close welcome dialog"
        onClick={handleClose}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          background: 'transparent',
          border: 'none',
          padding: 0,
          margin: 0,
          cursor: 'default',
        }}
      />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: '560px',
          background: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.15)',
          padding: '28px 40px 26px',
          textAlign: 'center',
          fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        {safeLogoUrl ? (
          <div
            style={{
              width: '52px',
              height: '52px',
              borderRadius: '12px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              marginBottom: '14px',
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
            }}
          >
            <img
              src={safeLogoUrl}
              alt={user?.shopName || 'Company logo'}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </div>
        ) : (
          <div
            style={{
              width: '52px',
              height: '52px',
              borderRadius: '12px',
              background: '#eff6ff',
              border: '1px solid #dbeafe',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '14px',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.12)',
            }}
          >
            <WorkshopLogo size={26} color="#2563eb" />
          </div>
        )}

        <h2
          id="ws-welcome-modal-title"
          style={{
            margin: '0 0 8px',
            fontSize: '1.4rem',
            fontWeight: 700,
            color: '#0f172a',
            letterSpacing: '-0.02em',
          }}
        >
          Welcome to Workshop
        </h2>

        <p
          style={{
            margin: '0 auto 20px',
            maxWidth: '470px',
            fontSize: '0.88rem',
            lineHeight: 1.5,
            color: '#475467',
          }}
        >
          Your workspace is ready. Explore all the features Workshop has to offer — manage products, quotations, billing, and real-time analytics in one place.
        </p>

        <button
          type="button"
          onClick={handleClose}
          style={{
            width: '100%',
            maxWidth: '240px',
            height: '40px',
            border: 'none',
            borderRadius: '10px',
            background: '#2563eb',
            color: '#ffffff',
            fontSize: '0.88rem',
            fontWeight: 600,
            cursor: 'pointer',
            fontFamily: 'inherit',
            transition: 'background-color 0.15s',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = '#1d4ed8' }}
          onMouseLeave={(e) => { e.currentTarget.style.background = '#2563eb' }}
        >
          Explore
        </button>
      </div>
    </dialog>
  )
}
