import crypto from 'node:crypto'
import { query } from './db.js'
import redis from './redis.js'
import { ensureSchemaOnce } from './schemaReady.js'
import {
  getMemoryCache,
  setMemoryCache,
  deleteMemoryCache,
  getCached,
  setCached,
  deleteCached,
} from './fastCache.js'

export const BILL_NUMBER_MAX_LENGTH = 50
export const MAX_INVOICE_PREFIX_SUFFIX_DIGITS = 6
export const MAX_INVOICE_PREFIX_LENGTH = BILL_NUMBER_MAX_LENGTH - MAX_INVOICE_PREFIX_SUFFIX_DIGITS

const prefixCacheGen = new Map()
const recentReservedNumbers = new Map()

function rememberReservedNumber(billNumber) {
  const now = Date.now()
  if (recentReservedNumbers.size > 500) {
    for (const [k, exp] of recentReservedNumbers) {
      if (exp <= now) recentReservedNumbers.delete(k)
    }
  }
  const existingExp = recentReservedNumbers.get(billNumber)
  if (existingExp && existingExp > now) return false
  recentReservedNumbers.set(billNumber, now + 60_000)
  return true
}

function ensureBillingPreferencesColumn() {
  return ensureSchemaOnce('shop_profiles_billing_preferences', async () => {
    await query(
      `ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS billing_preferences JSONB DEFAULT '{}'::jsonb`
    )
  })
}

export function normalizeInvoicePrefix(raw) {
  return String(raw ?? '').trim()
}

export function validateInvoicePrefix(raw) {
  const cleaned = normalizeInvoicePrefix(raw)
  if (cleaned.length > MAX_INVOICE_PREFIX_LENGTH) {
    return {
      ok: false,
      value: cleaned,
      error: `Invoice number prefix must be ${MAX_INVOICE_PREFIX_LENGTH} characters or fewer so generated bill numbers fit within ${BILL_NUMBER_MAX_LENGTH} characters.`,
    }
  }
  return { ok: true, value: cleaned, error: null }
}

export function clearInvoicePrefixCache(userId) {
  const wsId = String(userId || '').trim()
  if (!wsId) return Promise.resolve()
  prefixCacheGen.set(wsId, (prefixCacheGen.get(wsId) || 0) + 1)
  deleteMemoryCache(`invoice_prefix:${wsId}`)
  return deleteCached(redis, `invoice_prefix:${wsId}`)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getWorkspaceInvoicePrefix(userId, dbQuery = query) {
  const wsId = String(userId || '').trim()
  if (!wsId) return ''

  const cacheKey = `invoice_prefix:${wsId}`
  const memHit = getMemoryCache(cacheKey)
  if (typeof memHit === 'string') return memHit

  const redisHit = await getCached(redis, cacheKey, 150).catch(() => null)
  if (typeof redisHit === 'string') return redisHit

  const genBefore = prefixCacheGen.get(wsId) || 0
  const isEmailKey = wsId.includes('@')
  if (!isEmailKey && !UUID_RE.test(wsId)) {
    return ''
  }
  const sql = isEmailKey
    ? `SELECT billing_preferences->>'invoicePrefix' AS invoice_prefix
       FROM shop_profiles
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`
    : `SELECT billing_preferences->>'invoicePrefix' AS invoice_prefix
       FROM shop_profiles
       WHERE user_id = $1
       LIMIT 1`
  let res
  try {
    res = await dbQuery(sql, [wsId])
  } catch (err) {
    if (err?.code === '42703' && dbQuery === query) {
      await ensureBillingPreferencesColumn()
      res = await dbQuery(sql, [wsId])
    } else {
      throw err
    }
  }
  const prefix = normalizeInvoicePrefix(res?.rows?.[0]?.invoice_prefix)
  if ((prefixCacheGen.get(wsId) || 0) === genBefore) {
    if (process.env.VERCEL) {
      await setCached(redis, cacheKey, JSON.stringify(prefix), 30).catch(() => { })
    } else {
      // setMemoryCache parses string values with JSON.parse, so JSON.stringify preserves "", "TAX-", and "123" as strings.
      setMemoryCache(cacheKey, JSON.stringify(prefix), 30)
      void setCached(redis, cacheKey, JSON.stringify(prefix), 30).catch(() => { })
    }
  }
  return prefix
}

export function generateBillNumber(prefix, digits = 5) {
  const check = validateInvoicePrefix(prefix)
  if (!check.ok) {
    throw new Error(check.error)
  }
  const safeDigits = Math.max(1, Number(digits) || 5)
  const min = 10 ** (safeDigits - 1)
  const max = 10 ** safeDigits
  return `${check.value}${crypto.randomInt(min, max)}`
}

// Balanced intentionally: avoids creating a reservation table or burning Redis commands per bill,
// combining in-process reservation, pg_advisory_xact_lock (in tx), and an indexed bills lookup.
export async function generateWorkspaceBillNumber(userId, digits = 6, dbQuery = query) {
  const prefix = await getWorkspaceInvoicePrefix(userId, dbQuery)
  for (let attempts = 0; attempts < 10; attempts++) {
    const candidate = generateBillNumber(prefix, digits)
    if (!rememberReservedNumber(candidate)) continue
    if (dbQuery !== query) {
      await dbQuery('SELECT pg_advisory_xact_lock(hashtext($1))', [`bill_number:${candidate}`]).catch(() => { })
    }
    const existing = await dbQuery('SELECT 1 FROM bills WHERE bill_number = $1 LIMIT 1', [candidate])
    if (!existing.rows.length) {
      return candidate
    }
  }
  throw new Error('Unable to generate a unique invoice number. Please retry.')
}
