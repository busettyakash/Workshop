import './env.js'
import crypto from 'node:crypto'
import { runWithRequestContext, getRequestContext } from './lib/requestContext.js'
import { recordEndpointLatency, recordRequestTrace, getEndpointMetricsSummary } from './lib/metrics.js'
// Workshop Backend Server
import dns from 'node:dns'
const isDevelopment = process.env.NODE_ENV === 'development' && !process.env.VERCEL

if (isDevelopment) {
  try {
    const defaultDns = (process.env.CUSTOM_DNS_SERVERS || '8.8.8.8,8.8.4.4').split(',')
    dns.setServers(defaultDns)
  } catch (e) {
    console.warn('[DNS] Failed to set custom DNS servers:', e.message)
  }

  const originalLookup = dns.lookup
  dns.lookup = function (hostname, options, callback) {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return originalLookup(hostname, options, callback)
    }
    dns.resolve4(hostname, (err, addresses) => {
      if (err || !addresses || addresses.length === 0) {
        return originalLookup(hostname, options, callback)
      }
      if (options && options.all) {
        const results = addresses.map(addr => ({ address: addr, family: 4 }))
        callback(null, results)
      } else {
        callback(null, addresses[0], 4)
      }
    })
  }
}

import express from 'express'
import cors from 'cors'

import authRoutes from './routes/auth.js'
import productRoutes from './routes/products.js'
import billingRoutes from './routes/billing.js'
import reportRoutes from './routes/reports.js'
import workflowRoutes, { recoverStalledWorkflowRuns } from './routes/workflows.js'
import { startWorkflowOutboxWorker } from './lib/workflowOutbox.js'
import chatRoutes from './routes/chat.js'
import importStockRoutes from './routes/importStock.js'
import peopleRoutes from './routes/people.js'
import billTemplateRoutes from './routes/billTemplates.js'
import notesRoutes from './routes/notes.js'
import emailsRoutes from './routes/emails.js'
import uomRoutes from './routes/uoms.js'
import quotesRoutes from './routes/quotes.js'
import profitMarginRoutes from './routes/profitMargin.js'
import mcpRoutes from './routes/mcp.js'
import observabilityRoutes from './routes/observability.js'
import gstRoutes from './routes/gst.js'

const app = express()
app.disable('x-powered-by')
if (process.env.VERCEL || process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1)
}
const PORT = process.env.PORT || 5000

app.use((_req, res, next) => {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
  }
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  next()
})

function sanitizeLogInput(input) {
  return typeof input === 'string' ? input.replace(/[\r\n]/g, '') : String(input || '').replace(/[\r\n]/g, '')
}

import { globalLimiter } from './middleware/rateLimit.js'

const SENSITIVE_PARAM_PARTS = [
  'token', 'password', 'passwd', 'secret', 'auth', 'cookie',
  'session', 'otp', 'code', 'signature', 'sig', 'nonce', 'credential',
  'apikey', 'privatekey', 'accesskey',
]
function isSensitiveQueryParam(key) {
  const lower = String(key || '').toLowerCase()
  if (lower.split(/[-_]/).includes('key')) {
    return true
  }
  const compact = lower.replaceAll('-', '').replaceAll('_', '')
  return SENSITIVE_PARAM_PARTS.some((part) => compact.includes(part))
}

