import { AsyncLocalStorage } from 'node:async_hooks'

const requestStorage = new AsyncLocalStorage()
const MAX_QUERIES_PER_REQUEST = 50
const MAX_SQL_LENGTH = 180

export function sanitizeSqlForMetrics(sql) {
  if (!sql) return ''
  const text = typeof sql === 'string' ? sql : (sql?.text || '')
  return text
    .replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)?\$[\s\S]*?\$\1\$/g, '$?$')
    .replace(/(?<![a-zA-Z0-9_])[eE]'(?:\\.|''|[^'\\])*'/g, "E'?'")
    .replace(/'(?:\\.|''|[^'\\])*'/g, "'?'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SQL_LENGTH)
}

export function runWithRequestContext(requestId, fn) {
  const context = {
    requestId,
    userId: null,
    userName: null,
    dbQueryCount: 0,
    dbDurationMs: 0,
    queries: [],
  }
  return requestStorage.run(context, fn)
}

export function setRequestUser(user) {
  const context = requestStorage.getStore()
  if (!context || !user) return
  context.userId = user.id != null ? String(user.id) : null
  const fullName = [user.firstName || user.first_name, user.lastName || user.last_name]
    .filter(Boolean)
    .join(' ')
    .trim()
  const label = user.name || user.full_name || fullName || user.email || null
  context.userName = label ? String(label).slice(0, 120) : null
}

export function getRequestContext() {
  return requestStorage.getStore() || null
}

export function recordDbQuery(durationMs, sql = '', ok = true) {
  const context = requestStorage.getStore()
  if (!context) return
  const safeDuration = Math.max(0, Math.round(Number(durationMs) || 0))
  context.dbQueryCount += 1
  context.dbDurationMs += safeDuration
  if (context.queries.length < MAX_QUERIES_PER_REQUEST) {
    context.queries.push({
      sql: sanitizeSqlForMetrics(sql),
      durationMs: safeDuration,
      ok: Boolean(ok),
    })
  }
}
