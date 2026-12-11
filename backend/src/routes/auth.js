import { Router }     from 'express'
import insforge       from '../lib/insforge.js'
import pool, { query } from '../lib/db.js'
import redis          from '../lib/redis.js'
import { deleteCached, deleteCachedPattern, getCached, setCached, getMemoryCache, setMemoryCache, deleteMemoryCache } from '../lib/fastCache.js'
import resend         from '../lib/resend.js'
import { sendEmail }  from '../lib/smtp.js'
import {
  getOtpTemplate,
  getPasswordResetOtpTemplate,
  getInviteEmailTemplate,
} from '../utils/emailTemplates.js'
import jwt            from 'jsonwebtoken'
import { createHash, randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { requireAuth, requireOwnerOrAdmin } from '../middleware/auth.js'
import { apiLimiter, authLimiter }   from '../middleware/rateLimit.js'

// ─────────────────────────────────────────────
//  Constants & Security Config
// ─────────────────────────────────────────────

const OTP_TTL_SECONDS       = 300
const OTP_COOLDOWN_SECONDS  = 60
const OTP_SEND_LOCK_SECONDS = 30
const OTP_MAX_ATTEMPTS      = 5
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

const memoryStore    = new Map()   // OTP / cooldown values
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
         AND column_name IN ('password','first_name','last_name','phone','gstin','address','logo_url','avatar_url')) AS sp_cols
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.wm_col) === 1 && Number(row?.sp_cols) === 8) {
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

    CREATE INDEX IF NOT EXISTS idx_workspace_members_member_email ON workspace_members (LOWER(member_email));
    CREATE INDEX IF NOT EXISTS idx_workspace_members_owner_id ON workspace_members (workspace_owner_id);
    CREATE INDEX IF NOT EXISTS idx_shop_profiles_email ON shop_profiles (LOWER(email));
    CREATE INDEX IF NOT EXISTS idx_shop_profiles_user_id ON shop_profiles (user_id);
    CREATE INDEX IF NOT EXISTS idx_products_user_id ON products (user_id);
    CREATE INDEX IF NOT EXISTS idx_bills_user_id ON bills (user_id);
  `).catch(err => console.error('[DB] Error ensuring workspace tables and indexes:', err.message))
}

let ensureWorkspaceTablePromise = null
router.use(authLimiter)
router.use(async (_req, _res, next) => {
  try {
    ensureWorkspaceTablePromise ||= ensureWorkspaceTable().catch((err) => {
      ensureWorkspaceTablePromise = null
      throw err
    })
    await ensureWorkspaceTablePromise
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
  const hash = createHash('sha256').update(normalizeEmail(email)).digest('hex')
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

// ─────────────────────────────────────────────
//  OTP storage helpers
// ─────────────────────────────────────────────

const getOtpKey      = email => `otp:${email}`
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
  await redis.del(getSendLockKey(email)).catch(() => {})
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
  await redis.del(getOtpKey(email)).catch(() => {})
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
      await redis.expire(key, 900).catch(() => {})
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
  redis.del(key).catch(() => {})
  memoryStore.delete(key)
}

// ─────────────────────────────────────────────
//  Email sending
// ─────────────────────────────────────────────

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
  if (email.includes('@')) {
    const prefix = email.split('@')[0]
    return prefix.split(/[._-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  }
  return ''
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

/** Attempt to deliver an email via Resend. Returns { success, data? } or null on failure. */
async function trySendResend({ to, subject, html, logPrefix }) {
  const from = process.env.RESEND_FROM_EMAIL || 'Workshop <onboarding@resend.dev>'
  try {
    const { data, error } = await resend.emails.send({ from, to, subject, html })
    if (error) {
      console.error('[%s Resend Warning] Could not deliver:', logPrefix, error.message || error)
      return null
    }
    console.log('[%s Resend Success] Email sent - ID:', logPrefix, data?.id)
    return { success: true, data }
  } catch (err) {
    console.error('[%s Resend Exception] Could not send:', logPrefix, err.message)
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
 * Send an OTP email via SMTP → Resend → dev console fallback chain.
 * Returns { success: true, devFallback?: true, data? }.
 */
async function sendOtpEmail(email, otp, logPrefix = 'OTP', knownUserName = null) {
  const userName = knownUserName || await resolveUserName(email)
  const isReset  = String(logPrefix).toUpperCase().includes('RESET')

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
    console.warn('[%s SMTP Warning] Could not deliver via SMTP, attempting Resend', logPrefix)
  }

  // 2. Resend API
  const resendRes = await trySendResend({ to: email, subject, html, logPrefix })
  if (resendRes) return resendRes

  // 3. Secondary SMTP attempt (when SMTP was not configured above)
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
async function issueOtp(email, logPrefix = 'OTP', knownUserName = null) {
  if (await isOtpLockedOut(email)) {
    return {
      status: 429,
      body: { message: 'Too many failed verification attempts. Please try again in 15 minutes.' },
    }
  }

  if (await hasOtpCooldown(email)) {
    return {
      status: 429,
      body: { message: `Please wait ${OTP_COOLDOWN_SECONDS} seconds before requesting a new OTP.` },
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
    await storeOtp(email, otp)

    const sendRes = await sendOtpEmail(email, otp, logPrefix, knownUserName)
    if (!sendRes?.success) {
      await clearOtp(email)
      return {
        status: 503,
        body: { message: 'Failed to deliver OTP email. Please retry shortly.' },
      }
    }

    setOtpCooldown(email).catch(() => {})

    return {
      status: 200,
      body: { message: 'OTP sent to your email' }
    }
  } catch (err) {
    await clearOtp(email).catch(() => {})
    console.error('[%s] Failed to store OTP:', logPrefix, err.message)
    return { status: 500, body: { message: 'Failed to generate OTP. Please try again.' } }
  } finally {
    releaseOtpSendLock(email).catch(() => {})
  }
}

// ─────────────────────────────────────────────
//  Permission presets
// ─────────────────────────────────────────────

const MODULE_KEYS = [
  'dashboard', 'notes', 'emails', 'reports', 'workflows',
  'products', 'people', 'price_history', 'quotes', 'orders',
  'import_stock', 'profit_margin', 'billing', 'paid', 'unpaid', 'chats',
]

const FULL_ADMIN_PERMISSIONS = Object.fromEntries(
  MODULE_KEYS.map(k => [k, { read: true, edit: true, delete: true }])
)

const DEFAULT_MEMBER_PERMISSIONS = Object.fromEntries(
  MODULE_KEYS.map(k => [
    k,
    k === 'profit_margin'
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

  if (!rows.length) return null

  const row = rows[0]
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

    const userBId    = rows[0].user_id
    const notifTitle = 'Workspace Invitation'
    const notifBody  = `${senderName} has invited you to collaborate in their workspace as ${role}. Switch workspaces from the sidebar to get started.`

    await query(
      `INSERT INTO notifications (user_id, title, body, type, read, created_at)
       VALUES ($1, $2, $3, 'info', false, NOW())`,
      [userBId, notifTitle, notifBody]
    )

    try {
      await insforge.realtime.publish(`notifications:${userBId}`, {
        event: 'new_notification',
        payload: { title: notifTitle, body: notifBody },
      })
    } catch {
      // Ignore realtime publish errors — user may be offline
    }

    console.log('[Invite] In-app notification created for invited user')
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
router.post('/send-otp', async (req, res) => {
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

    console.log('[OTP] Request initiated')
    const result = await issueOtp(email, 'OTP')
    res.status(result.status).json(result.body)
  } catch (err) {
    console.error('[OTP] Unexpected error:', err.message)
    res.status(500).json({ message: 'Failed to send OTP. Please try again.' })
  }
})

/* POST /api/auth/send-reset-otp — Forgot-password flow: email must exist, then send OTP */
router.post('/send-reset-otp', async (req, res) => {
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
router.post('/reset-password', async (req, res) => {
  const email       = normalizeEmail(req.body?.email)
  const otp         = normalizeOtp(req.body?.otp)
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
    await deleteCached(redis, `user_auth_prof:${normalizedReset}`).catch(() => {})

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
  await redis.del(key).catch(() => {})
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
  await redis.set(usedKey, '1', { ex: ttlSeconds }).catch(() => {})
  return true
}

/* POST /api/auth/verify-otp — Verify signup OTP and issue short-lived single-use verification grant */
router.post('/verify-otp', async (req, res) => {
  const email = normalizeEmail(req.body?.email)
  const otp   = normalizeOtp(req.body?.otp)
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
  const actualLastName  = (body?.lastName  || body?.last_name  || 'Account').trim()
  const actualPhone     = (body?.phone || body?.mobileNumber || '').trim()
  const actualGstin     = (body?.gstin || '').trim()
  const actualShopName  = (body?.shopName || body?.companyName || body?.workspaceHandle || `${actualFirstName}'s Workshop`).trim()

  return {
    actualFirstName,
    actualLastName,
    actualPhone,
    actualGstin,
    actualShopName
  }
}

