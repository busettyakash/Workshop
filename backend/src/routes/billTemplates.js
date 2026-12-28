import { Router } from 'express'
import pool, { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { setCached, getCached, getMemoryCache, setMemoryCache, clearMemoryCachePrefix, withTimeout } from '../lib/fastCache.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

let ensureTablePromise

const BLOCKED_CONTAINER_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'form'])
const URL_ATTR_NAMES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href'])

function isAsciiLetter(ch) {
  const code = ch.codePointAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isTagNameChar(ch) {
  const code = ch.codePointAt(0)
  return isAsciiLetter(ch) || (code >= 48 && code <= 57) || ch === '-' || ch === '_' || ch === ':'
}

function isWhitespaceChar(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
}

function findTagEnd(html, startIdx) {
  let quote = ''
  for (let i = startIdx; i < html.length; i++) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

function findClosingTagEnd(html, fromIdx, tagName) {
  const target = tagName.toLowerCase()
  let pos = fromIdx
  while (pos < html.length) {
    const closeStart = html.indexOf('</', pos)
    if (closeStart === -1) return -1
    let nameEnd = closeStart + 2
    while (nameEnd < html.length && isTagNameChar(html[nameEnd])) {
      nameEnd++
    }
    const foundName = html.slice(closeStart + 2, nameEnd).toLowerCase()
    let gtIdx = nameEnd
    while (gtIdx < html.length && isWhitespaceChar(html[gtIdx])) {
      gtIdx++
    }
    if (foundName === target && html[gtIdx] === '>') {
      return gtIdx + 1
    }
    pos = closeStart + 2
  }
  return -1
}

function sanitizeTagAttributes(attrSlice) {
  const kept = []
  let i = 0
  const len = attrSlice.length

  while (i < len) {
    while (i < len && (isWhitespaceChar(attrSlice[i]) || attrSlice[i] === '/')) i++
    if (i >= len) break

    const nameStart = i
    while (i < len && !isWhitespaceChar(attrSlice[i]) && attrSlice[i] !== '=' && attrSlice[i] !== '/') {
      i++
    }
    const rawName = attrSlice.slice(nameStart, i)
    const lowerName = rawName.toLowerCase()

    while (i < len && isWhitespaceChar(attrSlice[i])) i++

    let rawValue = null
    if (i < len && attrSlice[i] === '=') {
      i++
      while (i < len && isWhitespaceChar(attrSlice[i])) i++
      if (i < len && (attrSlice[i] === '"' || attrSlice[i] === "'")) {
        const q = attrSlice[i]
        i++
        const valStart = i
        while (i < len && attrSlice[i] !== q) i++
        rawValue = attrSlice.slice(valStart, i)
        if (i < len && attrSlice[i] === q) i++
      } else {
        const valStart = i
        while (i < len && !isWhitespaceChar(attrSlice[i])) i++
        rawValue = attrSlice.slice(valStart, i)
      }
    }

    if (!rawName || lowerName.startsWith('on') || lowerName === 'srcdoc') {
      continue
    }

    if (rawValue !== null && URL_ATTR_NAMES.has(lowerName)) {
      let compact = ''
      for (const ch of rawValue.toLowerCase()) {
        if (!isWhitespaceChar(ch) && ch.codePointAt(0) >= 32) compact += ch
      }
      if (compact.startsWith('javascript:') || compact.startsWith('vbscript:') || compact.startsWith('data:')) {
        continue
      }
    }

    if (rawValue === null) {
      kept.push(rawName)
    } else {
      const safeVal = rawValue.replaceAll('"', '&quot;')
      kept.push(`${rawName}="${safeVal}"`)
    }
  }

  return kept.join(' ')
}

function sanitizeHtmlTemplate(rawHtml) {
  const html = String(rawHtml || '').trim()
  if (!html) return ''

  const out = []
  let i = 0

  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt === -1) {
      out.push(html.slice(i))
      break
    }

    if (lt > i) {
      out.push(html.slice(i, lt))
    }

    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4)
      if (commentEnd === -1) break
      out.push(html.slice(lt, commentEnd + 3))
      i = commentEnd + 3
      continue
    }

    if (html.startsWith('<!', lt)) {
      const declEnd = html.indexOf('>', lt + 2)
      if (declEnd === -1) break
      out.push(html.slice(lt, declEnd + 1))
      i = declEnd + 1
      continue
    }

    const isClosing = html[lt + 1] === '/'
    const nameStart = isClosing ? lt + 2 : lt + 1
    let nameEnd = nameStart
    while (nameEnd < html.length && isTagNameChar(html[nameEnd])) {
      nameEnd++
    }

    const tagName = html.slice(nameStart, nameEnd)
    if (!tagName || !isAsciiLetter(tagName[0])) {
      out.push('&lt;')
      i = lt + 1
      continue
    }

    const lowerTag = tagName.toLowerCase()
    const tagEnd = findTagEnd(html, nameEnd)
    if (tagEnd === -1) {
      out.push('&lt;')
      i = lt + 1
      continue
    }

    // If a stray '<' appears inside the tag name header before '>', neutralize the outer '<' so split tags can never collapse.
    const nextLtInsideHeader = html.indexOf('<', nameStart)
    if (nextLtInsideHeader !== -1 && nextLtInsideHeader < tagEnd && !html.slice(nameStart, nextLtInsideHeader).includes('"') && !html.slice(nameStart, nextLtInsideHeader).includes("'")) {
      out.push('&lt;')
      i = lt + 1
      continue
    }

    if (BLOCKED_CONTAINER_TAGS.has(lowerTag)) {
      if (!isClosing && lowerTag !== 'embed') {
        const selfClosing = html[tagEnd - 1] === '/'
        if (!selfClosing) {
          const closeEnd = findClosingTagEnd(html, tagEnd + 1, lowerTag)
          if (closeEnd !== -1) {
            i = closeEnd
            continue
          }
        }
      }
      i = tagEnd + 1
      continue
    }

    if (isClosing) {
      out.push(`</${tagName}>`)
      i = tagEnd + 1
      continue
    }

    const rawAttrSlice = html.slice(nameEnd, tagEnd)
    const isSelfClosing = rawAttrSlice.trimEnd().endsWith('/')
    const cleanAttrs = sanitizeTagAttributes(rawAttrSlice)
    let reconstructed = `<${tagName}`
    if (cleanAttrs) reconstructed += ` ${cleanAttrs}`
    if (isSelfClosing) reconstructed += ' /'
    reconstructed += '>'
    out.push(reconstructed)

    if (lowerTag === 'style' && !isSelfClosing) {
      const styleCloseEnd = findClosingTagEnd(html, tagEnd + 1, 'style')
      if (styleCloseEnd === -1) {
        out.push(html.slice(tagEnd + 1))
        break
      }
      const closeTagStart = html.lastIndexOf('</', styleCloseEnd)
      out.push(html.slice(tagEnd + 1, closeTagStart), '</style>')
      i = styleCloseEnd
      continue
    }

    i = tagEnd + 1
  }

  return out.join('').trim()
}

