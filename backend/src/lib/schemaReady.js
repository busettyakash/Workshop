import redis from './redis.js'
import { withTimeout } from './fastCache.js'

const readyPromises = new Map()

/**
 * Ensures a route's one-time schema check runs at most once across Vercel cold starts
 * by caching readiness in memory and Upstash Redis (24h TTL).
 */
export function ensureSchemaOnce(key, initFn) {
  const existing = readyPromises.get(key)
  if (existing) return existing

  const cacheKey = `schema_ready:v2:${key}`
  const promise = (async () => {
    const cached = await withTimeout(redis.get(cacheKey), 120).catch(() => null)
    if (cached === '1' || cached === 1 || cached === true) {
      return
    }
    await initFn()
    void redis.set(cacheKey, '1', { ex: 86400 }).catch(() => {})
  })().catch((err) => {
    readyPromises.delete(key)
    throw err
  })

  readyPromises.set(key, promise)
  return promise
}
