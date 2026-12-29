import React from 'react'

export function CollapseSidebarIcon({ size = 16, strokeWidth = 1.4, className = "" }) {
  return (
    <svg 
      aria-hidden="true"
      width={size} 
      height={size} 
      viewBox="0 0 18 18" 
      fill="none" 
      stroke="currentColor" 
      strokeWidth={strokeWidth} 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
    >
      <rect x="2" y="2" width="14" height="14" rx="3.5" />
      <line x1="6.5" y1="2" x2="6.5" y2="16" />
      <path d="M12.5 6.5L9.5 9L12.5 11.5" />
    </svg>
  )
}

export function ExpandSidebarIcon({ size = 16, strokeWidth = 1.4, className = "" }) {
  return (
    <svg 
      aria-hidden="true"
      width={size} 
      height={size} 
      viewBox="0 0 18 18" 
      fill="none" 
      stroke="currentColor" 
      strokeWidth={strokeWidth} 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
    >
      <rect x="2" y="2" width="14" height="14" rx="3.5" />
      <line x1="6" y1="2" x2="6" y2="16" />
      <line x1="3.5" y1="6.5" x2="4.5" y2="6.5" />
      <line x1="3.5" y1="8.5" x2="4.5" y2="8.5" />
      <line x1="9" y1="9" x2="14" y2="9" />
      <path d="M12 6.5L14.5 9L12 11.5" />
    </svg>
  )
}

/* ─────────────────────────────────────────────────────────────
   ATTIO-STYLE SIGNATURE SIDEBAR NAVIGATION ICONS
   Design parameters: 16x16 viewBox, 1.35-1.4 strokeWidth,
   smooth rounded squircle geometry, refined line details.
───────────────────────────────────────────────────────────── */

/** Attio Home: Peaked squircle with inner bottom dash */
export function HomeIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M2.5 6.8L8 2.5l5.5 4.3v5.2a1.8 1.8 0 0 1-1.8 1.8h-7.4a1.8 1.8 0 0 1-1.8-1.8V6.8z" />
      <line x1="6.2" y1="10.8" x2="9.8" y2="10.8" />
    </svg>
  )
}

/** Attio Tasks: Squircle badge with checkmark */
export function TasksIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="3.5" />
      <path d="M5.5 8.2l1.8 1.8 3.5-3.8" />
    </svg>
  )
}

/** Attio Notes: Clean folded sheet outline (no inner text lines) */
export function NotesIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 2.5h5.5l3.5 3.5V13a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13V4A1.5 1.5 0 0 1 4 2.5z" />
      <path d="M9.5 2.5v3.5h3.5" />
    </svg>
  )
}

/** Attio Emails: Rounded envelope with V-flap */
export function EmailsIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2" y="3.5" width="12" height="9" rx="2.5" />
      <path d="M2.5 5.5l5.5 3.5 5.5-3.5" />
    </svg>
  )
}

/** Attio Calls: Rounded video camera body and lens */
export function CallsIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2" y="4.5" width="8.2" height="7" rx="2.5" />
      <path d="M10.2 7.2l3.3-2v5.6l-3.3-2" />
    </svg>
  )
}

/** Attio Reports: Squircle container with 3 vertical bars */
export function ReportsIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="3.5" />
      <line x1="5.5" y1="9" x2="5.5" y2="10.5" />
      <line x1="8" y1="6" x2="8" y2="10.5" />
      <line x1="10.5" y1="7.5" x2="10.5" y2="10.5" />
    </svg>
  )
}

/** Attio Sequences / Send: Sleek paper airplane pointing top-right */
export function SequencesIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M2.5 7.2l11-4.7-4.7 11-2.5-4.3-3.8-2z" />
    </svg>
  )
}

/** Automations: Normal outline icon with two connected nodes in a loop */
export function AutomationsIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="4.5" cy="4.5" r="1.6" />
      <circle cx="11.5" cy="11.5" r="1.6" />
      <path d="M6.5 4.5h2.5a2 2 0 0 1 2 2v1.5" />
      <path d="M9.5 11.5h-2.5a2 2 0 0 1-2-2v-1.5" />
    </svg>
  )
}

/** Workflows: Solid orange rounded-square badge with connected loop nodes */
export function WorkflowsIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#f97316" />
      <circle cx="5.4" cy="5.4" r="1.75" fill="#ffffff" />
      <circle cx="12.6" cy="12.6" r="1.75" fill="#ffffff" />
      <path d="M7.6 5.4h2.8a2.2 2.2 0 0 1 2.2 2.2v1.6" stroke="#ffffff" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.4 12.6H7.6a2.2 2.2 0 0 1-2.2-2.2V8.8" stroke="#ffffff" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Billing: Solid blue rounded-square badge with filled white receipt glyph */
