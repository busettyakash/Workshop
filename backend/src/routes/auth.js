import { Router } from 'express'
import { tryObservabilityLogin } from './observability.js'
import { setRequestUser } from '../lib/requestContext.js'
import insforge from '../lib/insforge.js'
import pool, { query, querySerial } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import redis from '../lib/redis.js'
import { deleteCached, deleteCachedPattern, getCached, setCached, getMemoryCache, setMemoryCache, deleteMemoryCache } from '../lib/fastCache.js'
import { clearInvoicePrefixCache, validateInvoicePrefix } from '../lib/invoicePrefix.js'
import { sendEmail } from '../lib/smtp.js'
import {
  getOtpTemplate,
  getPasswordResetOtpTemplate,
  getInviteEmailTemplate,
} from '../utils/emailTemplates.js'
import jwt from 'jsonwebtoken'
import { createHash, createPublicKey, randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { requireAuth, requireOwnerOrAdmin, invalidateRevocationCheck } from '../middleware/auth.js'
import { apiLimiter, authLimiter, strictAuthLimiter } from '../middleware/rateLimit.js'

// ─────────────────────────────────────────────
//  Constants & Security Config
// ─────────────────────────────────────────────

const OTP_TTL_SECONDS = 300
const OTP_COOLDOWN_SECONDS = 60
const OTP_SEND_LOCK_SECONDS = 30
const OTP_MAX_ATTEMPTS = 5
const getGoogleClientId = () => String(process.env.GOOGLE_CLIENT_ID || '').trim()
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com'])
let googleCertsCache = { keysByKid: null, expiresAt: 0 }
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' || process.env.VERCEL ? null : 'dev_secret')
if ((process.env.NODE_ENV === 'production' || process.env.VERCEL) && !JWT_SECRET) {
  throw new Error('FATAL SECURITY ERROR: JWT_SECRET environment variable is required in production.')
}

// ─────────────────────────────────────────────
//  Password Hashing & Verification (scrypt)
// ─────────────────────────────────────────────

export function hashPassword(password) {
  if (!password) return null
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `scrypt:${salt}:${hash}`
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash) return false
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':')
    if (parts.length !== 3) return false
    const salt = parts[1]
    const key = parts[2]
    try {
      const derivedKey = scryptSync(password, salt, 64).toString('hex')
      return timingSafeEqual(Buffer.from(derivedKey, 'hex'), Buffer.from(key, 'hex'))
    } catch {
      return false
    }
  }
  // Legacy plaintext check (will be transparently upgraded to scrypt upon login)
  return storedHash === password
}

// ─────────────────────────────────────────────
//  In-memory fallback (used when Redis is down)
// ─────────────────────────────────────────────

const memoryStore = new Map()   // OTP / cooldown values
const pendingOtpSends = new Set()  // send-lock fallback

// ─────────────────────────────────────────────
//  Router
// ─────────────────────────────────────────────

const router = Router()

// ─────────────────────────────────────────────
//  Schema bootstrap (runs once at startup)
// ─────────────────────────────────────────────

async function ensureWorkspaceTable() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'workspace_members'
         AND column_name = 'permissions') AS wm_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'shop_profiles'
         AND column_name IN ('password','first_name','last_name','phone','gstin','address','logo_url','avatar_url','workspace_handle','billing_country','referral_source','usage_type','billing_preferences')) AS sp_cols
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.wm_col) === 1 && Number(row?.sp_cols) === 13) {
    return
  }

  // Batch all table creation, column alters, and index checks into a single query (1 connection & 1 round-trip)
  await query(`
    CREATE TABLE IF NOT EXISTS workspace_members (
      id SERIAL PRIMARY KEY,
      workspace_owner_id TEXT NOT NULL,
      member_email TEXT NOT NULL,
      role TEXT DEFAULT 'Member',
      permissions JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (workspace_owner_id, member_email)
    );
    ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
    ALTER TABLE workspace_members FORCE ROW LEVEL SECURITY;

    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS password TEXT;
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS first_name VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS last_name VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS gstin VARCHAR(50);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS logo_url TEXT;
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS workspace_handle VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS billing_country VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS referral_source VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS usage_type VARCHAR(100);
    ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS billing_preferences JSONB DEFAULT '{}'::jsonb;

    CREATE INDEX IF NOT EXISTS idx_workspace_members_member_email ON workspace_members (LOWER(member_email));
    CREATE INDEX IF NOT EXISTS idx_workspace_members_owner_id ON workspace_members (workspace_owner_id);
    CREATE INDEX IF NOT EXISTS idx_shop_profiles_email ON shop_profiles (LOWER(email));
    CREATE INDEX IF NOT EXISTS idx_products_user_id ON products (user_id);
    CREATE INDEX IF NOT EXISTS idx_bills_user_id ON bills (user_id);
  `).catch(err => {
    console.error('[DB] Error ensuring workspace tables and indexes:', err.message)
    throw err
  })
}

router.use(authLimiter)
router.use(async (_req, _res, next) => {
  try {
    await ensureSchemaOnce('auth_workspace', ensureWorkspaceTable)
    next()
  } catch (err) {
    console.warn('[DB Init Warning]', err.message)
    next()
  }
})

// ─────────────────────────────────────────────
//  Utility helpers
// ─────────────────────────────────────────────

function normalizeEmail(email = '') {
  return String(email).trim().toLowerCase()
}

function normalizeOtp(otp = '') {
  return String(otp).replace(/\D/g, '').slice(0, 6)
}

function generateOtp() {
  return randomInt(100000, 1000000).toString()
}

/** Derive a deterministic UUID-like local user ID from an email address */
function getLocalUserId(email = '') {
  const hash = scryptSync(normalizeEmail(email), 'workshop-local-uid-salt', 16).toString('hex')
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-')
}

/** Sign a local workshop JWT for the given user payload */
function signLocalJwt(payload) {
  return jwt.sign({ ...payload, iss: 'workshop-local' }, JWT_SECRET, { expiresIn: '7d' })
}

export function validateGoogleTokenClaims(payload, expectedClientId = getGoogleClientId()) {
  if (!expectedClientId) {
    throw new Error('Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_ID)')
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid Google token payload')
  }
  if (!GOOGLE_ISSUERS.has(String(payload.iss || ''))) {
    throw new Error('Untrusted Google token issuer')
  }
  const audMatches = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedClientId)
    : payload.aud === expectedClientId
  if (!audMatches) {
    throw new Error('Google token audience mismatch')
  }
  if (payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new Error('Google account email is not verified')
  }
  const email = normalizeEmail(payload.email)
  if (!email) {
    throw new Error('Google account did not provide an email address')
  }
  const fullName = String(payload.name || '').trim()
  const firstName = String(payload.given_name || fullName.split(/\s+/)[0] || '').trim()
  const lastName = String(payload.family_name || fullName.split(/\s+/).slice(1).join(' ') || '').trim()
  return {
    email,
    firstName,
    lastName,
    avatarUrl: typeof payload.picture === 'string' ? payload.picture.trim() : '',
    googleSub: String(payload.sub || '')
  }
}

async function fetchGooglePublicKeys(forceRefresh = false) {
  const now = Date.now()
  if (!forceRefresh && googleCertsCache.keysByKid && googleCertsCache.expiresAt > now) {
    return googleCertsCache.keysByKid
  }
  const resp = await fetch(GOOGLE_JWKS_URL)
  if (!resp.ok) {
    throw new Error(`Failed to load Google public keys (${resp.status})`)
  }
  const data = await resp.json()
  const keysByKid = new Map()
  for (const jwk of Array.isArray(data?.keys) ? data.keys : []) {
    if (jwk?.kid) {
      keysByKid.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }))
    }
  }
  const cacheControl = resp.headers.get('cache-control') || ''
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl)
  const ttlMs = maxAgeMatch ? Math.max(60, Number.parseInt(maxAgeMatch[1], 10)) * 1000 : 3600 * 1000
  googleCertsCache = { keysByKid, expiresAt: now + ttlMs }
  return keysByKid
}

async function verifyGoogleIdToken(credential) {
  const clientId = getGoogleClientId()
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_ID)')
  }
  if (!credential || typeof credential !== 'string') {
    throw new Error('Missing Google credential token')
  }
  const decoded = jwt.decode(credential, { complete: true })
  const kid = decoded?.header?.kid
  if (!kid) {
    throw new Error('Invalid Google ID token header')
  }
  let keys = await fetchGooglePublicKeys(false)
  let pubKey = keys.get(kid)
  if (!pubKey) {
    keys = await fetchGooglePublicKeys(true)
    pubKey = keys.get(kid)
  }
  if (!pubKey) {
    throw new Error('Unable to match Google signing key')
  }
  const verifiedPayload = jwt.verify(credential, pubKey, {
    algorithms: ['RS256'],
    audience: clientId,
    issuer: ['https://accounts.google.com', 'accounts.google.com']
  })
  return validateGoogleTokenClaims(verifiedPayload, clientId)
}

async function verifyGoogleAccessToken(accessToken) {
  const clientId = getGoogleClientId()
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_ID)')
  }
  if (!accessToken || typeof accessToken !== 'string') {
    throw new Error('Missing Google access token')
  }
  const [tokenInfoResp, userInfoResp] = await Promise.all([
    fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`),
    fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` }
    })
  ])

  if (!tokenInfoResp.ok) {
    throw new Error('Invalid or expired Google access token')
  }
  const tokenInfo = await tokenInfoResp.json()
  const tokenAud = String(tokenInfo.aud || tokenInfo.azp || '')
  if (tokenAud !== clientId) {
    throw new Error('Google token audience mismatch')
  }
  if (!userInfoResp.ok) {
    throw new Error('Unable to load Google user profile')
  }
  const profile = await userInfoResp.json()
  return validateGoogleTokenClaims({
    iss: 'https://accounts.google.com',
    aud: tokenAud,
    email_verified: profile.email_verified ?? tokenInfo.email_verified,
    email: profile.email || tokenInfo.email,
    given_name: profile.given_name,
    family_name: profile.family_name,
    name: profile.name,
    picture: profile.picture,
    sub: profile.sub || tokenInfo.sub,
  }, clientId)
}

// ─────────────────────────────────────────────
//  OTP storage helpers
// ─────────────────────────────────────────────

const getOtpKey = email => `otp:${email}`
const getCooldownKey = email => `otp_cooldown:${email}`
const getSendLockKey = email => `otp_send_lock:${email}`

function getMemoryValue(key) {
  const entry = memoryStore.get(key)
  if (!entry) return null
  if (entry.expires <= Date.now()) {
    memoryStore.delete(key)
    return null
  }
  return entry.value
}

function setMemoryValue(key, value, ttlSeconds) {
  if (memoryStore.size > 1000) {
    const now = Date.now()
    for (const [k, entry] of memoryStore.entries()) {
      if (!entry || entry.expires <= now) memoryStore.delete(k)
    }
    if (memoryStore.size > 1000) {
      const oldestKey = memoryStore.keys().next().value
      if (oldestKey) memoryStore.delete(oldestKey)
    }
  }
  memoryStore.set(key, { value, expires: Date.now() + ttlSeconds * 1000 })
}

async function hasOtpCooldown(email) {
  const redisCooldown = await redis.get(getCooldownKey(email)).catch(() => null)
  return Boolean(redisCooldown || getMemoryValue(getCooldownKey(email)))
}

async function acquireOtpSendLock(email) {
  const lockKey = getSendLockKey(email)
  try {
    const acquired = await redis.set(lockKey, '1', { nx: true, ex: OTP_SEND_LOCK_SECONDS })
    return acquired !== null && acquired !== false
  } catch {
    if (pendingOtpSends.has(email)) return false
    pendingOtpSends.add(email)
    return true
  }
}

async function releaseOtpSendLock(email) {
  pendingOtpSends.delete(email)
  await redis.del(getSendLockKey(email)).catch(() => { })
}

async function storeOtp(email, otp) {
  const key = getOtpKey(email)
  try {
    await redis.set(key, otp, { ex: OTP_TTL_SECONDS })
    memoryStore.delete(key)
  } catch (err) {
    console.error('[OTP] Redis failed, using memory fallback:', err.message)
    setMemoryValue(key, otp, OTP_TTL_SECONDS)
  }
}

async function setOtpCooldown(email) {
  try {
    await redis.set(getCooldownKey(email), '1', { ex: OTP_COOLDOWN_SECONDS })
  } catch {
    setMemoryValue(getCooldownKey(email), '1', OTP_COOLDOWN_SECONDS)
  }
}

async function clearOtp(email) {
  await redis.del(getOtpKey(email)).catch(() => { })
  memoryStore.delete(getOtpKey(email))
}

/** Read an OTP from Redis with a memory-store fallback */
async function readStoredOtp(email) {
  const fromRedis = await redis.get(getOtpKey(email)).catch(() => null)
  return fromRedis ?? getMemoryValue(getOtpKey(email))
}

const getOtpAttemptsKey = email => `otp_attempts:${email}`

async function recordFailedOtpAttempt(email) {
  const key = getOtpAttemptsKey(email)
  try {
    const updated = await redis.incr(key)
    if (updated === 1) {
      await redis.expire(key, 900).catch(() => { })
    }
    return Number(updated)
  } catch {
    const current = Number(getMemoryValue(key) || 0) + 1
    setMemoryValue(key, current, 900)
    return current
  }
}

async function isOtpLockedOut(email) {
  const key = getOtpAttemptsKey(email)
  const attempts = (await redis.get(key).catch(() => null)) ?? getMemoryValue(key) ?? 0
  return Number(attempts) >= OTP_MAX_ATTEMPTS
}

async function clearOtpAttempts(email) {
  const key = getOtpAttemptsKey(email)
  redis.del(key).catch(() => { })
  memoryStore.delete(key)
}

// ─────────────────────────────────────────────
//  Email sending
// ─────────────────────────────────────────────

