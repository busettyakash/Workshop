import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import redis from '../lib/redis.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { getCached, setCached, getMemoryCache, setMemoryCache, deleteCachedPattern } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

const clearNotesCache = async (userId) => {
  await deleteCachedPattern(redis, `notes:${userId}:*`).catch(() => {})
}

/* Ensure table exists (cached in memory + Redis to skip information_schema reads on cold starts) */
const ensureTable = async () => {
  const schemaKey = 'notes:schema_ready:v1'
  const cachedReady = getMemoryCache(schemaKey) || await getCached(redis, schemaKey, 150)
  if (cachedReady === '1' || cachedReady === true) {
    setMemoryCache(schemaKey, '1', 3600)
    return
  }

  const checkRes = await query(`
    SELECT COUNT(*) AS cols
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'notes'
      AND column_name IN ('attachment_name', 'attachment_data')
  `).catch(() => ({ rows: [] }))

  if (Number(checkRes.rows[0]?.cols) === 2) {
    setMemoryCache(schemaKey, '1', 3600)
    void setCached(redis, schemaKey, '1', 86400)
    return
  }

  await query(`
    CREATE TABLE IF NOT EXISTS notes (
      id               SERIAL PRIMARY KEY,
      title            TEXT NOT NULL,
      body             TEXT DEFAULT '',
      attachment_name  TEXT,
      attachment_data  TEXT,
      user_id          TEXT NOT NULL,
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      updated_at       TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS notes_user_id_idx ON notes (user_id);
    ALTER TABLE notes ADD COLUMN IF NOT EXISTS attachment_name TEXT;
    ALTER TABLE notes ADD COLUMN IF NOT EXISTS attachment_data TEXT;
  `).catch(err => console.warn('[Notes Table Init Warning]', err.message))

  setMemoryCache(schemaKey, '1', 3600)
  void setCached(redis, schemaKey, '1', 86400)
}

let ensureTablePromise
router.use((_req, _res, next) => {
  if (!ensureTablePromise) {
    ensureTablePromise = ensureTable().catch((err) => {
      ensureTablePromise = null
      console.warn('[Notes Table Init Warning]', err.message)
    })
  }
  next()
})

/* GET /api/notes */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const { search, summary, _t } = req.query
  const isSummary = summary === '1' || summary === 'true'
  const cacheVariant = isSummary ? 'summary' : 'list'
  const cacheKey = (!search && !_t) ? `notes:${userId}:${cacheVariant}` : null
  const searchPattern = search ? `%${search}%` : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 350)
      if (cached) return res.json(cached)
    }

    if (isSummary) {
      const { rows } = await query(
        `SELECT id, title, LEFT(COALESCE(body, ''), 180) AS body, attachment_name, created_at, updated_at,
                COUNT(*) OVER()::int AS _total
         FROM notes
         WHERE user_id = $1
         ORDER BY updated_at DESC
         LIMIT 3`,
        [userId]
      )
      const total = rows[0]?._total ?? 0
      const cleanRows = rows.map(({ _total, ...rest }) => rest)
      const summaryPayload = { data: cleanRows, total }
      if (cacheKey) void setCached(redis, cacheKey, summaryPayload, 60)
      return res.json(summaryPayload)
    }

    const { rows } = await query(
      `SELECT * FROM notes
       WHERE user_id = $1
         AND ($2::text IS NULL OR title ILIKE $2 OR body ILIKE $2)
       ORDER BY updated_at DESC`,
      [userId, searchPattern]
    )
    const resultPayload = { data: rows, total: rows.length }
    if (cacheKey) void setCached(redis, cacheKey, resultPayload, 60)
    res.json(resultPayload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/notes/:id */
router.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const userId = req.workspaceId
  const cacheKey = `notes:${userId}:item:${req.params.id}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      'SELECT * FROM notes WHERE id = $1 AND user_id = $2',
      [req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Note not found' })
    void setCached(redis, cacheKey, rows[0], 60)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* POST /api/notes */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { title, body = '', attachment_name = null, attachment_data = null } = req.body
  if (!title?.trim()) return res.status(400).json({ error: 'title is required' })
  try {
    const { rows } = await query(
      `INSERT INTO notes (title, body, attachment_name, attachment_data, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW()) RETURNING *`,
      [title.trim(), body, attachment_name, attachment_data, userId]
    )
    await clearNotesCache(userId)
    res.status(201).json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* PUT /api/notes/:id */
router.put('/:id', async (req, res) => {
  const userId = req.workspaceId
  const { title, body = '', attachment_name = null, attachment_data = null } = req.body
  if (!title?.trim()) return res.status(400).json({ error: 'title is required' })
  try {
    const { rows } = await query(
      `UPDATE notes SET title=$1, body=$2, attachment_name=$3, attachment_data=$4, updated_at=NOW()
       WHERE id=$5 AND user_id=$6 RETURNING *`,
      [title.trim(), body, attachment_name, attachment_data, req.params.id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Note not found' })
    await clearNotesCache(userId)
    res.json(rows[0])
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* DELETE /api/notes/:id */
router.delete('/:id', async (req, res) => {
  const userId = req.workspaceId
  try {
    const { rowCount } = await query(
      'DELETE FROM notes WHERE id=$1 AND user_id=$2',
      [req.params.id, userId]
    )
    if (rowCount === 0) return res.status(404).json({ error: 'Note not found' })
    await clearNotesCache(userId)
    res.json({ success: true, message: 'Note deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
