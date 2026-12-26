/**
 * Gmail IMAP Inbox Sync
 * Connects to Gmail via IMAP (port 993/SSL) using the App Password in .env
 * and pulls unseen messages into the `emails` table for the given workspace owner.
 *
 * The same DNS monkeypatch used in smtp.js is applied here so imap.gmail.com
 * resolves correctly even when the local router DNS is broken.
 */
import dns from 'dns'
import { ImapFlow } from 'imapflow'
import { query } from './db.js'

// ── DNS patch (same as smtp.js) ── Only active in development mode to avoid affecting production
if (process.env.NODE_ENV === 'development') {
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- Google public DNS used only in dev to fix local DNS resolution
  try { dns.setServers(['8.8.8.8', '8.8.4.4']) } catch { }
  const _origLookup = dns.lookup
  dns.lookup = function (hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {} }
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return _origLookup(hostname, options, callback)
    }
    dns.resolve4(hostname, (err, addrs) => {
      if (err || !addrs?.length) return _origLookup(hostname, options, callback)
      if (options && options.all) {
        callback(null, addrs.map(a => ({ address: a, family: 4 })))
      } else {
        callback(null, addrs[0], 4)
      }
    })
  }
}
// ─────────────────────────────────────────────────────────────────────────────

export async function gatherWorkshopMetadata(ownerUserId, user, { includeExistingEmails = true } = {}) {
  const workshopEmails = new Set()
  if (user) workshopEmails.add(user.toLowerCase().trim())

  const [peopleRes, quotesRes, billsRes, existingEmailsRes] = await Promise.all([
    query(`SELECT LOWER(email) as email FROM people WHERE user_id = $1 AND email IS NOT NULL AND email != ''`, [ownerUserId]).catch(() => ({ rows: [] })),
    query(`SELECT LOWER(customer_email) as email, quote_number FROM quotes WHERE user_id = $1`, [ownerUserId]).catch(() => ({ rows: [] })),
    query(`SELECT bill_number FROM bills WHERE user_id = $1`, [ownerUserId]).catch(() => ({ rows: [] })),
    includeExistingEmails
      ? query(`SELECT DISTINCT LOWER(from_email) as email FROM emails WHERE user_id = $1`, [ownerUserId]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ])

  peopleRes.rows.forEach(r => workshopEmails.add(r.email.trim()))

  const quoteNumbers = new Set()
  quotesRes.rows.forEach(r => {
    if (r.email) workshopEmails.add(r.email.trim())
    if (r.quote_number) quoteNumbers.add(r.quote_number.toLowerCase().trim())
  })

  const billNumbers = new Set()
  billsRes.rows.forEach(r => {
    if (r.bill_number) billNumbers.add(r.bill_number.toLowerCase().trim())
  })

  existingEmailsRes.rows.forEach(r => {
    if (r.email) workshopEmails.add(r.email.trim())
  })

  return { workshopEmails, quoteNumbers, billNumbers }
}

function matchesReferenceNumber(refSet, subjectClean, bodyClean) {
  for (const ref of refSet) {
    if (ref && (subjectClean.includes(ref) || bodyClean.includes(ref))) return true
  }
  return false
}

const IGNORED_SENDER_DOMAINS = [
  'notifications@github.com',
  'github.com',
  'sonarcloud.io',
  'sonarqube.org',
  'vercel.com',
  'insforge.app'
]

export function isEmailWorkshopRelated({ fromAddress, subjectClean, bodyClean, workshopEmails, quoteNumbers, billNumbers }) {
  // Never import automated bots / developer services
  for (const domain of IGNORED_SENDER_DOMAINS) {
    if (fromAddress.includes(domain)) return false
  }

  // Never import verification / auth emails into workshop inbox
  // Reject "OTP", "OTP123456", and "OTP_123456" while avoiding false matches like "Hotpoint".
  if (subjectClean.includes('verification code') || /(?:^|[^a-z])otp(?:[_\s-]?\d+)?(?=$|[^a-z])/i.test(subjectClean)) {
    return false
  }

  if (workshopEmails.has(fromAddress)) return true
  if (matchesReferenceNumber(quoteNumbers, subjectClean, bodyClean)) return true
  if (matchesReferenceNumber(billNumbers, subjectClean, bodyClean)) return true

  return (
    subjectClean.includes('quotation') ||
    subjectClean.includes('quote') ||
    subjectClean.includes('inv-') ||
    subjectClean.includes('qt-')
  )
}

async function saveInboxEmailsBatch(parsedEmails, ownerUserId) {
  if (!parsedEmails.length) return 0

  const candidates = parsedEmails.map(parsed => {
    const fromAddress = (parsed.from?.value?.[0]?.address || '').toLowerCase().trim()
    const subject = parsed.subject || '(No subject)'
    const bodyText = parsed.text || parsed.html || ''
    const fromName = parsed.from?.value?.[0]?.name || fromAddress
    const preview = String(bodyText).slice(0, 150)
    const dateIso = (parsed.date || new Date()).toISOString()
    return { fromName, fromAddress, subject, bodyText, preview, dateIso }
  })

  const uniqueFroms = [...new Set(candidates.map(c => c.fromAddress))]
  const uniqueSubjects = [...new Set(candidates.map(c => c.subject))]
  const existingRes = await query(
    `SELECT from_email, subject, created_at
     FROM emails
     WHERE user_id = $1
       AND direction = 'inbox'
       AND from_email = ANY($2::text[])
       AND subject = ANY($3::text[])`,
    [ownerUserId, uniqueFroms, uniqueSubjects]
  ).catch(() => ({ rows: [] }))

  const existingRows = existingRes.rows || []
  const toInsert = candidates.filter(c => {
    const cTime = new Date(c.dateIso).getTime()
    return !existingRows.some(e =>
      e.from_email === c.fromAddress
      && e.subject === c.subject
      && Math.abs(new Date(e.created_at).getTime() - cTime) < 300000
    )
  })

  if (!toInsert.length) return 0

  await query(
    `INSERT INTO emails
       (from_name, from_email, subject, body, preview, direction, is_read, user_id, created_at, updated_at)
     SELECT
       UNNEST($1::text[]),
       UNNEST($2::text[]),
       UNNEST($3::text[]),
       UNNEST($4::text[]),
       UNNEST($5::text[]),
       'inbox',
       false,
       $6,
       UNNEST($7::timestamptz[]),
       NOW()`,
    [
      toInsert.map(e => e.fromName),
      toInsert.map(e => e.fromAddress),
      toInsert.map(e => e.subject),
      toInsert.map(e => e.bodyText),
      toInsert.map(e => e.preview),
      ownerUserId,
      toInsert.map(e => e.dateIso)
    ]
  )

  return toInsert.length
}

/**
 * Fetch unseen emails from Gmail IMAP and insert them into the emails table.
 * @param {string} ownerUserId  - The workspace owner's user_id (for the user_id column)
 * @param {object} opts         - Optional overrides { limit }
 */
export async function syncGmailInbox(ownerUserId, opts = {}) {
  const user = process.env.SMTP_USER
  const pass = process.env.SMTP_PASS
  const host = process.env.IMAP_HOST || 'imap.gmail.com'
  const port = Number.parseInt(process.env.IMAP_PORT) || 993

  if (!user || !pass) {
    console.warn('[IMAP] SMTP_USER / SMTP_PASS not set — skipping sync')
    return { synced: 0, error: 'Missing credentials' }
  }

  // ── Multi-tenant safety check ──
  // The server-level IMAP credentials belong to the primary account (process.env.SMTP_USER).
  // NEVER sync IMAP emails into a workspace that doesn't belong to this user.
  const profileRes = await query(
    'SELECT email FROM shop_profiles WHERE user_id::text = $1 OR LOWER(email) = LOWER($1) LIMIT 1',
    [ownerUserId]
  ).catch(() => ({ rows: [] }))

  const ownerEmail = profileRes.rows[0]?.email?.toLowerCase().trim()
  const configuredUser = user.toLowerCase().trim()

  if (!ownerEmail || ownerEmail !== configuredUser) {
    console.log('[IMAP] Skipping sync: workspace account does not match configured IMAP account')
    return { synced: 0, message: 'IMAP sync is only available for the configured account' }
  }

  const client = new ImapFlow({
    host,
    port,
    secure: true,          // port 993 is always SSL
    auth: { user, pass },
    logger: false,         // suppress verbose logs in production
    tls: { rejectUnauthorized: true },
  })

  let synced = 0
  try {
    // Keep sync and cleanup on the exact same metadata policy so cleanup never deletes accepted emails
    const meta = await gatherWorkshopMetadata(ownerUserId, user, { includeExistingEmails: false })

    await client.connect()
    const lock = await client.getMailboxLock('INBOX')

    try {
      const limit = opts.limit || 50
      const status = await client.status('INBOX', { messages: true })
      const total = status.messages || 0
      const startSeq = Math.max(1, total - limit + 1)

      const { simpleParser } = await import('mailparser')
      const relatedEmails = []
      for await (const msg of client.fetch(`${startSeq}:*`, {
        envelope: true,
        source: true,
        flags: true,
      })) {
        try {
          const parsed = await simpleParser(msg.source)
          const fromAddress = (parsed.from?.value?.[0]?.address || '').toLowerCase().trim()
          const subjectClean = (parsed.subject || '(No subject)').toLowerCase().trim()
          const bodyClean = String(parsed.text || parsed.html || '').toLowerCase()

          if (!isEmailWorkshopRelated({ fromAddress, subjectClean, bodyClean, ...meta })) {
            continue
          }

          relatedEmails.push(parsed)
        } catch (msgErr) {
          console.error('[IMAP] Error parsing message:', msgErr.message)
        }
      }
      synced = await saveInboxEmailsBatch(relatedEmails, ownerUserId)
    } finally {
      lock.release()
    }

    await client.logout()
  } catch (err) {
    console.error('[IMAP] Sync error:', err.message)
    return { synced, error: err.message }
  }

  console.log('[IMAP] Synced %d new Workshop emails', synced)
  return { synced }
}
