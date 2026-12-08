import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth, requireOwnerOrAdmin } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, deleteCached } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

let ensureUomsTablePromise

async function ensureUomsTable() {
  if (!ensureUomsTablePromise) {
    ensureUomsTablePromise = (async () => {
      const checkRes = await query(`
        SELECT COUNT(*) AS tbl
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'uoms'
      `).catch(() => ({ rows: [] }))

      if (Number(checkRes.rows[0]?.tbl) === 1) {
        return
      }

      await query(`
        CREATE TABLE IF NOT EXISTS uoms (
          id SERIAL PRIMARY KEY,
          user_id TEXT,
          code VARCHAR(50) NOT NULL,
          name VARCHAR(100) NOT NULL,
          category VARCHAR(50) DEFAULT 'Count',
          is_bulk BOOLEAN DEFAULT false,
          presets TEXT DEFAULT '1',
          status VARCHAR(20) DEFAULT 'Active',
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `)
    })().catch((err) => {
      ensureUomsTablePromise = null
      throw err
    })
  }

  return ensureUomsTablePromise
}

/* GET /api/uoms - List UOMs created for the workspace */
router.get('/', async (req, res) => {
  const workspaceId = req.workspaceId || req.user?.id
  const cacheKey = `uoms:list:${workspaceId}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    await ensureUomsTable()
    const { rows } = await query(
      'SELECT * FROM uoms WHERE user_id::text = $1 ORDER BY id ASC',
      [String(workspaceId)]
    )
    void setCached(redis, cacheKey, rows, 300)
    res.json(rows)
  } catch (err) {
    console.error('[GET /api/uoms Error]', err)
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/uoms/all - Clear all UOMs */
router.delete('/all', requireOwnerOrAdmin, async (req, res) => {
  const workspaceId = req.workspaceId || req.user?.id
  try {
    await ensureUomsTable()
    await query(
      'DELETE FROM uoms WHERE user_id::text = $1',
      [String(workspaceId)]
    )
    await deleteCached(redis, `uoms:list:${workspaceId}`)
    res.json({ message: 'All UOMs cleared' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/uoms - Create UOM */
router.post('/', requireOwnerOrAdmin, async (req, res) => {
  const userId = req.workspaceId || req.user?.id
  const { code, name, category, is_bulk, presets, status } = req.body
  if (!code || !name) return res.status(400).json({ error: 'code and name are required' })

  try {
    await ensureUomsTable()
    const { rows } = await query(
      `INSERT INTO uoms (user_id, code, name, category, is_bulk, presets, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      [String(userId), code.toLowerCase().trim(), name.trim(), category || 'Count', Boolean(is_bulk), presets || '1', status || 'Active']
    )
    await deleteCached(redis, `uoms:list:${userId}`)
    res.status(201).json(rows[0])
  } catch (err) {
    console.error('[POST /api/uoms Error]', err)
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/uoms/:id - Update UOM */
router.put('/:id', requireOwnerOrAdmin, async (req, res) => {
  const workspaceId = req.workspaceId || req.user?.id
  const { code, name, category, is_bulk, presets, status } = req.body
  try {
    await ensureUomsTable()
    const { rows } = await query(
      `UPDATE uoms
       SET code = $1, name = $2, category = $3, is_bulk = $4, presets = $5, status = $6, updated_at = NOW()
       WHERE id = $7 AND user_id::text = $8
       RETURNING *`,
      [code.toLowerCase().trim(), name.trim(), category, Boolean(is_bulk), presets, status, req.params.id, String(workspaceId)]
    )
    if (!rows.length) return res.status(404).json({ error: 'UOM not found' })
    await deleteCached(redis, `uoms:list:${workspaceId}`)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/uoms/:id - Delete UOM */
router.delete('/:id', requireOwnerOrAdmin, async (req, res) => {
  const workspaceId = req.workspaceId || req.user?.id
  try {
    await ensureUomsTable()
    const { rowCount } = await query(
      'DELETE FROM uoms WHERE id = $1 AND user_id::text = $2',
      [req.params.id, String(workspaceId)]
    )
    if (!rowCount) return res.status(404).json({ error: 'UOM not found' })
    await deleteCached(redis, `uoms:list:${workspaceId}`)
    res.json({ message: 'UOM deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