export function BillingIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#2563eb" />
      <rect x="5" y="4.2" width="8" height="9.6" rx="1.6" fill="#ffffff" />
      <rect x="6.7" y="6.4" width="4.6" height="1.1" rx="0.55" fill="#2563eb" />
      <rect x="6.7" y="8.6" width="4.6" height="1.1" rx="0.55" fill="#2563eb" />
      <rect x="6.7" y="10.8" width="2.8" height="1.1" rx="0.55" fill="#2563eb" />
    </svg>
  )
}

/** Products: Solid blue rounded-square badge with filled white box glyph */
export function ProductsIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#2563eb" />
      <path d="M9 3.8L13.5 6.3v5.4L9 14.2 4.5 11.7V6.3L9 3.8z" fill="#ffffff" />
      <path d="M9 9L13.5 6.3M9 9L4.5 6.3M9 9v5.2" stroke="#2563eb" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** People: Solid sky blue rounded-square badge with filled white user glyph */
export function PeopleIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#06b6d4" />
      <circle cx="9" cy="6.6" r="2.35" fill="#ffffff" />
      <path d="M4.6 13.6c0-2.15 1.95-3.6 4.4-3.6s4.4 1.45 4.4 3.6c0 .35-.25.6-.6.6H5.2c-.35 0-.6-.25-.6-.6z" fill="#ffffff" />
    </svg>
  )
}

/** Price History: Solid light purple rounded-square badge with filled white clock glyph */
export function PriceHistoryIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#8b5cf6" />
      <circle cx="9" cy="9" r="4.6" fill="#ffffff" />
      <path d="M9 6.3V9l2 1.3" stroke="#8b5cf6" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Quotes: Solid orange rounded-square badge with filled white document glyph */
export function QuotesIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#f97316" />
      <rect x="5" y="4.2" width="8" height="9.6" rx="1.6" fill="#ffffff" />
      <rect x="6.7" y="6.4" width="4.6" height="1.1" rx="0.55" fill="#f97316" />
      <rect x="6.7" y="8.6" width="4.6" height="1.1" rx="0.55" fill="#f97316" />
      <rect x="6.7" y="10.8" width="2.8" height="1.1" rx="0.55" fill="#f97316" />
    </svg>
  )
}

/** Orders: Solid light blue rounded-square badge with filled white bag glyph */
export function OrdersIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#0ea5e9" />
      <path d="M6.9 8.1V6.3a2.1 2.1 0 0 1 4.2 0v1.8" stroke="#ffffff" strokeWidth="1.35" strokeLinecap="round" />
      <rect x="4.8" y="7.9" width="8.4" height="6.2" rx="1.6" fill="#ffffff" />
    </svg>
  )
}

/** Paid: Solid green rounded-square badge with filled white check glyph */
export function PaidIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#16a34a" />
      <circle cx="9" cy="9" r="4.6" fill="#ffffff" />
      <path d="M6.8 9.1l1.5 1.5 3-3.2" stroke="#16a34a" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Unpaid: Solid orange rounded-square badge with filled white X glyph */
export function UnpaidIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#f97316" />
      <circle cx="9" cy="9" r="4.6" fill="#ffffff" />
      <path d="M7.2 7.2l3.6 3.6M10.8 7.2l-3.6 3.6" stroke="#f97316" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

/** Import Stock: Solid blue rounded-square badge with filled white upload glyph */
export function ImportStockIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#2563eb" />
      <rect x="4.5" y="11.8" width="9" height="1.8" rx="0.9" fill="#ffffff" />
      <path d="M9 4.4v6.2M6.4 6.9L9 4.3l2.6 2.6" stroke="#ffffff" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Profit Margin: Solid orange rounded-square badge with crisp trend arrow */
export function ProfitMarginIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#f97316" />
      <path d="M4.6 11.8L7.6 8.8l2.2 2.1L13.2 6.8" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.6 6.8h2.6v2.6" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Settings Gear */
export function SettingsIcon({ size = 16, strokeWidth = 1.35, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1" />
    </svg>
  )
}

/** Reports Overview: Solid light purple rounded-square badge with 4-panel dashboard grid */
export function ReportsOverviewIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#8b5cf6" />
      <rect x="4.1" y="4.1" width="4.2" height="4.2" rx="1.15" fill="#ffffff" />
      <rect x="9.7" y="4.1" width="4.2" height="4.2" rx="1.15" fill="#ffffff" />
      <rect x="4.1" y="9.7" width="4.2" height="4.2" rx="1.15" fill="#ffffff" />
      <rect x="9.7" y="9.7" width="4.2" height="4.2" rx="1.15" fill="#ffffff" />
    </svg>
  )
}