/** Build a display name from the email prefix, e.g. "raj.kumar@x.com" → "Raj Kumar" */
function nameFromEmail(email) {
  if (!email.includes('@')) return ''
  const prefix = email.split('@')[0]
  return prefix.split(/[._-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

/** Resolve display name for OTP email from DB, falling back to email prefix */
async function resolveUserName(email) {
  try {
    const { rows } = await query(
      'SELECT shop_name FROM shop_profiles WHERE email = $1',
      [email]
    )
    if (rows[0]?.shop_name) return rows[0].shop_name
  } catch {
    // Ignore
  }
  return nameFromEmail(email)
}

/** Attempt to deliver an email via SMTP. Returns { success, data? } or null on failure. */
async function trySendSmtp({ to, subject, html }) {
  try {
    const res = await sendEmail({ to, subject, html })
    if (res && !res.error) return { success: true, data: res.data }
    return null
  } catch {
    return null
  }
}

function logOtpDevFallback(_email, otp) {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    console.error('[OTP DELIVERY FAILED] All email providers failed in production')
    return
  }
  console.log('==================================================')
  console.log(`🔑 [OTP DEV/SANDBOX FALLBACK] Verification code: ${otp}`)
  console.log('==================================================')
}

/**
 * Send an OTP email via SMTP, then use the dev console fallback when needed.
 * Returns { success: true, devFallback?: true, data? }.
 */
async function sendOtpEmail(email, otp, logPrefix = 'OTP', knownUserName = null) {
  const userName = knownUserName || await resolveUserName(email)
  const isReset = String(logPrefix).toUpperCase().includes('RESET')

  const subject = isReset
    ? `${otp} is your Workshop password reset code`
    : `${otp} is your Workshop verification code`
  const html = isReset
    ? getPasswordResetOtpTemplate(otp, email, userName)
    : getOtpTemplate(otp, email, userName)

  // 1. SMTP (primary if configured)
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const smtpRes = await trySendSmtp({ to: email, subject, html })
    if (smtpRes) {
      console.log('[%s SMTP Success] OTP email delivered via SMTP', logPrefix)
      return smtpRes
    }
    console.warn('[%s SMTP Warning] Could not deliver via SMTP', logPrefix)
  }

  // Secondary SMTP attempt when SMTP was not configured above.
  if (!process.env.SMTP_HOST) {
    const smtpRes = await trySendSmtp({ to: email, subject, html })
    if (smtpRes) {
      console.log('[%s SMTP Success] OTP email delivered via SMTP', logPrefix)
      return smtpRes
    }
  }

  // 4. Dev / sandbox console fallback (only in local non-production dev; fail cleanly in production)
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    logOtpDevFallback(email, otp)
    return { success: false }
  }
  logOtpDevFallback(email, otp)
  return { success: true, devFallback: true }
}

/**
 * Generate, store, and dispatch an OTP for the given email.
 * Enforces cooldown and send-lock to prevent abuse.
 * Returns { status, body }.
 */
async function issueOtp(email, logPrefix = 'OTP', knownUserName = null, skipPreChecks = false) {
  if (!skipPreChecks) {
    const [lockedOut, coolingDown] = await Promise.all([
      isOtpLockedOut(email),
      hasOtpCooldown(email),
    ])

    if (lockedOut) {
      return {
        status: 429,
        body: { message: 'Too many failed verification attempts. Please try again in 15 minutes.' },
      }
    }

    if (coolingDown) {
      return {
        status: 429,
        body: { message: `Please wait ${OTP_COOLDOWN_SECONDS} seconds before requesting a new OTP.` },
      }
    }
  }

  const lockAcquired = await acquireOtpSendLock(email)
  if (!lockAcquired) {
    return {
      status: 429,
      body: { message: 'An OTP is already being sent. Please wait a moment before trying again.' },
    }
  }

  const otp = generateOtp()
  try {
    await Promise.all([
      storeOtp(email, otp),
      setOtpCooldown(email),
    ])
  } catch (err) {
    void Promise.allSettled([releaseOtpSendLock(email), clearOtp(email)])
    console.error('[%s] Failed to store OTP:', logPrefix, err.message)
    return { status: 500, body: { message: 'Failed to generate OTP. Please try again.' } }
  }

  try {
    const sendRes = await sendOtpEmail(email, otp, logPrefix, knownUserName)
    if (!sendRes?.success) {
      await clearOtp(email).catch(() => { })
      return { status: 502, body: { message: 'OTP delivery failed. Please try again.' } }
    }
  } catch (err) {
    console.error('[%s] OTP email send error:', logPrefix, err?.message)
    await clearOtp(email).catch(() => { })
    return { status: 502, body: { message: 'OTP delivery failed. Please try again.' } }
  } finally {
    void releaseOtpSendLock(email).catch(() => { })
  }

  return {
    status: 200,
    body: { message: 'OTP sent to your email' }
  }
}

// ─────────────────────────────────────────────
//  Permission presets
// ─────────────────────────────────────────────

const MODULE_KEYS = [
  'dashboard', 'notes', 'emails', 'reports', 'sales_report', 'purchase_report', 'workflows',
  'products', 'people', 'price_history', 'quotes',
  'import_stock', 'profit_margin', 'billing', 'paid', 'unpaid', 'chats',
]

const FULL_ADMIN_PERMISSIONS = Object.fromEntries(
  MODULE_KEYS.map(k => [k, { read: true, edit: true, delete: true }])
)

const DEFAULT_MEMBER_PERMISSIONS = Object.fromEntries(
  MODULE_KEYS.map(k => [
    k,
    ['profit_margin', 'sales_report', 'purchase_report'].includes(k)
      ? { read: false, edit: false, delete: false }
      : { read: true, edit: false, delete: false }
  ])
)

function resolvePermissions(role, permissions) {
  if (permissions && typeof permissions === 'object' && Object.keys(permissions).length > 0) {
    return permissions
  }
  return role === 'Admin' ? FULL_ADMIN_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS
}

// ─────────────────────────────────────────────
//  Login helpers
// ─────────────────────────────────────────────

function formatInvitedWorkspaceRow(row) {
  if (!row) return null
  let mPerms = row.permissions
  if (typeof mPerms === 'string') {
    try { mPerms = JSON.parse(mPerms) } catch { mPerms = {} }
  }
  const rawShop = row.shop_name
  const activeWorkspaceName = (rawShop && String(rawShop).trim() !== 'null' && String(rawShop).trim() !== '')
    ? rawShop
    : `${row.owner_email || 'Owner'}'s Shop`

  return {
    activeRole: row.role || 'Member',
    activePermissions: (mPerms && Object.keys(mPerms).length > 0) ? mPerms : DEFAULT_MEMBER_PERMISSIONS,
    activeWorkspaceId: row.workspace_owner_id,
    activeWorkspaceName
  }
}

async function resolveInvitedWorkspace(email) {
  const { rows } = await query(
    `SELECT m.workspace_owner_id, m.role, m.permissions, p.shop_name, p.email AS owner_email
     FROM workspace_members m
     LEFT JOIN shop_profiles p
       ON (
         p.user_id::text = m.workspace_owner_id
         OR LOWER(p.email) = LOWER(m.workspace_owner_id)
       )
     WHERE LOWER(m.member_email) = LOWER($1)
     ORDER BY m.created_at ASC
     LIMIT 1`,
    [email]
  ).catch(() => ({ rows: [] }))

  return formatInvitedWorkspaceRow(rows[0] || null)
}

async function hasOwnProductsOrBills(userId) {
  if (!userId) return false
  // Each SELECT must be wrapped in () when using LIMIT inside UNION ALL in PostgreSQL
  const { rows } = await query(
    `SELECT 1 AS has_data FROM (
       (SELECT 1 FROM products WHERE user_id::text = $1::text LIMIT 1)
       UNION ALL
       (SELECT 1 FROM bills WHERE user_id::text = $1::text LIMIT 1)
     ) sub LIMIT 1`,
    [userId]
  ).catch(() => ({ rows: [] }))
  return rows.length > 0
}

/**
 * Resolve the active workspace role/permissions for a user at login time.
 *
 * Priority logic:
 * 1. If the user has their own products or bills → they run their own workspace (Owner).
 * 2. If they are invited to another workspace → use that with their assigned role & permissions.
 * 3. New users with no data and no invite → own empty workspace (Owner).
 *
 * NOTE: Being listed in workspace_members as workspace_owner_id is NOT counted as
 * "own activity" because invited members do NOT own the rows in workspace_members.
 */
async function resolveLoginWorkspace(email, userId, shopName, profRow = null) {
  const safeShopName = (shopName && String(shopName).trim() !== 'null' && String(shopName).trim() !== '')
    ? shopName
    : `${email.split('@')[0]}'s Workshop`

  try {
    const [invitedWorkspace, ownData] = await Promise.all([
      resolveInvitedWorkspace(email),
      hasOwnProductsOrBills(userId)
    ])

    // User has their own products/bills OR has no invited workspaces → stay in own workspace as Owner
    if (ownData || !invitedWorkspace) {
      return {
        activeRole: 'Owner',
        activePermissions: null,
        activeWorkspaceId: profRow?.user_id || userId,
        activeWorkspaceName: profRow?.shop_name || safeShopName
      }
    }

    // No own data and invited to a team workspace → use invited role & permissions
    return invitedWorkspace
  } catch (err) {
    console.error('[Login] Error resolving initial workspace role:', err.message)
  }

  return {
    activeRole: 'Owner',
    activePermissions: null,
    activeWorkspaceId: profRow?.user_id || userId,
    activeWorkspaceName: profRow?.shop_name || safeShopName
  }
}

// ─────────────────────────────────────────────
//  Invite email helpers
// ─────────────────────────────────────────────

/** Deliver invite email directly via SMTP (Nodemailer) */
async function dispatchInviteEmail({ to, subject, html }) {
  try {
    const smtpRes = await sendEmail({ to, subject, html })
    if (smtpRes && !smtpRes.error) {
      console.log('[Invite Email] Delivered via SMTP')
      return { success: true, method: 'smtp' }
    }
    console.error('[Invite Email] SMTP delivery error:', smtpRes?.error?.message)
    return { success: false, error: smtpRes?.error?.message }
  } catch (err) {
    console.error('[Invite Email] SMTP exception:', err.message)
    return { success: false, error: err.message }
  }
}

/** Create an in-app notification and push a real-time event to user B on invite */
async function notifyInvitedUser({ inviteeEmail, senderName, role }) {
  try {
    const { rows } = await query(
      'SELECT user_id FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [inviteeEmail]
    )
    if (rows.length === 0) {
      console.log('[Invite] Invitee user not yet registered — skipping in-app notification')
      return
    }

    const userBId = rows[0].user_id
    const notifTitle = 'Workspace Invitation'
    const notifBody = `${senderName} has invited you to collaborate in their workspace as ${role}. Switch workspaces from the sidebar to get started.`

    try {
      await insforge.realtime.publish(`notifications:${userBId}`, {
        event: 'new_notification',
        payload: { title: notifTitle, body: notifBody },
      })
    } catch {
      // Ignore realtime publish errors — user may be offline
    }

    console.log('[Invite] Realtime invite notification published')
  } catch (err) {
    console.error('[Invite] Failed to create in-app notification:', err.message)
  }
}

// ─────────────────────────────────────────────
//  Routes
// ─────────────────────────────────────────────

/* POST /api/auth/check-email — Check if email is already registered (used by login UI) */
router.post('/check-email', async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required' })

  try {
    // Check local shop_profiles first (fastest)
    const { rows } = await query(
      'SELECT email FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
      [email]
    ).catch(() => ({ rows: [] }))

    if (rows.length > 0) {
      return res.json({ exists: true })
    }

    // Not in shop_profiles — check if they are an invited workspace member
    // (InsForge may have created them in auth.users via the invite flow but shop_profiles not yet created)
    const { rows: memberRows } = await query(
      'SELECT 1 FROM workspace_members WHERE LOWER(member_email) = LOWER($1) LIMIT 1',
      [email]
    ).catch(() => ({ rows: [] }))

    if (memberRows.length > 0) {
      // They were invited — let login route handle auth + auto-create profile
      return res.json({ exists: true })
    }

    return res.status(404).json({ message: 'No account found with this email. Please sign up first.' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/send-otp — Signup flow: email must NOT exist, then send OTP */
router.post('/send-otp', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required' })

  try {
    const { rows } = await query(
      'SELECT email FROM shop_profiles WHERE email = $1',
      [email]
    ).catch(() => ({ rows: [] }))

    if (rows.length > 0) {
      return res.status(409).json({ message: 'An account with this email already exists. Please log in instead.' })
    }

    const result = await issueOtp(email, 'OTP', nameFromEmail(email))
    res.status(result.status).json(result.body)
  } catch (err) {
    console.error('[OTP] Unexpected error:', err.message)
    res.status(500).json({ message: 'Failed to send OTP. Please try again.' })
  }
})

/* POST /api/auth/send-reset-otp — Forgot-password flow: email must exist, then send OTP */
router.post('/send-reset-otp', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required' })

  try {
    const { rows } = await query(
      'SELECT email, shop_name, first_name FROM shop_profiles WHERE LOWER(TRIM(email)) = LOWER($1)',
      [email]
    ).catch(() => ({ rows: [] }))

    if (rows.length === 0) {
      return res.status(404).json({ message: 'No account found with this email. Please check your spelling.' })
    }

    const targetEmail = rows[0].email || email
    const userName = rows[0].first_name || rows[0].shop_name || ''
    const result = await issueOtp(targetEmail, 'RESET OTP', userName)
    res.status(result.status).json(result.body)
  } catch (err) {
    console.error('[RESET OTP] Unexpected error:', err.message)
    res.status(500).json({ message: 'Failed to send OTP. Please try again.' })
  }
})

/* POST /api/auth/reset-password — Verify OTP and persist a new password */
router.post('/reset-password', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const otp = normalizeOtp(req.body?.otp)
  const { newPassword } = req.body

  if (!email || !otp || !newPassword) {
    return res.status(400).json({ message: 'Email, OTP, and new password are required' })
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ message: 'Password must be at least 6 characters long' })
  }

  if (await isOtpLockedOut(email)) {
    return res.status(429).json({ message: 'Too many failed OTP attempts. Please request a new OTP.' })
  }

  try {
    const storedOtp = await readStoredOtp(email)
    if (!storedOtp || String(storedOtp) !== otp) {
      await recordFailedOtpAttempt(email)
      return res.status(400).json({ message: 'Invalid or expired OTP' })
    }

    await clearOtp(email)
    await clearOtpAttempts(email)
    const hashedPassword = hashPassword(newPassword)
    await query('UPDATE shop_profiles SET password = $1 WHERE LOWER(TRIM(email)) = LOWER($2)', [hashedPassword, email])

    const normalizedReset = normalizeEmail(email)
    deleteMemoryCache(`user_auth_prof:${normalizedReset}`)
    await deleteCached(redis, `user_auth_prof:${normalizedReset}`).catch(() => { })

    console.log('[RESET PASSWORD] Password updated successfully')
    res.json({ message: 'Password reset successfully. You can now log in with your new password.' })
  } catch (err) {
    console.error('[RESET PASSWORD] Error:', err.message)
    res.status(500).json({ message: 'Failed to reset password. Please try again.' })
  }
})

function normalizeAssignableRole(rawRole, fallback = 'Member') {
  if (rawRole === undefined || rawRole === null || rawRole === '') return fallback
  const normalized = String(rawRole).trim().toLowerCase()
  if (normalized === 'admin') return 'Admin'
  if (normalized === 'member') return 'Member'
  return null
}

