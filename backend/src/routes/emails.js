import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { sendEmail } from '../lib/smtp.js'
import { syncGmailInbox } from '../lib/imap.js'
import redis from '../lib/redis.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { getCached, setCached, deleteCachedPattern } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

const escapeHtml = (unsafe) => {
  return String(unsafe)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

const clearEmailsCache = async (userId) => {
  await deleteCachedPattern(redis, `emails:${userId}:*`).catch(() => {})
}

/* Ensure table exists */
const ensureTable = async () => {
  const checkRes = await query(`
    SELECT COUNT(*) AS cols
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'emails'
      AND column_name IN ('attachment_name', 'attachment_data', 'to_email')
  `).catch(() => ({ rows: [] }))

  if (Number(checkRes.rows[0]?.cols) === 3) {
    return
  }

  await query(`
    CREATE TABLE IF NOT EXISTS emails (
      id               SERIAL PRIMARY KEY,
      from_name        TEXT NOT NULL,
      from_email       TEXT NOT NULL,
      subject          TEXT NOT NULL,
      body             TEXT DEFAULT '',
      preview          TEXT DEFAULT '',
      is_read          BOOLEAN DEFAULT false,
      starred          BOOLEAN DEFAULT false,
      direction        TEXT DEFAULT 'inbox',
      attachment_name  TEXT,
      attachment_data  TEXT,
      to_email         TEXT,
      user_id          TEXT NOT NULL,
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      updated_at       TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE emails ADD COLUMN IF NOT EXISTS attachment_name TEXT;
    ALTER TABLE emails ADD COLUMN IF NOT EXISTS attachment_data TEXT;
    ALTER TABLE emails ADD COLUMN IF NOT EXISTS to_email TEXT;
    CREATE INDEX IF NOT EXISTS emails_user_id_idx ON emails (user_id);
    CREATE INDEX IF NOT EXISTS idx_emails_user_dir_created ON emails (user_id, direction, created_at DESC);
  `).catch(err => console.warn('[Emails Table Init Warning]', err.message))
}

let ensureTablePromise
router.use((_req, _res, next) => {
  if (!ensureTablePromise) {
    ensureTablePromise = ensureTable().catch((err) => {
      ensureTablePromise = null
      console.warn('[Emails Table Init Warning]', err.message)
    })
  }
  next()
})

const lastCleanupPerUser = new Map()

async function fetchWorkshopKnownEntities(userId) {
  const workshopEmails = new Set()
  const quoteNumbers = new Set()
  const billNumbers = new Set()

  const peopleRes = await query(`SELECT LOWER(email) as email FROM people WHERE user_id = $1 AND email IS NOT NULL AND email != ''`, [userId]).catch(() => ({ rows: [] }))
  peopleRes.rows.forEach(r => workshopEmails.add(r.email.trim()))

  const quotesRes = await query(`SELECT LOWER(customer_email) as email, quote_number FROM quotes WHERE user_id = $1`, [userId]).catch(() => ({ rows: [] }))
  quotesRes.rows.forEach(r => {
    if (r.email) workshopEmails.add(r.email.trim())
    if (r.quote_number) quoteNumbers.add(r.quote_number.toLowerCase().trim())
  })

  const billsRes = await query(`SELECT bill_number FROM bills WHERE user_id = $1`, [userId]).catch(() => ({ rows: [] }))
  billsRes.rows.forEach(r => {
    if (r.bill_number) billNumbers.add(r.bill_number.toLowerCase().trim())
  })

  return { workshopEmails, quoteNumbers, billNumbers }
}

const IGNORED_SENDER_DOMAINS = [
  'notifications@github.com',
  'github.com',
  'sonarcloud.io',
  'sonarqube.org',
  'vercel.com',
  'insforge.app'
]

function isEmailWorkshopRelated(email, { workshopEmails, quoteNumbers, billNumbers }) {
  const fromAddr = (email.from_email || '').trim().toLowerCase()
  const subj = (email.subject || '').trim().toLowerCase()
  const body = (email.body || '').trim().toLowerCase()

  for (const domain of IGNORED_SENDER_DOMAINS) {
    if (fromAddr.includes(domain)) return false
  }

  if (subj.includes('verification code') || subj.includes('otp')) {
    return false
  }

  if (workshopEmails.has(fromAddr)) return true

  for (const qNum of quoteNumbers) {
    if (qNum && (subj.includes(qNum) || body.includes(qNum))) return true
  }

  for (const bNum of billNumbers) {
    if (bNum && (subj.includes(bNum) || body.includes(bNum))) return true
  }

  const isWorkshopSubject = subj.includes('quotation') ||
                           subj.includes('quote') ||
                           subj.includes('inv-') ||
                           subj.includes('qt-')

  return isWorkshopSubject
}

/* Helper to purge non-Workshop emails from inbox */
const cleanupInbox = async (userId) => {
  try {
    const knownEntities = await fetchWorkshopKnownEntities(userId)
    const inboxRes = await query(`SELECT id, LOWER(from_email) as from_email, LOWER(subject) as subject, LOWER(body) as body FROM emails WHERE user_id = $1 AND direction = 'inbox'`, [userId])

    const idsToDelete = inboxRes.rows
      .filter(email => !isEmailWorkshopRelated(email, knownEntities))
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

  // Perform inbox cleanup in background without blocking response (throttled to once every 5m)
  if (direction === 'inbox') {
    const now = Date.now()
    const last = lastCleanupPerUser.get(userId) || 0
    if (now - last > 5 * 60 * 1000) {
      lastCleanupPerUser.set(userId, now)
      cleanupInbox(userId).catch(() => {})
    }
  }

  const searchPattern = search ? `%${search}%` : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 350)
      if (cached) return res.json(cached)
    }

    if (isSummary) {
      const { rows } = await query(
        `SELECT id, from_name, from_email, to_email, subject, preview, is_read, starred, direction, created_at,
                COUNT(*) OVER()::int AS _total
         FROM emails
         WHERE user_id = $1 AND direction = $2
         ORDER BY created_at DESC
         LIMIT 3`,
        [userId, direction]
      )
      const total = rows[0]?._total ?? 0
      const cleanRows = rows.map(({ _total, ...rest }) => rest)
      const summaryPayload = { data: cleanRows, total }
      if (cacheKey) void setCached(redis, cacheKey, summaryPayload, 30)
      return res.json(summaryPayload)
    }

    const { rows } = await query(
      `SELECT * FROM emails
       WHERE user_id = $1 AND direction = $2
         AND ($3::text IS NULL OR from_name ILIKE $3 OR from_email ILIKE $3 OR subject ILIKE $3 OR body ILIKE $3)
       ORDER BY created_at DESC`,
      [userId, direction, searchPattern]
    )
    const resultPayload = { data: rows, total: rows.length }
    if (cacheKey) void setCached(redis, cacheKey, resultPayload, 30)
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

/* PATCH /api/emails/:id/read */
router.patch('/:id/read', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query(
      'UPDATE emails SET is_read=true, updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *',
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Email not found' })
    await clearEmailsCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/emails/:id/star */
router.patch('/:id/star', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rows } = await query(
      'UPDATE emails SET starred = NOT starred, updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *',
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Email not found' })
    await clearEmailsCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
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