/** Sales Report: Solid green rounded-square badge with ascending bars & trend arrow */
export function SalesReportIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#16a34a" />
      <rect x="4.4" y="10.4" width="2.2" height="3.5" rx="0.7" fill="#ffffff" />
      <rect x="7.9" y="8.4" width="2.2" height="5.5" rx="0.7" fill="#ffffff" />
      <rect x="11.4" y="6.2" width="2.2" height="7.7" rx="0.7" fill="#ffffff" />
      <path d="M4.6 7.8L8.1 5.3l2.2 1.4 3.1-2.5" stroke="#ffffff" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Purchase Report: Solid light blue rounded-square badge with filled white inbound bag glyph */
export function PurchaseReportIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#0ea5e9" />
      <path d="M6.9 7.8V6.1a2.1 2.1 0 0 1 4.2 0v1.7" stroke="#ffffff" strokeWidth="1.35" strokeLinecap="round" />
      <rect x="4.8" y="7.6" width="8.4" height="6.3" rx="1.6" fill="#ffffff" />
      <path d="M9 9.2v3.1M7.6 11l1.4 1.4 1.4-1.4" stroke="#0ea5e9" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Payments: Solid orange rounded-square badge with filled white card glyph */
export function PaymentsIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect width="18" height="18" rx="5" fill="#f97316" />
      <rect x="4" y="5.1" width="10" height="7.8" rx="1.6" fill="#ffffff" />
      <rect x="4" y="7.1" width="10" height="1.5" fill="#f97316" />
      <rect x="5.8" y="10.2" width="3" height="1.1" rx="0.55" fill="#f97316" />
    </svg>
  )
}

/** Balance Overview: Coral-red wallet glyph for Billing & Reports stat cards */
export function BalanceWalletIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <path d="M4.2 5.2l7.4-1.7a1.3 1.3 0 0 1 1.6 1.27V5.4H4.2a1.2 1.2 0 0 1 0-.2z" fill="#e5532d" opacity="0.82" />
      <rect x="2.2" y="5" width="13.6" height="9.8" rx="2.6" fill="#e5532d" />
      <rect x="9.6" y="8.6" width="4.4" height="2.6" rx="1.3" fill="#ffffff" />
      <circle cx="11.1" cy="9.9" r="0.65" fill="#e5532d" />
    </svg>
  )
}

export function FilledClockIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="7" fill="#d97706" />
      <path d="M9 5.3v3.9l2.6 1.6" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function FilledTrendIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2.5" width="14" height="13" rx="3" fill="#2563eb" />
      <path d="M5 11.4l2.7-2.7 2 1.9L13 6.8" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.6 6.8H13v2.4" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function FilledReceiptIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <path d="M4.2 2.4h9.6a1.1 1.1 0 0 1 1.1 1.1v11.6c0 .4-.45.62-.77.38l-1.58-1.18a.7.7 0 0 0-.84 0l-1.29.96a.7.7 0 0 1-.84 0l-1.29-.96a.7.7 0 0 0-.84 0l-1.29.96a.7.7 0 0 1-.84 0l-1.58-1.18a.7.7 0 0 0-.11-.07V3.5a1.1 1.1 0 0 1 1.1-1.1z" fill="#475569" />
      <rect x="6" y="6.1" width="6" height="1.4" rx="0.7" fill="#ffffff" />
      <rect x="6" y="9" width="4.2" height="1.4" rx="0.7" fill="#ffffff" />
    </svg>
  )
}

export function FilledCheckIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="7" fill="#16a34a" />
      <path d="M5.8 9.2l2.1 2.1 4.4-4.5" stroke="#ffffff" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function FilledChartIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2.5" width="14" height="13" rx="3" fill="#7c3aed" />
      <rect x="5" y="9.4" width="2" height="3.6" rx="0.8" fill="#ffffff" />
      <rect x="8" y="6.2" width="2" height="6.8" rx="0.8" fill="#ffffff" />
      <rect x="11" y="7.8" width="2" height="5.2" rx="0.8" fill="#ffffff" />
    </svg>
  )
}

export function FilledTargetIcon({ size = 18, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="7" fill="#d97706" />
      <circle cx="9" cy="9" r="4.1" fill="#ffffff" />
      <circle cx="9" cy="9" r="2.1" fill="#d97706" />
    </svg>
  )
}
