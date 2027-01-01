import { Router } from 'express'
import { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { requireAuth, requireOwnerOrAdmin } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { setCached, deleteCached, deleteCachedPattern, clearMemoryCachePrefix, withTimeout } from '../lib/fastCache.js'
import { clearProductsCache } from './products.js'
import { clearProductHsnCache } from '../lib/productCache.js'
import { clearBillingCache } from './billing.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

export async function ensureUomsTable() {
  return ensureSchemaOnce('uoms', async () => {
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
  })
}

/* GET /api/uoms - List UOMs created for the workspace */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const workspaceId = req.workspaceId || req.user?.id
  const cacheKey = `uoms:list:${workspaceId}`
  const bypassCache = Boolean(req.query?._t)
  try {
    if (!bypassCache) {
      // Read shared Redis directly (skip per-container RAM cache so newly created UOMs show across serverless lambdas immediately)
      const rawCached = await withTimeout(redis.get(cacheKey).catch(() => null), 200)
      if (rawCached !== null && rawCached !== undefined) {
        const parsed = typeof rawCached === 'string'
          ? (() => { try { return JSON.parse(rawCached) } catch { return null } })()
          : rawCached
        if (Array.isArray(parsed)) return res.json(parsed)
      }
    }

    await ensureUomsTable()
    const { rows } = await query(
      'SELECT * FROM uoms WHERE user_id::text = $1 ORDER BY id ASC',
      [String(workspaceId)]
    )
    if (process.env.VERCEL) {
      await withTimeout(setCached(redis, cacheKey, rows, 300), 200)
    } else {
      void setCached(redis, cacheKey, rows, 300)
    }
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
      [String(userId), code.toLowerCase().trim(), name.trim(), category, Boolean(is_bulk), presets, status]
    )
    await deleteCached(redis, `uoms:list:${userId}`)
    res.status(201).json(rows[0])
  } catch (err) {
    console.error('[POST /api/uoms Error]', err)
    res.status(500).json({ error: err.message })
  }
})

function cascadeDocumentLineItems(rawItems, { updatedProductIds, oldCode, oldName, newCode, newName, isSingleWithOldCode }) {
  let items
  try {
    items = typeof rawItems === 'string' ? JSON.parse(rawItems) : rawItems
  } catch {
    return null
  }
  if (!Array.isArray(items) || items.length === 0) return null

  let changed = false
  const nextItems = items.map((it) => {
    const pid = String(it?.product_id || it?.id || '')
    const uLow = String(it?.unit || '').trim().toLowerCase()
    const uNameLow = String(it?.unit_name || '').trim().toLowerCase()
    const matchesByProduct = pid && updatedProductIds.has(pid)
    const matchesByLegacyUnit = uLow === oldCode && (uNameLow === oldName.toLowerCase() || (isSingleWithOldCode && !uNameLow))
    if (!matchesByProduct && !matchesByLegacyUnit) return it

    changed = true
    const bw = Number.parseFloat(it.package_quantity ?? it.bag_weight ?? 1)
    let nextUnit = newCode
    if (uLow && uLow === oldName?.toLowerCase() && uLow !== oldCode) {
      nextUnit = newName
    }
    const nextSub = bw > 1 ? `${newName} (${bw} ${newCode})` : newCode
    return {
      ...it,
      unit: nextUnit,
      unit_name: newName,
      ...(it.subtext !== undefined ? { subtext: nextSub } : {}),
      ...(it.unitLabel !== undefined ? { unitLabel: nextSub } : {}),
    }
  })

  return changed ? JSON.stringify(nextItems) : null
}

