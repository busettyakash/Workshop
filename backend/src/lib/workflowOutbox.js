import pool, { query, isConnectionError } from './db.js'
import { publishOutboxJob } from './qstash.js'

let outboxExecutor = null
let workerTimer = null

export function setOutboxExecutor(fn) {
  outboxExecutor = fn
}

export async function linkOutboxRunId(outboxId, runId) {
  if (!outboxId || !runId) return
  await query(
    `UPDATE workflow_outbox
     SET run_id = $2, updated_at = NOW()
     WHERE id = $1 AND (run_id IS NULL OR run_id = $2)`,
    [outboxId, runId]
  ).catch(() => {})
}

async function markJobCompleted(jobId, runId) {
  await query(
    `UPDATE workflow_outbox
     SET status = 'completed',
         run_id = COALESCE($2, run_id),
         completed_at = NOW(),
         locked_at = NULL,
         last_error = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [jobId, runId || null]
  )
}

async function markJobFailedOrRetry(job, errMsg) {
  const attempts = Number(job.attempts || 0) + 1
  const maxAttempts = Number(job.max_attempts || 5)
  if (attempts >= maxAttempts) {
    await query(
      `UPDATE workflow_outbox
       SET status = 'failed',
           attempts = $2,
           last_error = $3,
           locked_at = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [job.id, attempts, errMsg]
    )
    return { retried: false, delaySeconds: 0 }
  }

  const delayMs = Math.min(300000, 15000 * Math.pow(2, Math.max(0, attempts - 1)))
  const nextAttemptAt = new Date(Date.now() + delayMs)
  await query(
    `UPDATE workflow_outbox
     SET status = 'pending',
         attempts = $2,
         last_error = $3,
         next_attempt_at = $4,
         locked_at = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [job.id, attempts, errMsg, nextAttemptAt]
  )
  return { retried: true, delaySeconds: Math.ceil(delayMs / 1000) }
}

async function claimOutboxJobById(jobId) {
  const client = await pool.connect()
  let hasError = false
  try {
    await client.query('BEGIN')
    // Establish worker authority explicitly; pooled sessions may retain another tenant context.
    await client.query("SELECT set_config('app.current_user_id', '', true), set_config('app.bypass_rls', 'on', true)")
    const { rows } = await client.query(
      `UPDATE workflow_outbox
       SET status = 'processing',
           locked_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND ((status = 'pending' AND next_attempt_at <= NOW())
           OR (status = 'processing' AND locked_at < NOW() - INTERVAL '90 seconds'))
       RETURNING *`,
      [jobId]
    )
    await client.query('COMMIT')
    return rows[0] || null
  } catch (err) {
    hasError = true
    if (!isConnectionError(err)) {
      await client.query('ROLLBACK').catch(() => {})
    }
    throw err
  } finally {
    client.release(hasError)
  }
}

async function claimOutboxBatch(limit = 5) {
  const client = await pool.connect()
  let hasError = false
  try {
    await client.query('BEGIN')
    // Establish worker authority explicitly; pooled sessions may retain another context.
    await client.query("SELECT set_config('app.current_user_id', '', true), set_config('app.bypass_rls', 'on', true)")
    const selectRes = await client.query(
      `SELECT id
       FROM workflow_outbox
       WHERE (status = 'pending' AND next_attempt_at <= NOW())
          OR (status = 'processing' AND locked_at < NOW() - INTERVAL '90 seconds')
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit]
    )
    if (selectRes.rows.length === 0) {
      await client.query('COMMIT')
      return []
    }
    const ids = selectRes.rows.map(r => r.id)
    const updateRes = await client.query(
      `UPDATE workflow_outbox
       SET status = 'processing',
           locked_at = NOW(),
           updated_at = NOW()
       WHERE id = ANY($1::int[])
       RETURNING *`,
      [ids]
    )
    await client.query('COMMIT')
    return updateRes.rows
  } catch (err) {
    hasError = true
    if (!isConnectionError(err)) {
      await client.query('ROLLBACK').catch(() => {})
    }
    throw err
  } finally {
    client.release(hasError)
  }
}

async function getOutboxJobStatusById(jobId) {
  const { rows } = await query(
    `SELECT status FROM workflow_outbox WHERE id = $1 LIMIT 1`,
    [jobId]
  )
  return rows[0]?.status || null
}

