import crypto from 'node:crypto'
import insforge from '../lib/insforge.js'
import jwt from 'jsonwebtoken'
import { query, dbLocalStorage } from '../lib/db.js'
import { setRequestUser } from '../lib/requestContext.js'
import redis from '../lib/redis.js'
import { getCached, setCached, getMemoryCache, setMemoryCache, withTimeout } from '../lib/fastCache.js'

// ─────────────────────────────────────────────
//  Constants
// ─────────────────────────────────────────────

const LOCAL_JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'dev_secret')
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('FATAL SECURITY WARNING: JWT_SECRET environment variable is missing in production mode!')
}

const MOCK_DEV_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'mock@example.com',
}

// ─────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────

/**
 * Attempt to resolve a user object from a local (workshop-local) JWT.
 * Returns null if the token is not a local JWT or verification fails.
 */
function resolveLocalJwt(token) {
  try {
    const decoded = jwt.verify(token, LOCAL_JWT_SECRET)
    if (decoded?.iss === 'workshop-local' && decoded?.email) {
      return {
        id: decoded.sub || decoded.email,
        email: decoded.email,
        shopName: decoded.shopName,
        firstName: decoded.firstName || '',
        lastName: decoded.lastName || '',
        first_name: decoded.firstName || '',
        last_name: decoded.lastName || '',
      }
    }
  } catch {
    // Not a local JWT — fall through to InsForge verification
  }
  return null
}

const inFlightTokenLookups = new Map()
let ensureAuthIndexesPromise = null

function ensureAuthIndexes() {
  if (!ensureAuthIndexesPromise && process.env.NODE_ENV !== 'test') {
    ensureAuthIndexesPromise = (async () => {
      const cacheKey = 'auth:indexes_ready:v1'
      const cachedReady = getMemoryCache(cacheKey) || await withTimeout(redis.get(cacheKey).catch(() => null), 150)
      if (cachedReady === '1' || cachedReady === true) {
        setMemoryCache(cacheKey, '1', 3600)
        return
      }

      const idxRes = await query(
        `SELECT COUNT(*) AS cnt FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname IN (
             'idx_shop_profiles_email_lower',
             'idx_shop_profiles_user_id_text',
             'idx_removed_members_email_lower',
             'idx_workspace_members_email_lower'
           )`
      ).catch(() => ({ rows: [] }))

      if (Number(idxRes.rows[0]?.cnt) < 4) {
        await query('CREATE INDEX IF NOT EXISTS idx_shop_profiles_email_lower ON shop_profiles ((LOWER(email)))')
        await query('CREATE INDEX IF NOT EXISTS idx_shop_profiles_user_id_text ON shop_profiles ((user_id::text))')
        await query('CREATE INDEX IF NOT EXISTS idx_removed_members_email_lower ON removed_members ((LOWER(email)))')
        await query('CREATE INDEX IF NOT EXISTS idx_workspace_members_email_lower ON workspace_members ((LOWER(member_email)))')
      }

      setMemoryCache(cacheKey, '1', 3600)
      void setCached(redis, cacheKey, '1', 3600)
    })().catch(() => {
      ensureAuthIndexesPromise = null
    })
  }
}

/**
 * Verify token against InsForge auth service (cached briefly in memory by token digest).
 * Returns { user } on success or throws on failure.
 */
async function resolveInsForgeToken(token) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const cacheKey = `insforge_token:${tokenHash}`
  const cachedUser = getMemoryCache(cacheKey) || await getCached(redis, cacheKey, 350)
  if (cachedUser) {
    setMemoryCache(cacheKey, cachedUser, 60)
    return { ...cachedUser }
  }

  let pending = inFlightTokenLookups.get(tokenHash)
  if (!pending) {
    pending = insforge.auth.getUser(token).finally(() => {
      inFlightTokenLookups.delete(tokenHash)
    })
    inFlightTokenLookups.set(tokenHash, pending)
  }

  const { data, error } = await pending
  if (error || !data?.user) {
    console.error('[Auth Middleware] Invalid token:', error)
    throw Object.assign(new Error('Unauthorized'), { statusCode: 401 })
  }

  let ttlSeconds = 300
  const decodedPayload = jwt.decode(token)
  if (decodedPayload?.exp) {
    const remaining = Math.floor(decodedPayload.exp - Date.now() / 1000)
    if (remaining > 0) ttlSeconds = Math.min(300, remaining)
  }
  setMemoryCache(cacheKey, data.user, ttlSeconds)
  void setCached(redis, cacheKey, data.user, ttlSeconds)
  return { ...data.user }
}

/**
 * Map an InsForge user ID to the local shop_profiles user_id (cached 1 h).
 * Mutates user.id in place if a local ID is found.
 */
