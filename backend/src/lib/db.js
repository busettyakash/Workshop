import fs from 'node:fs'
import dotenv from 'dotenv'
dotenv.config()
if (fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local', override: true })
} else if (fs.existsSync('backend/.env.local')) {
  dotenv.config({ path: 'backend/.env.local', override: true })
}

import dns from 'node:dns'
import pg from 'pg'
import { recordDbQuery } from './requestContext.js'

const isDevelopment = process.env.NODE_ENV !== 'production' && !process.env.VERCEL

if (isDevelopment) {
  try {
    const defaultDns = (process.env.CUSTOM_DNS_SERVERS || '8.8.8.8,8.8.4.4').split(',')
    dns.setServers(defaultDns)
  } catch { }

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
      if (options?.all) {
        const results = addresses.map(addr => ({ address: addr, family: 4 }))
        callback(null, results)
      } else {
        callback(null, addresses[0], 4)
      }
    })
  }
}

const { Pool, types } = pg

// Return PostgreSQL DATE columns (OID 1082) as plain YYYY-MM-DD strings without JS Date timezone shifts
types.setTypeParser(1082, (val) => val)

// Return PostgreSQL TIMESTAMP columns (OID 1114) as UTC ISO strings so JS Date and JSON serialization preserve true UTC
types.setTypeParser(1114, (val) => (val ? val.replace(' ', 'T') + 'Z' : val))

const rawDbUrl = process.env.DATABASE_URL
const normalizeConnectionString = (urlStr) => {
  if (!urlStr) return urlStr
  try {
    const parsed = new URL(urlStr)
    if (parsed.searchParams.get('sslmode') !== 'verify-full') {
      parsed.searchParams.delete('sslmode')
    }
    return parsed.toString()
  } catch {
    return urlStr
  }
}
const getDirectPrismaUrl = (urlStr) => {
  if (!urlStr) return null
  try {
    const parsed = new URL(urlStr)
    if (parsed.hostname === 'pooled.db.prisma.io') {
      parsed.hostname = 'db.prisma.io'
      return normalizeConnectionString(parsed.toString())
    }
  } catch { }
  return null
}
const isPrismaUpstreamError = (err) => {
  const msg = (err?.message || '').toLowerCase()
  return msg.includes('failed to connect to upstream database')
}
let activeDbUrl = normalizeConnectionString(rawDbUrl)
const directPrismaFallbackUrl = getDirectPrismaUrl(rawDbUrl)

const getPoolMax = () => {
  const configuredMax = Number.parseInt(process.env.PG_POOL_MAX, 10)
  if (Number.isInteger(configuredMax) && configuredMax > 0) return configuredMax
  if (process.env.VERCEL) return 5  // Vercel: PgBouncer upstream handles pooling; 5 prevents Promise.all queuing
  return 6 // Safe default for database with 30 max connections
}

const createPool = (connectionString = activeDbUrl) => new Pool({
  connectionString,
  application_name: process.env.PG_APPLICATION_NAME || 'workshop-backend',
  ssl: { rejectUnauthorized: false },
  max: getPoolMax(),
  min: process.env.VERCEL ? 0 : 1,
  idleTimeoutMillis: 25000,
  connectionTimeoutMillis: 6000,
  statement_timeout: 15000,
  idle_in_transaction_session_timeout: 10000,
  query_timeout: 15000,
  allowExitOnIdle: true,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  maxUses: 500,
})

let activePool = globalThis.__workshopPgPool || createPool(activeDbUrl)
globalThis.__workshopPgPool = activePool

const attachPoolListeners = (targetPool) => {
  targetPool.on('error', (err) => {
    console.error('[DB Pool Error]', err.message)
  })
  targetPool.on('connect', () => {
    if (isDevelopment) {
      console.log('[DB] New client connected to pool')
    }
  })
}
attachPoolListeners(activePool)

let prismaFallbackActivated = false
const activateDirectPrismaPool = async () => {
  if (!directPrismaFallbackUrl || prismaFallbackActivated) return false
  prismaFallbackActivated = true
  activeDbUrl = directPrismaFallbackUrl
  console.warn('[DB] pooled.db.prisma.io failed upstream; switching pool to direct db.prisma.io for reliability & speed.')
  const oldPool = activePool
  activePool = createPool(activeDbUrl)
  attachPoolListeners(activePool)
  globalThis.__workshopPgPool = activePool
  oldPool.end().catch(() => { })
  return true
}

