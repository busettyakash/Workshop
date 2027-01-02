import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { MessageSquare } from 'lucide-react'
import { ExpandSidebarIcon } from '../icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { toggleSidebar, selectActiveNav, selectSidebarOpen, setSidebarTriggerHovered, toggleChat, selectChatOpen } from '../../redux/slices/uiSlice'
import { useAuth } from '../../hooks/useAuth'
import './Topbar.css'

let topbarLeaveTimer = null

export default function Topbar({ breadcrumbs = null }) {
  const dispatch    = useAppDispatch()
  const navigate    = useNavigate()
  const activeNav   = useAppSelector(selectActiveNav)
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const chatOpen    = useAppSelector(selectChatOpen)
  const { initials, fullName, avatarUrl } = useAuth()
  const [avatarFailed, setAvatarFailed] = useState(false)

  useEffect(() => {
    setAvatarFailed(false)
  }, [avatarUrl])

  const handleMouseEnterZone = () => {
    if (topbarLeaveTimer) clearTimeout(topbarLeaveTimer)
    if (!sidebarOpen) {
      dispatch(setSidebarTriggerHovered(true))
    }
  }

  const handleMouseLeaveZone = () => {
    if (topbarLeaveTimer) clearTimeout(topbarLeaveTimer)
    topbarLeaveTimer = setTimeout(() => {
      if (!sidebarOpen) {
        dispatch(setSidebarTriggerHovered(false))
      }
    }, 200)
  }

  return (
    <header className="ws-topbar">
      <div className="ws-topbar-left">
        {!sidebarOpen && (
          <div 
            className="ws-topbar-expand-zone"
            onMouseEnter={handleMouseEnterZone}
            onMouseLeave={handleMouseLeaveZone}
          >
            <div className="ws-sb-collapse-wrapper">
              <button
                className="ws-sb-collapse-btn"
                onClick={() => {
                  if (topbarLeaveTimer) clearTimeout(topbarLeaveTimer)
                  dispatch(toggleSidebar())
                }}
                aria-label="Expand sidebar"
              >
                <ExpandSidebarIcon size={16} />
              </button>
              <div className="ws-sb-tooltip" style={{ left: '0', transform: 'none', right: 'auto' }}>
                <span>Expand sidebar</span>
                <div className="ws-sb-tooltip-shortcut">
                  <kbd className="ws-sb-kbd-badge">CTRL</kbd>
                  <kbd className="ws-sb-kbd-badge">.</kbd>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="ws-topbar-breadcrumb">
          {Array.isArray(breadcrumbs) && breadcrumbs.length > 0 ? (
            <nav aria-label="Breadcrumb" className="ws-tb-crumbs">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1
                const handleClick = () => {
                  if (typeof crumb.onClick === 'function') crumb.onClick()
                  else if (crumb.to) navigate(crumb.to)
                }
                return (
                  <React.Fragment key={`${crumb.label}-${idx}`}>
                    {idx > 0 && <span className="ws-tb-sep" aria-hidden="true">/</span>}
                    {isLast || (!crumb.onClick && !crumb.to) ? (
                      <span className={isLast ? 'ws-tb-current' : 'ws-tb-parent-static'}>
                        {crumb.icon && <span className="ws-tb-icon">{crumb.icon}</span>}
                        <span>{crumb.label}</span>
                      </span>
                    ) : (
                      <button type="button" className="ws-tb-parent" onClick={handleClick}>
                        {crumb.icon && <span className="ws-tb-icon">{crumb.icon}</span>}
                        <span>{crumb.label}</span>
                      </button>
                    )}
                  </React.Fragment>
                )
              })}
            </nav>
          ) : (
            <h1 className="ws-topbar-title">{activeNav}</h1>
          )}
        </div>
      </div>

      <div className="ws-topbar-right">
        {activeNav !== 'Home' && (
          <button
            type="button"
            className={`ws-topbar-chat-btn${chatOpen ? ' active' : ''}`}
            onClick={() => dispatch(toggleChat())}
            title="Toggle AI Assistant"
            aria-label="Toggle AI Chat"
          >
            <MessageSquare size={14} style={{ color: chatOpen ? '#ffffff' : '#2563eb' }} />
            <span className="ws-topbar-chat-label">AI Chat</span>
          </button>
        )}
        <div className="ws-topbar-avatar" title={fullName} style={avatarUrl && !avatarFailed ? { overflow: 'hidden', padding: 0, background: 'transparent' } : undefined}>
          {avatarUrl && !avatarFailed ? (
            <img
              src={avatarUrl}
              alt={fullName || 'Profile'}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit', display: 'block' }}
            />
          ) : (
            initials
          )}
        </div>
      </div>
    </header>
  )
}
