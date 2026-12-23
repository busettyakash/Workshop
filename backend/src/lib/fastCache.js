const memoryCache = new Map()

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

  // 2. Redis cache — distributed across all containers/instances
  const effectiveTimeout = Math.max(Number(timeoutMs) || 350, 200)
  const redisValue = await withTimeout(redis.get(key).catch(() => null), effectiveTimeout)
  if (redisValue !== null && redisValue !== undefined) {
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
  // Store JSON string in Redis
  const str = typeof value === 'string' ? value : JSON.stringify(value)
  await redis.set(key, str, { ex: ttlSeconds }).catch(() => { })
}

export async function deleteCached(redis, key) {
  deleteMemoryCache(key)
  if (typeof key === 'string' && key.startsWith('local:')) {
    deleteMemoryCache(key.slice(6))
  }
  return await redis.del(key).catch(() => { })
}

export function clearMemoryCachePrefix(prefix) {
  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) {
      memoryCache.delete(k)
    }
  }
}

export async function deleteCachedPattern(redis, pattern) {
  const prefix = pattern ? pattern.split('*')[0] : ''
  clearMemoryCachePrefix(prefix)
  if (prefix.startsWith('local:')) {
    clearMemoryCachePrefix(prefix.slice(6))
  }
  try {
    const keys = await withTimeout(redis.keys(pattern).catch(() => []), 300)
    if (keys && keys.length > 0) {
      for (const k of keys) {
        deleteMemoryCache(k)
        if (typeof k === 'string' && k.startsWith('local:')) {
          deleteMemoryCache(k.slice(6))
        }
      }
      // Delete in batches from Redis to avoid huge single-line limits
      const chunkSize = 50
      const delTasks = []
      for (let i = 0; i < keys.length; i += chunkSize) {
        const chunk = keys.slice(i, i + chunkSize)
        delTasks.push(redis.del(...chunk).catch(() => { }))
      }
      await withTimeout(Promise.all(delTasks), 300)
    }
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
