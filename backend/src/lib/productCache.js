import redis from './redis.js'
import { query, dbLocalStorage } from './db.js'
import { resolvePackageQuantity } from './packageQuantity.js'

// In-Memory Fast Cache with TTL to minimize Redis and DB calls completely
const localCache = new Map()
const CACHE_TTL_MS = 30000 // 30 seconds in-memory TTL (reduced to lower heap usage)

const HSN_MAP_CACHE_KEY_PREFIX = 'catalog:products_hsn_map_v4:'

function buildProductMap(rows) {
  const map = {}
  for (const p of rows) {
    const hsn = p.official_hsn || ''
    const pkgQty = resolvePackageQuantity(p, 1)
    const pc = Number.parseFloat(p.price_covers || 0)
    const price = Number.parseFloat(p.price || 0)
    const updatedPrice = Number.parseFloat(p.updated_price || p.price || 0)
    const pData = {
      id: p.id,
      hsn,
      sku: p.sku || '',
      official_hsn: p.official_hsn || '',
      hsn_code: p.official_hsn || '',
      name: p.name,
      unit: p.unit,
      unit_name: p.unit_name || '',
      package_quantity: pkgQty,
      price_covers: pc,
      price,
      updated_price: updatedPrice
    }
    if (p.id) map[String(p.id)] = pData
    if (p.name) {
      const clean = p.name.toLowerCase().trim()
      const norm = clean.replace(/[-_]/g, ' ')
      map[clean] = pData
      map[norm] = pData
    }
  }
  return map
}

async function getCachedRedisMap(wsKey) {
  try {
    const redisCached = await redis.get(`${HSN_MAP_CACHE_KEY_PREFIX}${wsKey}`)
    if (redisCached) {
      return typeof redisCached === 'string' ? JSON.parse(redisCached) : redisCached
    }
  } catch { }
  return null
}

export async function getProductHsnMap(workspaceId) {
  const effectiveWs = workspaceId || dbLocalStorage.getStore()
  if (!effectiveWs) return {}
  const wsKey = String(effectiveWs)

  const now = Date.now()
  const localEntry = localCache.get(wsKey)
  if (localEntry && (now - localEntry.timestamp < CACHE_TTL_MS)) {
    return localEntry.data
  }

  // Check Redis Cache
  const redisMap = await getCachedRedisMap(wsKey)
  if (redisMap) {
    localCache.set(wsKey, { data: redisMap, timestamp: now })
    return redisMap
  }

  // Single batch fetch from Postgres DB scoped to workspace only
  try {
    const { rows } = await query(
      'SELECT id, name, official_hsn, sku, unit, unit_name, COALESCE(package_quantity, 1) AS package_quantity, price_covers, price, updated_price FROM products WHERE user_id::text = $1',
      [wsKey]
    )
    const map = buildProductMap(rows)

    // Save to Redis and Local Memory
    redis.set(`${HSN_MAP_CACHE_KEY_PREFIX}${wsKey}`, JSON.stringify(map), { ex: 300 }).catch(() => { })
    localCache.set(wsKey, { data: map, timestamp: now })
    return map
  } catch (err) {
    console.error('[Catalog HSN Map Error]', err.message)
    return {}
  }
}

export function clearProductHsnCache(workspaceId) {
  const effectiveWs = workspaceId || dbLocalStorage.getStore()
  if (!effectiveWs) {
    localCache.clear()
    return
  }
  const wsKey = String(effectiveWs)
  localCache.delete(wsKey)
  redis.del(`${HSN_MAP_CACHE_KEY_PREFIX}${wsKey}`).catch(() => { })
}

function findCatalogProduct(catalogMap, pId, cleanName, normName) {
  if (pId && catalogMap[String(pId)]) return catalogMap[String(pId)]
  if (cleanName && catalogMap[cleanName]) return catalogMap[cleanName]
  if (normName && catalogMap[normName]) return catalogMap[normName]
  if (!cleanName) return null

  const foundKey = Object.keys(catalogMap).find(k => {
    const kNorm = k.replace(/[-_]/g, ' ')
    return kNorm === normName || kNorm.includes(normName) || normName.includes(kNorm)
  })
  return foundKey ? catalogMap[foundKey] : null
}

function resolveHsnCode(rawHsn, catProd, catalogMap, cleanName) {
  let hsnCode = rawHsn
  if (hsnCode === '—' || hsnCode === '-') hsnCode = ''
  if (!hsnCode && catProd?.hsn) hsnCode = catProd.hsn

  if (!hsnCode && cleanName) {
    if (catalogMap[cleanName]?.hsn) {
      hsnCode = catalogMap[cleanName].hsn
    } else {
      const foundKey = Object.keys(catalogMap).find(k => k.includes(cleanName) || cleanName.includes(k))
      if (foundKey && catalogMap[foundKey]?.hsn) {
        hsnCode = catalogMap[foundKey].hsn
      }
    }
  }

  if (!hsnCode || hsnCode === '—') {
    hsnCode = ''
  }
  return hsnCode
}

function resolveItemPackageQuantity(item, catProd, name) {
  let pkgQty = Number.parseFloat(
    item.package_quantity ?? item.packageQuantity ?? catProd?.package_quantity ?? 0
  )

  if (Number.isNaN(pkgQty) || pkgQty <= 0) {
    const qtyMatch = name.match(/\b(\d{1,6})\s*(kgs?|ltrs?|liters?|mtrs?)\b/i)
    pkgQty = qtyMatch?.[1] ? Number.parseFloat(qtyMatch[1]) : 1
  }
  return pkgQty
}

export function enrichItemsWithCache(items, catalogMap = {}) {
  if (!Array.isArray(items)) return []

  return items.map((item) => {
    const rawName = item.product_name || item.name || item.productName || item.title || ''
    const pId = item.product_id || item.productId || item.id
    const cleanName = rawName ? rawName.toLowerCase().trim() : ''
    const normName = cleanName.replace(/[-_]/g, ' ')

    const catProd = findCatalogProduct(catalogMap, pId, cleanName, normName)
    const name = rawName || catProd?.name || 'Product Item'
    const hsnCode = resolveHsnCode(item.official_hsn || item.hsn_code || item.hsn || '', catProd, catalogMap, cleanName)
    const pkgQty = resolveItemPackageQuantity(item, catProd, name)
    const rawUnit = item.unit || catProd?.unit || ''
    const rawUnitName = item.unit_name || catProd?.unit_name || ''
    const innerUnit = catProd?.unit || rawUnit || 'kg'

    const unitStr = (pkgQty > 1)
      ? `${rawUnitName || innerUnit} (${pkgQty} ${innerUnit})`
      : (item.unitLabel || item.subtext || rawUnit || '')

    const priceCovers = Number.parseFloat(item.price_covers ?? catProd?.price_covers ?? 0)
    const prodPrice = Number.parseFloat(item.price ?? catProd?.price ?? item.rate ?? 0)
    const updatedPrice = Number.parseFloat(item.updated_price ?? catProd?.updated_price ?? prodPrice)

    return {
      ...item,
      name,
      product_name: name,
      productName: name,
      hsn_code: hsnCode,
      hsn: hsnCode,
      unit: rawUnit,
      unit_name: rawUnitName,
      package_quantity: pkgQty,
      price_covers: priceCovers,
      price: prodPrice,
      updated_price: updatedPrice,
      unitLabel: unitStr,
      subtext: unitStr
    }
  })
}
