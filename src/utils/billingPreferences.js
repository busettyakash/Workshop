import api from '../api/client'

export const BILLING_PREFERENCES_KEY = 'ws_billing_preferences'
export const BILLING_PREFERENCES_OWNER_KEY = `${BILLING_PREFERENCES_KEY}_owner`

export function getActiveWorkspaceId() {
  if (typeof sessionStorage === 'undefined') return ''
  try {
    return sessionStorage.getItem('ws_active_workspace_id') || ''
  } catch {
    return ''
  }
}

export function getScopedBillingPreferencesKey(workspaceId = getActiveWorkspaceId()) {
  return workspaceId ? `${BILLING_PREFERENCES_KEY}:${workspaceId}` : BILLING_PREFERENCES_KEY
}

export const DEFAULT_BILLING_PREFERENCES = {
  currencySymbol: '₹ (INR)',
  defaultGstRate: '18',
  invoicePrefix: '',
  paymentTerms: 'Due on Receipt',
  footerNote: 'Thank you for your business! Terms & Conditions apply.',
}

export function extractCurrencyGlyph(currencySymbol) {
  const raw = String(currencySymbol || '').trim()
  if (!raw) return '₹'
  return raw.split(/\s+/)[0] || '₹'
}

export function normalizeBillingPreferences(saved) {
  const merged = {
    ...DEFAULT_BILLING_PREFERENCES,
    ...(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}),
  }
  const parsedGst = Number.parseFloat(merged.defaultGstRate)
  return {
    ...merged,
    currencyGlyph: extractCurrencyGlyph(merged.currencySymbol),
    defaultGstNumber: Number.isFinite(parsedGst) && parsedGst >= 0 ? parsedGst : 0,
    invoicePrefix: String(merged.invoicePrefix ?? '').trim(),
    paymentTerms: String(merged.paymentTerms || '').trim(),
    footerNote: String(merged.footerNote || '').trim(),
  }
}

export function getBillingPreferences() {
  let saved = null
  if (typeof localStorage !== 'undefined') {
    const scopedKey = getScopedBillingPreferencesKey()
    try {
      const raw = localStorage.getItem(scopedKey)
      if (raw) saved = JSON.parse(raw)
      if (!saved && scopedKey === BILLING_PREFERENCES_KEY) {
        const legacyRaw = localStorage.getItem(BILLING_PREFERENCES_KEY)
        if (legacyRaw) saved = JSON.parse(legacyRaw)
      }
    } catch {
      saved = null
    }
  }
  return normalizeBillingPreferences(saved)
}

const inFlightBillingSyncs = new Map()
const pendingBillingSaves = new Map()
const billingPrefsSyncRevisions = new Map()

export function getBillingPreferencesRevision(scopedKey = getScopedBillingPreferencesKey()) {
  return billingPrefsSyncRevisions.get(scopedKey) || 0
}

export async function waitForPendingBillingSave(scopedKey = getScopedBillingPreferencesKey()) {
  const pendingSave = pendingBillingSaves.get(scopedKey)
  if (pendingSave) {
    await pendingSave
  }
}

export function bumpBillingPreferencesRevision(scopedKey = getScopedBillingPreferencesKey()) {
  billingPrefsSyncRevisions.set(scopedKey, getBillingPreferencesRevision(scopedKey) + 1)
  inFlightBillingSyncs.delete(scopedKey)
}

export function trackBillingPreferencesSave(scopedKey, savePromise) {
  const wrapped = Promise.resolve(savePromise)
    .catch(() => null)
    .finally(() => {
      if (pendingBillingSaves.get(scopedKey) === wrapped) {
        pendingBillingSaves.delete(scopedKey)
      }
    })
  pendingBillingSaves.set(scopedKey, wrapped)
  return wrapped
}

export async function syncBillingPreferencesFromServer(force = false) {
  const workspaceId = getActiveWorkspaceId()
  const scopedKey = getScopedBillingPreferencesKey(workspaceId)

  if (!force && inFlightBillingSyncs.has(scopedKey)) {
    return inFlightBillingSyncs.get(scopedKey)
  }

  const syncPromise = (async () => {
    await waitForPendingBillingSave(scopedKey)
    const revisionBefore = getBillingPreferencesRevision(scopedKey)
    try {
      const res = await api.get('/auth/profile')
      if (getBillingPreferencesRevision(scopedKey) !== revisionBefore || getActiveWorkspaceId() !== workspaceId) {
        return getBillingPreferences()
      }
      const serverPrefs = res?.data?.billingPreferences
      if (
        serverPrefs &&
        typeof serverPrefs === 'object' &&
        !Array.isArray(serverPrefs) &&
        Object.keys(serverPrefs).length > 0
      ) {
        const merged = {
          ...DEFAULT_BILLING_PREFERENCES,
          ...serverPrefs,
        }
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(scopedKey, JSON.stringify(merged))
          } catch {
            // Ignore storage quota/access errors; still return normalized server prefs.
          }
        }
        return normalizeBillingPreferences(merged)
      }
      return getBillingPreferences()
    } catch {
      return null
    } finally {
      if (inFlightBillingSyncs.get(scopedKey) === syncPromise) {
        inFlightBillingSyncs.delete(scopedKey)
      }
    }
  })()

  inFlightBillingSyncs.set(scopedKey, syncPromise)
  return syncPromise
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

