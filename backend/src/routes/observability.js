import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { Router } from 'express'
import { authLimiter } from '../middleware/rateLimit.js'
import { getObservabilitySummary, getRecentRequests } from '../lib/metrics.js'

const router = Router()

function safeEquals(a, b) {
  const left = Buffer.from(String(a), 'utf8')
  const right = Buffer.from(String(b), 'utf8')
  if (left.length !== right.length) {
    const padded = Buffer.alloc(left.length)
    crypto.timingSafeEqual(left, padded)
    return false
  }
  return crypto.timingSafeEqual(left, right)
}

function getObservabilityJwtSecret() {
  if (process.env.OBSERVABILITY_JWT_SECRET) {
    return process.env.OBSERVABILITY_JWT_SECRET
  }
  if (!process.env.JWT_SECRET) return null
  return crypto
    .createHash('sha256')
    .update(`${process.env.JWT_SECRET}:observability`)
    .digest('hex')
}

function getConfiguredCredentials() {
  const username = String(process.env.OBSERVABILITY_USER || '').trim()
  const password = String(process.env.OBSERVABILITY_PASSWORD || '')
  if (!username || !password) return null
  return { username, password }
}

/**
 * Checks whether credentials on the unified /login endpoint match the dedicated
 * observability operator account. Returns null when not targeting that account
 * so normal Workshop user login proceeds untouched.
 */
export function tryObservabilityLogin(email, password) {
  const creds = getConfiguredCredentials()
  const secret = getObservabilityJwtSecret()
  if (!creds || !secret) return null

  const normalizedInput = String(email || '').trim().toLowerCase()
  const normalizedTarget = creds.username.toLowerCase()
  if (!safeEquals(normalizedInput, normalizedTarget)) return null

  if (typeof password !== 'string') {
    return { matched: true, ok: false }
  }
  const passOk = safeEquals(password, creds.password)
  if (!passOk) {
    return { matched: true, ok: false }
  }

  const token = jwt.sign(
    {
      sub: creds.username,
      role: 'observability_admin',
      scope: 'observability',
    },
    secret,
    { expiresIn: '8h' }
  )

  return {
    matched: true,
    ok: true,
    token,
    user: { username: creds.username },
  }
}

export function requireObservabilityAuth(req, res, next) {
  const secret = getObservabilityJwtSecret()
  if (!secret) {
    return res.status(503).json({ error: 'Observability dashboard is not configured.' })
  }

  const header = String(req.headers.authorization || '')
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Observability authentication required.' })
  }

  const token = header.slice(7).trim()
  if (!token) {
    return res.status(401).json({ error: 'Observability authentication required.' })
  }

  try {
    const payload = jwt.verify(token, secret)
    if (payload?.scope !== 'observability' || payload?.role !== 'observability_admin') {
      return res.status(403).json({ error: 'Invalid observability token scope.' })
    }
    req.observabilityUser = payload.sub || 'observability'
    return next()
  } catch {
    return res.status(401).json({ error: 'Invalid or expired observability session.' })
  }
}

router.post('/login', authLimiter, (req, res) => {
  const creds = getConfiguredCredentials()
  const secret = getObservabilityJwtSecret()
  if (!creds || !secret) {
    return res.status(503).json({
      error: 'Observability credentials are not configured on the server. Set OBSERVABILITY_USER and OBSERVABILITY_PASSWORD.',
    })
  }

  const username = String(req.body?.username || '').trim()
  const password = String(req.body?.password || '')
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' })
  }

  const userOk = safeEquals(username, creds.username)
  const passOk = safeEquals(password, creds.password)
  if (!userOk || !passOk) {
    return res.status(401).json({ error: 'Invalid observability credentials.' })
  }

  const token = jwt.sign(
    {
      sub: creds.username,
      role: 'observability_admin',
      scope: 'observability',
    },
    secret,
    { expiresIn: '8h' }
  )

  return res.json({
    token,
    user: { username: creds.username },
    expiresIn: '8h',
  })
})

/**
 * Dedicated global operator telemetry endpoint.
 * Intentionally returns cross-workspace summaries and request traces because
 * access is restricted solely to the dedicated OBSERVABILITY_USER/OBSERVABILITY_PASSWORD
 * credential (isolated `scope: 'observability'` JWT, rejected for all regular app users).
 */
router.get('/overview', requireObservabilityAuth, (req, res) => {
  const memory = process.memoryUsage()
  const cpu = process.cpuUsage()
  const uptime = process.uptime()
  const summary = getObservabilitySummary()
  const recentRequests = getRecentRequests({
    q: req.query?.q,
    errorsOnly: req.query?.errorsOnly === '1' || req.query?.errorsOnly === 'true',
    slowOnly: req.query?.slowOnly === '1' || req.query?.slowOnly === 'true',
    limit: req.query?.limit || 100,
  })

  res.json({
    timestamp: new Date().toISOString(),
    system: {
      uptimeSeconds: Math.floor(uptime),
      memory: {
        rssMB: Number((memory.rss / 1024 / 1024).toFixed(2)),
        heapTotalMB: Number((memory.heapTotal / 1024 / 1024).toFixed(2)),
        heapUsedMB: Number((memory.heapUsed / 1024 / 1024).toFixed(2)),
        externalMB: Number((memory.external / 1024 / 1024).toFixed(2)),
      },
      cpu: {
        userMs: Math.round(cpu.user / 1000),
        systemMs: Math.round(cpu.system / 1000),
      },
      dbPool: {
        totalCount: globalThis.__workshopPgPool?.totalCount || 0,
        idleCount: globalThis.__workshopPgPool?.idleCount || 0,
        waitingCount: globalThis.__workshopPgPool?.waitingCount || 0,
      },
    },
    summary: {
      totalRequests: summary.totalRequests,
      totalErrors: summary.totalErrors,
      errorRate: summary.errorRate,
      overallP95Ms: summary.overallP95Ms,
      avgDbQueries: summary.avgDbQueries,
      endpointCount: summary.endpointCount,
    },
    endpoints: summary.endpoints,
    recentRequests,
  })
})

export default router
