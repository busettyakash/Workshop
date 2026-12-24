import React, { useState, useEffect } from 'react'
import { Link, useNavigate, useLocation } from 'react-router'
import {
  Home, Bell, BarChart3, Settings,
  CheckCircle2, Check,
  Users, UserCheck, GitBranch, Building2,
  Search, ChevronDown, ChevronRight, LogOut, X, Plus,
  Briefcase, User, CheckSquare, FileText, Mail, Phone, Send, Folder, LayoutGrid, Play, Star,
  MessageSquare, UserRound, MoreHorizontal,
  Trash2
} from 'lucide-react'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import {
  CollapseSidebarIcon,
  HomeIcon,
  TasksIcon,
  NotesIcon,
  EmailsIcon,
  CallsIcon,
  ReportsIcon,
  SequencesIcon,
  WorkflowsIcon,
  FolderIcon,
  BillingIcon,
  ProductsIcon,
  PeopleIcon,
  PriceHistoryIcon,
  QuotesIcon,
  OrdersIcon,
  PaidIcon,
  UnpaidIcon,
  ImportStockIcon,
  ProfitMarginIcon,
  SettingsIcon,
  ReportsOverviewIcon,
  SalesReportIcon,
  PurchaseReportIcon,
  PaymentsIcon
} from '../icons/SidebarIcons'
import {
  selectActiveNav, toggleSidebar, selectSidebarOpen, setSidebarOpen, isPhoneScreen,
  selectSidebarTriggerHovered, selectSidebarContentHovered, setSidebarContentHovered, clearSidebarHover, addToast,
  selectAllChatsPanelOpen, setAllChatsPanelOpen, toggleAllChatsPanel
} from '../../redux/slices/uiSlice'
import { logout } from '../../redux/slices/authSlice'
import { useAuth } from '../../hooks/useAuth'
import { ROUTES } from '../../constants'
import api from '../../api/client'
import { authApi } from '../../services/authApi'
import { getWorkspacesShared } from '../../utils/workspaceSync'
import { isOwnerOrAdmin, hasModulePermission } from '../../utils/permissionUtils'
import { preloadRoute, preloadRoutes } from '../../routes/routeLoaders'
import './Sidebar.css'

const cleanChatTitle = (title) => {
  if (!title) return 'Untitled chat'
  return title.replace(/^[^\w\s]+/, '').trim() || title
}

const ICON_MAP = {
  Home: <HomeIcon size={16} />,
  Tasks: <TasksIcon size={16} />,
  Notes: <NotesIcon size={16} />,
  Emails: <EmailsIcon size={16} />,
  Calls: <CallsIcon size={16} />,
  Reports: <ReportsIcon size={16} />,
  ReportsOverview: <ReportsOverviewIcon size={16} />,
  SalesReport: <SalesReportIcon size={16} />,
  PurchaseReport: <PurchaseReportIcon size={16} />,
  Automations: <WorkflowsIcon size={16} />,
  Sequences: <SequencesIcon size={16} />,
  Workflows: <WorkflowsIcon size={16} />,
  Folder: <FolderIcon size={16} />,
  PriceHistory: <PriceHistoryIcon size={16} />,
  Products: <ProductsIcon size={16} />,
  Customers: <PeopleIcon size={16} />,
  People: <PeopleIcon size={16} />,
  Contacts: <PeopleIcon size={16} />,
  Billing: <BillingIcon size={16} />,
  Quotes: <QuotesIcon size={16} />,
  Orders: <OrdersIcon size={16} />,
  Paid: <PaidIcon size={16} />,
  Unpaid: <UnpaidIcon size={16} />,
  Settings: <SettingsIcon size={16} />,
  Pipeline: <Briefcase size={16} strokeWidth={1.35} />,
  ImportStock: <ImportStockIcon size={16} />,
  Payments: <PaymentsIcon size={16} />,
  ProfitMargin: <ProfitMarginIcon size={16} />,
  LogOut: <LogOut size={16} strokeWidth={1.35} />,
}

// All nav items for Favorites lookup
const ALL_NAV_ITEMS = {
  'Home': { icon: 'Home', path: ROUTES.DASHBOARD },
  'Notes': { icon: 'Notes', path: ROUTES.NOTES },
  'Emails': { icon: 'Emails', path: ROUTES.EMAILS },
  'Reports': { icon: 'Reports', path: ROUTES.REPORTS },
  'Sales Report': { icon: 'SalesReport', path: ROUTES.REPORTS_SALES },
  'Purchase Report': { icon: 'PurchaseReport', path: ROUTES.REPORTS_PURCHASE },
  'Workflows': { icon: 'Workflows', path: '/workflows' },
  'Products': { icon: 'Products', path: ROUTES.PRODUCTS },
  'People': { icon: 'People', path: '/people' },
  'Price History': { icon: 'PriceHistory', path: '/price-history' },
  'Product History': { icon: 'PriceHistory', path: '/price-history' },
  'Billing': { icon: 'Billing', path: ROUTES.BILLING },
  'Quotes': { icon: 'Quotes', path: '/quotes' },
  'Orders': { icon: 'Orders', path: '/orders' },
  'Paid': { icon: 'Paid', path: ROUTES.PAID },
  'Unpaid': { icon: 'Unpaid', path: ROUTES.UNPAID },
  'Import Stock': { icon: 'ImportStock', path: ROUTES.IMPORT_STOCK },
  'Payments': { icon: 'Payments', path: ROUTES.PAYMENTS },
  'Profit Margin': { icon: 'ProfitMargin', path: '/profit-margin' },
  'Settings': { icon: 'Settings', path: '/settings' },
}

const NAV_MODULE_MAP = {
  'Home': 'dashboard',
  'Notes': 'notes',
  'Emails': 'emails',
  'Reports': 'reports',
  'Sales Report': 'reports',
  'Purchase Report': 'reports',
  'Workflows': 'workflows',
  'Automations': 'workflows',
  'Products': 'products',
  'People': 'people',
  'Product History': 'price_history',
  'Price History': 'price_history',
  'Quotes': 'quotes',
  'Orders': 'orders',
  'Import Stock': 'import_stock',
  'Payments': 'import_stock',
  'Profit Margin': 'profit_margin',
  'Billing': 'billing',
  'Paid': 'paid',
  'Unpaid': 'unpaid',
  'Chats': 'chats'
}

const MAIN_NAV = [
  { label: 'Home', icon: 'Home', path: ROUTES.DASHBOARD },
  { label: 'Notes', icon: 'Notes', path: ROUTES.NOTES },
  { label: 'Emails', icon: 'Emails', path: ROUTES.EMAILS },
]

const RECORDS_NAV = [
  { label: 'Products', icon: 'Products', path: ROUTES.PRODUCTS },
  { label: 'People', icon: 'People', path: '/people' },
  { label: 'Product History', icon: 'PriceHistory', path: '/price-history' },
  { label: 'Quotes', icon: 'Quotes', path: '/quotes' },
  { label: 'Orders', icon: 'Orders', path: '/orders' },
  { label: 'Import Stock', icon: 'ImportStock', path: ROUTES.IMPORT_STOCK },
  { label: 'Payments', icon: 'Payments', path: ROUTES.PAYMENTS },
  { label: 'Profit Margin', icon: 'ProfitMargin', path: '/profit-margin' },
]

const INVOICES_NAV = [
  { label: 'Billing', icon: 'Billing', path: ROUTES.BILLING },
  { label: 'Paid', icon: 'Paid', path: ROUTES.PAID },
  { label: 'Unpaid', icon: 'Unpaid', path: ROUTES.UNPAID },
]

