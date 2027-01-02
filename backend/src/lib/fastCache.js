const memoryCache = new Map()
// Track exact Redis keys written by this process so invalidation uses targeted DEL
// alongside bounded SCAN. Capped to prevent unbounded memory growth.
const MAX_TRACKED_REDIS_KEYS = 2000
const knownRedisKeys = new Set()

const trackRedisKey = (key) => {
  if (!key) return
  if (knownRedisKeys.has(key)) {
    knownRedisKeys.delete(key)
  } else if (knownRedisKeys.size >= MAX_TRACKED_REDIS_KEYS) {
    const oldest = knownRedisKeys.values().next().value
    if (oldest !== undefined) knownRedisKeys.delete(oldest)
  }
  knownRedisKeys.add(key)
}

const isRedisDisabled = () =>
  process.env.DISABLE_REDIS === 'true' &&
  !process.env.VERCEL &&
  process.env.NODE_ENV !== 'production'

const now = () => Date.now()

export function getMemoryCache(key) {
  const entry = memoryCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= now()) {
    memoryCache.delete(key)
    return null
  }
  return entry.value
}

export function setMemoryCache(key, value, ttlSeconds = 300) {
  memoryCache.set(key, {
    // Always store the parsed object — avoid double JSON.parse on every hit
    value: typeof value === 'string' ? (() => { try { return JSON.parse(value) } catch { return value } })() : value,
    expiresAt: now() + ttlSeconds * 1000,
  })
}

export function deleteMemoryCache(key) {
  memoryCache.delete(key)
}

export async function withTimeout(promise, timeoutMs = 250) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function getCached(redis, key, timeoutMs = 400) {
  // 1. Memory cache — short-term burst deduplication (up to 60s)
  const memoryValue = getMemoryCache(key)
  if (memoryValue !== null) return memoryValue
  if (isRedisDisabled() || !redis) return null

  // 2. Redis cache — distributed across all containers/instances
  const effectiveTimeout = Math.max(Number(timeoutMs) || 350, 200)
  const redisValue = await withTimeout(redis.get(key).catch(() => null), effectiveTimeout)
  if (redisValue !== null && redisValue !== undefined) {
    trackRedisKey(key)
    // Parse JSON if string, store in memory with a short TTL (3s on Vercel serverless to avoid
    // cross-instance stale reads after mutations on another container, 15s on single-process Node)
    const parsed = typeof redisValue === 'string'
      ? (() => { try { return JSON.parse(redisValue) } catch { return redisValue } })()
      : redisValue
    setMemoryCache(key, parsed, process.env.VERCEL ? 3 : 15)
    return parsed
  }

  return null
}

export async function setCached(redis, key, value, ttlSeconds = 300) {
  // Keep warm hits in local RAM briefly (3s on Vercel multi-container, full TTL on single-process Node)
  const memTtl = process.env.VERCEL ? Math.min(ttlSeconds, 3) : ttlSeconds
  setMemoryCache(key, value, memTtl)
  if (isRedisDisabled() || !redis) return
  trackRedisKey(key)
  // Store JSON string in Redis
  const str = typeof value === 'string' ? value : JSON.stringify(value)
  await redis.set(key, str, { ex: ttlSeconds }).catch(() => { })
}

export async function deleteCached(redis, key) {
  deleteMemoryCache(key)
  if (typeof key === 'string' && key.startsWith('local:')) {
    deleteMemoryCache(key.slice(6))
  }
  if (isRedisDisabled() || !redis) return null
  trackRedisKey(key)
  try {
    const res = await redis.del(key)
    knownRedisKeys.delete(key)
    if (typeof key === 'string' && key.startsWith('local:')) {
      knownRedisKeys.delete(key.slice(6))
    }
    return res
  } catch {
    // Keep key tracked so a later invalidation can retry
    return null
  }
}

export function clearMemoryCachePrefix(prefix) {
  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) {
      memoryCache.delete(k)
    }
  }
}

const pendingScanCursors = new Map()

export async function deleteCachedPattern(redis, pattern) {
  const prefix = pattern ? pattern.split('*')[0] : ''
  const unprefixed = prefix.startsWith('local:') ? prefix.slice(6) : prefix
  clearMemoryCachePrefix(prefix)
  if (unprefixed !== prefix) {
    clearMemoryCachePrefix(unprefixed)
  }

  if (isRedisDisabled() || !redis) return

  const keySet = new Set()
  for (const k of knownRedisKeys) {
    if (k.startsWith(prefix) || (unprefixed && k.startsWith(unprefixed))) {
      keySet.add(k)
    }
  }

  // Always discover untracked Redis keys (e.g. written by other instances or evicted from local tracking).
  // Preserve any unfinished nonzero cursor so subsequent calls resume instead of restarting at 0.
  try {
    let cursor = pendingScanCursors.get(pattern) || 0
    let iterations = 0
    const scanDeadline = now() + 800
    do {
      const res = await withTimeout(redis.scan(cursor, { match: pattern, count: 100 }), 400)
      if (!res || !Array.isArray(res) || res.length < 2) break
      cursor = Number(res[0]) || 0
      const found = Array.isArray(res[1]) ? res[1] : []
      for (const k of found) keySet.add(k)
      iterations += 1
    } while (cursor !== 0 && iterations < 100 && now() < scanDeadline)

    if (cursor !== 0) {
      pendingScanCursors.set(pattern, cursor)
    } else {
      pendingScanCursors.delete(pattern)
    }
  } catch {
    // Ignore scan failures; proceed with locally tracked keys
  }

  const keysToDelete = [...keySet]
  if (keysToDelete.length === 0) return

  try {
    const chunkSize = 50
    const delTasks = []
    for (let i = 0; i < keysToDelete.length; i += chunkSize) {
      const chunk = keysToDelete.slice(i, i + chunkSize)
      delTasks.push(
        redis.del(...chunk).then(() => {
          for (const k of chunk) {
            knownRedisKeys.delete(k)
            deleteMemoryCache(k)
            if (typeof k === 'string' && k.startsWith('local:')) {
              knownRedisKeys.delete(k.slice(6))
              deleteMemoryCache(k.slice(6))
            }
          }
        }).catch(() => {
          // Retain keys in knownRedisKeys on failure so a later invalidation retries
        }),
      )
    }
    await withTimeout(Promise.all(delTasks), 300)
  } catch (_err) {
    // Intentionally ignored: cache invalidation failure should not disrupt the request flow
  }
}

/**
 * Flush async cache invalidation tasks: fire-and-forget on single-process Node,
 * or bounded-await on serverless (Vercel) so mutations don't stall responses.
 */
export async function flushCacheTasks(tasks, timeoutMs = 250) {
  const flushPromise = Promise.all(tasks).catch(() => {})
  if (process.env.VERCEL) {
    await withTimeout(flushPromise, timeoutMs)
  }
}
