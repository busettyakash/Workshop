import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { sendEmail } from '../lib/smtp.js'
import { syncGmailInbox, gatherWorkshopMetadata, isEmailWorkshopRelated } from '../lib/imap.js'
import redis from '../lib/redis.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { getCached, setCached, deleteCachedPattern, getMemoryCache, setMemoryCache, clearMemoryCachePrefix } from '../lib/fastCache.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

const ensureEmailsIndexes = () =>
  ensureSchemaOnce('emails_idx_v1', async () => {
    await query('CREATE INDEX IF NOT EXISTS idx_emails_user_dir_created ON emails (user_id, direction, created_at DESC)')
  })

router.use((_req, _res, next) => {
  ensureEmailsIndexes().catch((err) => {
    console.warn('[Emails Index Setup Warning]', err.message)
  })
  next()
})

const escapeHtml = (unsafe) => {
  return String(unsafe)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

const clearEmailsCache = async (userId) => {
  clearMemoryCachePrefix(`emails:${userId}:`)
  await deleteCachedPattern(redis, `emails:${userId}:*`).catch(() => {})
}

/* Helper to purge non-Workshop emails from inbox (bounded scan, runs on sync/manual cleanup) */
const cleanupInbox = async (userId) => {
  try {
    const [knownEntities, inboxRes] = await Promise.all([
      // Intentionally aligned with syncGmailInbox ({ includeExistingEmails: false }):
      // cleanup and sync share the exact same acceptance policy so accepted messages are retained
      // and previously emailed non-workshop senders are excluded consistently.
      gatherWorkshopMetadata(userId, undefined, { includeExistingEmails: false }),
      query(
        `SELECT id, LOWER(from_email) as from_email, LOWER(subject) as subject,
                LOWER(COALESCE(body, preview, '')) as body
         FROM emails
         WHERE user_id = $1 AND direction = 'inbox'
         ORDER BY created_at DESC
         LIMIT 200`,
        [userId]
      ),
    ])

    const idsToDelete = inboxRes.rows
      .filter(email => !isEmailWorkshopRelated({
        fromAddress: (email.from_email || '').trim().toLowerCase(),
        subjectClean: (email.subject || '').trim().toLowerCase(),
        bodyClean: (email.body || '').trim().toLowerCase(),
        ...knownEntities,
      }))
      .map(email => email.id)

    if (idsToDelete.length > 0) {
      await query(`DELETE FROM emails WHERE id = ANY($1::int[]) AND user_id = $2`, [idsToDelete, userId])
      await clearEmailsCache(userId)
    }

    return idsToDelete.length
  } catch (err) {
    console.error('[Inbox Cleanup Error]', err.message)
    return 0
  }
}

/* GET /api/emails */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { search, direction = 'inbox', summary, _t } = req.query
  const isSummary = summary === '1' || summary === 'true'
  const cacheVariant = isSummary ? 'summary' : 'list'
  const cacheKey = (!search && !_t) ? `emails:${userId}:${direction}:${cacheVariant}` : null

  const searchPattern = search ? `%${search}%` : null

  try {
    if (cacheKey) {
      const memCached = getMemoryCache(cacheKey)
      if (memCached) return res.json(memCached)
      const cached = await getCached(redis, cacheKey, 350)
      if (cached) {
        setMemoryCache(cacheKey, cached, 60)
        return res.json(cached)
      }
    }

    if (isSummary) {
      const [rowsRes, countRes] = await Promise.all([
        query(
          `SELECT id, from_name, from_email, to_email, subject, preview, is_read, starred, direction, created_at
           FROM emails
           WHERE user_id = $1 AND direction = $2
           ORDER BY created_at DESC
           LIMIT 3`,
          [userId, direction]
        ),
        query(
          `SELECT COUNT(*)::int AS total
           FROM emails
           WHERE user_id = $1 AND direction = $2`,
          [userId, direction]
        ),
      ])
      const data = rowsRes.rows || []
      const total = countRes.rows[0]?.total ?? 0
      const summaryPayload = { data, total }
      if (cacheKey) {
        setMemoryCache(cacheKey, summaryPayload, 120)
        void setCached(redis, cacheKey, summaryPayload, 300)
      }
      return res.json(summaryPayload)
    }

    const { rows } = await query(
      `SELECT * FROM emails
       WHERE user_id = $1 AND direction = $2
         AND ($3::text IS NULL OR from_name ILIKE $3 OR from_email ILIKE $3 OR subject ILIKE $3 OR body ILIKE $3)
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId, direction, searchPattern]
    )
    const resultPayload = { data: rows, total: rows.length }
    if (cacheKey) {
      setMemoryCache(cacheKey, resultPayload, 60)
      void setCached(redis, cacheKey, resultPayload, 120)
    }
    res.json(resultPayload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/emails/cleanup — manually trigger inbox cleanup */
router.post('/cleanup', async (req, res) => {
  const userId = req.workspaceId
  try {
    const cleanedCount = await cleanupInbox(userId)
    res.json({ message: `Cleaned up ${cleanedCount} non-Workshop email(s)`, cleaned: cleanedCount })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/emails/sync — manually trigger IMAP inbox sync */
router.post('/sync', async (req, res) => {
  const userId = req.workspaceId
  const userEmail = (req.user?.email || '').toLowerCase().trim()
  const configuredUser = (process.env.SMTP_USER || '').toLowerCase().trim()

  // Guard against syncing another user's IMAP inbox into this workspace
  if (!configuredUser || userEmail !== configuredUser) {
    return res.json({
      message: 'Inbox up to date',
      synced: 0,
      note: 'External Gmail IMAP sync is only active for the primary account.'
    })
  }

  try {
    const result = await syncGmailInbox(userId, { limit: 50 }).catch(err => ({ synced: 0, error: err.message }))
    if ((result.synced || 0) > 0) {
      await cleanupInbox(userId).catch(() => {})
    }
    await clearEmailsCache(userId).catch(() => {})
    res.json({ message: 'Inbox sync completed', synced: result.synced || 0, error: result.error || null })
  } catch (_err) {
    // Intentionally ignored: fallback response when sync encounters an error
    res.json({ message: 'Inbox sync completed', synced: 0, error: _err?.message || null })
  }
})

/* GET /api/emails/:id */
router.get('/:id', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `emails:${userId}:item:${req.params.id}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      'SELECT * FROM emails WHERE id = $1 AND user_id = $2',
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Email not found' })
    void setCached(redis, cacheKey, rows[0], 60)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/emails — save a sent email */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { from_name, from_email, subject, body = '', preview = '', direction = 'inbox', attachment_name = null, attachment_data = null } = req.body
  if (!from_email?.trim() || !subject?.trim()) {
    return res.status(400).json({ error: 'from_email and subject are required' })
  }
  try {
    const { rows } = await query(
      `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, attachment_name, attachment_data, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW()) RETURNING *`,
      [from_name || from_email, from_email, subject, body, preview || body.slice(0, 120), direction, attachment_name, attachment_data, userId]
    )
    
    await clearEmailsCache(userId)

    // If the recipient is a registered workspace user, save a separate inbox
    // copy under that user's workspace so it appears in their Inbox tab.
    const userEmail = req.user?.email || ''
    if (direction === 'sent' && from_email && userEmail) {
      try {
        const recipientEmail = from_email.toLowerCase().trim()
        const senderEmail = userEmail.toLowerCase().trim()
        let recipientUserId = recipientEmail === senderEmail ? userId : null

        if (!recipientUserId) {
          const recipientRes = await query(
            'SELECT user_id FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
            [recipientEmail]
          )
          recipientUserId = recipientRes.rows[0]?.user_id || null
        }

        if (recipientUserId && recipientUserId !== userId) {
          const senderName = req.user?.shopName || userEmail

          await query(
            `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, attachment_name, attachment_data, user_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, 'inbox', $6, $7, $8, NOW(), NOW())`,
            [senderName, userEmail, subject, body, preview || body.slice(0, 120), attachment_name, attachment_data, recipientUserId]
          )

          await clearEmailsCache(recipientUserId)
        }
      } catch (dupErr) {
        console.error('[Recipient Inbox Record Error]', dupErr.message)
      }
    }

    // Actually deliver the email using SMTP if it is outgoing
    if (direction === 'sent') {
      try {
        const mailOptions = {
          to: from_email.trim(),
          subject: subject.trim(),
          html: escapeHtml(body).replace(/\n/g, '<br/>')
        }
        
        // Add attachment if present
        if (attachment_name && attachment_data) {
          const base64Content = attachment_data.split(';base64,').pop()
          mailOptions.attachments = [{
            filename: attachment_name,
            content: base64Content,
            encoding: 'base64'
          }]
        }

        await sendEmail(mailOptions)
      } catch (smtpErr) {
        console.error('[SMTP Send Failure]', smtpErr.message)
        // We still return 201 because the database record succeeded
      }
    }

    res.status(201).json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

const EMAIL_FLAG_SQL = {
  read: 'UPDATE emails SET is_read=true, updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *',
  star: 'UPDATE emails SET starred = NOT starred, updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *',
}

async function applyEmailFlag(id, userId, mode) {
  const { rows } = await query(EMAIL_FLAG_SQL[mode], [id, userId])
  if (!rows.length) return null
  await clearEmailsCache(userId)
  return rows[0]
}

/* PATCH /api/emails/:id/read */
router.patch('/:id/read', async (req, res) => {
  try {
    const updated = await applyEmailFlag(req.params.id, req.workspaceId, 'read')
    if (!updated) return res.status(404).json({ error: 'Email not found' })
    return res.json(updated)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/emails/:id/star */
router.patch('/:id/star', async (req, res) => {
  try {
    const updated = await applyEmailFlag(req.params.id, req.workspaceId, 'star')
    if (!updated) return res.status(404).json({ error: 'Email not found' })
    return res.json(updated)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/emails/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rowCount } = await query(
      'DELETE FROM emails WHERE id=$1 AND user_id=$2',
      [req.params.id, userId]
    )
    if (rowCount === 0) return res.status(404).json({ error: 'Email not found' })
    await clearEmailsCache(userId)
    res.json({ success: true, message: 'Email deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
