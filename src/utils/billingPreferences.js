export const BILLING_PREFERENCES_KEY = 'ws_billing_preferences'

export const DEFAULT_BILLING_PREFERENCES = {
  currencySymbol: '₹ (INR)',
  defaultGstRate: '18',
  invoicePrefix: 'INV-',
  paymentTerms: 'Due on Receipt',
  footerNote: 'Thank you for your business! Terms & Conditions apply.',
}

export function extractCurrencyGlyph(currencySymbol) {
  const raw = String(currencySymbol || '').trim()
  if (!raw) return '₹'
  return raw.split(/\s+/)[0] || '₹'
}

export function getBillingPreferences() {
  let saved = null
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(BILLING_PREFERENCES_KEY)
      if (raw) saved = JSON.parse(raw)
    } catch {
      saved = null
    }
  }
  const merged = {
    ...DEFAULT_BILLING_PREFERENCES,
    ...(saved && typeof saved === 'object' ? saved : {}),
  }
  const parsedGst = Number.parseFloat(merged.defaultGstRate)
  return {
    ...merged,
    currencyGlyph: extractCurrencyGlyph(merged.currencySymbol),
    defaultGstNumber: Number.isFinite(parsedGst) && parsedGst >= 0 ? parsedGst : 0,
    invoicePrefix: String(merged.invoicePrefix || 'INV-').trim() || 'INV-',
    paymentTerms: String(merged.paymentTerms || '').trim(),
    footerNote: String(merged.footerNote || '').trim(),
  }
}

let cachedBillingView = null

export function getCachedBillingView() {
  return cachedBillingView
}

export function setCachedBillingView(view) {
  cachedBillingView = view
}

export function clearBillingViewCache() {
  cachedBillingView = null
}