function parseTemplateId(rawId) {
  const parsed = Number.parseInt(rawId, 10)
  return Number.isInteger(parsed) && parsed > 0 && String(parsed) === String(rawId).trim() ? parsed : null
}

async function ensureBillTemplatesTable() {
  const schemaKey = 'bill_templates:schema_ready:v1'
  const cachedReady = getMemoryCache(schemaKey) || await getCached(redis, schemaKey, 150)
  if (cachedReady === '1' || cachedReady === true) {
    setMemoryCache(schemaKey, '1', 3600)
    return
  }

  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bill_templates') AS tpl_tbl,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bill_template_memory') AS mem_tbl,
      (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('idx_bill_templates_user_created', 'idx_bill_templates_user_default')) AS tpl_idxs
  `).catch(() => ({ rows: [] }))

  const meta = checkRes.rows[0] || {}
  if (Number(meta.tpl_tbl) === 1 && Number(meta.mem_tbl) === 0 && Number(meta.tpl_idxs) === 2) {
    setMemoryCache(schemaKey, '1', 3600)
    void setCached(redis, schemaKey, '1', 86400)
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
  `).catch(() => { })

  setMemoryCache(schemaKey, '1', 3600)
  void setCached(redis, schemaKey, '1', 86400)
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
  await withTimeout(redis.del(...keys).catch(() => { }), 200)
}

