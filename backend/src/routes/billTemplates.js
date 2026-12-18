import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { setCached, clearMemoryCachePrefix, withTimeout } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

let ensureTablePromise

function sanitizeHtmlTemplate(rawHtml) {
  let html = String(rawHtml || '').trim()
  if (!html) return ''

  html = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, '')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, '')
    .replace(/<(iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')

  return html.trim()
}

function parseTemplateId(rawId) {
  const parsed = Number.parseInt(rawId, 10)
  return Number.isInteger(parsed) && parsed > 0 && String(parsed) === String(rawId).trim() ? parsed : null
}

async function ensureBillTemplatesTable() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bill_templates') AS tpl_tbl,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bill_template_memory') AS mem_tbl,
      (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('idx_bill_templates_user_created', 'idx_bill_templates_user_default')) AS tpl_idxs
  `).catch(() => ({ rows: [] }))

  const meta = checkRes.rows[0] || {}
  if (Number(meta.tpl_tbl) === 1 && Number(meta.mem_tbl) === 0 && Number(meta.tpl_idxs) === 2) {
    return
  }

  await query(`
    DROP TABLE IF EXISTS bill_template_memory;
    CREATE TABLE IF NOT EXISTS bill_templates (
      id          SERIAL PRIMARY KEY,
      user_id     TEXT NOT NULL,
      name        VARCHAR(255) NOT NULL,
      html        TEXT NOT NULL,
      is_default  BOOLEAN DEFAULT false,
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_bill_templates_user_created ON bill_templates (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bill_templates_user_default ON bill_templates (user_id) WHERE is_default = true;
  `).catch(() => {})
}

router.use(async (_req, _res, next) => {
  try {
    ensureTablePromise ||= ensureBillTemplatesTable().catch((err) => {
      ensureTablePromise = null
      throw err
    })
    await ensureTablePromise
    next()
  } catch (err) {
    next(err)
  }
})

async function clearBillTemplatesCache(userId, itemId = null) {
  clearMemoryCachePrefix(`bill_templates:${userId}:`)
  const keys = [`bill_templates:${userId}:list`, `bill_templates:${userId}:default`]
  if (itemId) {
    keys.push(`bill_templates:${userId}:item:${itemId}`)
  }
  await withTimeout(redis.del(...keys).catch(() => {}), 200)
}

async function getOrSetSharedTemplateCache(cacheKey, loadFn, { cacheNull = false, bypassCache = false } = {}) {
  if (!bypassCache) {
    const rawCached = await withTimeout(redis.get(cacheKey).catch(() => null), 200)
    if (rawCached !== null && rawCached !== undefined) {
      const parsed = typeof rawCached === 'string'
        ? (() => { try { return JSON.parse(rawCached) } catch { return undefined } })()
        : rawCached
      const hit = cacheNull ? parsed !== undefined : Boolean(parsed)
      if (hit) return parsed
    }
  }

  const value = await loadFn()
  if (value !== null || cacheNull) {
    if (process.env.VERCEL) {
      await withTimeout(setCached(redis, cacheKey, value, 300), 200)
    } else {
      void setCached(redis, cacheKey, value, 300)
    }
  }
  return value
}

/* GET /api/bill-templates */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const payload = await getOrSetSharedTemplateCache(
      `bill_templates:${req.workspaceId}:list`,
      async () => {
        const { rows } = await query(
          `SELECT id, name, is_default, created_at
           FROM bill_templates WHERE user_id = $1 ORDER BY created_at DESC`,
          [req.workspaceId]
        )
        return { data: rows }
      },
      { bypassCache: Boolean(req.query?._t) }
    )
    res.json(payload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/bill-templates/default/active */
router.get('/default/active', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const payload = await getOrSetSharedTemplateCache(
      `bill_templates:${req.workspaceId}:default`,
      async () => {
        const { rows } = await query(
          `SELECT id, name, html, is_default FROM bill_templates WHERE user_id = $1 AND is_default = true LIMIT 1`,
          [req.workspaceId]
        )
        return rows[0] || null
      },
      { cacheNull: true, bypassCache: Boolean(req.query?._t) }
    )
    res.json(payload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/bill-templates/use-platform-default */
router.patch('/use-platform-default', async (req, res) => {
  const userId = req.workspaceId
  try {
    await query(`UPDATE bill_templates SET is_default = false, updated_at = NOW() WHERE user_id = $1 AND is_default = true`, [userId])
    await clearBillTemplatesCache(userId)
    return res.json({ usePlatformDefault: true })
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* GET /api/bill-templates/:id */
router.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const templateId = parseTemplateId(req.params.id)
  if (!templateId) return res.status(400).json({ error: 'Invalid template ID' })

  try {
    const template = await getOrSetSharedTemplateCache(
      `bill_templates:${req.workspaceId}:item:${templateId}`,
      async () => {
        const { rows } = await query(
          `SELECT id, name, html, is_default, created_at FROM bill_templates WHERE id = $1::int AND user_id = $2`,
          [templateId, req.workspaceId]
        )
        return rows[0] || null
      },
      { bypassCache: Boolean(req.query?._t) }
    )
    if (!template) return res.status(404).json({ error: 'Template not found' })
    return res.json(template)
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* POST /api/bill-templates */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, html, is_default } = req.body
  const cleanHtml = sanitizeHtmlTemplate(html)
  if (!name || !cleanHtml) return res.status(400).json({ error: 'name and html are required' })
  const makeDefault = Boolean(is_default)

  try {
    if (makeDefault) {
      await query(
        `UPDATE bill_templates SET is_default = false, updated_at = NOW() WHERE user_id = $1 AND is_default = true`,
        [userId]
      )
    }
    const { rows } = await query(
      `INSERT INTO bill_templates (user_id, name, html, is_default, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       RETURNING id, name, html, is_default, created_at`,
      [userId, name, cleanHtml, makeDefault]
    )
    await clearBillTemplatesCache(userId)
    return res.status(201).json(rows[0])
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/bill-templates/:id/set-default */
router.patch('/:id/set-default', async (req, res) => {
  const userId = req.workspaceId
  const templateId = parseTemplateId(req.params.id)
  if (!templateId) return res.status(400).json({ error: 'Invalid template ID' })

  try {
    const { rows } = await query(
      `WITH unset_others AS (
         UPDATE bill_templates SET is_default = false, updated_at = NOW()
         WHERE user_id = $2 AND id <> $1::int AND is_default = true
       )
       UPDATE bill_templates SET is_default = true, updated_at = NOW()
       WHERE id = $1::int AND user_id = $2
       RETURNING id, name, is_default, created_at`,
      [templateId, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Template not found' })
    await clearBillTemplatesCache(userId, templateId)
    return res.json(rows[0])
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/bill-templates/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  const templateId = parseTemplateId(req.params.id)
  if (!templateId) return res.status(400).json({ error: 'Invalid template ID' })

  try {
    await query(`DELETE FROM bill_templates WHERE id = $1::int AND user_id = $2`, [templateId, userId])
    await clearBillTemplatesCache(userId, templateId)
    res.json({ message: 'Template deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
