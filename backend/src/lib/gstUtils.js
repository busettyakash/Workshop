// Indian GST state/UT codes (first 2 digits of GSTIN)
export const GST_STATE_CODES = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Before Division)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
}

const STATE_NAME_TO_CODE = Object.entries(GST_STATE_CODES).reduce((acc, [code, name]) => {
  acc[name.toLowerCase()] = code
  return acc
}, {})

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const HSN_RE = /^(?:\d{4}|\d{6}|\d{8})$/
const B2CL_THRESHOLD_LEGACY = 250000
const B2CL_THRESHOLD_CURRENT = 100000

export function normalizeGstin(raw) {
  return String(raw || '').trim().toUpperCase()
}

export function validateGstin(raw) {
  const clean = normalizeGstin(raw)
  if (!clean) return false
  if (!GSTIN_RE.test(clean)) return false
  return Boolean(GST_STATE_CODES[clean.slice(0, 2)])
}

export function extractStateCodeFromGstin(raw) {
  const clean = normalizeGstin(raw)
  if (clean.length < 2) return null
  const code = clean.slice(0, 2)
  return GST_STATE_CODES[code] ? code : null
}

function normalizeStateName(stateOrCode) {
  return String(stateOrCode || '')
    .replace(/&amp;/gi, '&')
    .replaceAll('&', ' and ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function resolveStateCode(stateOrCode) {
  const raw = String(stateOrCode || '').trim()
  if (!raw) return null
  const padded = /^\d{1,2}$/.test(raw) ? raw.padStart(2, '0') : null
  if (padded && GST_STATE_CODES[padded]) return padded
  const normalized = normalizeStateName(raw)
  return Object.hasOwn(STATE_NAME_TO_CODE, normalized) ? STATE_NAME_TO_CODE[normalized] : null
}

export function resolvePlaceOfSupply({ sellerGstin, buyerGstin, sellerState, buyerState, explicitPlaceOfSupply } = {}) {
  const sellerCode = extractStateCodeFromGstin(sellerGstin) || resolveStateCode(sellerState)
  const explicitPosCode = resolveStateCode(explicitPlaceOfSupply)
  const validBuyerCode = validateGstin(buyerGstin) ? extractStateCodeFromGstin(buyerGstin) : null
  const buyerCode = explicitPosCode || validBuyerCode || resolveStateCode(buyerState) || sellerCode
  const supplyType = sellerCode && buyerCode && sellerCode !== buyerCode ? 'inter' : 'intra'
  return {
    sellerStateCode: sellerCode,
    placeOfSupply: buyerCode,
    supplyType,
  }
}

export function classifyInvoiceType({ buyerGstin, supplyType, invoiceTotal, isExport = false, period = '' } = {}) {
  if (isExport) return 'EXPORT'
  if (validateGstin(buyerGstin)) return 'B2B'
  const cleanPeriod = /^\d{4}-\d{2}$/.test(String(period || '').trim()) ? String(period).trim() : ''
  const threshold = cleanPeriod && cleanPeriod < '2024-08' ? B2CL_THRESHOLD_LEGACY : B2CL_THRESHOLD_CURRENT
  if (supplyType === 'inter' && Number(invoiceTotal || 0) > threshold) {
    return 'B2CL'
  }
  return 'B2CS'
}

function roundMoney(value) {
  const num = Number(value || 0)
  if (!Number.isFinite(num) || num === 0) return 0
  const sign = num < 0 ? -1 : 1
  const abs = Math.abs(num)
  // Exponent-shift rounding avoids binary-float artifacts like 10.075 -> 10.07
  const shifted = Number(`${abs.toPrecision(15)}e+2`)
  return sign * Number(`${Math.round(shifted)}e-2`)
}

export function splitGstTax({ taxableAmount = 0, taxRate = 0, taxAmount = null, supplyType = 'intra', cessAmount = 0 } = {}) {
  const rate = Number(taxRate || 0)
  const computedTotal = taxAmount !== null && taxAmount !== undefined
    ? roundMoney(taxAmount)
    : roundMoney((Number(taxableAmount || 0) * rate) / 100)
  const normalizedSupply = supplyType === 'inter' ? 'inter' : 'intra'

  if (normalizedSupply === 'inter') {
    return {
      supplyType: 'inter',
      taxAmount: computedTotal,
      cgst: 0,
      sgst: 0,
      igst: computedTotal,
      cess: roundMoney(cessAmount),
    }
  }

  // Split intra-state tax 50/50 using integer paisa so cgst + sgst equals taxAmount exactly (odd paisa -> SGST)
  const totalPaisa = Math.round(computedTotal * 100)
  const cgstPaisa = Math.floor(totalPaisa / 2)
  const sgstPaisa = totalPaisa - cgstPaisa
  return {
    supplyType: 'intra',
    taxAmount: totalPaisa / 100,
    cgst: cgstPaisa / 100,
    sgst: sgstPaisa / 100,
    igst: 0,
    cess: roundMoney(cessAmount),
  }
}

// Intentional design: UQC codes are resolved dynamically from the workspace's `uoms` table
// (no hardcoded UQC code/alias maps or name truncation) so each business controls its own units.
// Falls back to 'OTH' when a unit is empty or has no explicit workspace mapping.
export function mapUnitToUqc(unit, workspaceUomMap = null) {
  const clean = String(unit || '').trim()
  if (!clean) return 'OTH'
  if (workspaceUomMap instanceof Map) {
    const matched = workspaceUomMap.get(clean.toLowerCase())
    if (matched) return String(matched).trim().toUpperCase().slice(0, 3)
  }
  return 'OTH'
}

export function validateHsnCode(hsn) {
  const clean = String(hsn || '').trim()
  if (!clean) return false
  return HSN_RE.test(clean)
}

/**
 * Shared optional HSN/SAC validator for create/update routes and tools.
 * Returns { value: string|null, error: string|null }.
 * - undefined / null / '' -> { value: null, error: null }
 * - non-empty non-4/6/8-digit -> { value: null, error: '...' }
 */
export function parseAndValidateHsn(rawValue) {
  const trimmed = String(rawValue ?? '').trim()
  if (!trimmed) return { value: null, error: null }
  const digitsOnly = trimmed.replace(/\D/g, '')
  if (digitsOnly !== trimmed || !HSN_RE.test(digitsOnly)) {
    return { value: null, error: 'HSN/SAC code must be a valid 4, 6, or 8-digit number.' }
  }
  return { value: digitsOnly, error: null }
}

export function formatGstFilingPeriod(periodStr) {
  // Converts "YYYY-MM" -> "MMYYYY" as required by the GSTN offline JSON format
  const match = /^(\d{4})-(\d{2})$/.exec(String(periodStr || '').trim())
  if (!match) return null
  return `${match[2]}${match[1]}`
}