function validateRegistrationFields(email, password, fields, isInvite) {
  if (!email || !password) {
    return 'Email and password are required'
  }
  if (!isInvite) {
    if (!fields.actualFirstName || !fields.actualLastName || !fields.actualPhone || !fields.actualGstin) {
      return 'First name, Last name, Email, password, phone, and GSTIN are required'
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

  // Prevent overwriting/hijacking an existing local account via /register
  const existingLocal = await query(
    'SELECT user_id, password FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [email]
  ).catch(() => ({ rows: [] }))
  if (existingLocal.rows[0]?.password) {
    return res.status(409).json({ message: 'An account with this email already exists. Please log in instead.' })
  }

  const isInvite = Boolean(verifiedInviteWorkspaceId) || isInviteHint

  const { actualFirstName, actualLastName, actualPhone, actualGstin, actualShopName } = fields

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

    const userId = insforgeData?.user?.id || getLocalUserId(email)
    const hashedPassword = password ? hashPassword(password) : null

    // Persist local profile with salted scrypt hashed password (propagate write failures)
    await query(
      `INSERT INTO shop_profiles
         (email, user_id, shop_name, first_name, last_name, phone, gstin,
          workspace_handle, billing_country, referral_source, usage_type, password, logo_url, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
       ON CONFLICT (email) DO UPDATE SET
         user_id           = COALESCE(shop_profiles.user_id, EXCLUDED.user_id),
         shop_name         = EXCLUDED.shop_name,
         first_name        = COALESCE(EXCLUDED.first_name, shop_profiles.first_name),
         last_name         = COALESCE(EXCLUDED.last_name,  shop_profiles.last_name),
         phone             = EXCLUDED.phone,
         gstin             = COALESCE(EXCLUDED.gstin, shop_profiles.gstin),
         workspace_handle  = COALESCE(shop_profiles.workspace_handle, EXCLUDED.workspace_handle),
         billing_country   = COALESCE(shop_profiles.billing_country,  EXCLUDED.billing_country),
         referral_source   = COALESCE(shop_profiles.referral_source,  EXCLUDED.referral_source),
         usage_type        = COALESCE(shop_profiles.usage_type,        EXCLUDED.usage_type),
         password          = COALESCE(shop_profiles.password, EXCLUDED.password),
         logo_url          = COALESCE(EXCLUDED.logo_url, shop_profiles.logo_url)`,
      [
        email, userId, actualShopName, actualFirstName, actualLastName,
        actualPhone || null, actualGstin || null, workspaceHandle || null,
        billingCountry || null, referralSource || null, usageType || null, hashedPassword,
        actualLogo
      ]
    )

    // Clear stale user ID mapping and revocation flags in both Redis and memory cache
    deleteMemoryCache(`user_id_map:${email.toLowerCase()}`)
    deleteMemoryCache(`revoked_user:${email.toLowerCase()}`)
    deleteMemoryCache(`user_exists:${email.toLowerCase()}`)
    await redis.del(`user_id_map:${email.toLowerCase()}`).catch(() => {})
    await redis.del(`revoked_user:${email.toLowerCase()}`).catch(() => {})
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
        phone: actualPhone, gstin: actualGstin,
      },
    }

    if (isInvite) {
      const { defaultWorkspaceId, defaultWorkspaceName } = await resolveDefaultPendingWorkspace(email)
      if (defaultWorkspaceId) {
        response.defaultWorkspaceId   = defaultWorkspaceId
        response.defaultWorkspaceName = defaultWorkspaceName
      }
      const wsInfo = await resolveLoginWorkspace(email, userId, actualShopName)
      response.activeRole          = wsInfo.activeRole
      response.activePermissions   = wsInfo.activePermissions
      response.activeWorkspaceId   = wsInfo.activeWorkspaceId
      response.activeWorkspaceName = wsInfo.activeWorkspaceName
    } else {
      // User registered their own new workspace — keep them in their own new workspace!
      response.defaultWorkspaceId   = userId
      response.defaultWorkspaceName = actualShopName
      response.activeRole           = 'Owner'
      response.activePermissions    = FULL_ADMIN_PERMISSIONS
      response.activeWorkspaceId    = userId
      response.activeWorkspaceName  = actualShopName
    }

    res.status(201).json(response)

  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

async function fetchLoginBundle(email) {
  const { rows } = await query(
    `WITH sp AS (
       SELECT user_id, shop_name, first_name, last_name, phone, gstin, password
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
       ) AS has_own_data`,
    [email]
  ).catch(() => ({ rows: [] }))

  const row = rows[0] || {}
  return {
    dbProf: row.profile || null,
    invitedRow: row.invited_workspace || null,
    hasOwnData: Boolean(row.has_own_data),
  }
}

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

/* POST /api/auth/login — Authenticate and return a session token */
router.post('/login', async (req, res) => {
  const email    = normalizeEmail(req.body?.email)
  const { password } = req.body
  if (!email || !password) return res.status(400).json({ message: 'email and password required' })

  try {
    const profileCacheKey = `user_auth_prof:${email}`
    const { dbProf, invitedRow, hasOwnData } = await fetchLoginBundle(email)

    // A removed member cannot sign in again. A new invite lifts the block.
    const { rows: blockRows } = await query(
      'SELECT 1 FROM removed_members WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email]
    ).catch(() => ({ rows: [] }))
    if (blockRows.length > 0) {
      if (!invitedRow) {
        return res.status(403).json({ message: 'This account was removed from the workspace. Ask the owner to invite you again.' })
      }
      void query('DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)', [email]).catch(() => {})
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
      }
      setMemoryCache(profileCacheKey, prof, 1800)
      void setCached(redis, profileCacheKey, prof, 1800)
    }

    let userId         = prof?.user_id || null
    let shopName       = prof?.shop_name   || email.split('@')[0]
    let firstName      = prof?.first_name  || ''
    let lastName       = prof?.last_name   || ''
    const phoneVal     = prof?.phone       || ''
    const gstinVal     = prof?.gstin       || ''
    const storedPassword = dbProf?.password || null
    let token          = null
    let usedInsforge   = false

    // ── Fast path: local password check with secure hash verification ──
    const isPasswordValid = prof && verifyPassword(password, storedPassword)
    if (prof && isPasswordValid) {
      // Auto-upgrade legacy plaintext passwords to secure scrypt hash on successful login (background task)
      if (storedPassword && !storedPassword.startsWith('scrypt:')) {
        const upgradedHash = hashPassword(password)
        query('UPDATE shop_profiles SET password = $1 WHERE LOWER(email) = LOWER($2)', [upgradedHash, email]).catch(() => {})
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
          if (isInvitedMember) {
            return res.status(401).json({ message: 'Invalid email or password.' })
          }

          if (!prof) {
            return res.status(401).json({ message: 'No account found with this email. Please sign up first.' })
          }
          return res.status(401).json({ message: 'Invalid email or password.' })
        }

        const insforgeUserId = data?.user?.id
        userId = prof?.user_id || insforgeUserId || getLocalUserId(email)

        // ── Auto-create shop_profiles for invited members who signed up via InsForge ──
        if (!prof) {
          if (isInvitedMember) {
            const meta = data.user?.user_metadata || {}
            firstName  = meta.first_name || meta.firstName || meta.full_name?.split(' ')[0] || email.split('@')[0]
            lastName   = meta.last_name  || meta.lastName  || meta.full_name?.split(' ').slice(1).join(' ') || ''
            shopName   = `${firstName}'s Workshop`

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
        if (isInvitedMember) {
          return res.status(401).json({ message: 'Invalid email or password.' })
        }

        if (!prof) {
          return res.status(401).json({ message: 'No account found with this email. Please sign up first.' })
        }
        return res.status(401).json({ message: 'Invalid email or password.' })
      }
    }

    // Ensure we always have a token
    if (!token) {
      userId = userId || getLocalUserId(email)
      token = signLocalJwt({ sub: userId, email, shopName, firstName, lastName })
    }

    // ── Warm auth caches so immediate post-login dashboard calls skip DB auth checks ──
    const emailLower = email.toLowerCase()
    const finalUserIdPreview = userId || getLocalUserId(email)
    setMemoryCache(`revoked_user:${emailLower}`, false, 600)
    setMemoryCache(`user_exists:${emailLower}`, 'true', 600)
    setMemoryCache(`user_id_map:${emailLower}`, finalUserIdPreview, 300)
    void redis.del(`revoked_user:${emailLower}`).catch(() => {})
    void setCached(redis, `user_exists:${emailLower}`, 'true', 600)
    void setCached(redis, `user_id_map:${emailLower}`, finalUserIdPreview, 3600)

    // ── Resolve workspace role/permissions without extra DB queries on standard login ──
    let workspaceInfo
    if (!usedInsforge || prof) {
      const safeShopName = (shopName && String(shopName).trim() !== 'null' && String(shopName).trim() !== '')
        ? shopName
        : `${email.split('@')[0]}'s Workshop`
      const invitedWorkspace = formatInvitedWorkspaceRow(invitedRow)
      workspaceInfo = (hasOwnData || !invitedWorkspace)
        ? {
            activeRole: 'Owner',
            activePermissions: null,
            activeWorkspaceId: prof?.user_id || userId,
            activeWorkspaceName: prof?.shop_name || safeShopName,
          }
        : invitedWorkspace
    } else {
      workspaceInfo = await resolveLoginWorkspace(email, userId, shopName, prof)
    }

    const { activeRole, activePermissions, activeWorkspaceId, activeWorkspaceName } = workspaceInfo

    // Ensure we always have a valid userId and token
    const finalUserId = userId || getLocalUserId(email)
    const finalToken  = token || signLocalJwt({ sub: finalUserId, email, shopName, firstName, lastName })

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
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─────────────────────────────────────────────
//  Google sign-in (Google Identity Services)
// ─────────────────────────────────────────────

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || ''

/** Verify a Google access token and return the verified email address. */
async function verifyGoogleAccessToken(accessToken) {
  if (!GOOGLE_CLIENT_ID) {
    return { status: 503, error: 'Google sign-in is not set up on the server. Add GOOGLE_CLIENT_ID.' }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      { signal: controller.signal }
    )
    if (!resp.ok) return { status: 401, error: 'Google sign-in failed. Please try again.' }

    const info = await resp.json()
    const audience = info.aud || info.audience || info.issued_to
    if (audience !== GOOGLE_CLIENT_ID) {
      return { status: 401, error: 'Google sign-in failed. Please try again.' }
    }
    if (info.email_verified !== undefined && String(info.email_verified) !== 'true') {
      return { status: 403, error: 'Your Google email is not verified.' }
    }

    const email = normalizeEmail(info.email)
    if (!email) return { status: 401, error: 'Google did not return an email address.' }
    return { email, name: '' }
  } catch {
    return { status: 502, error: 'Could not reach Google. Please try again.' }
  } finally {
    clearTimeout(timer)
  }
}

/** Build the same login response for an email that Google has verified. */
async function buildVerifiedEmailSession(email) {
  const { dbProf, invitedRow, hasOwnData } = await fetchLoginBundle(email)
  const invitedWorkspace = formatInvitedWorkspaceRow(invitedRow)

  const { rows: blockRows } = await query(
    'SELECT 1 FROM removed_members WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [email]
  ).catch(() => ({ rows: [] }))

  if (blockRows.length > 0) {
    if (!invitedWorkspace) {
      return {
        status: 403,
        body: { message: 'This account was removed from the workspace. Ask the owner to invite you again.' },
      }
    }
    void query('DELETE FROM removed_members WHERE LOWER(email) = LOWER($1)', [email]).catch(() => {})
  }

  // A Google user with no account gets a new workspace. The page then asks
  // for the shop name, phone and GSTIN to finish the setup.
  const isNewGoogleUser = !dbProf && !invitedWorkspace

  const userId     = dbProf?.user_id || getLocalUserId(email)
  const firstName  = dbProf?.first_name || ''
  const lastName   = dbProf?.last_name  || ''
  const rawShop    = dbProf?.shop_name
  const shopName   = (rawShop && String(rawShop).trim() !== 'null' && String(rawShop).trim() !== '')
    ? rawShop
    : `${email.split('@')[0]}'s Workshop`

  // Invited members may have no local profile yet — create one on first Google sign-in.
  if (!dbProf) {
    await query(
      `INSERT INTO shop_profiles (email, user_id, shop_name, first_name, last_name, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (email) DO UPDATE SET
         user_id    = COALESCE(shop_profiles.user_id, EXCLUDED.user_id),
         first_name = COALESCE(EXCLUDED.first_name, shop_profiles.first_name),
         last_name  = COALESCE(EXCLUDED.last_name,  shop_profiles.last_name)`,
      [email, userId, shopName, firstName, lastName]
    ).catch(err => console.error('[Google Login] Auto-create profile error:', err.message))
  }

  const emailLower = email.toLowerCase()
  setMemoryCache(`revoked_user:${emailLower}`, false, 600)
  setMemoryCache(`user_exists:${emailLower}`, 'true', 600)
  setMemoryCache(`user_id_map:${emailLower}`, userId, 300)
  void redis.del(`revoked_user:${emailLower}`).catch(() => {})
  void setCached(redis, `user_exists:${emailLower}`, 'true', 600)
  void setCached(redis, `user_id_map:${emailLower}`, userId, 3600)

  const workspaceInfo = (hasOwnData || !invitedWorkspace)
    ? {
        activeRole: 'Owner',
        activePermissions: null,
        activeWorkspaceId: userId,
        activeWorkspaceName: shopName,
      }
    : invitedWorkspace

  const token = signLocalJwt({ sub: userId, email, shopName, firstName, lastName })

  return {
    status: 200,
    body: {
      token,
      activeRole: workspaceInfo.activeRole,
      activePermissions: workspaceInfo.activePermissions,
      activeWorkspaceId: workspaceInfo.activeWorkspaceId,
      activeWorkspaceName: workspaceInfo.activeWorkspaceName,
      needsProfileSetup: isNewGoogleUser,
      user: {
        id: userId, email, shopName, firstName, lastName,
        first_name: firstName, last_name: lastName,
        phone: dbProf?.phone || '', gstin: dbProf?.gstin || '',
      },
    },
  }
}

/* POST /api/auth/complete-profile — Finish the workshop setup after Google sign-up */
router.post('/complete-profile', apiLimiter, requireAuth, async (req, res) => {
  const email     = normalizeEmail(req.user?.email)
  const shopName  = String(req.body?.shopName || '').trim()
  const firstName = String(req.body?.firstName || '').trim()
  const lastName  = String(req.body?.lastName || '').trim()
  const phone     = String(req.body?.phone || '').trim()
  const gstin     = String(req.body?.gstin || '').trim().toUpperCase()

  if (!email) return res.status(401).json({ message: 'Please log in again.' })
  if (!shopName || !firstName || !lastName || !phone || !gstin) {
    return res.status(400).json({ message: 'Workshop name, first name, last name, phone and GSTIN are required' })
  }
  if (gstin.length !== 15) {
    return res.status(400).json({ message: 'GSTIN must be exactly 15 characters' })
  }
  if (shopName.length > 120) {
    return res.status(400).json({ message: 'Workshop name must be 120 characters or fewer' })
  }
  if (phone.length > 50) {
    return res.status(400).json({ message: 'Phone number must be 50 characters or fewer' })
  }

  try {
    // One query: update the profile, or create it when the row is missing.
    const { rows } = await query(
      `INSERT INTO shop_profiles (email, user_id, shop_name, first_name, last_name, phone, gstin, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (email) DO UPDATE SET
         shop_name  = EXCLUDED.shop_name,
         first_name = EXCLUDED.first_name,
         last_name  = EXCLUDED.last_name,
         phone      = EXCLUDED.phone,
         gstin      = EXCLUDED.gstin
       RETURNING user_id`,
      [email, getLocalUserId(email), shopName, firstName, lastName, phone, gstin]
    )

    deleteMemoryCache(`user_auth_prof:${email}`)
    await deleteCached(redis, `user_auth_prof:${email}`).catch(() => {})

    const userId = rows[0]?.user_id || req.user.sub

    const token = signLocalJwt({ sub: userId, email, shopName, firstName, lastName })

    return res.json({
      message: 'Workshop details saved',
      token,
      user: {
        id: userId, email, shopName, firstName, lastName,
        first_name: firstName, last_name: lastName,
        phone, gstin,
      },
    })
  } catch (err) {
    console.error('[Complete Profile] Error:', err.message)
    return res.status(500).json({ message: 'Could not save your details. Please try again.' })
  }
})

/* POST /api/auth/google — Sign in with a Google access token (no password) */
router.post('/google', async (req, res) => {
  const accessToken = String(req.body?.accessToken || '').trim()
  if (!accessToken) return res.status(400).json({ message: 'Google credential is required' })

  try {
    const verified = await verifyGoogleAccessToken(accessToken)
    if (verified.error) return res.status(verified.status).json({ message: verified.error })

    const session = await buildVerifiedEmailSession(verified.email)
    return res.status(session.status).json(session.body)
  } catch (err) {
    console.error('[Google Login] Error:', err.message)
    return res.status(500).json({ message: 'Google sign-in failed. Please try again.' })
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
    const decoded    = jwt.verify(token, JWT_SECRET)
    const { rows }   = await query(PROFILE_COLS, [decoded.email || '']).catch(() => ({ rows: [] }))
    const p          = rows[0] || {}
    return res.json({
      user: {
        id:        p.user_id       || decoded.sub,
        email:     decoded.email,
        shopName:  p.shop_name     || decoded.shopName  || 'My Shop',
        firstName: p.first_name    || decoded.firstName || '',
        lastName:  p.last_name     || decoded.lastName  || '',
        first_name: p.first_name   || decoded.firstName || '',
        last_name:  p.last_name    || decoded.lastName  || '',
        phone:     p.phone         || '',
        gstin:     p.gstin         || '',
      },
    })
  } catch { /* not a local JWT — fall through */ }

  // Fallback to InsForge token verification
  try {
    const { data, error } = await insforge.auth.getUser(token)
    if (error) return res.status(401).json({ error: 'Unauthorized' })

    const { rows } = await query(PROFILE_COLS, [data.user.email]).catch(() => ({ rows: [] }))
    const p        = rows[0] || {}
    res.json({
      user: {
        ...data.user,
        id:        p.user_id    || data.user.id,
        shopName:  p.shop_name  || 'My Shop',
        firstName: p.first_name || '',
        lastName:  p.last_name  || '',
        first_name: p.first_name || '',
        last_name:  p.last_name  || '',
        phone:     p.phone      || '',
        gstin:     p.gstin      || '',
      },
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/auth/invite — Invite a teammate to the current user's workspace */
router.post('/invite', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {
  const email       = normalizeEmail(req.body?.email)
  const role        = normalizeAssignableRole(req.body?.role, 'Member')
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

    // Invalidate membership cache and clear any revocation flags in both memory and Redis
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
      senderName:   req.user.shopName || req.user.email,
      role,
    })

    const frontendUrl = resolveTrustedInviteFrontendUrl(req)
    const inviteToken = jwt.sign(
      { purpose: 'workspace_invite', email, workspaceId: req.workspaceId },
      JWT_SECRET,
      { expiresIn: '7d', jwtid: randomBytes(16).toString('hex') }
    )
    const signupLink   = `${frontendUrl}/signup?invite_email=${encodeURIComponent(email)}&email=${encodeURIComponent(email)}&invite_from=${encodeURIComponent(req.user.email)}&workspace=${encodeURIComponent(req.user.shopName || 'Workshop')}&invite_token=${encodeURIComponent(inviteToken)}`
    const subject      = `Invitation to collaborate on ${req.user.shopName || 'Workshop'}`
    const html         = getInviteEmailTemplate({
      inviteeEmail:  email,
      inviterEmail:  req.user.email,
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
    id:          row.user_id || row.owner_email,
    shopName:    safeShop,
    ownerEmail:  row.owner_email,
    logoUrl:     row.logo_url || null,
    isOwner:     false,
    role:        row.role || 'Member',
    permissions: row.permissions || {},
  }
}

function formatOwnWorkspace(own, ownUserId, fallbackShopName, email) {
  const safeOwnShop = (own?.shop_name && String(own.shop_name).trim() !== 'null' && String(own.shop_name).trim() !== '')
    ? own.shop_name
    : fallbackShopName

  return {
    id:         own?.user_id || ownUserId,
    shopName:   safeOwnShop,
    ownerEmail: own?.email || email,
    logoUrl:    own?.logo_url || null,
    isOwner:    true,
    role:       'Owner',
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
    const [ownWs, invitedRes] = await Promise.all([
      query(
        'SELECT user_id, shop_name, email, logo_url FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
        [email]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT p.user_id, p.shop_name, p.email AS owner_email, p.logo_url, m.role, m.permissions
         FROM workspace_members m
         JOIN shop_profiles p ON (
           p.user_id::text = m.workspace_owner_id
           OR LOWER(p.email) = LOWER(m.workspace_owner_id)
         )
         WHERE LOWER(m.member_email) = LOWER($1)
         ORDER BY m.created_at ASC`,
        [email]
      ).catch(() => ({ rows: [] }))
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

    // Store in both memory (120s) and Redis (120s)
    setMemoryCache(cacheKey, workspaces, 120)
    void setCached(redis, cacheKey, workspaces, 120)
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
    let ownerEmail  = req.user?.email

    if (ownerRes.rows.length > 0) {
      const owner = ownerRes.rows[0]
      ownerEmail  = owner.email
      membersList.push({
        id:           `owner-${owner.user_id || owner.email}`,
        member_email: owner.email,
        role:         'Admin',
        isOwner:      true,
        permissions:  FULL_ADMIN_PERMISSIONS,
        created_at:   owner.created_at || new Date().toISOString(),
      })
    } else if (req.user?.email) {
      membersList.push({
        id:           `owner-${req.workspaceId}`,
        member_email: req.user.email,
        role:         'Admin',
        isOwner:      true,
        permissions:  FULL_ADMIN_PERMISSIONS,
        created_at:   new Date().toISOString(),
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

      // 1. Clear all caches for this member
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
              role:        finalMember.role,
              perms:       finalMember.permissions,
              memberEmail: memberEmail,
              workspaceId: req.workspaceId,
            }
          ).catch(() => {})  // Don't fail the request if realtime is unavailable
        }
      } catch {
        // Realtime push is best-effort — the member will get correct permissions on next login
      }
    }

    await deleteCached(redis, `auth:members:${req.workspaceId}`).catch(() => {})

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
  const ownerScope = `LOWER(workspace_owner_id) IN (
    SELECT LOWER($2::text)
    UNION
    SELECT LOWER(user_id::text) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
    UNION
    SELECT LOWER(email) FROM shop_profiles WHERE user_id::text = $2 OR LOWER(email) = LOWER($2)
  )`

  try {
    // 1. Find the member in this workspace only.
    const { rows: memberRows } = await query(
      `SELECT LOWER(member_email) AS email FROM workspace_members
       WHERE (id::text = $1 OR LOWER(member_email) = LOWER($1)) AND ${ownerScope}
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
      `DELETE FROM workspace_members WHERE LOWER(member_email) = $1 AND ${ownerScope}`,
      [targetEmail, req.workspaceId]
    )

    // Say so when nothing was deleted. A 200 with a stale row is worse than an error.
    if (!rowCount) {
      return res.status(409).json({ error: 'Member could not be removed. Reload the list and try again.' })
    }

    // 3. Block his login, unless he is still a member of another workspace.
    //    Only membership rows are gone. His products, bills and other data stay.
    const { rows: otherRows } = await query(
      'SELECT 1 FROM workspace_members WHERE LOWER(member_email) = $1 LIMIT 1',
      [targetEmail]
    )
    const loginBlocked = otherRows.length === 0

    if (loginBlocked) {
      // The table keeps the block after a restart. The flag ends a live session now.
      await query(
        'INSERT INTO removed_members (email) VALUES ($1) ON CONFLICT (email) DO NOTHING',
        [targetEmail]
      ).catch((err) => console.error('[MEMBER BLOCK ERROR]', err.message))
      setMemoryCache(`revoked_user:${targetEmail}`, true, 604800)
      await redis.set(`revoked_user:${targetEmail}`, 'true', { ex: 604800 }).catch(() => {})
    }

    // 4. Delete his account row only when he owns no records in any table.
    //    His records in this workspace are saved under the workspace id, so they stay.
    //    If the check fails, keep the row: a kept row is safe, a lost record is not.
    let ownsData = true
    try {
      const { rows: tables } = await query(
        `SELECT table_name FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name = 'user_id'
           AND table_name <> 'shop_profiles'`
      )
      const checks = tables.map(({ table_name: t }) =>
        `EXISTS (SELECT 1 FROM "${t}" t WHERE t.user_id::text = sp.user_id::text)`)
      if (checks.length > 0) {
        const { rows } = await query(
          `SELECT 1 FROM shop_profiles sp
           WHERE LOWER(sp.email) = $1 AND (${checks.join(' OR ')}) LIMIT 1`,
          [targetEmail]
        )
        ownsData = rows.length > 0
      }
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

  if (!email)                              return res.status(401).json({ message: 'Unauthorized' })
  if (!currentPassword || !newPassword)    return res.status(400).json({ message: 'Current password and new password are required' })
  if (newPassword.length < 6)             return res.status(400).json({ message: 'New password must be at least 6 characters long' })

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
    await insforge.auth.updateUser({ password: newPassword }).catch(() => {})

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
      NODE_ENV:                    process.env.NODE_ENV,
      DATABASE_URL_SET:            !!process.env.DATABASE_URL,
      INSFORGE_API_BASE_URL_SET:   !!process.env.INSFORGE_API_BASE_URL,
      INSFORGE_API_KEY_SET:        !!process.env.INSFORGE_API_KEY,
      UPSTASH_REDIS_REST_URL_SET:  !!process.env.UPSTASH_REDIS_REST_URL,
      QSTASH_TOKEN_SET:            !!process.env.QSTASH_TOKEN,
      SMTP_HOST_SET:               !!process.env.SMTP_HOST,
      SMTP_USER_SET:               !!process.env.SMTP_USER,
      SMTP_PASS_SET:               !!process.env.SMTP_PASS,
    },
    database: null,
    redis:    null,
    smtp:     null,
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
    const val    = await redis.get('test_diagnostic_key')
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

/* GET /api/auth/profile — Fetch full profile and workspace role for the logged-in user */
router.get('/profile', apiLimiter, requireAuth, async (req, res) => {
  try {
    const email = req.user?.email
    if (!email) return res.status(401).json({ error: 'Unauthorized' })

    const cacheKey = `auth:profile:${req.workspaceId || 'default'}:${email.toLowerCase()}`
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      'SELECT user_id, shop_name, email, first_name, last_name, phone, gstin, address, avatar_url, logo_url FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
      [email]
    )

    let role        = 'Owner'
    let permissions = null
    if (req.workspaceId) {
      const { rows: memRows } = await query(
        'SELECT role, permissions FROM workspace_members WHERE workspace_owner_id = $1 AND LOWER(member_email) = LOWER($2)',
        [req.workspaceId, email]
      )
      if (memRows.length > 0) {
        role        = memRows[0].role        || 'Member'
        permissions = memRows[0].permissions || {}
      }
    }

    let profilePayload
    if (rows.length === 0) {
      profilePayload = {
        email,
        firstName:  req.user?.firstName || req.user?.name?.split(' ')[0]              || '',
        lastName:   req.user?.lastName  || req.user?.name?.split(' ').slice(1).join(' ') || '',
        shopName:   req.user?.shopName  || '',
        phone: '', gstin: '', address: '',
        avatarUrl: '', logoUrl: '',
        role, permissions,
      }
    } else {
      const row = rows[0]
      profilePayload = {
        userId:     row.user_id,
        email:      row.email,
        firstName:  row.first_name || req.user?.firstName || req.user?.name?.split(' ')[0]              || '',
        lastName:   row.last_name  || req.user?.lastName  || req.user?.name?.split(' ').slice(1).join(' ') || '',
        shopName:   row.shop_name  || req.user?.shopName  || '',
        phone:      row.phone      || '',
        gstin:      row.gstin      || '',
        address:    row.address    || '',
        avatarUrl:  row.avatar_url || '',
        logoUrl:    row.logo_url   || '',
        role, permissions,
      }
    }
    void setCached(redis, cacheKey, profilePayload, 120)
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
      ).catch(() => {}) // non-fatal: bills table may not have the column yet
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

/* PUT /api/auth/workspace — Update workspace / shop details including logo */
router.put('/workspace', apiLimiter, requireAuth, requireOwnerOrAdmin, async (req, res) => {
  try {
    const userEmail = req.user?.email
    const workspaceId = req.workspaceId
    if (!userEmail) return res.status(401).json({ error: 'Unauthorized' })

    const { shopName, phone, gstin, address, logoUrl, logo_url } = req.body
    const targetName = shopName !== undefined ? (shopName?.trim() || null) : null
    const targetPhone = phone !== undefined ? phone : null
    const targetGstin = gstin !== undefined ? gstin : null
    const targetAddress = address !== undefined ? address : null
    let targetLogo = null
    if (logoUrl !== undefined) {
      targetLogo = logoUrl
    } else if (logo_url !== undefined) {
      targetLogo = logo_url
    }
    const targetWorkspaceId = String(workspaceId || '')
    if (!targetWorkspaceId) {
      return res.status(400).json({ error: 'Workspace ID is required' })
    }

    await query(
      `UPDATE shop_profiles
       SET shop_name = COALESCE(NULLIF($1, ''), shop_name),
           phone     = COALESCE($2, phone),
           gstin     = COALESCE($3, gstin),
           address   = COALESCE($4, address),
           logo_url  = COALESCE($5, logo_url)
       WHERE user_id::text = $6`,
      [targetName, targetPhone, targetGstin, targetAddress, targetLogo, targetWorkspaceId]
    )

    const normalized = normalizeEmail(userEmail)
    deleteMemoryCache(`workspaces:${normalized}`)
    deleteMemoryCache(`user_auth_prof:${normalized}`)
    deleteMemoryCache(`user_id_map:${normalized}`)
    await Promise.allSettled([
      deleteCached(redis, `workspaces:${normalized}`),
      deleteCached(redis, `user_auth_prof:${normalized}`),
      deleteCached(redis, `user_id_map:${normalized}`),
      deleteCached(redis, `auth:members:${workspaceId}`),
      deleteCachedPattern(redis, `auth:profile:${workspaceId || 'default'}:*`),
      deleteCachedPattern(redis, `billing:list:${workspaceId}:*`),
      deleteCachedPattern(redis, `billing:item:${workspaceId}:*`)
    ])

    res.json({ message: 'Workspace details saved successfully!' })
  } catch (err) {
    console.error('[Update Workspace Error]:', err.message)
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/auth/workspace — Permanently delete workspace and its members & data */
router.delete('/workspace', apiLimiter, requireAuth, async (req, res) => {
  try {
    const userEmail = req.user?.email
    const userId    = String(req.user?.id || '')
    const wsId      = String(req.workspaceId || '')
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
        await client.query('DELETE FROM orders WHERE user_id::text = ANY($1::text[])', [targets])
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
        await client.query('ROLLBACK').catch(() => {})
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
            keys.length > 0 ? redis.del(...keys).catch(() => {}) : Promise.resolve(),
            redis.del(`workflows:list:${target}`).catch(() => {})
          ])
        })
      )
      deleteMemoryCache(`workspaces:${normalizeEmail(userEmail)}`)
      setMemoryCache(`revoked_user:${userEmail.toLowerCase()}`, true, 604800)
      await query('DELETE FROM auth.user_providers WHERE user_id IN (SELECT id FROM auth.users WHERE LOWER(email) = LOWER($1))', [userEmail]).catch(() => {})
      await query('DELETE FROM auth.email_otps WHERE LOWER(email) = LOWER($1)', [userEmail]).catch(() => {})
      await query('DELETE FROM notifications WHERE user_id IN (SELECT id FROM auth.users WHERE LOWER(email) = LOWER($1))', [userEmail]).catch(() => {})
      await query('DELETE FROM auth.users WHERE LOWER(email) = LOWER($1)', [userEmail]).catch(() => {})
      await redis.set(`revoked_user:${userEmail.toLowerCase()}`, 'true', { ex: 604800 }).catch(() => {})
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
