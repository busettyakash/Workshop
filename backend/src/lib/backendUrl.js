function parseTrustedOrigin(rawUrl, allowHttp = false) {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  try {
    const trimmed = rawUrl.trim()
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const parsed = new URL(withProtocol)
    if (parsed.protocol !== 'https:' && (!allowHttp || parsed.protocol !== 'http:')) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

function getAllowedOrigins(isProd) {
  return new Set(
    [
      process.env.FRONTEND_URL,
      ...(process.env.ALLOWED_ORIGINS || '').split(','),
      process.env.VERCEL_BRANCH_URL,
      process.env.VERCEL_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]
      .map((entry) => parseTrustedOrigin(entry, !isProd))
      .filter(Boolean)
      .map((origin) => origin.toLowerCase())
  )
}

function resolveOriginFromHeaders(req, allowedOrigins, isProd) {
  const rawHeader = req?.headers?.origin || req?.headers?.referer
  if (!rawHeader) return null
  try {
    const parsedHeader = new URL(rawHeader)
    const isAllowedExplicit = allowedOrigins.has(parsedHeader.origin.toLowerCase())
    const isTrustedVercel = parsedHeader.protocol === 'https:' && parsedHeader.hostname.endsWith('.vercel.app')
    if (isAllowedExplicit || isTrustedVercel) {
      return parsedHeader.origin
    }
    const isTrustedLocalDev = !isProd && (parsedHeader.hostname === 'localhost' || parsedHeader.hostname === '127.0.0.1')
    if (isTrustedLocalDev) {
      return `http://localhost:${process.env.PORT || 5000}`
    }
  } catch {
    // Ignore malformed origin/referer headers
  }
  return null
}

/**
 * Safely resolve the trusted backend origin for outbound callback/action links.
 * Prioritizes explicit BACKEND_URL, then trusted request origin on same-origin Vercel/dev,
 * then Vercel deployment environment variables, avoiding unvalidated Host header poisoning.
 */
export function resolveBackendOrigin(req = null) {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)
  const rawBackendUrl = process.env.BACKEND_URL
  if (rawBackendUrl) {
    try {
      const parsedBackend = new URL(rawBackendUrl)
      if (parsedBackend.protocol !== 'https:' && (isProd || parsedBackend.protocol !== 'http:')) {
        return { errorStatus: 500, errorMessage: 'BACKEND_URL must use a valid origin protocol' }
      }
      return { origin: parsedBackend.origin }
    } catch {
      return { errorStatus: 500, errorMessage: 'BACKEND_URL is invalid' }
    }
  }

  const headerOrigin = resolveOriginFromHeaders(req, getAllowedOrigins(isProd), isProd)
  if (headerOrigin) return { origin: headerOrigin }

  const fallbackCandidates = process.env.VERCEL_ENV === 'preview'
    ? [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL, process.env.FRONTEND_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
    : [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.FRONTEND_URL]

  for (const candidate of fallbackCandidates) {
    const resolved = parseTrustedOrigin(candidate, !isProd)
    if (resolved) return { origin: resolved }
  }

  if (!isProd) {
    return { origin: `http://localhost:${process.env.PORT || 5000}` }
  }

  return { errorStatus: 500, errorMessage: 'BACKEND_URL is not configured' }
}