const SEARCH_ITEMS = [
  { label: 'Home', path: ROUTES.DASHBOARD, icon: 'Home', module: 'dashboard', category: 'Navigation', keywords: 'dashboard main overview start' },
  { label: 'Notes', path: ROUTES.NOTES, icon: 'Notes', module: 'notes', category: 'Navigation', keywords: 'memo text' },
  { label: 'Emails', path: ROUTES.EMAILS, icon: 'Emails', module: 'emails', category: 'Navigation', keywords: 'messages mail send inbox' },
  { label: 'Reports', path: ROUTES.REPORTS, icon: 'Reports', module: 'reports', category: 'Navigation', keywords: 'analytics stats metrics overview' },
  { label: 'Sales Report', path: ROUTES.REPORTS_SALES, icon: 'SalesReport', module: 'reports', category: 'Reports', keywords: 'sales product sold revenue invoices billing' },
  { label: 'Purchase Report', path: ROUTES.REPORTS_PURCHASE, icon: 'PurchaseReport', module: 'reports', category: 'Reports', keywords: 'purchase import stock supplier items bought' },
  { label: 'Products', path: ROUTES.PRODUCTS, icon: 'Products', module: 'products', category: 'Records', keywords: 'inventory item stock goods' },
  { label: 'People', path: '/people', icon: 'People', module: 'people', category: 'Records', keywords: 'customers contacts client users' },
  { label: 'Product History', path: '/price-history', icon: 'PriceHistory', module: 'price_history', category: 'Records', keywords: 'price changes log track history' },
  { label: 'Quotes', path: '/quotes', icon: 'Quotes', module: 'quotes', category: 'Records', keywords: 'estimates proposal vendor customer' },
  { label: 'Orders', path: '/orders', icon: 'Orders', module: 'orders', category: 'Records', keywords: 'sales purchases transactions' },
  { label: 'Import Stock', path: ROUTES.IMPORT_STOCK, icon: 'ImportStock', module: 'import_stock', category: 'Records', keywords: 'upload csv inventory bulk' },
  { label: 'Payments', path: ROUTES.PAYMENTS, icon: 'Payments', module: 'import_stock', category: 'Records', keywords: 'purchase order supplier payment note due balance' },
  { label: 'Profit Margin', path: '/profit-margin', icon: 'ProfitMargin', module: 'profit_margin', category: 'Records', keywords: 'profit margin buyer seller rate markup earnings' },
  { label: 'Billing', path: ROUTES.BILLING, icon: 'Billing', module: 'billing', category: 'Invoices & Finance', keywords: 'payment invoices money finance' },
  { label: 'Paid Invoices', path: ROUTES.PAID, icon: 'Paid', module: 'paid', category: 'Invoices & Finance', keywords: 'completed payment settled' },
  { label: 'Unpaid Invoices', path: ROUTES.UNPAID, icon: 'Unpaid', module: 'unpaid', category: 'Invoices & Finance', keywords: 'pending overdue due bill' },
  { label: 'Workflows', path: '/workflows', icon: 'Workflows', module: 'workflows', category: 'Automations', keywords: 'automation triggers sequences flow' },
  { label: 'Settings', path: '/settings', icon: 'Settings', category: 'Account', keywords: 'preferences config profile workspace' },
  { label: 'Sign Out', action: 'logout', icon: 'LogOut', category: 'Account', keywords: 'exit logout logoff' },
]

function NavItem({ item, active, onClick, favorites, onToggleFav }) {
  const isFav = favorites.includes(item.label)

  return (
    <div className={`ws-sb-nav-item-wrapper ${active ? 'active' : ''}`}>
      <Link
        to={item.path}
        className="ws-sb-nav-item-btn"
        onMouseEnter={() => preloadRoute(item.path)}
        onFocus={() => preloadRoute(item.path)}
        onClick={() => onClick()}
        style={{ textDecoration: 'none' }}
      >
        {ICON_MAP[item.icon]}
        <span>{item.label}</span>
      </Link>

      <button
        type="button"
        className={`ws-sb-star-btn ${isFav ? 'favorited' : ''}`}
        onClick={(e) => onToggleFav(item.label, e)}
        aria-label={isFav ? "Remove from Favorites" : "Add to Favorites"}
      >
        <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
      </button>
    </div>
  )
}

function matchesSearchItem(item, searchQuery) {
  if (!searchQuery.trim()) return true
  const q = searchQuery.toLowerCase().trim()
  return (
    item.label.toLowerCase().includes(q) ||
    item.category.toLowerCase().includes(q) ||
    Boolean(item.keywords?.toLowerCase().includes(q))
  )
}

function SidebarWorkspaceDropdown({
  workspaces,
  activeWorkspaceId,
  isOwnerAdmin,
  onSelectWorkspace,
  onClose,
  navigate,
  onLogout
}) {
  return (
    <>
      <div
        aria-hidden="true"
        style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'transparent' }}
        onClick={onClose}
      />
      <div
        className="ws-sb-ws-dropdown"
        style={{
          position: 'absolute',
          top: '44px',
          left: '8px',
          width: '205px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '10px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.04)',
          zIndex: 10000,
          padding: '4px',
          display: 'flex',
          flexDirection: 'column',
          gap: '1px',
          fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
        }}
      >
        {workspaces.map(w => {
          const isActive = String(w.id) === String(activeWorkspaceId)
          return (
            <button
              key={w.id}
              onClick={() => onSelectWorkspace(w)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 8px',
                border: 'none',
                borderRadius: '6px',
                background: isActive ? '#f1f5f9' : 'transparent',
                color: '#0f172a',
                cursor: 'pointer',
                fontSize: '0.78rem',
                fontWeight: 500,
                textAlign: 'left',
                fontFamily: 'inherit'
              }}
              onMouseEnter={e => { e.currentTarget.style.background = isActive ? '#f1f5f9' : '#f8fafc' }}
              onMouseLeave={e => { e.currentTarget.style.background = isActive ? '#f1f5f9' : 'transparent' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, overflow: 'hidden' }}>
                <div style={{
                  width: 20,
                  height: 20,
                  borderRadius: 5,
                  background: '#2563eb',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  flexShrink: 0,
                  overflow: 'hidden'
                }}>
                  {w.logoUrl ? (
                    <img src={w.logoUrl} alt={w.shopName} width={20} height={20} loading="lazy" decoding="async" style={{ width: 20, height: 20, objectFit: 'cover', display: 'block' }} />
                  ) : (
                    (w.shopName || 'W')[0].toUpperCase()
                  )}
                </div>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {w.shopName}
                </span>
              </div>
              {isActive && <CheckCircle2 size={14} fill="#2563eb" color="#ffffff" />}
            </button>
          )
        })}



        <button
          onClick={() => {
            onClose()
            navigate('/account-settings')
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            border: 'none',
            borderRadius: '6px',
            background: 'transparent',
            color: '#344054',
            cursor: 'pointer',
            fontSize: '0.78rem',
            fontWeight: 500,
            textAlign: 'left',
            fontFamily: 'inherit'
          }}
          onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
        >
          <User size={14} style={{ color: '#64748b' }} />
          <span>Account settings</span>
        </button>

        {isOwnerAdmin && (
          <>
            <div style={{ height: '1px', background: '#f1f5f9', margin: '3px 0' }} />
            <button
              onClick={() => {
                onClose()
                navigate('/workspace-settings')
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 8px',
                border: 'none',
                borderRadius: '6px',
                background: 'transparent',
                color: '#344054',
                cursor: 'pointer',
                fontSize: '0.78rem',
                fontWeight: 500,
                textAlign: 'left',
                fontFamily: 'inherit'
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <Settings size={14} style={{ color: '#64748b' }} />
              <span>Workspace settings</span>
            </button>
          </>
        )}

        <div style={{ height: '1px', background: '#f1f5f9', margin: '3px 0' }} />
        <button
          onClick={() => {
            onClose()
            onLogout()
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            border: 'none',
            borderRadius: '6px',
            background: 'transparent',
            color: '#344054',
            cursor: 'pointer',
            fontSize: '0.78rem',
            fontWeight: 500,
            textAlign: 'left',
            fontFamily: 'inherit'
          }}
          onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
        >
          <LogOut size={14} style={{ color: '#64748b' }} />
          <span>Sign out</span>
        </button>
      </div>
    </>
  )
}