async function mapLocalUserId(user) {
  if (!user?.email) return

  try {
    const cacheKey = `user_id_map:${user.email.toLowerCase()}`
    let localUserId = getMemoryCache(cacheKey) || await getCached(redis, cacheKey, 350)

    if (!localUserId) {
      const profileRes = await query(
        'SELECT user_id FROM shop_profiles WHERE LOWER(email) = LOWER($1)',
        [user.email]
      )
      if (profileRes.rows.length > 0 && profileRes.rows[0].user_id) {
        localUserId = profileRes.rows[0].user_id
        setMemoryCache(cacheKey, localUserId, 300)
        void setCached(redis, cacheKey, localUserId, 3600)
      }
    } else {
      setMemoryCache(cacheKey, localUserId, 300)
    }

    if (localUserId) user.id = localUserId
  } catch (err) {
    console.error('[Auth Middleware] Failed to map local user ID:', err.message)
  }
}

/**
 * Check whether the user account has been revoked or deleted.
 * Uses In-Memory cache first (0ms), then Redis blacklist, then DB existence check.
 * Returns an error response string if the user should be blocked, or null if OK.
 */
const inFlightRevocationChecks = new Map()
const revocationEpoch = new Map()
const pendingRevocationCount = new Map()

function enterRevocationCheck(emailLower) {
  pendingRevocationCount.set(emailLower, (pendingRevocationCount.get(emailLower) || 0) + 1)
}

function exitRevocationCheck(emailLower) {
  const next = (pendingRevocationCount.get(emailLower) || 1) - 1
  if (next <= 0) {
    pendingRevocationCount.delete(emailLower)
    if (!inFlightRevocationChecks.has(emailLower)) {
      revocationEpoch.delete(emailLower)
    }
  } else {
    pendingRevocationCount.set(emailLower, next)
  }
}

export function invalidateRevocationCheck(email) {
  if (!email) return
  const emailLower = String(email).toLowerCase()
  if ((pendingRevocationCount.get(emailLower) || 0) > 0 || inFlightRevocationChecks.has(emailLower)) {
    revocationEpoch.set(emailLower, (revocationEpoch.get(emailLower) || 0) + 1)
  } else {
    revocationEpoch.delete(emailLower)
  }
  inFlightRevocationChecks.delete(emailLower)
}

