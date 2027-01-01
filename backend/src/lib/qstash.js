import { Client, Receiver } from '@upstash/qstash'
import dotenv from 'dotenv'
import { resolveBackendOrigin } from './backendUrl.js'

dotenv.config()

/**
 * Initialize QStash API client and cryptographic signature receiver.
 */
export const qstash = new Client({
  token: process.env.QSTASH_TOKEN || 'dummy-token-for-dev',
  ...(process.env.QSTASH_URL ? { baseUrl: process.env.QSTASH_URL } : {})
})

export const receiver = new Receiver({
  currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY || '',
  nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY || ''
})

/**
 * Express middleware to verify incoming QStash webhook cryptographic signatures.
 */
export async function verifyQStashSignature(req, res, next) {
  const signature = req.headers['upstash-signature']

  if (!signature) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing Upstash-Signature header'
    })
  }

  const currentKey = process.env.QSTASH_CURRENT_SIGNING_KEY
  const nextKey = process.env.QSTASH_NEXT_SIGNING_KEY

  if (!currentKey && !nextKey) {
    console.error('[QSTASH AUTH] Signing keys not configured')
    return res.status(500).json({
      error: 'Configuration Error',
      message: 'QStash signing keys are not configured'
    })
  }

  try {
    const rawBody = req.rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}))

    const isValid = await receiver.verify({
      signature,
      body: rawBody,
    })

    if (!isValid) {
      console.error('[QSTASH AUTH] Signature verification returned false')
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid QStash cryptographic signature'
      })
    }

    req.qstashVerified = true
    next()
  } catch (err) {
    console.error('[QSTASH AUTH] Signature verification threw error:', err.message)
    return res.status(401).json({
      error: 'Unauthorized',
      message: `QStash signature verification failed: ${err.message}`
    })
  }
}

let localStepRunner = null

export function setLocalStepRunner(fn) {
  localStepRunner = fn
}

function resolveTargetUrl(optionsUrl) {
  if (optionsUrl) return optionsUrl
  if (process.env.QSTASH_WEBHOOK_URL) return process.env.QSTASH_WEBHOOK_URL

  const { origin } = resolveBackendOrigin()
  const base = origin || `http://localhost:${process.env.PORT || 5000}`
  return `${base}/api/workflows/qstash-callback`
}

function isLocalEndpoint(url) {
  return url.includes('localhost') ||
    url.includes('127.0.0.1') ||
    url.includes('::1') ||
    url.startsWith('http://localhost')
}

function runLocalStep(payload, delaySeconds) {
  if (!localStepRunner || typeof localStepRunner !== 'function') return

  if (process.env.VERCEL) {
    localStepRunner(payload).catch(e => console.error('[LOCAL STEP RUNNER ERROR]', e.message))
  } else {
    setTimeout(() => {
      localStepRunner(payload).catch(e => console.error('[LOCAL STEP RUNNER ERROR]', e.message))
    }, Math.max(200, delaySeconds * 1000))
  }
}

function resolveOutboxTargetUrl() {
  const { origin } = resolveBackendOrigin()
  if (origin && !isLocalEndpoint(origin)) {
    return `${origin}/api/workflows/outbox-callback`
  }
  const vercelHost = process.env.VERCEL_ENV === 'preview'
    ? (process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL)
    : (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || process.env.VERCEL_BRANCH_URL)
  if (vercelHost) {
    let cleanHost = String(vercelHost).trim().replace(/^https?:\/\//i, '')
    while (cleanHost.endsWith('/')) {
      cleanHost = cleanHost.slice(0, -1)
    }
    if (cleanHost) {
      return `https://${cleanHost}/api/workflows/outbox-callback`
    }
  }
  const base = origin || `http://localhost:${process.env.PORT || 5000}`
  return `${base}/api/workflows/outbox-callback`
}

export async function publishOutboxJob(outboxId, options = {}) {
  const safeOutboxId = Number(outboxId)
  if (!Number.isInteger(safeOutboxId) || safeOutboxId <= 0) {
    return { published: false, reason: 'INVALID_ID' }
  }
  const targetUrl = resolveOutboxTargetUrl()
  if (!process.env.QSTASH_TOKEN) {
    console.warn('[QSTASH OUTBOX] QSTASH_TOKEN missing; running outbox #%d synchronously', safeOutboxId)
    return { published: false, reason: 'MISSING_TOKEN' }
  }
  if (isLocalEndpoint(targetUrl)) {
    console.warn('[QSTASH OUTBOX] Local target (%s); running outbox #%d synchronously', targetUrl, safeOutboxId)
    return { published: false, reason: 'LOCAL_TARGET' }
  }
  const delaySeconds = Math.max(0, Math.ceil(Number(options.delay) || 0))
  try {
    const result = await qstash.publishJSON({
      url: targetUrl,
      body: { outboxId: safeOutboxId },
      ...(delaySeconds > 0 ? { delay: delaySeconds } : {}),
      retries: 3,
      retryDelay: '10000',
      headers: {
        'x-workflow-outbox-id': String(safeOutboxId)
      }
    })
    return { published: true, result }
  } catch (err) {
    console.warn('[QSTASH OUTBOX FALLBACK] Publish failed for outbox #%d: %s', safeOutboxId, err?.message || err)
    return { published: false, reason: 'PUBLISH_FAILED' }
  }
}

export async function publishWorkflowStep(payload, options = {}) {
  const targetUrl = resolveTargetUrl(options.url)
  const delaySeconds = options.delay !== undefined ? options.delay : 1
  const retriesCount = options.retries !== undefined ? options.retries : 3
  const retryDelay = options.retryDelay || '5000'

  // Sanitize user-controlled data before logging
  const safeRunId = Number(payload.runId) || 0
  const safeStep = Number(payload.step) || 0

  if (isLocalEndpoint(targetUrl) || !process.env.QSTASH_TOKEN) {
    console.log('[WORKFLOW RUNNER] Executing local step runner for run #%d step %d in %ds (Local target)...', safeRunId, safeStep, delaySeconds)
    runLocalStep(payload, delaySeconds)
    return { local: true, scheduledLocalFallback: true, reason: 'LOCAL_TARGET' }
  }

  try {
    console.log('[QSTASH] Publishing message for run #%d step %d (delay: %ds, retries: %d)', safeRunId, safeStep, delaySeconds, retriesCount)

    const result = await qstash.publishJSON({
      url: targetUrl,
      body: payload,
      delay: delaySeconds,
      retries: retriesCount,
      retryDelay,
      headers: {
        'x-workflow-run-id': String(safeRunId),
        'x-workflow-step': String(safeStep)
      }
    })

    console.log('[QSTASH] Successfully published step %d for run #%d.', safeStep, safeRunId)
    return result
  } catch (_err) {
    console.warn('[QSTASH LOCAL FALLBACK] Publish failed for run #%d step %d: %s. Advancing via local runner...', safeRunId, safeStep, _err?.message || _err)
    runLocalStep(payload, delaySeconds)
    return {
      local: true,
      scheduledLocalFallback: true,
      reason: 'CLOUD_PUBLISH_FALLBACK'
    }
  }
}