const RAW_CLIENT_QUERY = Symbol('rawClientQuery')
const CLIENT_INSTRUMENTED = Symbol('dbTelemetryInstrumented')

const instrumentClient = (client) => {
  if (!client || client[CLIENT_INSTRUMENTED] || typeof client.query !== 'function') {
    return client
  }
  const rawQuery = client.query.bind(client)
  Object.defineProperty(client, RAW_CLIENT_QUERY, { value: rawQuery, enumerable: false })
  Object.defineProperty(client, CLIENT_INSTRUMENTED, { value: true, enumerable: false })

  client.query = (...args) => {
    const sqlArg = args[0]
    const lastIdx = args.length - 1
    const hasCallback = lastIdx >= 0 && typeof args[lastIdx] === 'function'
    const start = Date.now()

    if (hasCallback) {
      const origCb = args[lastIdx]
      args[lastIdx] = (err, res) => {
        recordDbQuery(Date.now() - start, sqlArg, !err)
        return origCb(err, res)
      }
      return rawQuery(...args)
    }

    try {
      const result = rawQuery(...args)
      if (result && typeof result.then === 'function') {
        return result.then(
          (res) => {
            recordDbQuery(Date.now() - start, sqlArg, true)
            return res
          },
          (err) => {
            recordDbQuery(Date.now() - start, sqlArg, false)
            throw err
          }
        )
      }
      recordDbQuery(Date.now() - start, sqlArg, true)
      return result
    } catch (err) {
      recordDbQuery(Date.now() - start, sqlArg, false)
      throw err
    }
  }
  return client
}

const pool = new Proxy({}, {
  get(_target, prop) {
    if (prop === 'connect') {
      return (...args) => {
        const lastIdx = args.length - 1
        if (lastIdx >= 0 && typeof args[lastIdx] === 'function') {
          const origCb = args[lastIdx]
          args[lastIdx] = (err, client, done) => origCb(err, client ? instrumentClient(client) : client, done)
          return activePool.connect(...args)
        }
        return activePool.connect(...args).then(instrumentClient)
      }
    }
    const value = activePool[prop]
    return typeof value === 'function' ? value.bind(activePool) : value
  }
})

// Warm up the pool with a ready connection so queries never hit cold TLS handshake delay
try {
  if (isDevelopment) {
    let client
    try {
      client = await pool.connect()
    } catch (err) {
      if (isPrismaUpstreamError(err) && await activateDirectPrismaPool()) {
        client = await pool.connect()
      } else {
        throw err
      }
    }
    client.release()
    console.log('[DB] Pool warm & ready ✅')

    // Lightweight heartbeat every 25s so cloud firewalls never drop the idle socket
    const heartbeatTimer = setInterval(() => {
      if (poolClosed) {
        clearInterval(heartbeatTimer)
        return
      }
      pool.query('SELECT 1').catch(() => { })
    }, 25000)
    heartbeatTimer.unref()
  }
} catch (err) {
  console.warn('[DB Warmup Warning]', err.message)
}

let poolClosed = false
const closePool = async () => {
  if (poolClosed) return
  poolClosed = true
  try {
    await pool.end()
    console.log('[DB] Pool closed gracefully')
  } catch (err) {
    console.error('[DB] Error closing pool:', err.message)
  }
}

process.once('SIGTERM', async () => {
  await closePool()
  process.exit(0)
})

process.once('SIGINT', async () => {
  await closePool()
  process.exit(0)
})

process.once('SIGUSR2', async () => {
  await closePool()
  process.kill(process.pid, 'SIGUSR2')
})


import { AsyncLocalStorage } from 'async_hooks'

export const dbLocalStorage = new AsyncLocalStorage()

export const isConnectionError = (err) => {
  if (!err) return false
  const code = err.code
  const msg = (err.message || '').toLowerCase()
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08006' ||
    code === '08001' ||
    code === '08004' ||
    code === '08003' ||
    msg.includes('connection terminated') ||
    msg.includes('connection closed') ||
    msg.includes('connection reset') ||
    msg.includes('socket closed') ||
    msg.includes('not useable') ||
    msg.includes('timeout')
  )
}