function resolveTrustedInviteFrontendUrl(req) {
  const configuredPrimary = process.env.FRONTEND_URL || ''
  const allowedList = [
    configuredPrimary,
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  ]
    .filter(Boolean)
    .map(o => o.trim().toLowerCase())

  const rawHeader = req.headers.origin || req.headers.referer
  if (rawHeader) {
    try {
      const parsed = new URL(rawHeader)
      const originLower = parsed.origin.toLowerCase()
      const isAllowedExplicit = allowedList.includes(originLower)
      const isTrustedVercel = parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app')
      const isTrustedDevLocal = process.env.NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      if (isAllowedExplicit || isTrustedVercel || isTrustedDevLocal) {
        if (!(originLower.includes('localhost') && configuredPrimary && !configuredPrimary.includes('localhost'))) {
          return parsed.origin
        }
      }
    } catch { /* ignore malformed origin/referer */ }
  }

  if (configuredPrimary) return configuredPrimary
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://localhost:5173'
}

const getSignupGrantKey = email => `signup_verified:${email}`

export async function issueSignupVerificationGrant(email) {
  const grantToken = randomBytes(24).toString('hex')
  const key = getSignupGrantKey(email)
  try {
    await redis.set(key, grantToken, { ex: 1800 })
  } catch {
    // fallback handled in memoryStore
  }
  setMemoryValue(key, grantToken, 1800)
  return grantToken
}

function safeEqualGrant(provided, expected) {
  if (!provided || !expected) return false
  const digestA = createHash('sha256').update(String(provided)).digest()
  const digestB = createHash('sha256').update(String(expected)).digest()
  return timingSafeEqual(digestA, digestB)
}

export async function consumeSignupVerificationGrant(email, providedToken) {
  if (!email || !providedToken) return false
  const key = getSignupGrantKey(email)
  let stored = null
  try {
    stored = await redis.get(key)
  } catch { /* fallback */ }
  if (!stored) stored = getMemoryValue(key)
  if (!safeEqualGrant(providedToken, stored)) {
    return false
  }
  await redis.del(key).catch(() => { })
  memoryStore.delete(key)
  return true
}

export async function consumeInviteGrantOnce(inviteToken, decodedInvite) {
  const tokenId = decodedInvite?.jti || createHash('sha256').update(String(inviteToken)).digest('hex')
  const usedKey = `invite_used:${tokenId}`
  if (getMemoryValue(usedKey)) return false
  try {
    const alreadyUsed = await redis.get(usedKey)
    if (alreadyUsed) return false
  } catch { /* fallback to memoryStore */ }
  const ttlSeconds = 7 * 24 * 3600
  setMemoryValue(usedKey, '1', ttlSeconds)
  await redis.set(usedKey, '1', { ex: ttlSeconds }).catch(() => { })
  return true
}