export async function processClaimedOutboxJob(job) {
  if (!job || typeof outboxExecutor !== 'function') return null
  try {
    const result = await outboxExecutor(job)
    await markJobCompleted(job.id, result?.runId || job.run_id || null)
    return result
  } catch (err) {
    console.error(`[Workflow Outbox] Job #${job.id} (${job.dedup_key}) failed:`, err.message)
    const retryInfo = await markJobFailedOrRetry(job, err.message || 'Workflow execution error')
    if (retryInfo?.retried && process.env.VERCEL) {
      const pubRes = await publishOutboxJob(job.id, { delay: retryInfo.delaySeconds }).catch(() => ({ published: false }))
      if (!pubRes?.published) {
        return { __outboxRetryPublishFailed: true, delaySeconds: retryInfo.delaySeconds }
      }
    }
    if (retryInfo?.retried === false) {
      return { __outboxTerminalFailure: true }
    }
    return null
  }
}

export async function processPendingOutboxBatch(limit = 5) {
  if (typeof outboxExecutor !== 'function') return 0
  try {
    const jobs = await claimOutboxBatch(limit)
    await jobs.reduce((chain, job) => chain.then(() => processClaimedOutboxJob(job)), Promise.resolve())
    return jobs.length
  } catch (err) {
    console.error('[Workflow Outbox Batch Error]', err.message)
    return 0
  }
}

/**
 * Persist a workflow event into PostgreSQL BEFORE dispatching execution so crashes/restarts never drop it.
 */
export async function claimAndProcessOutboxJobById(jobId) {
  const safeId = Number(jobId)
  if (!Number.isInteger(safeId) || safeId <= 0) return { outcome: 'missing', processed: false }
  const claimed = await claimOutboxJobById(safeId)
  if (!claimed) {
    const status = await getOutboxJobStatusById(safeId)
    if (status === 'processing') {
      return { outcome: 'processing', processed: false }
    }
    if (status === 'completed' || status === 'failed') {
      return { outcome: status, processed: false }
    }
    if (status === 'pending') {
      return { outcome: 'pending', processed: false }
    }
    return { outcome: 'missing', processed: false }
  }
  const result = await processClaimedOutboxJob(claimed)
  if (result?.__outboxRetryPublishFailed) {
    return { outcome: 'retry_publish_failed', processed: false, delaySeconds: result.delaySeconds }
  }
  if (result?.__outboxTerminalFailure) {
    return { outcome: 'failed', processed: false }
  }
  return { outcome: result ? 'completed' : 'retry_scheduled', processed: Boolean(result), result }
}

export async function dispatchDurableWorkflowEvent({
  eventType,
  dedupKey,
  userId,
  quoteId = null,
  payload,
  waitUntilFinished = false,
}) {
  const { rows } = await query(
    `INSERT INTO workflow_outbox (dedup_key, event_type, user_id, quote_id, payload, status, next_attempt_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'pending', NOW(), NOW(), NOW())
     ON CONFLICT (dedup_key) DO UPDATE
     SET payload = CASE
           WHEN workflow_outbox.status = 'failed' THEN EXCLUDED.payload
           ELSE workflow_outbox.payload
         END,
         status = CASE
           WHEN workflow_outbox.status = 'failed' THEN 'pending'
           ELSE workflow_outbox.status
         END,
         attempts = CASE
           WHEN workflow_outbox.status = 'failed' THEN 0
           ELSE workflow_outbox.attempts
         END,
         next_attempt_at = CASE
           WHEN workflow_outbox.status = 'failed' THEN NOW()
           ELSE workflow_outbox.next_attempt_at
         END,
         updated_at = NOW()
     RETURNING *`,
    [dedupKey, eventType, String(userId || 'default-user'), quoteId ? Number(quoteId) : null, JSON.stringify(payload || {})]
  )

  const record = rows[0]
  if (!record || record.status === 'completed') {
    return record
  }

  if (waitUntilFinished) {
    const qstashRes = await publishOutboxJob(record.id)
    if (!qstashRes.published) {
      const claimed = await claimOutboxJobById(record.id)
      if (claimed) {
        await processClaimedOutboxJob(claimed)
      }
    }
  } else {
    setImmediate(async () => {
      try {
        const claimed = await claimOutboxJobById(record.id)
        if (claimed) {
          await processClaimedOutboxJob(claimed)
        }
      } catch (err) {
        console.error('[Workflow Outbox Dispatch Error]', err.message)
      }
    })
  }

  return record
}

export function startWorkflowOutboxWorker({ onTick } = {}) {
  if (workerTimer || process.env.VERCEL || process.env.NODE_ENV === 'test') {
    return
  }

  const runRecoveryPass = async () => {
    await processPendingOutboxBatch(5)
    if (typeof onTick === 'function') {
      await onTick().catch(() => {})
    }
  }

  const initialTimer = setTimeout(() => {
    void runRecoveryPass()
  }, 15000)
  initialTimer.unref()

  workerTimer = setInterval(() => {
    void runRecoveryPass()
  }, 60000)
  workerTimer.unref()
}
