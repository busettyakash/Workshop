import React, { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, X } from 'lucide-react'
import { useDialogA11y } from '../../hooks/useDialogA11y'

const GUIDE_STEPS = [
  {
    num: '1',
    title: 'Supplier & Buyer Details',
    body: 'Enter the supplier name, phone, city, and state. State and contact details are kept with the purchase record and used for GST reporting.',
  },
  {
    num: '2',
    title: 'Product Name & HSN/SAC Code',
    body: 'Enter your product name, then click "Search HSN/SAC" to pick the official 4, 6, or 8-digit code from the GST portal catalog (shown in green). If you are unsure, verify it on gst.gov.in or your supplier invoice.',
  },
  {
    num: '3',
    title: 'Unit of Measure & Package Quantity',
    body: 'Select the unit you buy and stock in (for example, Bags (kgs)). For container units, set Package Quantity to the size of 1 bag/box (e.g., 25 kgs, 50 kgs, or 100 kgs) — use the quick preset chips for convenience.',
  },
  {
    num: '4',
    title: 'Buying Price, Selling Price & Price Covers',
    body: 'Enter the Buying Price and My Selling Price along with Price Covers (the quantity that rate applies to). Example: ₹8,000 covering 100 kgs calculates ₹80.00 / kgs cost automatically.',
  },
  {
    num: '5',
    title: 'Initial Purchased Quantity & Stock Updates',
    body: 'Enter Initial Purchased Quantity for the total batch bought from the supplier. When editing later, use "Add New Stock to Inventory" to add incoming bags directly to live stock.',
  },
  {
    num: '6',
    title: 'Review, Save & Sync to Inventory',
    body: 'Click "Next: Review & Save" and save the batch as Pending. After verifying the details, change its status from Pending to Active, then click "Add to Products" (or bulk-select items on the Import Stock list) to sync them into live Products inventory for Billing and GSTR-1.',
  },
]

export default function ImportStockGuideButton({ variant = 'toolbar' }) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef(null)
  const dialogRef = useRef(null)
  const closeBtnRef = useRef(null)

  useDialogA11y({
    isOpen: open,
    dialogRef,
    initialFocusRef: closeBtnRef,
    restoreFocusRef: triggerRef,
    onClose: () => setOpen(false),
    focusableSelector: 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
  })

  const buttonClass = variant === 'journey' ? 'ws-journey-btn-secondary' : 'attio-btn'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={buttonClass}
        onClick={() => setOpen(true)}
        title="How to import stock step-by-step"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          whiteSpace: 'nowrap',
        }}
      >
        <BookOpen size={13} />
        Guide
      </button>

      {open && createPortal(
        <dialog
          open
          aria-modal="true"
          aria-labelledby="import-stock-guide-title"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false) }}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
          style={{
            position: 'fixed',
            inset: 0,
            width: '100vw',
            height: '100vh',
            maxWidth: 'none',
            maxHeight: 'none',
            margin: 0,
            border: 'none',
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1300,
            padding: 16,
          }}
        >
          <div
            ref={dialogRef}
            style={{
              background: '#fff',
              borderRadius: 12,
              width: '100%',
              maxWidth: 640,
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid #e2e8f0',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.16)',
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '16px 24px', borderBottom: '1px solid #e2e8f0' }}>
              <div>
                <h3 id="import-stock-guide-title" style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#0f172a' }}>
                  How to Import Stock
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                  Follow these steps to record a supplier batch accurately and sync it to live inventory.
                </p>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="Close import stock guide"
                onClick={() => setOpen(false)}
                style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: '#64748b', borderRadius: 6 }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {GUIDE_STEPS.map(step => (
                <div
                  key={step.num}
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'flex-start',
                    padding: '12px 14px',
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    background: '#f8fafc',
                  }}
                >
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      background: '#3d68f5',
                      color: '#fff',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      marginTop: 1,
                    }}
                  >
                    {step.num}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a' }}>{step.title}</div>
                    <div style={{ marginTop: 4, fontSize: '0.78rem', color: '#475569', lineHeight: 1.5 }}>{step.body}</div>
                  </div>
                </div>
              ))}

              <div
                style={{
                  marginTop: 4,
                  padding: '12px 14px',
                  borderRadius: 8,
                  border: '1px solid #bbf7d0',
                  background: '#f0fdf4',
                  fontSize: '0.78rem',
                  color: '#166534',
                  lineHeight: 1.5,
                }}
              >
                <strong>Quick Example (Basmati Rice):</strong> UOM = <strong>Bags (kgs)</strong>, Package Quantity = <strong>25 kgs</strong>, Buying Price = <strong>₹8,000</strong> covering <strong>100 kgs</strong> (₹80/kg), Selling Price = <strong>₹12,000</strong> covering <strong>100 kgs</strong> (₹120/kg), Initial Purchased Quantity = <strong>100 Bags</strong>.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 24px', borderTop: '1px solid #e2e8f0', fontSize: '0.75rem', color: '#64748b' }}>
              <span>HSN/SAC codes can be verified anytime on gst.gov.in</span>
              <button
                type="button"
                className="attio-btn"
                onClick={() => setOpen(false)}
                style={{ fontWeight: 600 }}
              >
                Got it
              </button>
            </div>
          </div>
        </dialog>,
        document.body
      )}
    </>
  )
}