const MEM_CACHE_NULL = '__WS_CACHE_NULL__'

async function getOrSetSharedTemplateCache(cacheKey, loadFn, { cacheNull = false, bypassCache = false } = {}) {
  const memTtl = process.env.VERCEL ? 3 : 60
  if (!bypassCache) {
    const memCached = getMemoryCache(cacheKey)
    if (memCached !== null) {
      if (memCached === MEM_CACHE_NULL) return null
      return memCached
    }

    const rawCached = await withTimeout(redis.get(cacheKey).catch(() => null), 200)
    if (rawCached !== null && rawCached !== undefined) {
      const parsed = typeof rawCached === 'string'
        ? (() => { try { return JSON.parse(rawCached) } catch { return undefined } })()
        : rawCached
      const hit = cacheNull ? parsed !== undefined : Boolean(parsed)
      if (hit) {
        setMemoryCache(cacheKey, parsed === null ? MEM_CACHE_NULL : parsed, memTtl)
        return parsed
      }
    }
  }

  const value = await loadFn()
  if (value !== null || cacheNull) {
    if (process.env.VERCEL) {
      await withTimeout(setCached(redis, cacheKey, value, 300), 200)
    } else {
      void setCached(redis, cacheKey, value, 300)
    }
    if (value === null && cacheNull) {
      setMemoryCache(cacheKey, MEM_CACHE_NULL, memTtl)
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

const MAX_BILL_TEMPLATES = 10

function fnv1a32(str, seed) {
  let hash = seed >>> 0
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.codePointAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // Convert unsigned 32-bit hash to signed int32 for pg_advisory_xact_lock (matches `hash | 0`)
  return hash > 0x7fffffff ? hash - 0x100000000 : hash
}

function getTemplateLockKeys(userId) {
  const input = `bill_templates:${userId}`
  return [fnv1a32(input, 0x811c9dc5), fnv1a32(input, 0x9e3779b9)]
}

/* POST /api/bill-templates */
router.post('/', async (req, res) => {
  const userId = req.workspaceId
  const { name, html, is_default } = req.body
  const cleanHtml = sanitizeHtmlTemplate(html)
  if (!name || !cleanHtml) return res.status(400).json({ error: 'name and html are required' })
  const makeDefault = Boolean(is_default)
  const [lockKeyA, lockKeyB] = getTemplateLockKeys(userId)

  let client
  let hasError = false
  try {
    client = await pool.connect()
    // Acquire the workspace advisory lock in the same round-trip as BEGIN so
    // the subsequent statement takes a fresh READ COMMITTED snapshot after the lock.
    await client.query(`BEGIN; SELECT pg_advisory_xact_lock(${lockKeyA}, ${lockKeyB});`)

    const { rows } = await client.query(
      `WITH existing AS (
         SELECT COUNT(*)::int AS cnt FROM bill_templates WHERE user_id = $1
       ),
       unset_prev AS (
         UPDATE bill_templates
         SET is_default = false, updated_at = NOW()
         WHERE user_id = $1
           AND $4::boolean = true
           AND is_default = true
           AND (SELECT cnt FROM existing) < $5::int
       ),
       inserted AS (
         INSERT INTO bill_templates (user_id, name, html, is_default, created_at, updated_at)
         SELECT $1, $2, $3, $4::boolean, NOW(), NOW()
         FROM existing
         WHERE existing.cnt < $5::int
         RETURNING id, name, html, is_default, created_at
       )
       SELECT * FROM inserted`,
      [userId, name, cleanHtml, makeDefault, MAX_BILL_TEMPLATES]
    )

    if (!rows.length) {
      await client.query('ROLLBACK')
      return res.status(400).json({
        error: `Maximum ${MAX_BILL_TEMPLATES} saved templates allowed. Please delete an existing template before uploading a new one.`,
      })
    }

    await client.query('COMMIT')
    if (process.env.VERCEL) {
      await clearBillTemplatesCache(userId)
    } else {
      void clearBillTemplatesCache(userId)
    }
    return res.status(201).json(rows[0])
  } catch (err) {
    hasError = true
    if (client) {
      await client.query('ROLLBACK').catch(() => { })
    }
    return res.status(500).json({ error: err.message })
  } finally {
    client?.release(hasError)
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
