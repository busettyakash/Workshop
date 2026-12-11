import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCachedPattern } from '../lib/fastCache.js'

async function clearBillTemplatesCache(userId) {
  await deleteCachedPattern(redis, `bill_templates:${userId}:*`).catch(() => {})
}

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

/* Ensure bill_templates table */
const ensureTable = async () => {
  const checkRes = await query(`
    SELECT COUNT(*) AS tbl
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'bill_templates'
  `).catch(() => ({ rows: [] }))

  if (Number(checkRes.rows[0]?.tbl) === 1) {
    return
  }

  await query(`
    CREATE TABLE IF NOT EXISTS bill_templates (
      id          SERIAL PRIMARY KEY,
      user_id     TEXT NOT NULL,
      name        VARCHAR(255) NOT NULL,
      html        TEXT NOT NULL,
      is_default  BOOLEAN DEFAULT false,
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `).catch(() => {})
}

let ensureTablePromise
router.use(async (_req, _res, next) => {
  try {
    ensureTablePromise ||= ensureTable().catch((err) => {
      ensureTablePromise = null
      throw err
    })
    await ensureTablePromise
    next()
  } catch (err) {
    next(err)
  }
})

/* GET /api/bill-templates */
router.get('/', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `bill_templates:${userId}:list`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      `SELECT id, name, is_default, created_at FROM bill_templates WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    )
    const payload = { data: rows }
    void setCached(redis, cacheKey, payload, 300)
    res.json(payload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/bill-templates/default/active */
router.get('/default/active', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `bill_templates:${userId}:default`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached !== null) return res.json(cached)

    const { rows } = await query(
      `SELECT * FROM bill_templates WHERE user_id = $1 AND is_default = true LIMIT 1`,
      [userId]
    )
    const payload = rows[0] || null
    void setCached(redis, cacheKey, payload, 300)
    res.json(payload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/bill-templates/:id */
router.get('/:id', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `bill_templates:${userId}:item:${req.params.id}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      `SELECT * FROM bill_templates WHERE id = $1 AND user_id = $2`,
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Template not found' })
    void setCached(redis, cacheKey, rows[0], 300)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/bill-templates */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, html, is_default } = req.body
  if (!name || !html) return res.status(400).json({ error: 'name and html are required' })

  try {
    // If setting as default, unset others
    if (is_default) {
      await query(`UPDATE bill_templates SET is_default = false WHERE user_id = $1`, [userId])
    }
    const { rows } = await query(
      `INSERT INTO bill_templates (user_id, name, html, is_default, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW()) RETURNING *`,
      [userId, name, html, is_default || false]
    )
    await clearBillTemplatesCache(userId)
    res.status(201).json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PATCH /api/bill-templates/:id/set-default */
router.patch('/:id/set-default', async (req, res) => {
  const userId = req.workspaceId
  try {
    await query(`UPDATE bill_templates SET is_default = false WHERE user_id = $1`, [userId])
    const { rows } = await query(
      `UPDATE bill_templates SET is_default = true, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Template not found' })
    await clearBillTemplatesCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/bill-templates/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    await query(`DELETE FROM bill_templates WHERE id = $1 AND user_id = $2`, [req.params.id, userId])
    await clearBillTemplatesCache(userId)
    res.json({ message: 'Template deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