/* POST /api/auth/verify-otp — Verify signup OTP and issue short-lived single-use verification grant */
router.post('/verify-otp', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const otp = normalizeOtp(req.body?.otp)
  if (!email || !otp) return res.status(400).json({ message: 'Email and OTP are required' })

  if (await isOtpLockedOut(email)) {
    return res.status(429).json({ message: 'Too many failed OTP attempts. Please request a new OTP.' })
  }

  try {
    const storedOtp = await readStoredOtp(email)
    console.log('[OTP VERIFY] Processing OTP verification attempt')

    if (storedOtp && String(storedOtp) === otp) {
      await clearOtp(email)
      await clearOtpAttempts(email)
      const verificationToken = await issueSignupVerificationGrant(email)
      res.json({ message: 'OTP verified successfully', verificationToken })
    } else {
      await recordFailedOtpAttempt(email)
      res.status(400).json({ message: 'Invalid or expired OTP' })
    }
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/register — Create a new account (owner or invited member) */
async function checkIsInviteUser(body, email) {
  let isInvite = Boolean(body?.isInvite || body?.inviteFrom || body?.invite_from)
  if (!isInvite && email) {
    try {
      const { rows } = await query(
        'SELECT id FROM workspace_members WHERE LOWER(member_email) = LOWER($1) LIMIT 1',
        [email]
      )
      if (rows.length > 0) isInvite = true
    } catch { /* ignore */ }
  }
  return isInvite
}

function normalizeRegistrationFields(body, email) {
  const actualFirstName = (body?.firstName || body?.first_name || (email ? email.split('@')[0] : '') || 'User').trim()
  const actualLastName = (body?.lastName || body?.last_name || 'Account').trim()
  const actualPhone = (body?.phone || body?.mobileNumber || '').trim()
  const actualGstin = (body?.gstin || '').trim()
  const actualAddress = (body?.address || body?.businessAddress || '').trim()
  const actualShopName = (body?.shopName || body?.companyName || body?.workspaceHandle || `${actualFirstName}'s Workshop`).trim()

  return {
    actualFirstName,
    actualLastName,
    actualPhone,
    actualGstin,
    actualAddress,
    actualShopName
  }
}

function validateRegistrationFields(email, password, fields, isInvite) {
  if (!email || !password) {
    return 'Email and password are required'
  }
  if (!isInvite) {
    if (!fields.actualFirstName || !fields.actualLastName || !fields.actualPhone || !fields.actualGstin || !fields.actualAddress) {
      return 'First name, Last name, Email, password, phone, GSTIN, and Business address are required'
    }
    if (fields.actualGstin.length !== 15) {
      return 'GSTIN must be exactly 15 characters'
    }
  }
  return null
}

async function resolveDefaultPendingWorkspace(email) {
  try {
    const { rows } = await query(
      `SELECT m.workspace_owner_id, p.shop_name, p.email AS owner_email
       FROM workspace_members m
       JOIN shop_profiles p
         ON p.user_id::text = m.workspace_owner_id OR p.email = m.workspace_owner_id
       WHERE LOWER(m.member_email) = LOWER($1)
       ORDER BY m.created_at ASC
       LIMIT 1`,
      [email]
    )
    if (rows.length > 0) {
      return {
        defaultWorkspaceId: rows[0].workspace_owner_id,
        defaultWorkspaceName: rows[0].shop_name || `${rows[0].owner_email}'s Workshop`
      }
    }
  } catch (err) {
    console.error('[Register] Error checking pending invites:', err.message)
  }
  return { defaultWorkspaceId: null, defaultWorkspaceName: null }
}

router.post('/register', async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const {
    password, workspaceHandle, billingCountry, referralSource, usageType, inviteEmail,
    companyLogo, logoUrl, verificationToken, inviteToken
  } = req.body
  const actualLogo = companyLogo || logoUrl || null

  const fields = normalizeRegistrationFields(req.body, email)
  if (fields.actualFirstName.length > 100 || fields.actualLastName.length > 100) {
    return res.status(400).json({ message: 'First name and last name must be 100 characters or fewer' })
  }
  if (fields.actualPhone && fields.actualPhone.length > 50) {
    return res.status(400).json({ message: 'Phone number must be 50 characters or fewer' })
  }

  const isInviteHint = Boolean(req.body?.inviteToken) || (await checkIsInviteUser(req.body, email))
  const validationError = validateRegistrationFields(email, password, fields, isInviteHint)
  if (validationError) {
    return res.status(400).json({ message: validationError })
  }

  // Verify email ownership server-side via either single-use signed inviteToken or single-use OTP verification grant
  let verifiedInviteWorkspaceId = null
  if (inviteToken) {
    let decodedInvite
    try {
      decodedInvite = jwt.verify(inviteToken, JWT_SECRET)
    } catch {
      return res.status(403).json({ message: 'Invalid or expired workspace invitation link' })
    }
    if (
      decodedInvite?.purpose !== 'workspace_invite' ||
      normalizeEmail(decodedInvite.email) !== email
    ) {
      return res.status(403).json({ message: 'Invalid workspace invitation token for this email' })
    }
    const { rows: invRows } = await query(
      `SELECT workspace_owner_id FROM workspace_members
       WHERE workspace_owner_id = $1 AND LOWER(member_email) = LOWER($2)
       LIMIT 1`,
      [String(decodedInvite.workspaceId || ''), email]
    )
    if (invRows.length === 0) {
      return res.status(403).json({ message: 'Workspace invitation is no longer active' })
    }
    const freshInvite = await consumeInviteGrantOnce(inviteToken, decodedInvite)
    if (!freshInvite) {
      return res.status(403).json({ message: 'Workspace invitation link has already been used. Please log in or request a new invite.' })
    }
    verifiedInviteWorkspaceId = invRows[0].workspace_owner_id
  } else {
    const grantValid = await consumeSignupVerificationGrant(email, verificationToken)
    if (!grantValid) {
      return res.status(403).json({ message: 'Please verify your email OTP before completing registration.' })
    }
  }

  // A valid workspace invite may reactivate an existing member account.
  // Normal registration must still reject an existing local account.
  const isInvite = Boolean(verifiedInviteWorkspaceId) || isInviteHint
  const existingLocal = await query(
    'SELECT user_id, password FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [email]
  ).catch(() => ({ rows: [] }))
  if (existingLocal.rows[0]?.password && isInvite) {
    return res.status(409).json({
      message: 'This email already has an account. Sign in first, then accept the workspace invitation.'
    })
  }
  if (existingLocal.rows[0]?.password && !isInvite) {
    return res.status(409).json({ message: 'An account with this email already exists. Please log in instead.' })
  }

  const { actualFirstName, actualLastName, actualPhone, actualGstin, actualAddress, actualShopName } = fields

  try {
    let insforgeData = null
    try {
      const { data, error } = await insforge.auth.signUp({ email, password })
      if (error) {
        const msg = error.nextActions || error.error || error.message || 'Registration failed'
        if (msg === 'AUTH_EMAIL_EXISTS' || msg.toLowerCase().includes('already registered')) {
          console.log('[Register] User exists in InsForge Cloud but not locally. Proceeding to create local profile.')
        } else {
          console.warn('[InsForge Auth Notice]', msg)
        }
      }
      insforgeData = data
    } catch (authErr) {
      console.warn('[InsForge Auth Network Notice] Cloud signup skipped/offline, using local DB:', authErr.message)
    }

    const userId = insforgeData?.user?.id || existingLocal.rows[0]?.user_id || getLocalUserId(email)
    const hashedPassword = password ? hashPassword(password) : null

    // Persist local profile with salted scrypt hashed password (propagate write failures)
    await query(
      `INSERT INTO shop_profiles
         (email, user_id, shop_name, first_name, last_name, phone, gstin, address,
          workspace_handle, billing_country, referral_source, usage_type, password, logo_url, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
       ON CONFLICT (email) DO UPDATE SET
         user_id           = COALESCE(shop_profiles.user_id, EXCLUDED.user_id),
         shop_name         = EXCLUDED.shop_name,
         first_name        = COALESCE(EXCLUDED.first_name, shop_profiles.first_name),
         last_name         = COALESCE(EXCLUDED.last_name,  shop_profiles.last_name),
         phone             = EXCLUDED.phone,
         gstin             = COALESCE(EXCLUDED.gstin, shop_profiles.gstin),
         address           = COALESCE(NULLIF(EXCLUDED.address, ''), shop_profiles.address),
         workspace_handle  = COALESCE(shop_profiles.workspace_handle, EXCLUDED.workspace_handle),
         billing_country   = COALESCE(shop_profiles.billing_country,  EXCLUDED.billing_country),
         referral_source   = COALESCE(shop_profiles.referral_source,  EXCLUDED.referral_source),
         usage_type        = COALESCE(shop_profiles.usage_type,        EXCLUDED.usage_type),
         password          = COALESCE(shop_profiles.password, EXCLUDED.password),
         logo_url          = COALESCE(EXCLUDED.logo_url, shop_profiles.logo_url)`,
      [
        email, userId, actualShopName, actualFirstName, actualLastName,
        actualPhone || null, actualGstin || null, actualAddress || null, workspaceHandle || null,
        billingCountry || null, referralSource || null, usageType || null, hashedPassword,
        actualLogo
      ]
    )

    // A fresh invite reactivates a previously removed member account.
    if (isInvite) {
      const revokeClient = await pool.connect()
      try {
        await revokeClient.query("SELECT set_config('app.current_user_id', '', false), set_config('app.bypass_rls', 'on', false)")
        await revokeClient.query('DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)', [email])
      } finally {
        revokeClient.release()
      }
    }

    // Clear stale user ID mapping and revocation flags in both Redis and memory cache
    invalidateRevocationCheck(email)
    deleteMemoryCache(`user_id_map:${email.toLowerCase()}`)
    deleteMemoryCache(`revoked_user:${email.toLowerCase()}`)
    deleteMemoryCache(`user_exists:${email.toLowerCase()}`)
    await redis.del(`user_id_map:${email.toLowerCase()}`).catch(() => { })
    await redis.del(`revoked_user:${email.toLowerCase()}`).catch(() => { })
    void deleteCached(redis, `user_exists:${email.toLowerCase()}`)

    // Issue JWT
    const token = signLocalJwt({ sub: userId, email, shopName: actualShopName, firstName: actualFirstName, lastName: actualLastName })

    // Add initial teammate invite if provided
    if (inviteEmail) {
      const invited = normalizeEmail(inviteEmail)
      if (invited && invited !== email) {
        await query(
          `INSERT INTO workspace_members (workspace_owner_id, member_email, role)
           VALUES ($1, $2, 'Member')
           ON CONFLICT (workspace_owner_id, member_email) DO NOTHING`,
          [userId, invited]
        ).catch(err => console.error('Error adding initial invite:', err.message))
      }
    }

    const response = {
      message: 'Registration successful',
      token,
      user: {
        id: userId, email, shopName: actualShopName,
        firstName: actualFirstName, lastName: actualLastName,
        first_name: actualFirstName, last_name: actualLastName,
        phone: actualPhone, gstin: actualGstin, address: actualAddress,
      },
    }

    if (isInvite) {
      const { defaultWorkspaceId, defaultWorkspaceName } = await resolveDefaultPendingWorkspace(email)
      if (defaultWorkspaceId) {
        response.defaultWorkspaceId = defaultWorkspaceId
        response.defaultWorkspaceName = defaultWorkspaceName
      }
      const wsInfo = await resolveLoginWorkspace(email, userId, actualShopName)
      response.activeRole = wsInfo.activeRole
      response.activePermissions = wsInfo.activePermissions
      response.activeWorkspaceId = wsInfo.activeWorkspaceId
      response.activeWorkspaceName = wsInfo.activeWorkspaceName
    } else {
      // User registered their own new workspace — keep them in their own new workspace!
      response.defaultWorkspaceId = userId
      response.defaultWorkspaceName = actualShopName
      response.activeRole = 'Owner'
      response.activePermissions = FULL_ADMIN_PERMISSIONS
      response.activeWorkspaceId = userId
      response.activeWorkspaceName = actualShopName
    }

    setRequestUser({
      id: response?.user?.id || userId,
      firstName: response?.user?.firstName,
      lastName: response?.user?.lastName,
      email: response?.user?.email || email,
    })
    res.status(201).json(response)

  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

async function fetchLoginBundle(email) {
  const { rows } = await query(
    `WITH sp AS (
       SELECT user_id, shop_name, first_name, last_name, phone, gstin, password,
              address, billing_country, usage_type, workspace_handle, logo_url, avatar_url
       FROM shop_profiles
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1
     ),
     inv AS (
       SELECT m.workspace_owner_id, m.role, m.permissions, p.shop_name, p.email AS owner_email
       FROM workspace_members m
       LEFT JOIN shop_profiles p
         ON (p.user_id::text = m.workspace_owner_id OR LOWER(p.email) = LOWER(m.workspace_owner_id))
       WHERE LOWER(m.member_email) = LOWER($1)
       ORDER BY m.created_at ASC
       LIMIT 1
     )
     SELECT
       (SELECT row_to_json(sp) FROM sp) AS profile,
       (SELECT row_to_json(inv) FROM inv) AS invited_workspace,
       (
         EXISTS (SELECT 1 FROM inv)
         AND EXISTS (
           SELECT 1 FROM sp WHERE
             EXISTS (SELECT 1 FROM products pr WHERE pr.user_id::text = sp.user_id::text LIMIT 1)
             OR EXISTS (SELECT 1 FROM bills b WHERE b.user_id::text = sp.user_id::text LIMIT 1)
         )
       ) AS has_own_data,
       EXISTS (SELECT 1 FROM removed_members WHERE LOWER(email) = LOWER($1) LIMIT 1) AS is_removed`,
    [email]
  ).catch(() => ({ rows: [] }))

  const row = rows[0] || {}
  return {
    dbProf: row.profile || null,
    invitedRow: row.invited_workspace || null,
    hasOwnData: Boolean(row.has_own_data),
    isRemoved: Boolean(row.is_removed),
  }
}

function replyInsforgeLoginFailure(res, { isInvitedMember, prof }) {
  if (isInvitedMember) {
    return res.status(401).json({ message: 'Invalid email or password.' })
  }
  if (!prof) {
    return res.status(401).json({ message: 'No account found with this email. Please sign up first.' })
  }
  return res.status(401).json({ message: 'Invalid email or password.' })
}

/* POST /api/auth/login — Authenticate and return a session token */
router.post('/login', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const password = req.body?.password
  if (!email || typeof password !== 'string' || !password) {
    return res.status(400).json({ message: 'email and password required' })
  }

  try {
    const obsLogin = tryObservabilityLogin(email, password)
    if (obsLogin) {
      if (!obsLogin.ok) {
        return res.status(401).json({ message: 'Invalid email or password.' })
      }
      setRequestUser({ id: 'observability', name: obsLogin.user.username })
      return res.json({
        observabilityOnly: true,
        token: obsLogin.token,
        user: obsLogin.user,
        expiresIn: '8h',
      })
    }

    const profileCacheKey = `user_auth_prof:${email}`
    const { dbProf, invitedRow, hasOwnData, isRemoved } = await fetchLoginBundle(email)

    // A removed member cannot sign in again. A new invite lifts the block.
    if (isRemoved) {
      if (!invitedRow) {
        return res.status(403).json({ message: 'This account was removed from the workspace. Ask the owner to invite you again.' })
      }
      void query('DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)', [email]).catch(() => { })
    }

    let prof = null
    if (dbProf) {
      prof = {
        user_id: dbProf.user_id,
        shop_name: dbProf.shop_name,
        first_name: dbProf.first_name,
        last_name: dbProf.last_name,
        phone: dbProf.phone,
        gstin: dbProf.gstin,
        address: dbProf.address || '',
        logo_url: dbProf.logo_url || '',
      }
      setMemoryCache(profileCacheKey, prof, 1800)
      void setCached(redis, profileCacheKey, prof, 1800)
    }

    let userId = prof?.user_id || null
    let shopName = prof?.shop_name || email.split('@')[0]
    let firstName = prof?.first_name || ''
    let lastName = prof?.last_name || ''
    const phoneVal = prof?.phone || ''
    const gstinVal = prof?.gstin || ''
    const storedPassword = dbProf?.password || null
    let token = null
    let usedInsforge = false

    // ── Fast path: local password check with secure hash verification ──
    const isPasswordValid = prof && verifyPassword(password, storedPassword)
    if (prof && isPasswordValid) {
      // Auto-upgrade legacy plaintext passwords to secure scrypt hash on successful login (background task)
      if (storedPassword && !storedPassword.startsWith('scrypt:')) {
        const upgradedHash = hashPassword(password)
        query('UPDATE shop_profiles SET password = $1 WHERE LOWER(email) = LOWER($2)', [upgradedHash, email]).catch(() => { })
      }
      userId = userId || getLocalUserId(email)
      token = signLocalJwt({ sub: userId, email, shopName, firstName, lastName })
    } else if (prof && storedPassword) {
      // User has registered password in shop_profiles that did not match -> return 401 immediately
      return res.status(401).json({ message: 'Invalid email or password.' })
    } else {
      usedInsforge = true
      const isInvitedMember = Boolean(invitedRow)
      // ── Fallback: verify via InsForge auth service (for users created in InsForge without local password) ──
      try {
        const { data, error } = await insforge.auth.signInWithPassword({ email, password })
        if (error) {
          return replyInsforgeLoginFailure(res, { isInvitedMember, prof })
        }

        const insforgeUserId = data?.user?.id
        userId = prof?.user_id || insforgeUserId || getLocalUserId(email)

        // ── Auto-create shop_profiles for invited members who signed up via InsForge ──
        if (!prof) {
          if (isInvitedMember) {
            const meta = data.user?.user_metadata || {}
            firstName = meta.first_name || meta.firstName || meta.full_name?.split(' ')[0] || email.split('@')[0]
            lastName = meta.last_name || meta.lastName || meta.full_name?.split(' ').slice(1).join(' ') || ''
            shopName = `${firstName}'s Workshop`

            await query(
              `INSERT INTO shop_profiles (email, user_id, shop_name, first_name, last_name, created_at)
               VALUES ($1, $2, $3, $4, $5, NOW())
               ON CONFLICT (email) DO UPDATE SET
                 user_id    = COALESCE(shop_profiles.user_id, EXCLUDED.user_id),
                 first_name = COALESCE(EXCLUDED.first_name, shop_profiles.first_name),
                 last_name  = COALESCE(EXCLUDED.last_name,  shop_profiles.last_name)`,
              [email, userId, shopName, firstName, lastName]
            ).catch(err => console.error('[Login] Auto-create profile error:', err.message))

            console.log(`[Login] Auto-created shop_profiles for invited member: ${email.replace(/[\r\n]/g, '_')}`)
          } else {
            return res.status(401).json({ message: 'No account found with this email. Please sign up first.' })
          }
        }

        token = signLocalJwt({ sub: userId, email, shopName, firstName, lastName })

        // Save hashed password in DB (never plaintext, and never in Redis cache)
        if (password) {
          const hashedPassword = hashPassword(password)
          query(
            'UPDATE shop_profiles SET password = $1 WHERE LOWER(email) = LOWER($2)',
            [hashedPassword, email]
          ).catch(err => console.warn('[Auth Password Hash Notice]', err.message))
        }
      } catch (authErr) {
        console.warn('[InsForge Auth SignIn Notice]', authErr.message)
        return replyInsforgeLoginFailure(res, { isInvitedMember, prof })
      }
    }

    // Ensure we always have a valid userId and token
    const finalUserId = userId || getLocalUserId(email)
    const finalToken = token || signLocalJwt({ sub: finalUserId, email, shopName, firstName, lastName })

    const safeShopName = (shopName && String(shopName).trim() !== 'null' && String(shopName).trim() !== '')
      ? shopName
      : `${email.split('@')[0]}'s Workshop`
    const workspaceInfo = (!usedInsforge || prof)
      ? await warmSessionCachesAndResolveWorkspace({
        email,
        userId: finalUserId,
        prof: prof || {},
        invitedRow,
        hasOwnData,
        fallbackWorkspaceName: prof?.shop_name || safeShopName,
        awaitCacheWarm: true,
      })
      : await (async () => {
        const ws = await resolveLoginWorkspace(email, finalUserId, shopName, prof)
        await warmSessionCachesAndResolveWorkspace({
          email,
          userId: finalUserId,
          prof: prof || {},
          invitedRow,
          hasOwnData: ws.activeRole === 'Owner',
          fallbackWorkspaceName: ws.activeWorkspaceName,
          overrideWorkspaceInfo: ws,
          awaitCacheWarm: true,
        })
        return ws
      })()

    const { activeRole, activePermissions, activeWorkspaceId, activeWorkspaceName } = workspaceInfo
    setRequestUser({ id: finalUserId, firstName, lastName, email })

    return res.json({
      token: finalToken,
      activeRole,
      activePermissions,
      activeWorkspaceId,
      activeWorkspaceName,
      user: {
        id: finalUserId, email, shopName, firstName, lastName,
        first_name: firstName, last_name: lastName,
        phone: phoneVal, gstin: gstinVal,
        address: prof?.address || '',
        logoUrl: prof?.logo_url || '',
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/google — Verify Google ID token and sign in / provision user */
router.post('/google', authLimiter, async (req, res) => {
  try {
    const credential = req.body?.credential
    const accessToken = req.body?.accessToken
    const inviteToken = req.body?.inviteToken ? String(req.body.inviteToken).trim() : null

    const googleUser = credential
      ? await verifyGoogleIdToken(credential)
      : await verifyGoogleAccessToken(accessToken)
    const email = googleUser.email

    let decodedInvite = null
    let inviteWorkspaceId = null
    if (inviteToken) {
      try {
        decodedInvite = jwt.verify(inviteToken, JWT_SECRET)
        const invitePurpose = decodedInvite?.purpose || decodedInvite?.type
        inviteWorkspaceId = decodedInvite?.workspaceId || decodedInvite?.workspaceOwnerId || null
        if (invitePurpose !== 'workspace_invite' || !inviteWorkspaceId) {
          return res.status(400).json({ message: 'Invalid workspace invitation token' })
        }
        if (decodedInvite.email && normalizeEmail(decodedInvite.email) !== email) {
          return res.status(403).json({ message: `Please sign in with the invited Google email (${decodedInvite.email}).` })
        }
      } catch (err) {
        if (err.name === 'TokenExpiredError') {
          return res.status(400).json({ message: 'This invitation link has expired. Ask your admin to re-invite you.' })
        }
        return res.status(400).json({ message: 'Invalid invitation link.' })
      }
      const consumed = await consumeInviteGrantOnce(inviteToken, decodedInvite)
      if (!consumed) {
        return res.status(400).json({ message: 'This workspace invitation link has already been used.' })
      }
    }

    let { dbProf, invitedRow, hasOwnData } = await fetchLoginBundle(email)
    const userId = dbProf?.user_id || getLocalUserId(email)

    if (!dbProf) {
      const inserted = await query(
        `INSERT INTO shop_profiles (user_id, email, shop_name, first_name, last_name, avatar_url)
         VALUES ($1, $2, NULL, $3, $4, $5)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING user_id, shop_name, first_name, last_name, phone, gstin,
                   address, billing_country, usage_type, workspace_handle, logo_url, avatar_url`,
        [userId, email, googleUser.firstName || null, googleUser.lastName || null, googleUser.avatarUrl || null]
      ).catch(() => ({ rows: [] }))
      dbProf = inserted.rows?.[0] || {
        user_id: userId,
        shop_name: null,
        first_name: googleUser.firstName || null,
        last_name: googleUser.lastName || null,
        avatar_url: googleUser.avatarUrl || null,
      }
    } else if (
      (!dbProf.first_name && googleUser.firstName)
      || (!dbProf.last_name && googleUser.lastName)
      || (!dbProf.avatar_url && googleUser.avatarUrl)
    ) {
      void query(
        `UPDATE shop_profiles
         SET first_name = COALESCE(NULLIF(first_name, ''), $1),
             last_name  = COALESCE(NULLIF(last_name, ''), $2),
             avatar_url = COALESCE(NULLIF(avatar_url, ''), $3)
         WHERE LOWER(email) = LOWER($4)`,
        [googleUser.firstName || null, googleUser.lastName || null, googleUser.avatarUrl || null, email]
      ).catch(() => { })
    }

    if (inviteWorkspaceId) {
      await query(
        `UPDATE workspace_members
         SET status = 'active'
         WHERE LOWER(member_email) = LOWER($1) AND workspace_owner_id = $2`,
        [email, String(inviteWorkspaceId)]
      ).catch(() => { })
      deleteMemoryCache(`workspaces:${email}`)
      deleteMemoryCache(`ws_membership:${inviteWorkspaceId}:${email}`)
      await Promise.allSettled([
        deleteCached(redis, `workspaces:${email}`),
        deleteCached(redis, `ws_membership:${inviteWorkspaceId}:${email}`),
        deleteCached(redis, `auth:members:${inviteWorkspaceId}`),
      ])
      const refreshed = await fetchLoginBundle(email)
      dbProf = refreshed.dbProf || dbProf
      invitedRow = refreshed.invitedRow
      hasOwnData = refreshed.hasOwnData
    }

    const prof = dbProf || {}
    const payload = await buildAuthSessionResponse({
      email,
      userId,
      prof,
      invitedRow,
      hasOwnData,
      fallbackFirstName: googleUser.firstName,
      fallbackLastName: googleUser.lastName,
      fallbackAvatarUrl: googleUser.avatarUrl,
    })

    return res.json(payload)
  } catch (err) {
    console.error('[GOOGLE AUTH ERROR]', err.message)
    const status = /missing|invalid|untrusted|audience|expired|verified|key/i.test(err.message) ? 401 : 500
    res.status(status).json({ message: err.message || 'Google authentication failed' })
  }
})

async function warmSessionCachesAndResolveWorkspace({
  email,
  userId,
  prof = {},
  invitedRow = null,
  hasOwnData = false,
  fallbackWorkspaceName = '',
  overrideWorkspaceInfo = null,
  awaitCacheWarm = false,
}) {
  const emailLower = email.toLowerCase()
  setMemoryCache(`user_id_map:${emailLower}`, userId, 300)
  setMemoryCache(`revoked_user:${emailLower}`, false, 600)
  setMemoryCache(`user_exists:${emailLower}`, 'true', 600)

  const cacheWarmTasks = [
    redis.del(`revoked_user:${emailLower}`).catch(() => { }),
    setCached(redis, `user_exists:${emailLower}`, 'true', 600),
    setCached(redis, `user_id_map:${emailLower}`, userId, 3600),
  ]

  let workspaceInfo = overrideWorkspaceInfo
  if (!workspaceInfo) {
    const invitedWorkspace = formatInvitedWorkspaceRow(invitedRow)
    workspaceInfo = (hasOwnData || !invitedWorkspace)
      ? {
        activeRole: 'Owner',
        activePermissions: null,
        activeWorkspaceId: prof.user_id || userId,
        activeWorkspaceName: fallbackWorkspaceName,
      }
      : invitedWorkspace
  }

  if (!invitedRow && workspaceInfo.activeRole === 'Owner') {
    const ownWsList = [
      formatOwnWorkspace(prof, workspaceInfo.activeWorkspaceId || userId, workspaceInfo.activeWorkspaceName, email),
    ]
    setMemoryCache(`workspaces:${emailLower}`, ownWsList, 300)
    cacheWarmTasks.push(setCached(redis, `workspaces:${emailLower}`, ownWsList, 300))
  }

  if (awaitCacheWarm) {
    await Promise.allSettled(cacheWarmTasks)
  } else {
    void Promise.allSettled(cacheWarmTasks)
  }
  return workspaceInfo
}

async function buildAuthSessionResponse({
  email,
  userId,
  prof = {},
  invitedRow = null,
  hasOwnData = false,
  fallbackFirstName = '',
  fallbackLastName = '',
  fallbackAvatarUrl = '',
}) {
  const firstName = String(prof.first_name || fallbackFirstName || '').trim()
  const lastName = String(prof.last_name || fallbackLastName || '').trim()
  const phoneVal = String(prof.phone || '').trim()
  const gstinVal = String(prof.gstin || '').trim()
  const rawShopName = prof.shop_name ? String(prof.shop_name).trim() : ''
  const fallbackWorkspaceName = `${firstName || email.split('@')[0]}'s Workshop`
  const shopName = (rawShopName && rawShopName !== 'null') ? rawShopName : ''

  const workspaceInfo = await warmSessionCachesAndResolveWorkspace({
    email,
    userId,
    prof,
    invitedRow,
    hasOwnData,
    fallbackWorkspaceName: shopName || fallbackWorkspaceName,
    awaitCacheWarm: true,
  })

  const { activeRole, activePermissions, activeWorkspaceId, activeWorkspaceName } = workspaceInfo
  const isOwnerSession = activeRole === 'Owner'
  const needsProfileCompletion = isOwnerSession
    ? (!firstName || !lastName || !phoneVal || !shopName || !gstinVal)
    : (!firstName || !lastName || !phoneVal)

  const finalToken = signLocalJwt({
    sub: userId,
    email,
    shopName: shopName || fallbackWorkspaceName,
    firstName,
    lastName,
  })

  setRequestUser({ id: userId, firstName, lastName, email })
  return {
    token: finalToken,
    activeRole,
    activePermissions,
    activeWorkspaceId,
    activeWorkspaceName,
    needsProfileCompletion,
    user: {
      id: userId,
      email,
      shopName,
      firstName,
      lastName,
      first_name: firstName,
      last_name: lastName,
      phone: phoneVal,
      gstin: gstinVal,
      address: prof.address || '',
      billingCountry: prof.billing_country || 'India',
      usageType: prof.usage_type || 'Sales',
      workspaceHandle: prof.workspace_handle || '',
      logoUrl: prof.logo_url || '',
      avatarUrl: prof.avatar_url || fallbackAvatarUrl || '',
      needsProfileCompletion,
    },
  }
}

/* POST /api/auth/login-otp — Verify 6-digit email OTP and issue login session */
router.post('/login-otp', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const otp = normalizeOtp(req.body?.otp)
  if (!email || !otp) {
    return res.status(400).json({ message: 'Email and OTP code are required.' })
  }

  try {
    const [lockedOut, storedOtp, { dbProf, invitedRow, hasOwnData, isRemoved }] = await Promise.all([
      isOtpLockedOut(email),
      readStoredOtp(email),
      fetchLoginBundle(email),
    ])

    if (lockedOut) {
      return res.status(429).json({ message: 'Too many failed OTP attempts. Please request a new OTP.' })
    }
    if (!storedOtp || String(storedOtp) !== otp) {
      await recordFailedOtpAttempt(email)
      return res.status(400).json({ message: 'Invalid or expired OTP code.' })
    }

    if (isRemoved && !invitedRow) {
      return res.status(403).json({ message: 'This account was removed from the workspace. Ask the owner to invite you again.' })
    }
    if (!dbProf && !invitedRow) {
      return res.status(404).json({ message: 'No account found with this email. Please sign up first.' })
    }

    void Promise.allSettled([
      clearOtp(email),
      clearOtpAttempts(email),
      isRemoved && invitedRow ? query('DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)', [email]) : Promise.resolve(),
    ])

    const userId = dbProf?.user_id || getLocalUserId(email)
    let prof = dbProf
    if (!prof && invitedRow) {
      await query(
        `INSERT INTO shop_profiles (email, user_id, shop_name, created_at)
         VALUES ($1, $2, NULL, NOW())
         ON CONFLICT (email) DO NOTHING`,
        [email, userId]
      ).catch(() => { })
      prof = { user_id: userId }
    }

    const payload = await buildAuthSessionResponse({
      email,
      userId,
      prof: prof || {},
      invitedRow,
      hasOwnData,
    })

    return res.json(payload)
  } catch (err) {
    console.error('[LOGIN OTP VERIFY ERROR]', err.message)
    res.status(500).json({ message: err.message || 'OTP login failed' })
  }
})

/* POST /api/auth/send-login-otp — Passwordless login OTP: account must exist, then send OTP */
router.post('/send-login-otp', strictAuthLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required' })

  try {
    const [lockedOut, coolingDown, { dbProf, invitedRow, isRemoved }] = await Promise.all([
      isOtpLockedOut(email),
      hasOtpCooldown(email),
      fetchLoginBundle(email),
    ])

    if (lockedOut) {
      return res.status(429).json({ message: 'Too many failed verification attempts. Please try again in 15 minutes.' })
    }
    if (coolingDown) {
      return res.status(429).json({ message: `Please wait ${OTP_COOLDOWN_SECONDS} seconds before requesting a new OTP.` })
    }
    if (isRemoved && !invitedRow) {
      return res.status(403).json({ message: 'This account was removed from the workspace. Ask the owner to invite you again.' })
    }
    if (!dbProf && !invitedRow) {
      return res.status(404).json({ message: 'No account found with this email. Please sign up first.' })
    }

    const displayName = dbProf?.first_name || dbProf?.shop_name || nameFromEmail(email)
    const result = await issueOtp(email, 'LOGIN OTP', displayName, true)
    res.status(result.status).json(result.body)
  } catch (err) {
    console.error('[LOGIN OTP] Unexpected error:', err.message)
    res.status(500).json({ message: 'Failed to send login OTP. Please try again.' })
  }
})

/* POST /api/auth/logout */
router.post('/logout', async (req, res) => {
  try {
    await insforge.auth.signOut()
    res.json({ message: 'Logged out successfully' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/auth/me — Return current user profile from token */
router.get('/me', async (req, res) => {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' })
  const token = auth.slice(7)

  const PROFILE_COLS = 'SELECT user_id, shop_name, first_name, last_name, phone, gstin FROM shop_profiles WHERE LOWER(email) = LOWER($1)'

  // Try local JWT first (fastest)
  try {
    const decoded = jwt.verify(token, JWT_SECRET)
    const { rows } = await query(PROFILE_COLS, [decoded.email || '']).catch(() => ({ rows: [] }))
    const p = rows[0] || {}
    setRequestUser({
      id: p.user_id || decoded.sub,
      firstName: p.first_name || decoded.firstName || '',
      lastName: p.last_name || decoded.lastName || '',
      email: decoded.email,
    })
    return res.json({
      user: {
        id: p.user_id || decoded.sub,
        email: decoded.email,
        shopName: p.shop_name || decoded.shopName || 'My Shop',
        firstName: p.first_name || decoded.firstName || '',
        lastName: p.last_name || decoded.lastName || '',
        first_name: p.first_name || decoded.firstName || '',
        last_name: p.last_name || decoded.lastName || '',
        phone: p.phone || '',
        gstin: p.gstin || '',
      },
    })
  } catch { /* not a local JWT — fall through */ }

  // Fallback to InsForge token verification
  try {
    const { data, error } = await insforge.auth.getUser(token)
    if (error) return res.status(401).json({ error: 'Unauthorized' })

    const { rows } = await query(PROFILE_COLS, [data.user.email]).catch(() => ({ rows: [] }))
    const p = rows[0] || {}
    setRequestUser({
      id: p.user_id || data.user.id,
      firstName: p.first_name || '',
      lastName: p.last_name || '',
      email: data.user.email,
    })
    res.json({
      user: {
        ...data.user,
        id: p.user_id || data.user.id,
        shopName: p.shop_name || 'My Shop',
        firstName: p.first_name || '',
        lastName: p.last_name || '',
        first_name: p.first_name || '',
        last_name: p.last_name || '',
        phone: p.phone || '',
        gstin: p.gstin || '',
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/invite — Invite a teammate to the current user's workspace */
router.post('/invite', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const role = normalizeAssignableRole(req.body?.role, 'Member')
  const permissions = req.body?.permissions || null

  if (!role) return res.status(400).json({ error: 'Invalid role. Allowed roles: Admin, Member' })
  if (!email) return res.status(400).json({ error: 'Email is required' })
  if (email === normalizeEmail(req.user.email)) {
    return res.status(400).json({ error: 'You cannot invite yourself' })
  }

  const finalPermissions = resolvePermissions(role, permissions)

  try {
    await query(
      `INSERT INTO workspace_members (workspace_owner_id, member_email, role, permissions)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_owner_id, member_email)
       DO UPDATE SET role = EXCLUDED.role, permissions = EXCLUDED.permissions`,
      [req.workspaceId, email, role, JSON.stringify(finalPermissions)]
    )

    // A new invitation reactivates a previously removed member immediately.
    // Registration/login can then proceed without the stale removal block.
    await query(
      'DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)',
      [email]
    ).catch((err) => console.error('[INVITE REACTIVATION NOTICE]', err.message))

    // Invalidate membership cache and clear any revocation flags in both memory and Redis
    invalidateRevocationCheck(email)
    deleteMemoryCache(`ws_membership:${req.workspaceId}:${email}`)
    deleteMemoryCache(`revoked_user:${email.toLowerCase()}`)
    deleteMemoryCache(`user_exists:${email.toLowerCase()}`)
    await Promise.allSettled([
      deleteCached(redis, `ws_membership:${req.workspaceId}:${email}`),
      deleteCached(redis, `workspace_member:${req.workspaceId}:${email}`),
      deleteCached(redis, `workspaces:${email}`),
      deleteCached(redis, `auth:members:${req.workspaceId}`),
      deleteCached(redis, `auth:profile:${req.workspaceId}:${email}`),
      redis.del(`revoked_user:${email.toLowerCase()}`),
      deleteCached(redis, `user_exists:${email.toLowerCase()}`)
    ])

    // In-app notification
    await notifyInvitedUser({
      inviteeEmail: email,
      senderName: req.user.shopName || req.user.email,
      role,
    })

    const frontendUrl = resolveTrustedInviteFrontendUrl(req)
    const inviteToken = jwt.sign(
      { purpose: 'workspace_invite', email, workspaceId: req.workspaceId },
      JWT_SECRET,
      { expiresIn: '7d', jwtid: randomBytes(16).toString('hex') }
    )
    const signupLink = `${frontendUrl}/signup?invite_email=${encodeURIComponent(email)}&email=${encodeURIComponent(email)}&invite_from=${encodeURIComponent(req.user.email)}&workspace=${encodeURIComponent(req.user.shopName || 'Workshop')}&invite_token=${encodeURIComponent(inviteToken)}`
    const subject = `Invitation to collaborate on ${req.user.shopName || 'Workshop'}`
    const html = getInviteEmailTemplate({
      inviteeEmail: email,
      inviterEmail: req.user.email,
      workspaceName: req.user.shopName || 'Workshop',
      role,
      signupLink,
    })

    // Await delivery so serverless (Vercel Lambda) does NOT freeze before the email is sent
    const emailResult = await dispatchInviteEmail({ to: email, subject, html }).catch(err => {
      console.error('[Invite Email] Error during invitation email dispatch:', err.message)
      return { success: false, error: err.message }
    })

    res.json({
      message: `Successfully invited ${email}`,
      emailSent: emailResult?.success !== false,
      signupLink
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

function formatInvitedWorkspace(row) {
  const rawShop = row.shop_name
  const safeShop = (rawShop && String(rawShop).trim() !== 'null' && String(rawShop).trim() !== '')
    ? rawShop
    : `${row.owner_email || 'Owner'}'s Shop`

  return {
    id: row.user_id || row.owner_email,
    shopName: safeShop,
    ownerEmail: row.owner_email,
    logoUrl: row.logo_url || null,
    isOwner: false,
    role: row.role || 'Member',
    permissions: row.permissions || {},
  }
}

function formatOwnWorkspace(own, ownUserId, fallbackShopName, email) {
  const safeOwnShop = (own?.shop_name && String(own.shop_name).trim() !== 'null' && String(own.shop_name).trim() !== '')
    ? own.shop_name
    : fallbackShopName

  return {
    id: own?.user_id || ownUserId,
    shopName: safeOwnShop,
    ownerEmail: own?.email || email,
    logoUrl: own?.logo_url || null,
    isOwner: true,
    role: 'Owner',
  }
}

/* GET /api/auth/workspaces — Fetch all workspaces accessible by the current user */
router.get('/workspaces', apiLimiter, requireAuth, async (req, res) => {
  const email = normalizeEmail(req.user.email)
  const cacheKey = `workspaces:${email}`

  // 1. Memory cache (0ms)
  const cached = getMemoryCache(cacheKey)
  if (cached) return res.json(cached)

  // 2. Redis cache — survives server restarts (350ms timeout to match TLS latency)
  try {
    const redisCached = await getCached(redis, cacheKey, 350)
    if (redisCached) {
      setMemoryCache(cacheKey, redisCached, 120)
      return res.json(redisCached)
    }
  } catch { /* Redis miss is fine, fall through to DB */ }

  try {
    const ownUserId = req.user.id || req.workspaceId
    const [ownWs, invitedRes] = await querySerial([
      {
        text: 'SELECT user_id, shop_name, email, logo_url FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
        params: [email],
      },
      {
        text: `SELECT COALESCE(p_id.user_id, p_em.user_id) AS user_id,
                      COALESCE(p_id.shop_name, p_em.shop_name) AS shop_name,
                      COALESCE(p_id.email, p_em.email) AS owner_email,
                      COALESCE(p_id.logo_url, p_em.logo_url) AS logo_url,
                      m.role,
                      m.permissions
               FROM workspace_members m
               LEFT JOIN shop_profiles p_id ON p_id.user_id::text = m.workspace_owner_id
               LEFT JOIN shop_profiles p_em ON p_id.user_id IS NULL AND LOWER(p_em.email) = LOWER(m.workspace_owner_id)
               WHERE LOWER(m.member_email) = LOWER($1)
                 AND (p_id.user_id IS NOT NULL OR p_em.user_id IS NOT NULL)
               ORDER BY m.created_at ASC`,
        params: [email],
      },
    ])

    const invitedEntries = (invitedRes.rows || []).map(formatInvitedWorkspace)

    // Only run expensive hasOwnData check IF the user is invited to another workspace
    // (needed only to distinguish pure invited members from dual-role owner/members).
    // If they have NO invited workspaces, they are always a standalone owner — no need to check products/bills!
    let hasOwnData = false
    if (invitedEntries.length > 0 && ownUserId) {
      const ownDataRes = await query(
        `SELECT (
           EXISTS (SELECT 1 FROM products WHERE user_id = $1 LIMIT 1)
           OR EXISTS (SELECT 1 FROM bills WHERE user_id = $1 LIMIT 1)
         ) AS has_data`,
        [ownUserId]
      ).catch(() => ({ rows: [] }))
      hasOwnData = ownDataRes.rows[0]?.has_data === true
    }

    let workspaces = []

    // Only include own workspace if:
    // - User has their own products/bills (they run their own business), OR
    // - They have NO invited workspaces (standalone owner)
    if (hasOwnData || invitedEntries.length === 0) {
      const ownEntry = formatOwnWorkspace(ownWs.rows[0], ownUserId, req.user?.shopName || 'My Shop', email)
      workspaces = [ownEntry, ...invitedEntries]
    } else {
      // Pure member: only show invited workspaces (no own empty workspace)
      workspaces = invitedEntries
    }

    // Store in both memory (300s) and Redis (300s)
    setMemoryCache(cacheKey, workspaces, 300)
    void setCached(redis, cacheKey, workspaces, 300)
    res.json(workspaces)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/auth/members — Fetch all members of the current workspace */
router.get('/members', apiLimiter, requireAuth, async (req, res) => {
  const cacheKey = `auth:members:${req.workspaceId}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)
    // Fetch workspace owner details strictly scoped to req.workspaceId
    const ownerRes = await query(
      `SELECT user_id, email, shop_name, created_at
       FROM shop_profiles
       WHERE user_id::text = $1 OR LOWER(email) = LOWER($1)`,
      [req.workspaceId]
    )

    let membersList = []
    let ownerEmail = req.user?.email

    if (ownerRes.rows.length > 0) {
      const owner = ownerRes.rows[0]
      ownerEmail = owner.email
      membersList.push({
        id: `owner-${owner.user_id || owner.email}`,
        member_email: owner.email,
        role: 'Admin',
        isOwner: true,
        permissions: FULL_ADMIN_PERMISSIONS,
        created_at: owner.created_at || new Date().toISOString(),
      })
    } else if (req.user?.email) {
      membersList.push({
        id: `owner-${req.workspaceId}`,
        member_email: req.user.email,
        role: 'Admin',
        isOwner: true,
        permissions: FULL_ADMIN_PERMISSIONS,
        created_at: new Date().toISOString(),
      })
    }

    // Fetch invited members
    const { rows } = await query(
      `SELECT id, member_email, role, permissions, created_at
       FROM workspace_members
       WHERE workspace_owner_id = $1
          OR workspace_owner_id = $2
          OR LOWER(workspace_owner_id) = LOWER($3)
          OR workspace_owner_id IN (SELECT user_id::text FROM shop_profiles WHERE LOWER(email) = LOWER($3))
       ORDER BY id ASC`,
      [req.workspaceId, String(req.user?.id || ''), String(ownerEmail || '')]
    )

    const ownerEmails = new Set(membersList.map(m => m.member_email?.toLowerCase()))
    const invitedMembers = rows
      .filter(r => !ownerEmails.has(r.member_email?.toLowerCase()))
      .map(r => {
        let perms = r.permissions
        if (typeof perms === 'string') {
          try { perms = JSON.parse(perms) } catch { perms = {} }
        }
        return { ...r, permissions: perms || {} }
      })

    membersList = membersList.concat(invitedMembers)
    void setCached(redis, cacheKey, membersList, 120)
    res.json(membersList)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/auth/members/:id/permissions — Update a member's role and permissions */
router.put('/members/:id/permissions', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {
  const memberId = String(req.params.id || '').trim()
  const { role, permissions } = req.body
  const safeRole = normalizeAssignableRole(role, null)
  if (role !== undefined && role !== null && role !== '' && !safeRole) {
    return res.status(400).json({ error: 'Invalid role. Allowed roles: Admin, Member' })
  }

  if (!memberId) return res.status(400).json({ error: 'Member ID is required' })

  try {
    const resolvedPerms = (safeRole || permissions)
      ? JSON.stringify(resolvePermissions(safeRole || 'Member', permissions))
      : null

    const { rows } = await query(
      `UPDATE workspace_members
       SET role        = COALESCE($1, role),
           permissions = COALESCE($2::jsonb, permissions)
       WHERE (id::text = $3 OR LOWER(member_email) = LOWER($3))
         AND (
           workspace_owner_id = $4
           OR workspace_owner_id IN (SELECT user_id::text FROM shop_profiles WHERE user_id::text = $4 OR LOWER(email) = LOWER($4))
           OR LOWER(workspace_owner_id) IN (SELECT LOWER(email) FROM shop_profiles WHERE user_id::text = $4 OR LOWER(email) = LOWER($4))
         )
       RETURNING id, member_email, role, permissions, created_at`,
      [
        safeRole || null,
        resolvedPerms,
        memberId,
        req.workspaceId
      ]
    )

    const finalMember = rows[0]
    if (!finalMember) {
      return res.status(404).json({ error: 'Member not found in this workspace' })
    }

    if (finalMember?.member_email) {
      const memberEmail = finalMember.member_email.toLowerCase()

      // 1. Clear all caches for this member (in-memory + Redis)
      deleteMemoryCache(`workspaces:${memberEmail}`)
      deleteMemoryCache(`ws_membership:${req.workspaceId}:${memberEmail}`)
      deleteMemoryCache(`auth:profile:${req.workspaceId}:${memberEmail}`)
      await Promise.allSettled([
        deleteCached(redis, `workspaces:${memberEmail}`),
        deleteCached(redis, `ws_membership:${req.workspaceId}:${memberEmail}`),
        deleteCached(redis, `auth:profile:${req.workspaceId}:${memberEmail}`)
      ])

      // 2. Push new role+permissions to the member's live browser session via realtime
      // The member's frontend subscribes to permissions:<userId> and updates sessionStorage instantly
      try {
        const { rows: memberProfile } = await query(
          'SELECT user_id FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
          [memberEmail]
        ).catch(() => ({ rows: [] }))

        const memberUserId = memberProfile[0]?.user_id
        if (memberUserId) {
          await insforge.realtime.publish(
            `permissions:${memberUserId}`,
            'ws_permissions_updated',
            {
              role: finalMember.role,
              perms: finalMember.permissions,
              memberEmail: memberEmail,
              workspaceId: req.workspaceId,
            }
          ).catch(() => { })  // Don't fail the request if realtime is unavailable
        }
      } catch {
        // Realtime push is best-effort — the member will get correct permissions on next login
      }
    }

    await deleteCached(redis, `auth:members:${req.workspaceId}`).catch(() => { })

    res.json({ message: 'Permissions updated successfully', member: finalMember })
  } catch (err) {
    console.error('[MEMBER PERMISSIONS ERROR]', err.message)
    res.status(500).json({ error: err.message })
  }
})


/* DELETE /api/auth/members/:id — Remove a member from the current workspace */
router.delete('/members/:id', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {

  const memberId = String(req.params.id || '').trim()
  if (!memberId) return res.status(400).json({ error: 'Member ID or email is required' })

  // New rows store the owner as a user id, old rows store his email.
  // Accept both, so every row of this workspace is in scope.
  try {
    // 1. Find the member in this workspace only.
    const { rows: memberRows } = await query(
      `SELECT LOWER(member_email) AS email FROM workspace_members
       WHERE (id::text = $1 OR LOWER(member_email) = LOWER($1))
         AND LOWER(workspace_owner_id) IN (
           SELECT LOWER($2::text)
           UNION
           SELECT LOWER(user_id::text) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
           UNION
           SELECT LOWER(email) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
         )
       LIMIT 1`,
      [memberId, req.workspaceId]
    )

    const targetEmail = memberRows[0]?.email
    if (!targetEmail) {
      return res.status(404).json({ error: 'Member not found in this workspace' })
    }

    // Safety: cannot delete yourself
    if (targetEmail === normalizeEmail(req.user.email)) {
      return res.status(400).json({ error: 'You cannot delete yourself from the workspace' })
    }

    // 2. Delete every row for him in this workspace. Other workspaces stay.
    const { rowCount } = await query(
      `DELETE FROM workspace_members
       WHERE LOWER(member_email) = $1
         AND LOWER(workspace_owner_id) IN (
           SELECT LOWER($2::text)
           UNION
           SELECT LOWER(user_id::text) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
           UNION
           SELECT LOWER(email) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
         )`,
      [targetEmail, req.workspaceId]
    )

    // Say so when nothing was deleted. A 200 with a stale row is worse than an error.
    if (!rowCount) {
      return res.status(409).json({ error: 'Member could not be removed. Reload the list and try again.' })
    }

    // 3. Block his login, unless he is still a member of another workspace.
    //    Only membership rows are gone. His products, bills and other data stay.
    const backendClient = await pool.connect()
    let otherRows
    try {
      await backendClient.query("SELECT set_config('app.current_user_id', '', false), set_config('app.bypass_rls', 'on', false)")
      const otherRes = await backendClient.query(
        `SELECT 1 FROM workspace_members wm
       WHERE LOWER(wm.member_email) = $1
         AND NOT EXISTS (
           SELECT 1 FROM removed_members rm WHERE LOWER(rm.email) = LOWER(wm.member_email)
         )
       LIMIT 1`,
        [targetEmail]
      )
      otherRows = otherRes.rows
    } finally {
      backendClient.release()
    }
    const loginBlocked = otherRows.length === 0

    if (loginBlocked) {
      // The table keeps the block after a restart. The flag ends a live session now.
      try {
        const revokeClient = await pool.connect()
        try {
          await revokeClient.query('BEGIN')
          await revokeClient.query("SELECT set_config('app.current_user_id', '', true), set_config('app.bypass_rls', 'on', true)")
          await revokeClient.query(
            'INSERT INTO removed_members (email) VALUES ($1) ON CONFLICT (email) DO NOTHING',
            [targetEmail]
          )
          await revokeClient.query('COMMIT')
        } catch (err) {
          await revokeClient.query('ROLLBACK').catch(() => { })
          throw err
        } finally {
          revokeClient.release()
        }
      } catch (err) {
        console.error('[MEMBER BLOCK ERROR]', err.message)
        return res.status(500).json({ error: 'Member removed, but login revocation was not persisted. Retry the revocation.' })
      }
      invalidateRevocationCheck(targetEmail)
      setMemoryCache(`revoked_user:${targetEmail}`, true, 604800)
      await redis.set(`revoked_user:${targetEmail}`, 'true', { ex: 604800 }).catch(() => { })
    }

    // 4. Delete his account row only when he owns no records in any table.
    //    His records in this workspace are saved under the workspace id, so they stay.
    //    If the check fails, keep the row: a kept row is safe, a lost record is not.
    let ownsData = true
    try {
      const { rows } = await query(
        `SELECT 1 FROM shop_profiles sp
         WHERE LOWER(sp.email) = $1
           AND (
             EXISTS (SELECT 1 FROM products t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM product_price_history t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM product_stock_history t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM import_stock t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM import_stock_payments t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM people t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM bills t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM quotes t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM workflows t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM workflow_runs t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM workflow_outbox t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM chat_sessions t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM notes t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM emails t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM bill_templates t WHERE t.user_id::text = sp.user_id::text)
             OR EXISTS (SELECT 1 FROM uoms t WHERE t.user_id::text = sp.user_id::text)
           )
         LIMIT 1`,
        [targetEmail]
      )
      ownsData = rows.length > 0
    } catch (err) {
      console.error('[MEMBER DATA CHECK ERROR]', err.message)
    }

    if (!ownsData) {
      await query('DELETE FROM shop_profiles WHERE LOWER(email) = $1', [targetEmail])
        .catch((err) => console.error('[MEMBER PROFILE DELETE ERROR]', err.message))
    }

    // 5. Clear the caches that hold his membership and profile.
    deleteMemoryCache(`ws_membership:${req.workspaceId}:${targetEmail}`)
    deleteMemoryCache(`user_id_map:${targetEmail}`)
    deleteMemoryCache(`user_auth_prof:${targetEmail}`)
    deleteMemoryCache(`user_exists:${targetEmail}`)
    await Promise.allSettled([
      deleteCached(redis, `ws_membership:${req.workspaceId}:${targetEmail}`),
      deleteCached(redis, `workspaces:${targetEmail}`),
      deleteCached(redis, `auth:members:${req.workspaceId}`),
      deleteCached(redis, `auth:profile:${req.workspaceId}:${targetEmail}`),
      deleteCached(redis, `user_auth_prof:${targetEmail}`),
      deleteCached(redis, `user_exists:${targetEmail}`)
    ])

    res.json({ message: 'Member removed from workspace successfully', loginBlocked })
  } catch (err) {
    console.error('[MEMBER DELETE DATABASE ERROR]', err.message)
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/update-password — Change password from Settings (authenticated) */
router.post('/update-password', apiLimiter, requireAuth, async (req, res) => {
  const email = req.user?.email
  const { currentPassword, newPassword } = req.body

  if (!email) return res.status(401).json({ message: 'Unauthorized' })
  if (!currentPassword || !newPassword) return res.status(400).json({ message: 'Current password and new password are required' })
  if (newPassword.length < 6) return res.status(400).json({ message: 'New password must be at least 6 characters long' })

  try {
    const { rows } = await query(
      'SELECT password FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
      [email]
    )

    const storedPass = rows[0]?.password
    let isPasswordValid = true

    if (storedPass) {
      // Authoritative local credential (updated by OTP reset and password change)
      isPasswordValid = verifyPassword(currentPassword, storedPass)
    } else {
      try {
        const { error } = await insforge.auth.signInWithPassword({ email, password: currentPassword })
        if (error) isPasswordValid = false
      } catch {
        isPasswordValid = false
      }
    }

    if (!isPasswordValid) {
      return res.status(400).json({ message: 'Current password is incorrect' })
    }

    const hashedNewPassword = hashPassword(newPassword)
    await query(
      'UPDATE shop_profiles SET password = $1 WHERE LOWER(email) = LOWER($2)',
      [hashedNewPassword, email]
    )

    // Clear stale auth profile & password caches
    const normalizedUpdatePw = normalizeEmail(email)
    await Promise.allSettled([
      deleteCached(redis, `user_auth_prof:${normalizedUpdatePw}`),
      redis.del(`pw_cache:${normalizedUpdatePw}`)
    ])

    // Sync to InsForge auth if available
    await insforge.auth.updateUser({ password: newPassword }).catch(() => { })

    console.log('[UPDATE PASSWORD] Password updated successfully')
    res.json({ message: 'Password updated successfully!' })
  } catch (err) {
    console.error('[UPDATE PASSWORD] Error updating password:', err.message)
    res.status(500).json({ message: 'Failed to update password. Please try again.' })
  }
})

/* GET /api/auth/diagnostic — Health check for backend services */
router.get('/diagnostic', apiLimiter, requireAuth, async (req, res) => {
  const status = {
    env: {
      NODE_ENV: process.env.NODE_ENV,
      DATABASE_URL_SET: !!process.env.DATABASE_URL,
      INSFORGE_API_BASE_URL_SET: !!process.env.INSFORGE_API_BASE_URL,
      INSFORGE_API_KEY_SET: !!process.env.INSFORGE_API_KEY,
      UPSTASH_REDIS_REST_URL_SET: !!process.env.UPSTASH_REDIS_REST_URL,
      QSTASH_TOKEN_SET: !!process.env.QSTASH_TOKEN,
      SMTP_HOST_SET: !!process.env.SMTP_HOST,
      SMTP_USER_SET: !!process.env.SMTP_USER,
      SMTP_PASS_SET: !!process.env.SMTP_PASS,
    },
    database: null,
    redis: null,
    smtp: null,
  }

  // 1. Database
  try {
    const { rows } = await query('SELECT NOW()')
    status.database = { success: true, time: rows[0].now }
  } catch (err) {
    status.database = { success: false, error: err.message }
  }

  // 2. Redis
  try {
    await redis.set('test_diagnostic_key', 'ok', { ex: 5 })
    const val = await redis.get('test_diagnostic_key')
    status.redis = { success: val === 'ok' }
  } catch (err) {
    status.redis = { success: false, error: err.message }
  }

  // 3. SMTP
  try {
    await import('../lib/smtp.js')
    status.smtp = { success: true, details: 'Transporter loaded' }
  } catch (err) {
    status.smtp = { success: false, error: err.message }
  }

  res.json(status)
})

const profileCacheGen = new Map()

export function bumpProfileCacheGen(ids = []) {
  for (const rawId of ids) {
    const key = String(rawId || '').trim()
    if (!key) continue
    profileCacheGen.set(key, (profileCacheGen.get(key) || 0) + 1)
  }
}

async function resolveWorkspaceOwnerId(rawWorkspaceId) {
  const id = String(rawWorkspaceId || '').trim()
  if (!id?.includes('@')) return id
  const r = await query(
    `SELECT user_id FROM shop_profiles WHERE user_id::text = $1::text OR LOWER(email) = LOWER($1) LIMIT 1`,
    [id]
  )
  return r.rows[0]?.user_id ? String(r.rows[0].user_id) : id
}

/* GET /api/auth/profile — Fetch full profile and workspace role for the logged-in user */
router.get('/profile', apiLimiter, requireAuth, async (req, res) => {
  try {
    const email = req.user?.email
    if (!email) return res.status(401).json({ error: 'Unauthorized' })

    const cacheWsKey = String(req.workspaceId || 'default')
    const cacheKey = `auth:profile:${cacheWsKey}:${email.toLowerCase()}`
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const genBefore = profileCacheGen.get(cacheWsKey) || 0
    const billingWorkspaceId = await resolveWorkspaceOwnerId(req.workspaceId)
    const billingGenBefore = billingWorkspaceId ? (profileCacheGen.get(billingWorkspaceId) || 0) : 0
    const [{ rows }, wsBillingRes] = await Promise.all([
      query(
        'SELECT user_id, shop_name, email, first_name, last_name, phone, gstin, address, avatar_url, logo_url FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
        [email]
      ),
      billingWorkspaceId
        ? query(
          'SELECT billing_preferences FROM shop_profiles WHERE user_id::text = $1::text LIMIT 1',
          [billingWorkspaceId]
        )
        : Promise.resolve({ rows: [] }),
    ])
    const rawWsBilling = wsBillingRes?.rows?.[0]?.billing_preferences
    const billingPreferences = sanitizeBillingPreferencesForClient(rawWsBilling)

    let role = 'Owner'
    let permissions = null
    if (req.workspaceId) {
      const { rows: memRows } = await query(
        'SELECT role, permissions FROM workspace_members WHERE workspace_owner_id = $1 AND LOWER(member_email) = LOWER($2)',
        [req.workspaceId, email]
      )
      if (memRows.length > 0) {
        role = memRows[0].role || 'Member'
        permissions = memRows[0].permissions || {}
      }
    }

    let profilePayload
    if (rows.length === 0) {
      profilePayload = {
        email,
        firstName: req.user?.firstName || req.user?.name?.split(' ')[0] || '',
        lastName: req.user?.lastName || req.user?.name?.split(' ').slice(1).join(' ') || '',
        shopName: req.user?.shopName || '',
        phone: '', gstin: '', address: '',
        avatarUrl: '', logoUrl: '',
        billingPreferences,
        role, permissions,
      }
    } else {
      const row = rows[0]
      profilePayload = {
        userId: row.user_id,
        email: row.email,
        firstName: row.first_name || req.user?.firstName || req.user?.name?.split(' ')[0] || '',
        lastName: row.last_name || req.user?.lastName || req.user?.name?.split(' ').slice(1).join(' ') || '',
        shopName: row.shop_name || req.user?.shopName || '',
        phone: row.phone || '',
        gstin: row.gstin || '',
        address: row.address || '',
        avatarUrl: row.avatar_url || '',
        logoUrl: row.logo_url || '',
        billingPreferences,
        role, permissions,
      }
    }
    const sameGen =
      (profileCacheGen.get(cacheWsKey) || 0) === genBefore &&
      (!billingWorkspaceId || (profileCacheGen.get(billingWorkspaceId) || 0) === billingGenBefore)
    if (sameGen) {
      void setCached(redis, cacheKey, profilePayload, 120)
    }
    res.json(profilePayload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/auth/profile — Update name / email / avatar fields */
router.put('/profile', apiLimiter, requireAuth, async (req, res) => {
  try {
    const userEmail = req.user?.email
    if (!userEmail) return res.status(401).json({ error: 'Unauthorized' })

    const { firstName, lastName, avatarUrl, avatar_url } = req.body
    const targetAvatar = avatarUrl !== undefined ? avatarUrl : avatar_url
    // Retain verified login email; do not overwrite email identity from unverified profile payload
    if (targetAvatar !== undefined) {
      await query(
        `UPDATE shop_profiles
         SET first_name = $1, last_name = $2, avatar_url = $3
         WHERE LOWER(email) = LOWER($4)`,
        [firstName, lastName, targetAvatar, userEmail]
      )
    } else {
      await query(
        `UPDATE shop_profiles
         SET first_name = $1, last_name = $2
         WHERE LOWER(email) = LOWER($3)`,
        [firstName, lastName, userEmail]
      )
    }

    // Keep billing history in sync — update created_by_name on all bills
    // this user created so the billing list shows their current name
    const newName = `${firstName || ''} ${lastName || ''}`.trim()
    if (newName) {
      await query(
        `UPDATE bills SET created_by_name = $1 WHERE LOWER(created_by_email) = LOWER($2)`,
        [newName, userEmail]
      ).catch(() => { }) // non-fatal: bills table may not have the column yet
    }

    const normalizedProf = normalizeEmail(userEmail)
    await Promise.allSettled([
      deleteCached(redis, `user_auth_prof:${normalizedProf}`),
      deleteCached(redis, `workspaces:${normalizedProf}`),
      deleteCached(redis, `auth:profile:${req.workspaceId || 'default'}:${normalizedProf}`),
      deleteCached(redis, `auth:members:${req.workspaceId}`),
      newName ? deleteCachedPattern(redis, `billing:list:${req.workspaceId}:*`) : Promise.resolve(),
      newName ? deleteCachedPattern(redis, `billing:item:${req.workspaceId}:*`) : Promise.resolve(),
    ])

    res.json({ message: 'Profile details saved successfully!' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

function sanitizeBillingPreferencesForClient(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  if (!raw.gstConnector || typeof raw.gstConnector !== 'object' || Array.isArray(raw.gstConnector)) {
    return raw
  }
  const safeConnector = { ...raw.gstConnector }
  const hasClientSecret = Boolean(safeConnector.clientSecret)
  const hasApiPassword = Boolean(safeConnector.apiPassword)
  delete safeConnector.clientSecret
  delete safeConnector.apiPassword
  return {
    ...raw,
    gstConnector: {
      ...safeConnector,
      hasClientSecret,
      hasApiPassword,
    },
  }
}

/* PUT /api/auth/workspace — Update workspace / shop details including logo */
router.put('/workspace', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {
  try {
    const userEmail = req.user?.email
    const workspaceId = req.workspaceId
    if (!userEmail) return res.status(401).json({ error: 'Unauthorized' })

    const { shopName, phone, gstin, address, logoUrl, logo_url, billingPreferences, billing_preferences } = req.body
    const targetName = shopName !== undefined ? (shopName?.trim() || null) : null
    const targetPhone = phone !== undefined ? phone : null
    const targetGstin = gstin !== undefined ? gstin : null
    const targetAddress = address !== undefined ? address : null
    const rawBillingPrefs = billingPreferences ?? billing_preferences
    let targetBillingPrefs = null
    if (rawBillingPrefs && typeof rawBillingPrefs === 'object' && !Array.isArray(rawBillingPrefs)) {
      const normalizedPrefs = { ...rawBillingPrefs }
      if (normalizedPrefs.invoicePrefix !== undefined) {
        const prefixCheck = validateInvoicePrefix(normalizedPrefs.invoicePrefix)
        if (!prefixCheck.ok) {
          return res.status(400).json({ error: prefixCheck.error })
        }
        normalizedPrefs.invoicePrefix = prefixCheck.value
      }
      targetBillingPrefs = JSON.stringify(normalizedPrefs)
    }
    let targetLogo = null
    if (logoUrl !== undefined) {
      targetLogo = logoUrl
    } else if (logo_url !== undefined) {
      targetLogo = logo_url
    }
    const targetWorkspaceId = await resolveWorkspaceOwnerId(workspaceId)
    if (!targetWorkspaceId) {
      return res.status(400).json({ error: 'Workspace ID is required' })
    }

    const hasWorkspaceIdentityChange =
      targetName !== null ||
      targetPhone !== null ||
      targetGstin !== null ||
      targetAddress !== null ||
      targetLogo !== null

    if (targetBillingPrefs && !hasWorkspaceIdentityChange) {
      let strippedPrefsJson = targetBillingPrefs
      try {
        const parsedPrefs = JSON.parse(targetBillingPrefs)
        if (parsedPrefs && typeof parsedPrefs === 'object' && !Array.isArray(parsedPrefs)) {
          delete parsedPrefs.gstConnector
          strippedPrefsJson = JSON.stringify(parsedPrefs)
        }
      } catch {
        // Keep validated JSON string
      }
      const migrateIfEmpty = Boolean(req.body?.migrateIfEmpty)
      if (migrateIfEmpty) {
        const migRes = await query(
          `UPDATE shop_profiles
           SET billing_preferences = $2::jsonb
           WHERE user_id::text = $1
             AND (billing_preferences IS NULL OR billing_preferences = '{}'::jsonb)
           RETURNING billing_preferences`,
          [targetWorkspaceId, strippedPrefsJson]
        )
        if (migRes.rows.length === 0) {
          const existingRes = await query(
            `SELECT billing_preferences FROM shop_profiles WHERE user_id::text = $1 LIMIT 1`,
            [targetWorkspaceId]
          )
          const existingPrefs = sanitizeBillingPreferencesForClient(existingRes.rows[0]?.billing_preferences)
          return res.json({ migrated: false, billingPreferences: existingPrefs })
        }
        const wsCacheIds = Array.from(new Set([String(targetWorkspaceId || ''), String(workspaceId || '')].filter(Boolean)))
        bumpProfileCacheGen([...wsCacheIds, 'default'])
        await Promise.all([
          ...wsCacheIds.map(id => clearInvoicePrefixCache(id)),
          ...wsCacheIds.map(id => deleteCachedPattern(redis, `auth:profile:${id}:*`)),
          deleteCachedPattern(redis, `auth:profile:default:*`),
        ])
        return res.json({ migrated: true, billingPreferences: sanitizeBillingPreferencesForClient(migRes.rows[0].billing_preferences) })
      }
      const prefsUpdateRes = await query(
        `UPDATE shop_profiles
         SET billing_preferences = COALESCE(billing_preferences, '{}'::jsonb) || $2::jsonb
         WHERE user_id::text = $1`,
        [targetWorkspaceId, strippedPrefsJson]
      )
      if (!prefsUpdateRes.rowCount) {
        return res.status(404).json({ error: 'Workspace profile not found' })
      }
      const wsCacheIds = Array.from(new Set([String(targetWorkspaceId || ''), String(workspaceId || '')].filter(Boolean)))
      bumpProfileCacheGen([...wsCacheIds, 'default'])
      await Promise.all([
        ...wsCacheIds.map(id => clearInvoicePrefixCache(id)),
        ...wsCacheIds.map(id => deleteCachedPattern(redis, `auth:profile:${id}:*`)),
        deleteCachedPattern(redis, `auth:profile:default:*`),
      ])
      return res.json({ message: 'Billing preferences saved successfully!' })
    }

    let mergedWsBillingPrefs = targetBillingPrefs
    if (targetBillingPrefs) {
      try {
        const parsedPrefs = JSON.parse(targetBillingPrefs)
        if (parsedPrefs && typeof parsedPrefs === 'object' && !Array.isArray(parsedPrefs)) {
          delete parsedPrefs.gstConnector
          mergedWsBillingPrefs = JSON.stringify(parsedPrefs)
        }
      } catch {
        // Keep validated JSON string
      }
    }
    const wsUpdateRes = await query(
      `UPDATE shop_profiles
       SET shop_name           = COALESCE(NULLIF($1, ''), shop_name),
           phone               = COALESCE($2, phone),
           gstin               = COALESCE($3, gstin),
           address             = COALESCE($4, address),
           logo_url            = COALESCE($5, logo_url),
           billing_preferences = CASE
             WHEN $7::jsonb IS NULL AND $3 IS NULL THEN billing_preferences
             WHEN $3 IS NULL THEN COALESCE(billing_preferences, '{}'::jsonb) || $7::jsonb
             ELSE jsonb_set(
               COALESCE(billing_preferences, '{}'::jsonb) || COALESCE($7::jsonb, '{}'::jsonb),
               '{gstConnector}',
               CASE
                 WHEN jsonb_typeof(billing_preferences->'gstConnector') = 'object'
                   THEN billing_preferences->'gstConnector'
                 ELSE '{}'::jsonb
               END || jsonb_build_object('gstin', $3::text),
               true
             )
           END
       WHERE user_id::text = $6`,
      [targetName, targetPhone, targetGstin, targetAddress, targetLogo, targetWorkspaceId, mergedWsBillingPrefs]
    )
    if (!wsUpdateRes.rowCount) {
      return res.status(404).json({ error: 'Workspace profile not found' })
    }

    const wsCacheIds = Array.from(new Set([String(targetWorkspaceId || ''), String(workspaceId || '')].filter(Boolean)))
    bumpProfileCacheGen([...wsCacheIds, 'default'])
    if (targetBillingPrefs) {
      await Promise.all(wsCacheIds.map(id => clearInvoicePrefixCache(id)))
    }

    const normalized = normalizeEmail(userEmail)
    deleteMemoryCache(`workspaces:${normalized}`)
    deleteMemoryCache(`user_auth_prof:${normalized}`)
    deleteMemoryCache(`user_id_map:${normalized}`)
    await Promise.allSettled([
      deleteCached(redis, `workspaces:${normalized}`),
      deleteCached(redis, `user_auth_prof:${normalized}`),
      deleteCached(redis, `user_id_map:${normalized}`),
      deleteCached(redis, `auth:members:${workspaceId}`),
      ...wsCacheIds.map(id => deleteCachedPattern(redis, `auth:profile:${id}:*`)),
      deleteCachedPattern(redis, `auth:profile:default:*`),
      deleteCachedPattern(redis, `billing:list:${workspaceId}:*`),
      deleteCachedPattern(redis, `billing:item:${workspaceId}:*`),
      deleteCachedPattern(redis, `quotes:${workspaceId}:*`),
      deleteCachedPattern(redis, 'quotes:*')
    ])

    res.json({ message: 'Workspace details saved successfully!' })
  } catch (err) {
    console.error('[Update Workspace Error]:', err.message)
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/auth/complete-profile — Complete missing details after Google login */
router.put('/complete-profile', apiLimiter, requireAuth, async (req, res) => {
  try {
    const userEmail = normalizeEmail(req.user?.email)
    if (!userEmail) return res.status(401).json({ error: 'Unauthorized' })

    const body = req.body || {}
    const firstName = String(body.firstName || body.first_name || '').trim()
    const lastName = String(body.lastName || body.last_name || '').trim()
    const rawShop = String(body.shopName || body.companyName || '').trim()
    const phone = String(body.phone || '').trim()
    const gstin = String(body.gstin || '').trim().toUpperCase()
    const address = body.address !== undefined ? String(body.address || '').trim() : null
    const billingCountry = body.billingCountry ? String(body.billingCountry).trim() : null
    const usageType = body.usageType ? String(body.usageType).trim() : null
    const referralSource = body.referralSource ? String(body.referralSource).trim() : null
    const workspaceHandle = body.workspaceHandle ? String(body.workspaceHandle).trim() : null
    const logoUrl = body.logoUrl || body.companyLogo || null

    const isOwnerSession = !req.memberRole || String(req.memberRole).toLowerCase() === 'owner'
    if (!firstName || !lastName) {
      return res.status(400).json({ message: 'First name and last name are required.' })
    }
    if (!phone || !/^[+\d\s\-()]{7,15}$/.test(phone)) {
      return res.status(400).json({ message: 'A valid phone number (7-15 characters) is required.' })
    }
    if (isOwnerSession && !rawShop) {
      return res.status(400).json({ message: 'Company / Shop name is required.' })
    }
    if (isOwnerSession && (!gstin || !/^[A-Z0-9]{15}$/.test(gstin))) {
      return res.status(400).json({ message: 'A valid 15-character GSTIN is required.' })
    }
    if (isOwnerSession && !address) {
      return res.status(400).json({ message: 'Business address is required.' })
    }

    const userId = String(req.user?.id || getLocalUserId(userEmail))
    const finalHandle = workspaceHandle || (rawShop ? rawShop.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : null)

    if (isOwnerSession) {
      await query(
        `UPDATE shop_profiles
         SET first_name          = $1,
             last_name           = $2,
             phone               = $3,
             shop_name           = $4,
             gstin               = $5,
             address             = COALESCE($6, address),
             billing_country     = COALESCE($7, billing_country),
             usage_type          = COALESCE($8, usage_type),
             referral_source     = COALESCE($9, referral_source),
             workspace_handle    = COALESCE($10, workspace_handle),
             logo_url            = COALESCE($11, logo_url),
             billing_preferences = jsonb_set(
               COALESCE(billing_preferences, '{}'::jsonb),
               '{gstConnector}',
               CASE
                 WHEN jsonb_typeof(billing_preferences->'gstConnector') = 'object'
                   THEN billing_preferences->'gstConnector'
                 ELSE '{}'::jsonb
               END || jsonb_build_object('gstin', $5::text),
               true
             )
         WHERE LOWER(email) = LOWER($12)`,
        [firstName, lastName, phone, rawShop, gstin, address, billingCountry, usageType, referralSource, finalHandle, logoUrl, userEmail]
      )
    } else {
      await query(
        `UPDATE shop_profiles
         SET first_name = $1,
             last_name  = $2,
             phone      = $3,
             address    = COALESCE($4, address)
         WHERE LOWER(email) = LOWER($5)`,
        [firstName, lastName, phone, address, userEmail]
      )
    }

    const activeShopName = rawShop || `${firstName}'s Workshop`
    const refreshedToken = signLocalJwt({ sub: userId, email: userEmail, shopName: activeShopName, firstName, lastName })

    deleteMemoryCache(`workspaces:${userEmail}`)
    deleteMemoryCache(`user_auth_prof:${userEmail}`)
    deleteMemoryCache(`user_id_map:${userEmail}`)
    setMemoryCache(`user_id_map:${userEmail}`, userId, 300)
    setMemoryCache(`user_exists:${userEmail}`, 'true', 600)
    setMemoryCache(`revoked_user:${userEmail}`, false, 600)

    let hasInvitedWorkspaces = false
    if (isOwnerSession) {
      const invCheck = await query(
        'SELECT 1 FROM workspace_members WHERE LOWER(member_email) = LOWER($1) LIMIT 1',
        [userEmail]
      ).catch(() => ({ rows: [] }))
      hasInvitedWorkspaces = (invCheck.rows?.length || 0) > 0
    }

    bumpProfileCacheGen([req.workspaceId, userId, 'default'].filter(Boolean))
    const warmOps = [
      deleteCached(redis, `user_auth_prof:${userEmail}`),
      setCached(redis, `user_id_map:${userEmail}`, userId, 3600),
      setCached(redis, `user_exists:${userEmail}`, 'true', 600),
      deleteCached(redis, `auth:members:${req.workspaceId}`),
      deleteCachedPattern(redis, `auth:profile:${req.workspaceId || 'default'}:*`),
    ]

    if (isOwnerSession && !hasInvitedWorkspaces) {
      const warmedWs = [formatOwnWorkspace({ user_id: userId, shop_name: activeShopName, email: userEmail, logo_url: logoUrl }, userId, activeShopName, userEmail)]
      setMemoryCache(`workspaces:${userEmail}`, warmedWs, 300)
      warmOps.push(setCached(redis, `workspaces:${userEmail}`, warmedWs, 300))
    } else {
      warmOps.push(deleteCached(redis, `workspaces:${userEmail}`))
    }

    await Promise.allSettled(warmOps)

    return res.json({
      message: 'Profile details completed successfully!',
      token: refreshedToken,
      activeWorkspaceName: isOwnerSession ? activeShopName : undefined,
      needsProfileCompletion: false,
      user: {
        id: userId,
        email: userEmail,
        shopName: activeShopName,
        firstName,
        lastName,
        first_name: firstName,
        last_name: lastName,
        phone,
        gstin: isOwnerSession ? gstin : '',
        address: address || '',
        billingCountry: billingCountry || 'India',
        usageType: usageType || 'Sales',
        workspaceHandle: finalHandle || '',
        logoUrl: logoUrl || '',
        needsProfileCompletion: false,
      },
    })
  } catch (err) {
    console.error('[Complete Profile Error]:', err.message)
    return res.status(500).json({ message: 'Failed to save profile details.' })
  }
})

/* DELETE /api/auth/workspace — Permanently delete workspace and its members & data */
router.delete('/workspace', apiLimiter, requireAuth, async (req, res) => {
  try {
    const userEmail = req.user?.email
    const userId = String(req.user?.id || '')
    const wsId = String(req.workspaceId || '')
    if (!userEmail) return res.status(401).json({ error: 'Unauthorized' })

    // Verify ownership strictly against requested workspaceId (no implicit fallback to own workspace)
    const ownerRes = await query(
      'SELECT user_id, shop_name FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
      [userEmail]
    ).catch(() => ({ rows: [] }))

    const profileUserId = ownerRes.rows[0]?.user_id ? String(ownerRes.rows[0].user_id) : ''
    if (!wsId) {
      return res.status(400).json({ error: 'Requested workspace ID could not be verified' })
    }
    const isOwnerOfWs = Boolean(
      !req.memberRole &&
      profileUserId &&
      (wsId === profileUserId || wsId === userId)
    )

    if (isOwnerOfWs) {
      const { rows: memberRows } = await query(
        `SELECT DISTINCT LOWER(member_email) AS member_email
         FROM workspace_members
         WHERE (workspace_owner_id = $1
            OR workspace_owner_id = $2
            OR LOWER(workspace_owner_id) = LOWER($3)
            OR workspace_owner_id IN (SELECT user_id::text FROM shop_profiles WHERE LOWER(email) = LOWER($3)))
           AND member_email IS NOT NULL`,
        [wsId, profileUserId, userEmail]
      ).catch(() => ({ rows: [] }))

      const memberEmails = memberRows
        .map(r => r.member_email?.trim()?.toLowerCase())
        .filter(email => email && email !== userEmail.toLowerCase())

      const targets = [...new Set([wsId, profileUserId, userEmail].filter(Boolean))]

      // Run all required workspace data & membership deletes atomically in one transaction
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SELECT set_config('app.current_user_id', $1, true), set_config('app.bypass_rls', 'on', true)", [profileUserId || wsId])
        await client.query(
          `DELETE FROM workspace_members
           WHERE workspace_owner_id = $1
              OR workspace_owner_id = $2
              OR LOWER(workspace_owner_id) = LOWER($3)
              OR workspace_owner_id IN (SELECT user_id::text FROM shop_profiles WHERE LOWER(email) = LOWER($3))`,
          [wsId, profileUserId, userEmail]
        )
        await client.query('DELETE FROM bill_items WHERE bill_id IN (SELECT id FROM bills WHERE user_id::text = ANY($1::text[]))', [targets])
        await client.query('DELETE FROM product_price_history WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM product_stock_history WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM products WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM bills WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM quotes WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM people WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM notes WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM emails WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM import_stock_payments WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM import_stock WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM bill_templates WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM workflow_outbox WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM workflow_runs WHERE user_id::text = ANY($1::text[]) OR workflow_id IN (SELECT id FROM workflows WHERE user_id::text = ANY($1::text[]))', [targets])
        await client.query('DELETE FROM workflows WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM uoms WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM chat_sessions WHERE user_id::text = ANY($1::text[])', [targets])
        await client.query('DELETE FROM workspace_members WHERE LOWER(member_email) = LOWER($1)', [userEmail])
        await client.query('DELETE FROM shop_profiles WHERE LOWER(email) = LOWER($1) OR user_id::text = $2', [userEmail, profileUserId])
        await client.query('COMMIT')
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => { })
        throw txErr
      } finally {
        client.release()
      }

      if (memberEmails.length > 0) {
        await Promise.allSettled(
          memberEmails.flatMap(mEmail => [
            deleteCached(redis, `ws_membership:${wsId}:${mEmail}`),
            deleteCached(redis, `ws_membership:${profileUserId}:${mEmail}`),
            deleteCached(redis, `ws_membership:${userEmail.toLowerCase()}:${mEmail}`),
            deleteCached(redis, `workspaces:${mEmail}`)
          ])
        )
        memberEmails.forEach(mEmail => {
          deleteMemoryCache(`ws_membership:${wsId}:${mEmail}`)
          deleteMemoryCache(`ws_membership:${profileUserId}:${mEmail}`)
          deleteMemoryCache(`workspaces:${mEmail}`)
        })
      }

      // Clear owner Redis/memory caches & revoke owner session
      await Promise.allSettled(
        targets.map(async (target) => {
          const keys = await redis.keys(`emails:${target}:*`).catch(() => [])
          await Promise.all([
            keys.length > 0 ? redis.del(...keys).catch(() => { }) : Promise.resolve(),
            redis.del(`workflows:list:${target}`).catch(() => { })
          ])
        })
      )
      deleteMemoryCache(`workspaces:${normalizeEmail(userEmail)}`)
      invalidateRevocationCheck(userEmail)
      setMemoryCache(`revoked_user:${userEmail.toLowerCase()}`, true, 604800)
      const optionalTablesRes = await query(
        `SELECT table_schema || '.' || table_name AS tbl
         FROM information_schema.tables
         WHERE (table_schema = 'auth' AND table_name IN ('user_providers', 'email_otps', 'users'))`
      ).catch(() => ({ rows: [] }))
      const existingTables = new Set((optionalTablesRes.rows || []).map(r => r.tbl))
      if (existingTables.has('auth.user_providers') && existingTables.has('auth.users')) {
        await query('DELETE FROM auth.user_providers WHERE user_id IN (SELECT id FROM auth.users WHERE LOWER(email) = LOWER($1))', [userEmail]).catch(() => { })
      }
      if (existingTables.has('auth.email_otps')) {
        await query('DELETE FROM auth.email_otps WHERE LOWER(email) = LOWER($1)', [userEmail]).catch(() => { })
      }
      if (existingTables.has('auth.users')) {
        await query('DELETE FROM auth.users WHERE LOWER(email) = LOWER($1)', [userEmail]).catch(() => { })
      }
      await redis.set(`revoked_user:${userEmail.toLowerCase()}`, 'true', { ex: 604800 }).catch(() => { })
      void deleteCached(redis, `user_id_map:${userEmail}`)
      void deleteCached(redis, `user_exists:${userEmail.toLowerCase()}`)
    } else {
      // Member leaving an invited workspace: remove only this workspace membership and invalidate all aliases
      const emailLower = normalizeEmail(userEmail)
      const { rowCount } = await query(
        `DELETE FROM workspace_members
         WHERE LOWER(member_email) = LOWER($1)
           AND (workspace_owner_id = $2
             OR LOWER(workspace_owner_id) = LOWER($2)
             OR workspace_owner_id IN (SELECT user_id::text FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2))
             OR LOWER(workspace_owner_id) IN (SELECT LOWER(email) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)))`,
        [userEmail, wsId]
      )
      if (rowCount === 0) {
        return res.status(403).json({ error: 'Forbidden: No active membership found for this workspace' })
      }
      deleteMemoryCache(`ws_membership:${wsId}:${emailLower}`)
      deleteMemoryCache(`workspaces:${emailLower}`)
      await Promise.allSettled([
        deleteCached(redis, `ws_membership:${wsId}:${emailLower}`),
        deleteCached(redis, `workspace_member:${wsId}:${emailLower}`),
        deleteCached(redis, `workspaces:${emailLower}`),
        deleteCached(redis, `auth:members:${wsId}`)
      ])
    }

    res.json({ message: 'Workspace and all associated members and data deleted successfully!' })
  } catch (err) {
    console.error('[DELETE WORKSPACE ERROR]', err.message)
    res.status(500).json({ error: err.message })
  }
})

export default router