/* ── Server-Timing, Request ID, Metrics & Structured JSON Logger Middleware ── */
if (process.env.NODE_ENV !== 'test') {
  app.use(globalLimiter)
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id']
    const requestId = typeof incomingId === 'string' && incomingId.trim()
      ? sanitizeLogInput(incomingId.trim()).slice(0, 64)
      : crypto.randomUUID()
    req.requestId = requestId
    res.setHeader('x-request-id', requestId)
    // Capture the full query-free original path before mounted routers rewrite req.path
    const rawOriginalUrl = String(req.originalUrl || req.url || req.path || '')
    const queryIdx = rawOriginalUrl.indexOf('?')
    const rawPathPart = queryIdx === -1 ? rawOriginalUrl : rawOriginalUrl.slice(0, queryIdx)
    const rawQueryPart = queryIdx === -1 ? '' : rawOriginalUrl.slice(queryIdx + 1)
    const originalPath = sanitizeLogInput(rawPathPart)
    let displayPath = originalPath
    if (rawQueryPart) {
      const safeParams = new URLSearchParams(rawQueryPart)
      for (const k of Array.from(safeParams.keys())) {
        if (isSensitiveQueryParam(k)) {
          safeParams.set(k, '[REDACTED]')
        }
      }
      const qs = safeParams.toString()
      if (qs) displayPath = sanitizeLogInput(`${originalPath}?${qs}`).slice(0, 500)
    }

    const startNs = process.hrtime.bigint()
    runWithRequestContext(requestId, () => {
      const origWriteHead = res.writeHead.bind(res)
      res.writeHead = (...args) => {
        if (!res.headersSent) {
          const durMs = Number(process.hrtime.bigint() - startNs) / 1e6
          const ctx = getRequestContext()
          const dbQueries = ctx?.dbQueryCount || 0
          const dbDurMs = ctx?.dbDurationMs || 0
          res.setHeader(
            'Server-Timing',
            `app;dur=${durMs.toFixed(1)}, db;dur=${dbDurMs.toFixed(1)};desc="${dbQueries} queries"`
          )
          res.setHeader('X-DB-Queries', String(dbQueries))
        }
        return origWriteHead(...args)
      }
      res.on('finish', () => {
        const duration = Math.round(Number(process.hrtime.bigint() - startNs) / 1e6)
        const safeMethod = sanitizeLogInput(req.method)
        const ctx = getRequestContext()
        const dbQueries = ctx?.dbQueryCount || 0
        const dbDurationMs = Math.round(ctx?.dbDurationMs || 0)

        let routePattern = '__unmatched__'
        if (req.route?.path) {
          const matchedPath = Array.isArray(req.route.path) ? req.route.path[0] : String(req.route.path)
          routePattern = `${req.baseUrl || ''}${matchedPath}`
        }
        const safeRoute = sanitizeLogInput(routePattern)
        const isInternalObs = originalPath === '/api/observability' || originalPath.startsWith('/api/observability/') || originalPath === '/api/metrics'
        if (!isInternalObs) {
          recordEndpointLatency(safeMethod, safeRoute, duration, res.statusCode, dbQueries)
          recordRequestTrace({
            requestId,
            timestamp: new Date().toISOString(),
            userId: ctx?.userId || req.user?.id || null,
            userName: ctx?.userName || req.user?.name || req.user?.email || null,
            method: safeMethod,
            route: safeRoute,
            path: displayPath,
            status: res.statusCode,
            durationMs: duration,
            dbQueries,
            dbDurationMs,
            queries: ctx?.queries || [],
          })
        }

        if (!process.env.VERCEL || duration > 500 || res.statusCode >= 500) {
          let level = 'info'
          if (res.statusCode >= 500) level = 'error'
          else if (duration > 500) level = 'warn'
          const logEntry = {
            level,
            timestamp: new Date().toISOString(),
            requestId,
            method: safeMethod,
            path: originalPath,
            status: res.statusCode,
            durationMs: duration,
            dbQueries,
            dbDurationMs,
            hasAuth: Boolean(req.headers.authorization),
            userId: ctx?.userId || null,
            workspaceId: req.headers['x-workspace-id'] ? sanitizeLogInput(req.headers['x-workspace-id']) : null,
          }
          if (logEntry.level === 'error') console.error(JSON.stringify(logEntry))
          else if (logEntry.level === 'warn') console.warn(JSON.stringify(logEntry))
          else console.log(JSON.stringify(logEntry))
        }
      })
      next()
    })
  })
}

import zlib from 'node:zlib'

const allowedOriginsList = [
  process.env.FRONTEND_URL,
  ...(process.env.ALLOWED_ORIGINS || '').split(','),
]
  .filter(Boolean)
  .map(o => o.trim().toLowerCase())

/* ── Middleware ── */
app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser / server-to-server requests (no origin header)
    if (!origin) return callback(null, true)

    const lowerOrigin = origin.toLowerCase()
    if (allowedOriginsList.includes(lowerOrigin)) {
      return callback(null, true)
    }

    try {
      const parsed = new URL(origin)

      // 1. Allow local development (any port)
      if (
        process.env.NODE_ENV !== 'production' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return callback(null, true)
      }

      // 2. Allow Vercel preview & production deployments (*.vercel.app)
      if (parsed.hostname.endsWith('.vercel.app')) {
        return callback(null, true)
      }
    } catch { }

    // 3. Fallback: If no explicit origins are configured yet, allow with a warning
    // to ensure preview/production never breaks unintentionally
    if (allowedOriginsList.length === 0) {
      return callback(null, true)
    }

    return callback(null, false)
  },
  credentials: true,
}))
// Allow up to 16 MB JSON specifically for Base64-encoded 10 MiB bill uploads on /api/import-stock/parse-bill
app.use('/api/import-stock/parse-bill', express.json({ limit: '16mb' }))
app.use(express.json({
  limit: '2mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf-8')
  }
}))
app.use(express.urlencoded({ extended: true, limit: '2mb' }))