/* PUT /api/uoms/:id - Update UOM and cascade unit/unit_name changes to workspace records */
router.put('/:id', requireOwnerOrAdmin, async (req, res) => {
  const workspaceId = req.workspaceId || req.user?.id
  const { code, name, category, is_bulk, presets, status } = req.body
  if (!code || !name) return res.status(400).json({ error: 'code and name are required' })

  const newCode = String(code).toLowerCase().trim()
  const newName = String(name).trim()

  try {
    await ensureUomsTable()
    const existingRes = await query(
      `SELECT u.id, u.code, u.name,
              (SELECT COUNT(*)::int FROM uoms u2
               WHERE u2.user_id::text = $2 AND LOWER(TRIM(u2.code)) = LOWER(TRIM(u.code))) AS same_code_cnt
       FROM uoms u
       WHERE u.id = $1 AND u.user_id::text = $2
       LIMIT 1`,
      [req.params.id, String(workspaceId)]
    )
    if (!existingRes.rows.length) return res.status(404).json({ error: 'UOM not found' })

    const oldCode = String(existingRes.rows[0].code || '').toLowerCase().trim()
    const oldName = String(existingRes.rows[0].name || '').trim()
    const isSingleWithOldCode = Number(existingRes.rows[0]?.same_code_cnt || 0) <= 1

    const { rows } = await query(
      `UPDATE uoms
       SET code = $1, name = $2, category = $3, is_bulk = $4, presets = $5, status = $6, updated_at = NOW()
       WHERE id = $7 AND user_id::text = $8
       RETURNING *`,
      [newCode, newName, category, Boolean(is_bulk), presets, status, req.params.id, String(workspaceId)]
    )
    if (!rows.length) return res.status(404).json({ error: 'UOM not found' })

    if (oldCode !== newCode || oldName.toLowerCase() !== newName.toLowerCase() || oldName !== newName) {
      const cascadeParams = [newCode, newName, String(workspaceId), oldCode, oldName, isSingleWithOldCode]
      const [prodUpdateRes] = await Promise.all([
        query(
          `UPDATE products
           SET unit = $1, unit_name = $2, updated_at = NOW()
           WHERE user_id::text = $3
             AND LOWER(TRIM(COALESCE(unit, ''))) = LOWER(TRIM($4))
             AND (
               LOWER(TRIM(COALESCE(unit_name, ''))) = LOWER(TRIM($5))
               OR ($6::boolean AND COALESCE(TRIM(unit_name), '') = '')
             )
           RETURNING id`,
          cascadeParams
        ),
        query(
          `UPDATE import_stock
           SET unit = $1, unit_name = $2, updated_at = NOW()
           WHERE user_id::text = $3
             AND LOWER(TRIM(COALESCE(unit, ''))) = LOWER(TRIM($4))
             AND (
               LOWER(TRIM(COALESCE(unit_name, ''))) = LOWER(TRIM($5))
               OR ($6::boolean AND COALESCE(TRIM(unit_name), '') = '')
             )`,
          cascadeParams
        ),
      ])

      const updatedProductIds = new Set((prodUpdateRes.rows || []).map(r => String(r.id)))
      const ctx = { updatedProductIds, oldCode, oldName, newCode, newName, isSingleWithOldCode }
      const [billsRes, quotesRes] = await Promise.all([
        query('SELECT id, items FROM bills WHERE user_id::text = $1', [String(workspaceId)]),
        query('SELECT id, line_items FROM quotes WHERE user_id::text = $1', [String(workspaceId)]),
      ])
      const billIds = []
      const billItemsJson = []
      for (const b of billsRes.rows || []) {
        const nextJson = cascadeDocumentLineItems(b.items, ctx)
        if (nextJson) {
          billIds.push(String(b.id))
          billItemsJson.push(nextJson)
        }
      }
      const quoteIds = []
      const quoteItemsJson = []
      for (const q of quotesRes.rows || []) {
        const nextJson = cascadeDocumentLineItems(q.line_items, ctx)
        if (nextJson) {
          quoteIds.push(String(q.id))
          quoteItemsJson.push(nextJson)
        }
      }
      const bulkUpdates = []
      if (billIds.length > 0) {
        bulkUpdates.push(query(
          `UPDATE bills AS b
           SET items = v.items::jsonb, updated_at = NOW()
           FROM UNNEST($1::text[], $2::text[]) AS v(id, items)
           WHERE b.id::text = v.id AND b.user_id::text = $3`,
          [billIds, billItemsJson, String(workspaceId)]
        ))
      }
      if (quoteIds.length > 0) {
        bulkUpdates.push(query(
          `UPDATE quotes AS q
           SET line_items = v.line_items::jsonb, updated_at = NOW()
           FROM UNNEST($1::text[], $2::text[]) AS v(id, line_items)
           WHERE q.id::text = v.id AND q.user_id::text = $3`,
          [quoteIds, quoteItemsJson, String(workspaceId)]
        ))
      }
      if (bulkUpdates.length > 0) await Promise.all(bulkUpdates)
    }

    clearProductHsnCache(workspaceId)
    clearMemoryCachePrefix(`quotes:${workspaceId}:`)
    clearMemoryCachePrefix(`orders:${workspaceId}:`)
    await Promise.all([
      deleteCached(redis, `uoms:list:${workspaceId}`),
      clearProductsCache(workspaceId),
      clearBillingCache(workspaceId),
      deleteCachedPattern(redis, `quotes:${workspaceId}:*`),
      deleteCachedPattern(redis, `orders:${workspaceId}:*`),
    ]).catch(() => { })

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
    // The database delete is complete; cache invalidation does not need to
    // delay the response and may wait on a slow Redis connection.
    void deleteCached(redis, `uoms:list:${workspaceId}`).catch(() => { })
    res.json({ message: 'UOM deleted' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