async function checkUserRevocation(email) {
  const emailLower = email.toLowerCase()

  // 1. FASTEST PATH: In-memory cache check (0ms!)
  const memRevoked = getMemoryCache(`revoked_user:${emailLower}`)
  if (memRevoked === true) {
    return 'Your account has been deleted or removed from the workspace.'
  }
  if (memRevoked === false) {
    return null // verified active in memory cache
  }

  // Deduplicate concurrent cold-cache checks for the same user so parallel API bursts
  // don't fire 3-4 identical removed_members queries at Postgres simultaneously.
  const existingPromise = inFlightRevocationChecks.get(emailLower)
  if (existingPromise) {
    const waitEpoch = revocationEpoch.get(emailLower) || 0
    enterRevocationCheck(emailLower)
    let result
    let epochChanged = false
    let redisRevoked = false
    try {
      result = await existingPromise
      epochChanged = (revocationEpoch.get(emailLower) || 0) !== waitEpoch
      if (!epochChanged && result === null) {
        redisRevoked = Boolean(await withTimeout(redis.get(`revoked_user:${emailLower}`).catch(() => null), 200))
        epochChanged = (revocationEpoch.get(emailLower) || 0) !== waitEpoch
      }
    } finally {
      exitRevocationCheck(emailLower)
    }
    if (getMemoryCache(`revoked_user:${emailLower}`) === true) {
      return 'Your account has been deleted or removed from the workspace.'
    }
    if (epochChanged) {
      return checkUserRevocation(email)
    }
    if (redisRevoked) {
      setMemoryCache(`revoked_user:${emailLower}`, true, 604800)
      return 'Your account has been deleted or removed from the workspace.'
    }
    return result
  }

  const startEpoch = revocationEpoch.get(emailLower) || 0
  enterRevocationCheck(emailLower)
  const checkPromise = (async () => {
    try {
      // 2. Redis revocation blacklist & existence cache in parallel (with 350ms timeout)
      const existsCacheKey = `user_exists:${emailLower}`
      const memExists = getMemoryCache(existsCacheKey)
      const [isRevoked, redisExistsFlag] = await Promise.all([
        withTimeout(redis.get(`revoked_user:${emailLower}`).catch(() => null), 350),
        (memExists === null || memExists === undefined)
          ? getCached(redis, existsCacheKey, 350)
          : Promise.resolve(memExists)
      ])

      if (isRevoked) {
        if ((revocationEpoch.get(emailLower) || 0) === startEpoch) {
          setMemoryCache(`revoked_user:${emailLower}`, true, 604800)
        }
        return 'Your account has been deleted or removed from the workspace.'
      }

      // 3. Cached DB existence check
      try {
        let userExistsFlag = redisExistsFlag

        if (userExistsFlag === null || userExistsFlag === undefined) {
          const userCheck = await query(
            `SELECT
               (SELECT 1 FROM removed_members
                 WHERE LOWER(email) = LOWER($1) LIMIT 1) AS removed,
               (SELECT 1 FROM (
                  SELECT 1 FROM shop_profiles     WHERE LOWER(email)        = LOWER($1)
                  UNION ALL
                  SELECT 1 FROM workspace_members WHERE LOWER(member_email) = LOWER($1)
                ) sub LIMIT 1) AS present`,
            [emailLower]
          )
          const checkRow = userCheck.rows[0] || {}
          if (checkRow.removed) {
            if ((revocationEpoch.get(emailLower) || 0) === startEpoch) {
              setMemoryCache(`revoked_user:${emailLower}`, true, 604800)
            }
            return 'Your account was removed from the workspace.'
          }
          userExistsFlag = checkRow.present ? 'true' : 'false'
          if ((revocationEpoch.get(emailLower) || 0) === startEpoch) {
            setMemoryCache(existsCacheKey, userExistsFlag, 600)
            void setCached(redis, existsCacheKey, userExistsFlag, 600)
          }
        }

        if (userExistsFlag === 'false') {
          if ((revocationEpoch.get(emailLower) || 0) === startEpoch) {
            setMemoryCache(`revoked_user:${emailLower}`, true, 600)
          }
          return 'User account not found or has been deleted.'
        }
      } catch (err) {
        console.error('[Auth Middleware] User existence check failed:', err.message)
      }

      // Only cache active state if no revocation invalidation occurred mid-flight
      if ((revocationEpoch.get(emailLower) || 0) === startEpoch && getMemoryCache(`revoked_user:${emailLower}`) !== true) {
        setMemoryCache(`revoked_user:${emailLower}`, false, 600)
      }
      return null // user is valid
    } finally {
      if (inFlightRevocationChecks.get(emailLower) === checkPromise) {
        inFlightRevocationChecks.delete(emailLower)
      }
      exitRevocationCheck(emailLower)
    }
  })()

  inFlightRevocationChecks.set(emailLower, checkPromise)
  return checkPromise
}

/**
 * Resolve workspace membership for cross-workspace access.
 * Attaches workspaceId, memberRole and memberPermissions to req.
 * Returns true if access is granted, false if forbidden.
 */
async function resolveWorkspaceMembership(req, res, requestedWorkspaceId, user) {
  const cacheKey = `ws_membership:${requestedWorkspaceId}:${user.email.toLowerCase()}`

  try {
    // Check process-local cache without extending expiry; verify Redis version on miss or expiry
    const memCached = getMemoryCache(cacheKey)
    const cached = memCached || await getCached(redis, cacheKey, 350)
    if (cached) {
      if (cached.granted) {
        req.workspaceId = cached.resolvedOwnerId
        req.memberRole = cached.role || 'Member'
        req.memberPermissions = cached.permissions || {}
        return { granted: true, resolvedOwnerId: cached.resolvedOwnerId }
      }
      return { granted: false }
    }

    const { rows } = await query(
      `SELECT m.workspace_owner_id, p.user_id AS owner_user_id, m.permissions, m.role
       FROM workspace_members m
       LEFT JOIN shop_profiles p
         ON p.user_id::text = m.workspace_owner_id
         OR LOWER(p.email) = LOWER(m.workspace_owner_id)
       WHERE (m.workspace_owner_id = $1 OR p.user_id::text = $1 OR LOWER(p.email) = LOWER($1))
         AND LOWER(m.member_email) = LOWER($2)
       LIMIT 1`,
      [requestedWorkspaceId, user.email]
    )

    if (rows.length > 0) {
      const resolvedOwnerId =
        rows[0].owner_user_id || rows[0].workspace_owner_id || requestedWorkspaceId
      req.workspaceId = resolvedOwnerId
      req.memberRole = rows[0].role || 'Member'
      req.memberPermissions = rows[0].permissions || {}
      const membershipPayload = {
        granted: true,
        resolvedOwnerId,
        role: rows[0].role || 'Member',
        permissions: rows[0].permissions || {}
      }
      setMemoryCache(cacheKey, membershipPayload, 60)
      void setCached(redis, cacheKey, membershipPayload, 300)
      return { granted: true, resolvedOwnerId }
    }

    setMemoryCache(cacheKey, { granted: false }, 30)
    void setCached(redis, cacheKey, { granted: false }, 60)
    return { granted: false }
  } catch (err) {
    console.error('[Auth Middleware] Workspace check exception:', err.message)
    throw err
  }
}