function SidebarInviteModal({
  open,
  onClose,
  inviteEmail,
  setInviteEmail,
  inviteRole,
  setInviteRole,
  roleDropdownOpen,
  setRoleDropdownOpen,
  inviting,
  onSubmit,
  onKeyDown
}) {
  if (!open) return null

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(4px)',
        zIndex: 99999,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '10vh',
        paddingLeft: '20px',
        paddingRight: '20px',
        paddingBottom: '20px',
        overflowY: 'auto'
      }}
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      <div
        style={{
          background: '#ffffff',
          width: '100%',
          maxWidth: '480px',
          borderRadius: '14px',
          boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.18)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          border: '1px solid #e2e8f0'
        }}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
      >
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 20px',
          borderBottom: '1px solid #f1f5f9'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <UserRound size={16} style={{ color: '#475569' }} />
            <h3 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 600, color: '#0f172a', fontFamily: 'inherit' }}>
              Invite team members
            </h3>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px', display: 'flex', alignItems: 'center' }}
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 500, color: '#64748b', fontFamily: 'inherit' }}>
                Send Invite to ...
              </label>
              <textarea
                rows={3}
                required
                placeholder="Enter email address"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                onKeyDown={onKeyDown}
                style={{
                  width: '100%',
                  minHeight: '76px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  fontSize: '0.875rem',
                  outline: 'none',
                  color: '#0f172a',
                  resize: 'vertical',
                  fontFamily: 'inherit',
                  lineHeight: '1.4',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.02)'
                }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 500, color: '#64748b', fontFamily: 'inherit' }}>
                Invite as
              </label>

              <button
                type="button"
                onClick={() => setRoleDropdownOpen(!roleDropdownOpen)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  color: '#0f172a',
                  cursor: 'pointer',
                  outline: 'none'
                }}
              >
                <span>{inviteRole}</span>
                <ChevronDown
                  size={16}
                  style={{
                    color: '#64748b',
                    transform: roleDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s'
                  }}
                />
              </button>

              {roleDropdownOpen && (
                <div style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  padding: '5px',
                  background: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  marginTop: '4px'
                }}>
                  <button
                    type="button"
                    onClick={() => {
                      setInviteRole('Member')
                      setRoleDropdownOpen(false)
                    }}
                    style={{
                      width: '100%',
                      border: 'none',
                      fontFamily: 'inherit',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '9px 14px',
                      borderRadius: '6px',
                      background: inviteRole === 'Member' ? '#f8fafc' : 'transparent',
                      cursor: 'pointer',
                      transition: 'background 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.85rem' }}>Member</span>
                      <span style={{ fontSize: '0.72rem', color: '#64748b' }}>Can access designated workspace modules</span>
                    </div>
                    {inviteRole === 'Member' && <Check size={16} color="#6366f1" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setInviteRole('Admin')
                      setRoleDropdownOpen(false)
                    }}
                    style={{
                      width: '100%',
                      border: 'none',
                      fontFamily: 'inherit',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '9px 14px',
                      borderRadius: '6px',
                      background: inviteRole === 'Admin' ? '#f8fafc' : 'transparent',
                      cursor: 'pointer',
                      transition: 'background 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 600, color: '#0f172a', fontSize: '0.85rem' }}>Admin</span>
                      <span style={{ fontSize: '0.72rem', color: '#64748b' }}>Full access to all modules and configurations</span>
                    </div>
                    {inviteRole === 'Admin' && <Check size={16} color="#6366f1" />}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div style={{
            padding: '12px 24px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end'
          }}>
            <button
              type="submit"
              disabled={inviting || !inviteEmail.trim()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '7px',
                border: 'none',
                background: 'var(--color-blue, #2563eb)',
                color: '#ffffff',
                fontSize: '0.8125rem',
                fontWeight: 600,
                cursor: inviting || !inviteEmail.trim() ? 'not-allowed' : 'pointer',
                opacity: inviting || !inviteEmail.trim() ? 0.65 : 1,
                boxShadow: '0 2px 4px rgba(37, 99, 235, 0.2)',
                transition: 'opacity 0.15s'
              }}
            >
              <span>{inviting ? 'Sending...' : 'Send Invites'}</span>
              <span style={{
                fontSize: '0.6rem',
                background: 'rgba(255, 255, 255, 0.25)',
                padding: '1.5px 4px',
                borderRadius: '4px',
                fontWeight: 600,
                letterSpacing: '0.3px'
              }}>
                CTRL ↵
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function SidebarSearchModal({
  open,
  onClose,
  searchQuery,
  setSearchQuery,
  selectedIndex,
  setSelectedIndex,
  filteredSearchItems,
  onExecuteItem,
  onKeyDown
}) {
  if (!open) return null

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(4px)',
        zIndex: 99999,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '10vh'
      }}
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      <div
        style={{
          background: '#ffffff',
          width: '100%',
          maxWidth: '580px',
          borderRadius: '12px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          border: '1px solid #e2e8f0'
        }}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
      >
        <div style={{
          display: 'flex',
          alignItems: 'center',
          padding: '14px 18px',
          borderBottom: '1px solid #f1f5f9',
          gap: '12px'
        }}>
          <Search size={18} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Type a command or search..."
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value)
              setSelectedIndex(0)
            }}
            onKeyDown={onKeyDown}
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              fontSize: '0.95rem',
              color: '#1e293b',
              background: 'transparent',
              fontFamily: 'inherit'
            }}
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 2 }}
            >
              <X size={16} />
            </button>
          )}
          <span style={{
            fontSize: '0.7rem',
            padding: '2px 6px',
            background: '#f1f5f9',
            color: '#64748b',
            borderRadius: '4px',
            fontWeight: 600
          }}>
            ESC
          </span>
        </div>

        <div style={{
          maxHeight: '380px',
          overflowY: 'auto',
          padding: '8px 0'
        }}>
          {filteredSearchItems.length === 0 ? (
            <div style={{
              padding: '32px 20px',
              textAlign: 'center',
              color: '#94a3b8',
              fontSize: '0.875rem'
            }}>
              No commands or results found for "{searchQuery}"
            </div>
          ) : (
            filteredSearchItems.map((item, idx) => {
              const isSelected = idx === selectedIndex
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onExecuteItem(item)}
                  onMouseEnter={() => {
                    setSelectedIndex(idx)
                    if (item.path) preloadRoute(item.path)
                  }}
                  style={{
                    width: '100%',
                    border: 'none',
                    fontFamily: 'inherit',
                    textAlign: 'left',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 18px',
                    cursor: 'pointer',
                    background: isSelected ? '#eff6ff' : 'transparent',
                    color: isSelected ? '#1d4ed8' : '#334155',
                    transition: 'background 0.1s'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div>
                      <div style={{ fontWeight: isSelected ? 600 : 500, fontSize: '0.875rem' }}>
                        {item.label}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                      fontSize: '0.72rem',
                      color: isSelected ? '#3b82f6' : '#94a3b8',
                      background: isSelected ? '#dbeafe' : '#f8fafc',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      fontWeight: 500
                    }}>
                      {item.category}
                    </span>
                    {isSelected && (
                      <span style={{ fontSize: '0.75rem', color: '#2563eb', fontWeight: 600 }}>↵</span>
                    )}
                  </div>
                </button>
              )
            })
          )}
        </div>

        <div style={{
          padding: '10px 18px',
          background: '#f8fafc',
          borderTop: '1px solid #f1f5f9',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '0.75rem',
          color: '#64748b'
        }}>
          <span>Search actions & navigation</span>
          <div style={{ display: 'flex', gap: '12px' }}>
            <span><kbd style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 3, padding: '1px 4px', fontSize: '0.68rem' }}>↑↓</kbd> Navigate</span>
            <span><kbd style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 3, padding: '1px 4px', fontSize: '0.68rem' }}>↵</kbd> Select</span>
            <span><kbd style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 3, padding: '1px 4px', fontSize: '0.68rem' }}>esc</kbd> Dismiss</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function Sidebar() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const activeNav = useAppSelector(selectActiveNav)
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const sidebarTriggerHovered = useAppSelector(selectSidebarTriggerHovered)
  const sidebarContentHovered = useAppSelector(selectSidebarContentHovered)
  const { shopName } = useAuth()

  const [activeRole, setActiveRole] = useState(() => {
    return sessionStorage.getItem('ws_active_role') || 'Member'
  })
  const [activePermissions, setActivePermissions] = useState(() => {
    try {
      const stored = sessionStorage.getItem('ws_active_permissions')
      return stored ? JSON.parse(stored) : null
    } catch {
      return null
    }
  })

  const isOwnerAdmin = isOwnerOrAdmin(activeRole)

  const canAccessNav = (label) => {
    const mod = NAV_MODULE_MAP[label]
    if (!mod) return true
    return hasModulePermission(mod, activePermissions, activeRole)
  }

  const filteredMainNav = MAIN_NAV.filter(item => canAccessNav(item.label))
  const filteredRecordsNav = RECORDS_NAV.filter(item => canAccessNav(item.label))
  const filteredInvoicesNav = INVOICES_NAV.filter(item => canAccessNav(item.label))
  const showAutomations = canAccessNav('Workflows')
  const showReports = canAccessNav('Reports')

  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem('ws_sidebar_width')
    const parsed = saved ? Number.parseInt(saved, 10) : 240
    return Math.min(420, Math.max(200, Number.isNaN(parsed) ? 240 : parsed))
  })
  const [isResizing, setIsResizing] = useState(false)

  const isHoverPeek = !sidebarOpen && (sidebarTriggerHovered || sidebarContentHovered || isResizing)
  const isVisible = sidebarOpen || isHoverPeek || isResizing

  const handleMouseEnter = () => {
    if (!sidebarOpen) {
      dispatch(setSidebarContentHovered(true))
    }
  }

  const handleMouseLeave = () => {
    if (!sidebarOpen && !isResizing) {
      dispatch(setSidebarContentHovered(false))
    }
  }

  const [reportsOpen, setReportsOpen] = useState(() => {
    return window.location.pathname.startsWith('/reports')
  })
  const [automationsOpen, setAutomationsOpen] = useState(() => {
    return window.location.pathname.startsWith('/workflows')
  })
  const [favoritesOpen, setFavoritesOpen] = useState(false)
  const [recordsOpen, setRecordsOpen] = useState(() => {
    return ['/products', '/people', '/price-history', '/quotes', '/orders', '/import-stock', '/payments', '/profit-margin'].some(path => window.location.pathname.startsWith(path))
  })
  const [billingOpen, setBillingOpen] = useState(() => {
    return ['/billing', '/paid', '/unpaid'].some(path => window.location.pathname.startsWith(path))
  })
  const [chatsOpen, setChatsOpen] = useState(() => {
    const saved = sessionStorage.getItem('ws_chats_open')
    return saved !== null ? saved === 'true' : true
  })

  const toggleChats = () => {
    setChatsOpen(prev => {
      const next = !prev
      sessionStorage.setItem('ws_chats_open', String(next))
      return next
    })
  }

  const showAllChatsPanel = useAppSelector(selectAllChatsPanelOpen)
  const setShowAllChatsPanel = (val) => dispatch(setAllChatsPanelOpen(val))
  const [chatsSearchQuery, setChatsSearchQuery] = useState('')

  useEffect(() => {
    if (showAllChatsPanel) {
      const token = sessionStorage.getItem('ws_token')
      if (token) {
        api.get('/chat/sessions')
          .then(res => {
            const data = res.data || []
            setChats(data)
            sessionStorage.setItem('ws_cached_chats', JSON.stringify(data))
          })
          .catch(() => { })
      }
    }
  }, [showAllChatsPanel])
  const [searchModalOpen, setSearchModalOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSelectedIndex(0)
        setSearchModalOpen(prev => !prev)
      } else if ((e.metaKey || e.ctrlKey) && e.key === '.') {
        e.preventDefault()
        dispatch(toggleSidebar())
      }
    }
    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [dispatch])

  const canSearchItem = (item) => {
    if (!item.module) return true
    return hasModulePermission(item.module, activePermissions, activeRole)
  }

  const filteredSearchItems = SEARCH_ITEMS.filter(
    item => canSearchItem(item) && matchesSearchItem(item, searchQuery)
  )

  const handleExecuteSearchItem = (item) => {
    setSearchModalOpen(false)
    setSearchQuery('')
    if (item.path) {
      handleNav()
      navigate(item.path)
    } else if (item.action === 'invite') {
      navigate('/settings?tab=members&invite=true')
      window.dispatchEvent(new CustomEvent('ws-open-invite'))
    } else if (item.action === 'logout') {
      handleLogout()
    }
  }

  const handleSearchKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (filteredSearchItems.length > 0) {
        setSelectedIndex(prev => (prev + 1) % filteredSearchItems.length)
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (filteredSearchItems.length > 0) {
        setSelectedIndex(prev => (prev - 1 + filteredSearchItems.length) % filteredSearchItems.length)
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (filteredSearchItems.length > 0 && selectedIndex < filteredSearchItems.length) {
        handleExecuteSearchItem(filteredSearchItems[selectedIndex])
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setSearchModalOpen(false)
    }
  }

  const toggleReports = () => {
    const next = !reportsOpen
    setReportsOpen(next)
    if (next) {
      preloadRoutes([ROUTES.REPORTS, ROUTES.REPORTS_SALES, ROUTES.REPORTS_PURCHASE], { warmData: true })
      setAutomationsOpen(false)
      setRecordsOpen(false)
      setBillingOpen(false)
    }
  }

  const toggleAutomations = () => {
    const next = !automationsOpen
    setAutomationsOpen(next)
    if (next) {
      preloadRoute('/workflows')
      setReportsOpen(false)
      setRecordsOpen(false)
      setBillingOpen(false)
    }
  }

  const toggleRecords = () => {
    const next = !recordsOpen
    setRecordsOpen(next)
    if (next) {
      preloadRoutes(RECORDS_NAV.map(i => i.path), { warmData: false })
      setReportsOpen(false)
      setBillingOpen(false)
      setAutomationsOpen(false)
    }
  }

  const toggleBilling = () => {
    const next = !billingOpen
    setBillingOpen(next)
    if (next) {
      preloadRoutes(INVOICES_NAV.map(i => i.path), { warmData: false })
      setReportsOpen(false)
      setRecordsOpen(false)
      setAutomationsOpen(false)
    }
  }

  const location = useLocation()

  useEffect(() => {
    if (['/products', '/people', '/price-history', '/quotes', '/orders', '/import-stock', '/payments', '/profit-margin'].some(path => location.pathname.startsWith(path))) {
      setRecordsOpen(true)
    }
    if (['/billing', '/paid', '/unpaid'].some(path => location.pathname.startsWith(path))) {
      setBillingOpen(true)
    }
    if (location.pathname.startsWith('/reports')) {
      setReportsOpen(true)
    }
    if (location.pathname.startsWith('/workflows')) {
      setAutomationsOpen(true)
    }
  }, [location.pathname])
  const [chats, setChats] = useState(() => {
    try {
      const saved = sessionStorage.getItem('ws_cached_chats')
      const parsed = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const searchParams = new URLSearchParams(location.search)
  const activeSessionId = searchParams.get('session')

  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = sessionStorage.getItem('ws_favorites')
      const parsed = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [workspaces, setWorkspaces] = useState(() => {
    try {
      const saved = sessionStorage.getItem('ws_cached_workspaces')
      const parsed = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [workspaceDropdownOpen, setWorkspaceDropdownOpen] = useState(false)
  const [inviteModalOpen, setInviteModalOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('Member')
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false)
  const [inviting, setInviting] = useState(false)

  // Reactive workspace state
  const cleanShopName = (shopName && String(shopName).trim() !== 'null' && String(shopName).trim() !== '') ? shopName : 'Workshop'
  const [activeWorkspaceName, setActiveWorkspaceName] = useState(() => {
    const stored = sessionStorage.getItem('ws_active_workspace_name')
    return (stored && stored !== 'null' && stored !== 'undefined') ? stored : cleanShopName
  })
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(
    () => sessionStorage.getItem('ws_active_workspace_id') || ''
  )

  const [activeWorkspaceLogo, setActiveWorkspaceLogo] = useState(() => {
    return sessionStorage.getItem('ws_active_workspace_logo') || localStorage.getItem('ws_workspace_logo') || localStorage.getItem('ws_avatar_url') || ''
  })

  // Keep active workspace name in sync with useAuth()
  useEffect(() => {
    if (shopName && shopName !== 'null' && shopName !== 'undefined') {
      setActiveWorkspaceName(shopName)
      sessionStorage.setItem('ws_active_workspace_name', shopName)
      localStorage.setItem('ws_workspace_name', shopName)
    }
  }, [shopName])

  useEffect(() => {
    const handleOpenInvite = () => setInviteModalOpen(true)
    const handleWsUpdate = (e) => {
      const updated = e?.detail?.shopName || sessionStorage.getItem('ws_active_workspace_name') || localStorage.getItem('ws_workspace_name')
      if (updated && updated !== 'null' && updated !== 'undefined') {
        setActiveWorkspaceName(updated)
      }
      const updatedLogo = e?.detail?.logoUrl || sessionStorage.getItem('ws_active_workspace_logo') || localStorage.getItem('ws_workspace_logo') || localStorage.getItem('ws_avatar_url')
      if (updatedLogo) setActiveWorkspaceLogo(updatedLogo)
      if (e) {
        authApi.getWorkspaces().then(data => {
          if (data && Array.isArray(data)) {
            setWorkspaces(prev => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data))
            sessionStorage.setItem('ws_cached_workspaces', JSON.stringify(data))
            const activeId = sessionStorage.getItem('ws_active_workspace_id')
            const current = data.find(w => String(w.id) === String(activeId)) || data[0]
            if (current) {
              const role = current.role || (current.isOwner ? 'Owner' : 'Member')
              const perms = current.permissions || {}
              setActiveWorkspaceId(current.id)
              const resolvedName = updated && updated !== 'null' && updated !== 'undefined' ? updated : current.shopName
              setActiveWorkspaceName(resolvedName)
              setActiveRole(role)
              setActivePermissions(perms)
              if (current.logoUrl) {
                setActiveWorkspaceLogo(current.logoUrl)
                sessionStorage.setItem('ws_active_workspace_logo', current.logoUrl)
                localStorage.setItem('ws_workspace_logo', current.logoUrl)
              }
              sessionStorage.setItem('ws_active_workspace_id', current.id)
              sessionStorage.setItem('ws_active_workspace_name', resolvedName)
              sessionStorage.setItem('ws_active_role', role)
              sessionStorage.setItem('ws_active_permissions', JSON.stringify(perms))
              window.dispatchEvent(new CustomEvent('ws_permissions_updated', { detail: { role, perms } }))
            }
          }
        }).catch(() => { })
      }
    }
    const handlePermsUpdate = (e) => {
      if (e.detail?.role) setActiveRole(e.detail.role)
      if (e.detail?.perms !== undefined) setActivePermissions(e.detail.perms)
      const storedWs = sessionStorage.getItem('ws_active_workspace_name')
      if (storedWs && storedWs !== 'null' && storedWs !== 'undefined') setActiveWorkspaceName(storedWs)
    }
    window.addEventListener('ws-open-invite', handleOpenInvite)
    window.addEventListener('workspace_updated', handleWsUpdate)
    window.addEventListener('ws_permissions_updated', handlePermsUpdate)
    // Use the cached workspace list on mount. Fetch only when the cache is empty.
    if (!sessionStorage.getItem('ws_cached_workspaces')) handleWsUpdate()
    return () => {
      window.removeEventListener('ws-open-invite', handleOpenInvite)
      window.removeEventListener('workspace_updated', handleWsUpdate)
      window.removeEventListener('ws_permissions_updated', handlePermsUpdate)
    }
  }, [])

  useEffect(() => {
    if (!workspaceDropdownOpen) return
    const handleClickOutside = (e) => {
      const dropdown = document.querySelector('.ws-sb-ws-dropdown')
      const trigger = document.querySelector('.ws-sb-workspace-btn')
      if (dropdown && !dropdown.contains(e.target) && trigger && !trigger.contains(e.target)) {
        setWorkspaceDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [workspaceDropdownOpen])

  const handleInviteSubmit = async (e) => {
    e.preventDefault()
    if (!inviteEmail?.trim()) return
    setInviting(true)
    try {
      await authApi.invite({ email: inviteEmail, role: inviteRole })
      dispatch(addToast({ message: `Invitation sent to ${inviteEmail}`, type: 'success' }))
      setInviteEmail('')
      setInviteModalOpen(false)
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to send invite'
      dispatch(addToast({ message: msg, type: 'error' }))
    } finally {
      setInviting(false)
    }
  }

  const handleInviteKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      void handleInviteSubmit(e)
    }
  }

  useEffect(() => {
    const token = sessionStorage.getItem('ws_token')
    if (token) {
      // 1. Instant hydration from cache
      try {
        const cachedChats = JSON.parse(sessionStorage.getItem('ws_cached_chats'))
        if (Array.isArray(cachedChats) && cachedChats.length > 0) {
          setChats(cachedChats)
        }
      } catch { }

      try {
        const cachedWs = JSON.parse(sessionStorage.getItem('ws_cached_workspaces'))
        if (Array.isArray(cachedWs) && cachedWs.length > 0) {
          setWorkspaces(cachedWs)
        }
      } catch { }

      const hasCachedChats = Boolean(sessionStorage.getItem('ws_cached_chats'))
      const hasCachedWorkspaces = Boolean(sessionStorage.getItem('ws_cached_workspaces'))
      const now = Date.now()
      const lastChatsSync = Number(window.__wsLastChatsSyncAt || 0)
      const lastWsSync = Number(window.__wsLastWorkspacesSyncAt || 0)
      const lastToken = window.__wsLastSidebarToken || ''
      const tokenChanged = lastToken !== token
      window.__wsLastSidebarToken = token

      // 2. Fetch latest chats in background only if stale (>20s) or uncached
      if (tokenChanged || !hasCachedChats || (now - lastChatsSync) > 20000) {
        window.__wsLastChatsSyncAt = now
        api.get('/chat/sessions')
          .then(res => {
            const data = res.data || []
            setChats(data)
            sessionStorage.setItem('ws_cached_chats', JSON.stringify(data))
          })
          .catch(() => { })
      }

      const syncWorkspaces = (force = false) => {
        const ts = Date.now()
        if (!force && !tokenChanged && hasCachedWorkspaces && (ts - Number(window.__wsLastWorkspacesSyncAt || 0)) < 30000) {
          return
        }
        getWorkspacesShared()
          .then(data => {
            // Start the 30 s cooldown only after a good answer, so a failed
            // request is retried on the next trigger.
            window.__wsLastWorkspacesSyncAt = Date.now()

            if (data && Array.isArray(data)) {
              setWorkspaces(prev => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data))
              sessionStorage.setItem('ws_cached_workspaces', JSON.stringify(data))
            }

            const activeId = sessionStorage.getItem('ws_active_workspace_id')
            const isValid = data?.some(w => String(w.id) === String(activeId))
            const current = isValid
              ? data.find(w => String(w.id) === String(activeId))
              : data?.[0]

            if (current) {
              setActiveWorkspaceId(current.id)
              setActiveWorkspaceName(current.shopName)
              sessionStorage.setItem('ws_active_workspace_id', current.id)
              sessionStorage.setItem('ws_active_workspace_name', current.shopName)

              const role = current.isOwner ? 'Owner' : (current.role || 'Member')
              const perms = current.isOwner ? null : (current.permissions || {})
              const prevRole = sessionStorage.getItem('ws_active_role')
              const prevPerms = sessionStorage.getItem('ws_active_permissions')

              const permsChanged = JSON.stringify(perms || {}) !== (prevPerms || '{}')
              const roleChanged = role !== prevRole

              if (roleChanged || permsChanged) {
                setActiveRole(role)
                setActivePermissions(perms)
                sessionStorage.setItem('ws_active_role', role)
                if (perms) {
                  sessionStorage.setItem('ws_active_permissions', JSON.stringify(perms))
                } else {
                  sessionStorage.removeItem('ws_active_permissions')
                }
                // Dispatch live update so all components update immediately without refresh
                window.dispatchEvent(new CustomEvent('ws_permissions_updated', { detail: { role, perms } }))
              }
            }
          })
          .catch(() => { })
      }

      // Initial run (skips duplicate HTTP request across rapid route switches)
      if (tokenChanged || !hasCachedWorkspaces || (now - lastWsSync) > 30000) {
        syncWorkspaces(true)
      }

      // 1. Listen for storage events (e.g. Admin saved permissions in another tab)
      const handleStorage = (e) => {
        if (e.key === 'ws_permissions_sync_signal') {
          syncWorkspaces(true)
        }
      }
      window.addEventListener('storage', handleStorage)

      // 2. Listen for tab focus and visibility change (throttled via syncWorkspaces cooldown)
      const handleFocus = () => syncWorkspaces(false)
      window.addEventListener('focus', handleFocus)
      const handleVisibility = () => {
        if (!document.hidden) syncWorkspaces(false)
      }
      document.addEventListener('visibilitychange', handleVisibility)

      // 3. Periodic fallback sync (only when tab is actively visible, every 30s)
      const intervalId = setInterval(() => {
        if (!document.hidden) syncWorkspaces(false)
      }, 30000)

      return () => {
        window.removeEventListener('storage', handleStorage)
        window.removeEventListener('focus', handleFocus)
        document.removeEventListener('visibilitychange', handleVisibility)
        clearInterval(intervalId)
      }
    }
  }, [])

  const toggleFavorite = (label, e) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    const isFav = favorites.includes(label)
    let updated
    if (isFav) {
      updated = favorites.filter(item => item !== label)
      dispatch(addToast({ message: `Removed ${label} from Favorites.`, type: 'info' }))
    } else {
      updated = [...favorites, label]
      dispatch(addToast({ message: `Added ${label} to Favorites.`, type: 'success' }))
    }
    setFavorites(updated)
    sessionStorage.setItem('ws_favorites', JSON.stringify(updated))
  }

  const handleStartNewChat = (e) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    setChatsOpen(true)
    sessionStorage.setItem('ws_chats_open', 'true')
    setShowAllChatsPanel(false)
    handleNav()
    navigate(`/dashboard?chat=true&new=${Date.now()}`)
  }

  const handleDeleteChat = async (chatId, e) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    const targetChat = chats.find(c => String(c.id) === String(chatId))
    try {
      await api.delete(`/chat/sessions/${chatId}`)
      setChats(prev => {
        const next = prev.filter(c => String(c.id) !== String(chatId))
        sessionStorage.setItem('ws_cached_chats', JSON.stringify(next))
        return next
      })
      dispatch(addToast({ message: 'Chat deleted', type: 'success' }))
      window.dispatchEvent(new CustomEvent('ws-chats-updated', {
        detail: {
          deletedId: chatId,
          deletedConvId: targetChat?.conversation_id
        }
      }))
      const searchParams = new URLSearchParams(window.location.search)
      const currentSessionParam = searchParams.get('session')
      if (
        (currentSessionParam && String(currentSessionParam) === String(chatId)) ||
        (!currentSessionParam && searchParams.get('chat') === 'true')
      ) {
        navigate('/dashboard')
      }
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete chat', type: 'error' }))
    }
  }

  useEffect(() => {
    const handleChatsUpdated = () => {
      const token = sessionStorage.getItem('ws_token')
      if (token) {
        api.get('/chat/sessions')
          .then(res => {
            const data = res.data || []
            setChats(data)
            sessionStorage.setItem('ws_cached_chats', JSON.stringify(data))
          })
          .catch(() => { })
      }
    }
    window.addEventListener('ws-chats-updated', handleChatsUpdated)
    return () => window.removeEventListener('ws-chats-updated', handleChatsUpdated)
  }, [])

  const handleNav = () => {
    dispatch(clearSidebarHover())
    // Close the menu after a tap on a phone, so the page is visible.
    if (isPhoneScreen()) dispatch(setSidebarOpen(false))
  }
  const handleLogout = () => {
    dispatch(logout())
    dispatch(addToast({ message: 'Signed out successfully.', type: 'info' }))
    navigate(ROUTES.LOGIN)
  }

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-width', `${sidebarWidth}px`)
    localStorage.setItem('ws_sidebar_width', sidebarWidth)
  }, [sidebarWidth])

  const handleResizeStart = (e) => {
    e.preventDefault()
    setIsResizing(true)
    let latestWidth = sidebarWidth
    const onMouseMove = (moveEvt) => {
      const nextWidth = Math.min(420, Math.max(200, moveEvt.clientX))
      latestWidth = nextWidth
      setSidebarWidth(nextWidth)
    }
    const onMouseUp = (upEvt) => {
      setIsResizing(false)
      const isInsideSidebar =
        upEvt.clientX >= 0 &&
        upEvt.clientX < latestWidth &&
        upEvt.clientY >= 0 &&
        upEvt.clientY < window.innerHeight
      if (!sidebarOpen && !isInsideSidebar) {
        dispatch(setSidebarContentHovered(false))
      }
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const handleResizeKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setSidebarWidth((prev) => Math.max(200, prev - 12))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setSidebarWidth((prev) => Math.min(420, prev + 12))
    } else if (e.key === 'Home' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setSidebarWidth(240)
    }
  }


  const displayWorkspaceName = (activeWorkspaceName && activeWorkspaceName !== 'null' && activeWorkspaceName !== 'undefined')
    ? activeWorkspaceName
    : cleanShopName
  const logoLetter = displayWorkspaceName ? displayWorkspaceName.charAt(0).toUpperCase() : 'W'

  return (
    <>
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="ws-sb-overlay" onClick={() => dispatch(toggleSidebar())} />
      )}

      <aside
        className={`ws-sidebar${isVisible ? ' ws-sidebar--open' : ''}${isHoverPeek ? ' ws-sidebar--hover-peek' : ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {/* Workspace Header */}
        <div className="ws-sb-header" style={{ position: 'relative' }}>
          <button
            className="ws-sb-workspace-btn"
            onClick={() => setWorkspaceDropdownOpen(!workspaceDropdownOpen)}
            title={displayWorkspaceName}
          >
            <div className="ws-sb-ws-icon" style={{ textTransform: 'uppercase', color: '#fff', fontWeight: '800', fontSize: '11px', fontFamily: 'sans-serif', overflow: 'hidden' }}>
              {activeWorkspaceLogo ? (
                <img src={activeWorkspaceLogo} alt={displayWorkspaceName} width={24} height={24} decoding="async" style={{ width: 24, height: 24, objectFit: 'cover', display: 'block' }} />
              ) : (
                logoLetter
              )}
            </div>
            <span className="ws-sb-ws-name" title={displayWorkspaceName}>{displayWorkspaceName}</span>
            <ChevronDown size={13} className="ws-sb-chevron" />
          </button>
          <div className="ws-sb-collapse-wrapper">
            <button
              className="ws-sb-collapse-btn"
              onClick={() => dispatch(toggleSidebar())}
              aria-label="Collapse sidebar"
            >
              <CollapseSidebarIcon size={16} />
            </button>
            <div className="ws-sb-tooltip">
              <span>Collapse sidebar</span>
              <div className="ws-sb-tooltip-shortcut">
                <kbd className="ws-sb-kbd-badge">CTRL</kbd>
                <kbd className="ws-sb-kbd-badge">.</kbd>
              </div>
            </div>
          </div>

          {workspaceDropdownOpen && (
            <SidebarWorkspaceDropdown
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              isOwnerAdmin={isOwnerAdmin}
              onSelectWorkspace={(w) => {
                sessionStorage.setItem('ws_active_workspace_id', w.id)
                sessionStorage.setItem('ws_active_workspace_name', w.shopName)
                sessionStorage.setItem('ws_active_role', w.role || (w.isOwner ? 'Owner' : 'Member'))
                sessionStorage.setItem('ws_active_permissions', JSON.stringify(w.permissions || {}))
                setActiveWorkspaceId(w.id)
                setActiveWorkspaceName(w.shopName)
                setActiveRole(w.role || (w.isOwner ? 'Owner' : 'Member'))
                setActivePermissions(w.permissions || {})
                setWorkspaceDropdownOpen(false)
                window.location.reload()
              }}
              onClose={() => setWorkspaceDropdownOpen(false)}
              navigate={navigate}
              onLogout={handleLogout}
            />
          )}
        </div>

        {/* Search */}
        <div className="ws-sb-search">
          <button className="ws-sb-searchbox" onClick={() => { setSelectedIndex(0); setSearchModalOpen(true) }}>
            <Search size={13} style={{ color: '#64748b', flexShrink: 0 }} />
            <span>Search</span>
            <kbd className="ws-sb-kbd">CTRL K</kbd>
          </button>
        </div>

        {/* Navigation */}
        <nav className="ws-sb-nav">
          {/* Main List */}
          <div className="ws-sb-nav-list">
            {filteredMainNav.map(item => (
              <NavItem
                key={item.label}
                item={item}
                active={activeNav === item.label}
                onClick={handleNav}
                favorites={favorites}
                onToggleFav={toggleFavorite}
              />
            ))}

            {/* Collapsible Reports Item */}
            {showReports && (
              <div className="ws-sb-collapsible-item">
                <div className={`ws-sb-nav-item-wrapper ${['Reports', 'Sales Report', 'Purchase Report'].includes(activeNav) ? 'active' : ''}`}>
                  <button
                    className="ws-sb-nav-item-btn"
                    onClick={toggleReports}
                  >
                    {ICON_MAP.Reports}
                    <span>Reports</span>
                  </button>
                  <button
                    className={`ws-sb-arrow-btn ${reportsOpen ? 'rotated' : ''}`}
                    onClick={toggleReports}
                    aria-label="Toggle Reports sublist"
                  >
                    <ChevronRight size={12} className="ws-sb-arrow" />
                  </button>
                </div>

                {reportsOpen && (
                  <div className="ws-sb-sublist">
                    <Link
                      to={ROUTES.REPORTS}
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute(ROUTES.REPORTS)}
                      onFocus={() => preloadRoute(ROUTES.REPORTS)}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === 'Reports' ? 'active' : ''}`}>
                        {ICON_MAP.ReportsOverview}
                        <span>Overview</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes('Reports') ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite('Reports', e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>

                    <Link
                      to={ROUTES.REPORTS_SALES}
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute(ROUTES.REPORTS_SALES)}
                      onFocus={() => preloadRoute(ROUTES.REPORTS_SALES)}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === 'Sales Report' ? 'active' : ''}`}>
                        {ICON_MAP.SalesReport}
                        <span>Sales Report</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes('Sales Report') ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite('Sales Report', e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>

                    <Link
                      to={ROUTES.REPORTS_PURCHASE}
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute(ROUTES.REPORTS_PURCHASE)}
                      onFocus={() => preloadRoute(ROUTES.REPORTS_PURCHASE)}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === 'Purchase Report' ? 'active' : ''}`}>
                        {ICON_MAP.PurchaseReport}
                        <span>Purchase Report</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes('Purchase Report') ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite('Purchase Report', e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Automations Item */}
            {showAutomations && (
              <div className="ws-sb-collapsible-item">
                <div className={`ws-sb-nav-item-wrapper ${activeNav === 'Workflows' ? 'active' : ''}`}>
                  <button
                    className="ws-sb-nav-item-btn"
                    onClick={toggleAutomations}
                  >
                    {ICON_MAP.Automations}
                    <span>Automations</span>
                  </button>
                  <button
                    className={`ws-sb-arrow-btn ${automationsOpen ? 'rotated' : ''}`}
                    onClick={toggleAutomations}
                    aria-label="Toggle sublist"
                  >
                    <ChevronRight size={12} className="ws-sb-arrow" />
                  </button>
                </div>

                {automationsOpen && (
                  <div className="ws-sb-sublist">
                    <Link
                      to="/workflows"
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute('/workflows')}
                      onFocus={() => preloadRoute('/workflows')}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === 'Workflows' ? 'active' : ''}`}>
                        {ICON_MAP.Workflows}
                        <span>Workflows</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes('Workflows') ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite('Workflows', e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Favorites Collapsible Section */}
          <div className="ws-sb-section">
            <button
              className="ws-sb-section-header"
              onClick={() => setFavoritesOpen(!favoritesOpen)}
            >
              <ChevronRight size={12} className={`ws-sb-arrow ${favoritesOpen ? 'rotated' : ''}`} />
              <span>Favorites</span>
            </button>

            {favoritesOpen && (
              <div className="ws-sb-section-body">
                {favorites.length === 0 ? (
                  <div className="ws-sb-empty-note">No favorites added yet</div>
                ) : (
                  favorites.filter(favLabel => canAccessNav(favLabel)).map(favLabel => {
                    const details = ALL_NAV_ITEMS[favLabel]
                    if (!details) return null
                    return (
                      <Link
                        to={details.path}
                        key={favLabel}
                        style={{ textDecoration: 'none' }}
                        onMouseEnter={() => preloadRoute(details.path)}
                        onFocus={() => preloadRoute(details.path)}
                        onClick={handleNav}
                      >
                        <div className={`ws-sb-subitem ${activeNav === favLabel ? 'active' : ''}`}>
                          {ICON_MAP[details.icon]}
                          <span>{favLabel}</span>
                          <button
                            className="ws-sb-star-btn favorited"
                            onClick={(e) => toggleFavorite(favLabel, e)}
                          >
                            <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                          </button>
                        </div>
                      </Link>
                    )
                  })
                )}
              </div>
            )}
          </div>

          {/* Collapsible Records Item */}
          {filteredRecordsNav.length > 0 && (
            <div className="ws-sb-collapsible-item">
              <div className="ws-sb-nav-item-wrapper">
                <button
                  className="ws-sb-nav-item-btn"
                  onClick={toggleRecords}
                >
                  {ICON_MAP.Folder}
                  <span>Records</span>
                </button>
                <button
                  className={`ws-sb-arrow-btn ${recordsOpen ? 'rotated' : ''}`}
                  onClick={toggleRecords}
                  aria-label="Toggle sublist"
                >
                  <ChevronRight size={12} className="ws-sb-arrow" />
                </button>
              </div>

              {recordsOpen && (
                <div className="ws-sb-sublist">
                  {filteredRecordsNav.map(item => (
                    <Link
                      to={item.path}
                      key={item.label}
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute(item.path)}
                      onFocus={() => preloadRoute(item.path)}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === item.label ? 'active' : ''}`}>
                        {ICON_MAP[item.icon]}
                        <span>{item.label}</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes(item.label) ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite(item.label, e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Billing Item */}
          {filteredInvoicesNav.length > 0 && (
            <div className="ws-sb-collapsible-item">
              <div className="ws-sb-nav-item-wrapper">
                <button
                  className="ws-sb-nav-item-btn"
                  onClick={toggleBilling}
                >
                  {ICON_MAP.Billing}
                  <span>Billing</span>
                </button>
                <button
                  className={`ws-sb-arrow-btn ${billingOpen ? 'rotated' : ''}`}
                  onClick={toggleBilling}
                  aria-label="Toggle sublist"
                >
                  <ChevronRight size={12} className="ws-sb-arrow" />
                </button>
              </div>

              {billingOpen && (
                <div className="ws-sb-sublist">
                  {filteredInvoicesNav.map(item => (
                    <Link
                      to={item.path}
                      key={item.label}
                      style={{ textDecoration: 'none' }}
                      onMouseEnter={() => preloadRoute(item.path)}
                      onFocus={() => preloadRoute(item.path)}
                      onClick={handleNav}
                    >
                      <div className={`ws-sb-subitem ${activeNav === item.label ? 'active' : ''}`}>
                        {ICON_MAP[item.icon]}
                        <span>{item.label}</span>
                        <button
                          className={`ws-sb-star-btn ${favorites.includes(item.label) ? 'favorited' : ''}`}
                          onClick={(e) => toggleFavorite(item.label, e)}
                        >
                          <Star size={12} fill="none" stroke="currentColor" strokeWidth={1.8} />
                        </button>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Chats Section */}
          {canAccessNav('Chats') && (
            <div className="ws-sb-section">
              <div className="ws-sb-section-header-wrap">
                <button
                  className="ws-sb-section-header"
                  onClick={toggleChats}
                >
                  <ChevronRight size={12} className={`ws-sb-arrow ${chatsOpen ? 'rotated' : ''}`} />
                  <span>Chats</span>
                </button>
                <button
                  type="button"
                  className="ws-sb-section-add-btn"
                  onClick={handleStartNewChat}
                  title="New chat"
                  aria-label="New chat"
                >
                  <Plus size={13} />
                </button>
              </div>

              {chatsOpen && (
                <div className="ws-sb-section-body">
                  {chats.length === 0 ? (
                    <div className="ws-sb-empty-note">No recent chats</div>
                  ) : (
                    <>
                      {chats.slice(0, 5).map(chat => {
                        const isActive = activeSessionId && (String(activeSessionId) === String(chat.id) || String(activeSessionId) === String(chat.conversation_id))
                        return (
                          <div key={chat.id} className="ws-sb-chat-item-wrap">
                            <Link
                              to={`/dashboard?session=${chat.id}`}
                              className={`ws-sb-subitem ws-sb-chat-subitem ${isActive ? 'active' : ''}`}
                              onMouseEnter={() => preloadRoute('/dashboard')}
                              onClick={() => handleNav()}
                              title={cleanChatTitle(chat.title)}
                            >
                              <MessageSquare size={13} style={{ flexShrink: 0, color: isActive ? '#2563eb' : '#6b7280' }} />
                              <span>{cleanChatTitle(chat.title)}</span>
                            </Link>
                            <button
                              type="button"
                              className="ws-sb-chat-delete-btn"
                              title="Delete chat"
                              aria-label="Delete chat"
                              onClick={(e) => handleDeleteChat(chat.id, e)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )
                      })}

                      <button
                        type="button"
                        className="ws-sb-subitem"
                        onClick={() => {
                          dispatch(toggleAllChatsPanel())
                        }}
                        style={{ background: 'none', border: 'none', width: '100%', cursor: 'pointer', color: '#6b7280', fontSize: '0.8rem' }}
                      >
                        <MoreHorizontal size={13} style={{ flexShrink: 0 }} />
                        <span>All chats</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

        </nav>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={200}
          aria-valuemax={420}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          className={`ws-sb-resizer${isResizing ? ' ws-sb-resizer--active' : ''}`}
          onMouseDown={handleResizeStart}
          onDoubleClick={() => setSidebarWidth(240)}
          onKeyDown={handleResizeKeyDown}
        />
      </aside>

      {/* All Chats Side Drawer*/}
      {showAllChatsPanel && (
        <div
          className="ws-chats-drawer-panel"
          style={{
            position: 'fixed',
            left: sidebarOpen ? 'var(--sidebar-width)' : '50px',
            top: 0,
            width: 280,
            height: '100vh',
            background: '#ffffff',
            borderRight: '1px solid #e5e7eb',
            boxShadow: '4px 0 20px rgba(0, 0, 0, 0.08)',
            zIndex: 1150,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 10px' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#0f172a', margin: 0 }}>Chats</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                onClick={handleStartNewChat}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', width: 28, height: 28, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                title="New chat"
              >
                <Plus size={16} />
              </button>
              <button
                onClick={() => setShowAllChatsPanel(false)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', width: 28, height: 28, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                title="Close chats panel"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div style={{ margin: '0 16px 12px', display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 8, border: '1.5px solid #3b82f6', background: '#ffffff', boxShadow: '0 0 0 3px rgba(59, 130, 246, 0.12)' }}>
            <Search size={14} style={{ color: '#3b82f6', flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Search chats..."
              value={chatsSearchQuery}
              onChange={(e) => setChatsSearchQuery(e.target.value)}
              style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', fontSize: '0.83rem', color: '#0f172a' }}
            />
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '0 8px 16px', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {chats
              .filter(c => !chatsSearchQuery.trim() || (c.title || '').toLowerCase().includes(chatsSearchQuery.toLowerCase()))
              .length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: '#94a3b8', fontSize: '0.83rem' }}>No chats found</div>
            ) : (
              chats
                .filter(c => !chatsSearchQuery.trim() || (c.title || '').toLowerCase().includes(chatsSearchQuery.toLowerCase()))
                .map(chat => {
                  const isActive = activeSessionId && (String(activeSessionId) === String(chat.id) || String(activeSessionId) === String(chat.conversation_id))
                  return (
                    <div
                      key={chat.id}
                      className="ws-sb-allchats-item"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        borderRadius: 8,
                        background: isActive ? '#eff6ff' : 'transparent',
                        transition: 'background 0.12s ease',
                        position: 'relative'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowAllChatsPanel(false)
                          handleNav()
                          navigate(`/dashboard?session=${chat.id}`)
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '8px 10px',
                          paddingRight: 32,
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          textAlign: 'left',
                          color: isActive ? '#2563eb' : '#334155',
                          fontSize: '0.84rem',
                          fontWeight: isActive ? 500 : 400
                        }}
                      >
                        <MessageSquare size={14} style={{ flexShrink: 0, color: isActive ? '#2563eb' : '#64748b' }} />
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                          {cleanChatTitle(chat.title)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="ws-sb-chat-delete-btn"
                        title="Delete chat"
                        aria-label="Delete chat"
                        onClick={(e) => handleDeleteChat(chat.id, e)}
                        style={{ right: 8, position: 'absolute' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )
                })
            )}
          </div>
        </div>
      )}

      {/* Invite Teammate Modal */}
      <SidebarInviteModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        inviteEmail={inviteEmail}
        setInviteEmail={setInviteEmail}
        inviteRole={inviteRole}
        setInviteRole={setInviteRole}
        roleDropdownOpen={roleDropdownOpen}
        setRoleDropdownOpen={setRoleDropdownOpen}
        inviting={inviting}
        onSubmit={handleInviteSubmit}
        onKeyDown={handleInviteKeyDown}
      />

      {/* Quick Actions Search Modal */}
      <SidebarSearchModal
        open={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        selectedIndex={selectedIndex}
        setSelectedIndex={setSelectedIndex}
        filteredSearchItems={filteredSearchItems}
        onExecuteItem={handleExecuteSearchItem}
        onKeyDown={handleSearchKeyDown}
      />
    </>
  )
}
