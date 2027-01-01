// Matches backend/src/lib/gstUtils.js GSTIN_RE (enforces 14th character 'Z')
const GSTIN_CODE_RE = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

const STATE_NAME_TO_CODE = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  'punjab': '03',
  'chandigarh': '04',
  'uttarakhand': '05',
  'haryana': '06',
  'delhi': '07',
  'rajasthan': '08',
  'uttar pradesh': '09',
  'bihar': '10',
  'sikkim': '11',
  'arunachal pradesh': '12',
  'nagaland': '13',
  'manipur': '14',
  'mizoram': '15',
  'tripura': '16',
  'meghalaya': '17',
  'assam': '18',
  'west bengal': '19',
  'jharkhand': '20',
  'odisha': '21',
  'chhattisgarh': '22',
  'madhya pradesh': '23',
  'gujarat': '24',
  'dadra and nagar haveli and daman and diu': '26',
  'maharashtra': '27',
  'karnataka': '29',
  'goa': '30',
  'lakshadweep': '31',
  'kerala': '32',
  'tamil nadu': '33',
  'puducherry': '34',
  'andaman and nicobar islands': '35',
  'telangana': '36',
  'andhra pradesh': '37',
  'ladakh': '38',
  'other territory': '97',
}

const VALID_STATE_CODES = new Set([...Object.values(STATE_NAME_TO_CODE), '28'])

export function extractCodeFromGstin(raw) {
  const clean = String(raw || '').trim().toUpperCase()
  const match = GSTIN_CODE_RE.exec(clean)
  return match && VALID_STATE_CODES.has(match[1]) ? match[1] : null
}

export function resolveStateCode(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  if (/^\d{1,2}$/.test(text)) {
    const padded = text.padStart(2, '0')
    return VALID_STATE_CODES.has(padded) ? padded : null
  }
  const normalized = text.toLowerCase().replace(/&amp;/gi, '&').replaceAll('&', ' and ').replace(/\s+/g, ' ').trim()
  return Object.hasOwn(STATE_NAME_TO_CODE, normalized) ? STATE_NAME_TO_CODE[normalized] : null
}

export function resolveInvoiceTaxSplit({
  taxAmount = 0,
  taxRate = 0,
  sellerGstin = '',
  sellerState = '',
  buyerGstin = '',
  buyerState = '',
  templateFields = null,
} = {}) {
  const tf = (templateFields && typeof templateFields === 'object') ? templateFields : {}
  const sellerCode = extractCodeFromGstin(sellerGstin) || resolveStateCode(sellerState)
  const explicitPosCode = resolveStateCode(tf.place_of_supply)
  const rawBuyerState =
    buyerState ||
    tf.customer_state ||
    tf.customer_state_code ||
    tf.customerState ||
    tf.customerStateCode ||
    ''
  const buyerCode = explicitPosCode || extractCodeFromGstin(buyerGstin || tf.customer_gstin) || resolveStateCode(rawBuyerState) || sellerCode
  const isInterState = Boolean(sellerCode && buyerCode && sellerCode !== buyerCode)

  const totalPaisa = Math.round((Math.max(0, Number(taxAmount || 0)) + Number.EPSILON) * 100)
  const rate = Number(taxRate || 0)
  const halfRateStr = rate > 0 ? (rate / 2).toFixed(2).replace(/\.00$/, '') : '0'
  const fullRateStr = rate > 0 ? Number(rate).toFixed(2).replace(/\.00$/, '') : '0'

  if (isInterState) {
    return {
      isInterState: true,
      supplyType: 'inter',
      sellerStateCode: sellerCode,
      placeOfSupply: buyerCode,
      cgst: 0,
      sgst: 0,
      igst: totalPaisa / 100,
      halfTaxRate: '0',
      fullTaxRate: fullRateStr,
    }
  }

  const cgstPaisa = Math.floor(totalPaisa / 2)
  const sgstPaisa = totalPaisa - cgstPaisa
  return {
    isInterState: false,
    supplyType: 'intra',
    sellerStateCode: sellerCode,
    placeOfSupply: buyerCode,
    cgst: cgstPaisa / 100,
    sgst: sgstPaisa / 100,
    igst: 0,
    halfTaxRate: halfRateStr,
    fullTaxRate: fullRateStr,
  }
}

/**
 * Validate a product's HSN/SAC code (4, 6, or 8 digits, preserving any leading zeros already present).
 * Does not synthesize leading zeros for odd digit counts.
 */
export function getOfficialHsnInfo(rawCode) {
  const clean = String(rawCode || '').replace(/\D/g, '')
  if (!/^\d{4}(\d{2}(\d{2})?)?$/.test(clean)) return null
  return { code: clean }
}