/**
 * Resolve user object from local JWT or fallback to InsForge auth.
 */
async function resolveUserFromToken(token) {
  const localUser = resolveLocalJwt(token)
  if (localUser) return { user: localUser }

  try {
    const insforgeUser = await resolveInsForgeToken(token)
    return { user: insforgeUser }
  } catch (err) {
    const status = err.statusCode || 500
    const msg = status === 401 ? 'Unauthorized' : 'Token validation failed'
    console.error('[Auth Middleware] Exception:', err.message)
    return { error: msg, status }
  }
}

/**
 * Determine whether request is for own workspace or open workspace route.
 */
function isOwnOrPublicWorkspace(req, requestedWorkspaceId, user) {
  const isWorkspacesRoute =
    req.path === '/workspaces' ||
    Boolean(req.originalUrl?.includes('/auth/workspaces'))

  return (
    isWorkspacesRoute ||
    !requestedWorkspaceId ||
    requestedWorkspaceId === 'undefined' ||
    requestedWorkspaceId === 'null' ||
    requestedWorkspaceId === user.id ||
    requestedWorkspaceId === user.email
  )
}

/**
 * Handle cross-workspace access check and route fallback.
 */
async function handleCrossWorkspaceAccess(req, res, next, requestedWorkspaceId, user) {
  try {
    const { granted, resolvedOwnerId } = await resolveWorkspaceMembership(
      req, res, requestedWorkspaceId, user
    )
    if (granted) {
      return dbLocalStorage.run(resolvedOwnerId, () => next())
    }

    return res.status(403).json({ error: 'Forbidden: You do not have access to this workspace' })
  } catch {
    return res.status(503).json({ error: 'Service temporarily unavailable checking workspace membership. Please retry.' })
  }
}

// ─────────────────────────────────────────────
//  Middleware
// ─────────────────────────────────────────────

/* Verify token and enforce workspace isolation on every protected request */
export async function requireAuth(req, res, next) {
  ensureAuthIndexes()
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' })
  }

  const token = auth.slice(7)

  // ── Mock dev bypass ──
  if (token === 'mock-dev-token') {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      return res.status(401).json({ error: 'Development identity is not valid in production' })
    }
    req.user = MOCK_DEV_USER
    req.workspaceId = MOCK_DEV_USER.id
    setRequestUser(req.user)
    return dbLocalStorage.run(MOCK_DEV_USER.id, () => next())
  }

  // ── Token resolution: local JWT → InsForge fallback ──
  const { user, error, status } = await resolveUserFromToken(token)
  if (error) {
    return res.status(status).json({ error })
  }

  // ── Map to local user ID + check revocation in parallel ──
  req.user = user
  const [, revokeReason] = await Promise.all([
    mapLocalUserId(user),
    user?.email ? checkUserRevocation(user.email) : Promise.resolve(null)
  ])
  if (revokeReason) {
    return res.status(401).json({ error: revokeReason })
  }
  setRequestUser(req.user)

  // ── Workspace isolation ──
  const requestedWorkspaceId = req.headers['x-workspace-id']
  if (isOwnOrPublicWorkspace(req, requestedWorkspaceId, user)) {
    req.workspaceId = user.id
    return dbLocalStorage.run(user.id, () => next())
  }

  return handleCrossWorkspaceAccess(req, res, next, requestedWorkspaceId, user)
}

export function isWorkspaceOwnerOrAdmin(req) {
  if (!req?.user || !req?.workspaceId) return false
  const role = String(req?.memberRole || '').trim().toLowerCase()
  return !req?.memberRole || role === 'owner' || role === 'admin'
}

export function hasWorkspacePermission(req, moduleKey, action = 'read') {
  if (isWorkspaceOwnerOrAdmin(req)) return true
  return req?.memberPermissions?.[moduleKey]?.[action] === true
}

export function requirePermission(moduleKey, action = 'read') {
  return (req, res, next) => {
    if (!hasWorkspacePermission(req, moduleKey, action)) {
      return res.status(403).json({ error: `Forbidden: Missing ${moduleKey}.${action} permission` })
    }
    return next()
  }
}

export function requireOwnerOrAdmin(req, res, next) {
  if (!isWorkspaceOwnerOrAdmin(req)) {
    return res.status(403).json({ error: 'Forbidden: Only workspace owners or admins can perform this action' })
  }
  return next()
}