export const query = async (text, params) => {
  const store = dbLocalStorage.getStore()

  const executeOnce = async () => {
    const start = Date.now()
    const client = await pool.connect()
    let hasError = false
    try {
      const rawQuery = client[RAW_CLIENT_QUERY] || client.query.bind(client)
      const targetUserId = store || null
      const targetBypass = !store

      if (client.currentUserId !== targetUserId || client.bypassRls !== targetBypass) {
        if (store) {
          await rawQuery(`SELECT set_config('app.current_user_id', $1, false), set_config('app.bypass_rls', 'off', false)`, [store])
        } else {
          await rawQuery(`SELECT set_config('app.current_user_id', '', false), set_config('app.bypass_rls', 'on', false)`)
        }
        client.currentUserId = targetUserId
        client.bypassRls = targetBypass
      }

      const result = await rawQuery(text, params)
      const duration = Date.now() - start
      recordDbQuery(duration, text, true)

      const queryText = typeof text === 'string' ? text : (text?.text || '')
      if (isDevelopment) {
        const displayQuery = queryText.replace(/\s+/g, ' ').trim()
        console.log(`[DB Query] (${duration}ms) ${displayQuery.substring(0, 150)}${displayQuery.length > 150 ? '...' : ''}`)
        if (params && params.length > 0) {
          console.log(`[DB Params] [REDACTED] count=${params.length}`)
        }
      } else if (duration > 250) {
        console.warn(`[DB Slow Query] ${duration}ms — ${queryText.substring(0, 80)}...`)
      }

      return result
    } catch (err) {
      hasError = true
      const duration = Date.now() - start
      recordDbQuery(duration, text, false)
      console.error(`[DB Query Error] (${duration}ms) ${err.message}`)
      throw err
    } finally {
      // Pass hasError to release: destroys client if it encountered an error so dead sockets aren't recycled
      client.release(hasError)
    }
  }

  try {
    return await executeOnce()
  } catch (err) {
    if (isPrismaUpstreamError(err) && await activateDirectPrismaPool()) {
      return await executeOnce()
    }
    if (isConnectionError(err)) {
      console.warn('[DB] Stale/severed connection detected, retrying query once with fresh connection...')
      return await executeOnce()
    }
    throw err
  }
}

/**
 * Run multiple SQL queries on the SAME pool connection in series.
 * Saves N-1 pool.connect() + set_config() round-trips vs calling query() separately.
 * Use when you need sequential queries that must share the same RLS session.
 */
export const querySerial = async (queries) => {
  const store = dbLocalStorage.getStore()

  const executeOnce = async () => {
    const client = await pool.connect()
    let hasError = false
    const results = []
    try {
      const rawQuery = client[RAW_CLIENT_QUERY] || client.query.bind(client)
      const targetUserId = store || null
      const targetBypass = !store

      if (client.currentUserId !== targetUserId || client.bypassRls !== targetBypass) {
        if (store) {
          await rawQuery(`SELECT set_config('app.current_user_id', $1, false), set_config('app.bypass_rls', 'off', false)`, [store])
        } else {
          await rawQuery(`SELECT set_config('app.current_user_id', '', false), set_config('app.bypass_rls', 'on', false)`)
        }
        client.currentUserId = targetUserId
        client.bypassRls = targetBypass
      }

      await queries.reduce(
        (chain, { text, params: p }) => chain.then(async () => {
          const start = Date.now()
          try {
            const result = await rawQuery(text, p)
            const duration = Date.now() - start
            recordDbQuery(duration, text, true)
            if (isDevelopment) {
              const displayQuery = text.replace(/\s+/g, ' ').trim()
              console.log(`[DB Serial] (${duration}ms) ${displayQuery.substring(0, 120)}${displayQuery.length > 120 ? '...' : ''}`)
            }
            results.push(result)
          } catch (err) {
            const duration = Date.now() - start
            recordDbQuery(duration, text, false)
            throw err
          }
        }),
        Promise.resolve()
      )
      return results
    } catch (err) {
      hasError = true
      throw err
    } finally {
      client.release(hasError)
    }
  }

  try {
    return await executeOnce()
  } catch (err) {
    if (isPrismaUpstreamError(err) && await activateDirectPrismaPool()) {
      return await executeOnce()
    }
    if (isConnectionError(err)) {
      console.warn('[DB Serial] Severed connection detected, retrying with fresh connection...')
      return await executeOnce()
    }
    throw err
  }
}

export default pool

