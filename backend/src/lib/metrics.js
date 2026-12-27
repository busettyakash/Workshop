const MAX_SAMPLES_PER_ENDPOINT = 200
const MAX_OVERALL_SAMPLES = 1000
const MAX_ENDPOINTS = 100
const MAX_RECENT_REQUESTS = 300

const endpointStats = new Map()
const recentRequests = []
const overallSamples = []
let overallCursor = 0
let totalRequestsCount = 0
let totalErrorsCount = 0
let totalDbQueriesCount = 0
let traceSeq = 0

function computePercentile(sortedValues, percentile) {
  if (sortedValues.length === 0) return 0
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1)
  )
  return Math.round(sortedValues[index])
}

export function recordEndpointLatency(method, routePath, durationMs, statusCode, dbQueries = 0) {
  if (!method || !routePath) return
  const key = `${String(method).toUpperCase()} ${routePath}`

  let entry = endpointStats.get(key)
  if (!entry) {
    if (endpointStats.size >= MAX_ENDPOINTS) {
      const oldestKey = endpointStats.keys().next().value
      if (oldestKey) endpointStats.delete(oldestKey)
    }
    entry = {
      count: 0,
      errors: 0,
      totalDbQueries: 0,
      samples: [],
      cursor: 0,
    }
    endpointStats.set(key, entry)
  }

  const safeDuration = Math.max(0, Number(durationMs) || 0)
  const safeDbQueries = Math.max(0, Number(dbQueries) || 0)
  entry.count += 1
  entry.totalDbQueries += safeDbQueries
  totalRequestsCount += 1
  totalDbQueriesCount += safeDbQueries
  if (Number(statusCode) >= 500) {
    entry.errors += 1
    totalErrorsCount += 1
  }

  if (entry.samples.length < MAX_SAMPLES_PER_ENDPOINT) {
    entry.samples.push(safeDuration)
  } else {
    entry.samples[entry.cursor] = safeDuration
    entry.cursor = (entry.cursor + 1) % MAX_SAMPLES_PER_ENDPOINT
  }

  if (overallSamples.length < MAX_OVERALL_SAMPLES) {
    overallSamples.push(safeDuration)
  } else {
    overallSamples[overallCursor] = safeDuration
    overallCursor = (overallCursor + 1) % MAX_OVERALL_SAMPLES
  }
}

export function recordRequestTrace(trace) {
  if (!trace) return
  traceSeq += 1
  recentRequests.push({
    traceId: `trace-${traceSeq}`,
    requestId: trace.requestId || '',
    timestamp: trace.timestamp || new Date().toISOString(),
    userId: trace.userId || null,
    userName: trace.userName || null,
    method: String(trace.method || 'GET').toUpperCase(),
    route: trace.route || '__unmatched__',
    path: trace.path || '',
    status: Number(trace.status) || 0,
    durationMs: Math.max(0, Math.round(Number(trace.durationMs) || 0)),
    dbQueries: Math.max(0, Number(trace.dbQueries) || 0),
    dbDurationMs: Math.max(0, Math.round(Number(trace.dbDurationMs) || 0)),
    queries: Array.isArray(trace.queries) ? trace.queries.map((q) => ({ ...q })) : [],
  })
  if (recentRequests.length > MAX_RECENT_REQUESTS) {
    recentRequests.splice(0, recentRequests.length - MAX_RECENT_REQUESTS)
  }
}

export function getRecentRequests({ q = '', errorsOnly = false, slowOnly = false, limit = 100 } = {}) {
  const safeLimit = Math.min(300, Math.max(1, Number(limit) || 100))
  const search = String(q || '').trim().toLowerCase()
  const out = []

  for (let i = recentRequests.length - 1; i >= 0 && out.length < safeLimit; i -= 1) {
    const item = recentRequests[i]
    if (errorsOnly && item.status < 500) continue
    if (slowOnly && item.durationMs <= 500) continue
    if (search) {
      const hay = `${item.requestId} ${item.userId || ''} ${item.userName || ''} ${item.method} ${item.route} ${item.path}`.toLowerCase()
      if (!hay.includes(search)) continue
    }
    out.push(item)
  }
  return out
}

export function getEndpointMetricsSummary() {
  const rows = []
  for (const [endpoint, entry] of endpointStats.entries()) {
    const sorted = [...entry.samples].sort((a, b) => a - b)
    rows.push({
      endpoint,
      count: entry.count,
      errors: entry.errors,
      p50Ms: computePercentile(sorted, 50),
      p95Ms: computePercentile(sorted, 95),
      maxMs: sorted.length ? Math.round(sorted[sorted.length - 1]) : 0,
      avgDbQueries: entry.count ? Number((entry.totalDbQueries / entry.count).toFixed(1)) : 0,
    })
  }
  rows.sort((a, b) => b.p95Ms - a.p95Ms)
  return rows
}

export function getObservabilitySummary() {
  const endpoints = getEndpointMetricsSummary()
  const allP95s = endpoints.map((ep) => ep.p95Ms)
  const sortedOverall = [...overallSamples].sort((a, b) => a - b)

  return {
    totalRequests: totalRequestsCount,
    totalErrors: totalErrorsCount,
    errorRate: totalRequestsCount ? Number(((totalErrorsCount / totalRequestsCount) * 100).toFixed(2)) : 0,
    overallP95Ms: computePercentile(sortedOverall, 95),
    maxEndpointP95Ms: allP95s.length ? Math.max(...allP95s) : 0,
    avgDbQueries: totalRequestsCount ? Number((totalDbQueriesCount / totalRequestsCount).toFixed(1)) : 0,
    endpointCount: endpoints.length,
    endpoints,
  }
}

export function resetEndpointMetrics() {
  endpointStats.clear()
  recentRequests.length = 0
  overallSamples.length = 0
  overallCursor = 0
  totalRequestsCount = 0
  totalErrorsCount = 0
  totalDbQueriesCount = 0
  traceSeq = 0
}