app.get('/', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'Workshop Backend API',
    version: '1.0.0',
  })
})

app.get('/health', (_req, res) => res.status(200).json({ status: 'healthy' }))

/* ── Response Brotli / Gzip Compression (Production only, skips SSE) ── */
function compressPayload(encoding, body, callback) {
  if (encoding === 'br') {
    zlib.brotliCompress(
      body,
      { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
      callback
    )
    return
  }
  zlib.gzip(body, callback)
}

if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
  app.use((req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '')
    let encoding = ''
    if (/\bbr\b/i.test(acceptEncoding)) {
      encoding = 'br'
    } else if (/\bgzip\b/i.test(acceptEncoding)) {
      encoding = 'gzip'
    }
    if (!encoding) return next()

    const originalJson = res.json.bind(res)
    res.json = function (data) {
      try {
        const contentType = String(res.getHeader('Content-Type') || '')
        if (contentType.includes('text/event-stream') || res.getHeader('Content-Encoding')) {
          return originalJson(data)
        }
        const body = Buffer.from(JSON.stringify(data))
        if (body.length < 1024) {
          return originalJson(data)
        }
        compressPayload(encoding, body, (err, compressed) => {
          if (err || res.headersSent) return originalJson(data)
          res.setHeader('Content-Encoding', encoding)
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Content-Length', compressed.length)
          res.setHeader('Vary', 'Accept-Encoding')
          res.end(compressed)
        })
      } catch {
        return originalJson(data)
      }
    }
    next()
  })
}

/* ── Health & Observability Metrics ── */
app.get('/api/metrics', (_req, res) => {
  const memory = process.memoryUsage()
  const cpu = process.cpuUsage()
  const uptime = process.uptime()

  res.json({
    timestamp: new Date().toISOString(),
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
    endpoints: getEndpointMetricsSummary(),
  })
})

/* ── Routes ── */
app.use('/api/auth', authRoutes)
app.use('/api/products', productRoutes)
app.use('/api/billing', billingRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/workflows', workflowRoutes)
app.use('/api/chat', chatRoutes)
app.use('/api/import-stock', importStockRoutes)
app.use('/api/people', peopleRoutes)
app.use('/api/bill-templates', billTemplateRoutes)
app.use('/api/notes', notesRoutes)
app.use('/api/emails', emailsRoutes)
app.use('/api/uoms', uomRoutes)
app.use('/api/quotes', quotesRoutes)
app.use('/api/profit-margin', profitMarginRoutes)
app.use('/api/reports/profit-margins', profitMarginRoutes)
app.use(['/mcp', '/api/mcp'], mcpRoutes)
app.use('/api/observability', observabilityRoutes)
app.use('/api/gst', gstRoutes)

/* ── 404 Handler ── */
app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found' })
})

/* ── Express Global Error Handler ── */
app.use((err, _req, res, _next) => {
  console.error('[Express Unhandled Error]', err)
  const status = err.statusCode || err.status || 500
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)
  const message = status >= 500 && isProd ? 'Internal server error' : (err.message || 'Internal server error')
  res.status(status).json({ error: message })
})

/* ── Process-Level Safety Handlers ── */
process.on('unhandledRejection', (reason, _promise) => {
  console.error('[Unhandled Rejection at Promise]:', reason)
})

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]:', err)
})




import pool from './lib/db.js'

// ── Ensure schema health on startup (skip blocking DDL on Vercel cold starts & tests) ──
if (!process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  try {
    const checkWs = await pool.query(`
      SELECT COUNT(*) AS col
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'workspace_members' AND column_name = 'permissions'
    `).catch(() => ({ rows: [] }))

    if (Number(checkWs.rows[0]?.col) !== 1) {
      await pool.query(`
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
      `)
    }
  } catch (err) {
    console.warn('[DB Schema Init]', err.message)
  }
}

if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
  const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`)
  })
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Server Warning] Port ${PORT} is already in use by a running backend process.`)
    } else {
      console.error('[Server Error]', err)
    }
  })
  startWorkflowOutboxWorker({ onTick: recoverStalledWorkflowRuns })
}

export default app
