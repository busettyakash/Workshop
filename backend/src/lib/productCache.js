import redis from './redis.js'
import { query, dbLocalStorage } from './db.js'
import { resolvePackageQuantity } from './packageQuantity.js'

// In-Memory Fast Cache with TTL to minimize Redis and DB calls completely
const localCache = new Map()
const CACHE_TTL_MS = 30000 // 30 seconds in-memory TTL (reduced to lower heap usage)

function buildProductMap(rows) {
  const map = {}
  for (const p of rows) {
    const hsn = p.hsn_code || p.sku || `1006${String(p.id || 1000).padStart(4, '0')}`
    const pkgQty = resolvePackageQuantity(p, 1)
    const pc = Number.parseFloat(p.price_covers || 0)
    const price = Number.parseFloat(p.price || 0)
    const updatedPrice = Number.parseFloat(p.updated_price || p.price || 0)
    const pData = {
      id: p.id,
      hsn,
      name: p.name,
      unit: p.unit,
      unit_name: p.unit_name || '',
      package_quantity: pkgQty,
      bag_weight: pkgQty,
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
    const redisCached = await redis.get(`catalog:products_hsn_map_v2:${wsKey}`)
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
      'SELECT id, name, hsn_code, sku, unit, unit_name, COALESCE(package_quantity, 1) AS package_quantity, price_covers, price, updated_price FROM products WHERE user_id::text = $1',
      [wsKey]
    )
    const map = buildProductMap(rows)

    // Save to Redis and Local Memory
    redis.set(`catalog:products_hsn_map_v2:${wsKey}`, JSON.stringify(map), { ex: 300 }).catch(() => { })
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
  redis.del(`catalog:products_hsn_map_v2:${wsKey}`).catch(() => { })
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

function resolveHsnCode(rawHsn, catProd, catalogMap, cleanName, pId, idx) {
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
    const numericId = Number.parseInt(pId, 10) || (idx + 101)
    hsnCode = `1006${String(numericId).padStart(4, '0')}`
  }
  return hsnCode
}

function resolveBagWeight(item, catProd, name) {
  let bagWeight = Number.parseFloat(
    item.package_quantity ?? item.packageQuantity ?? item.bag_weight ?? item.bagWeight ?? item.pack_weight ?? catProd?.package_quantity ?? catProd?.bag_weight ?? 0
  )

  if (Number.isNaN(bagWeight) || bagWeight <= 0) {
    const weightMatch = name.match(/\b(\d{1,6})\s*(kgs?|ltrs?|liters?|mtrs?)\b/i)
    bagWeight = weightMatch?.[1] ? Number.parseFloat(weightMatch[1]) : 1
  }
  return bagWeight
}

export function enrichItemsWithCache(items, catalogMap = {}) {
  if (!Array.isArray(items)) return []

  return items.map((item, idx) => {
    const rawName = item.product_name || item.name || item.productName || item.title || ''
    const pId = item.product_id || item.productId || item.id
    const cleanName = rawName ? rawName.toLowerCase().trim() : ''
    const normName = cleanName.replace(/[-_]/g, ' ')

    const catProd = findCatalogProduct(catalogMap, pId, cleanName, normName)
    const name = rawName || catProd?.name || 'Product Item'
    const hsnCode = resolveHsnCode(item.hsn_code || item.hsn || item.sku || '', catProd, catalogMap, cleanName, pId, idx)
    const bagWeight = resolveBagWeight(item, catProd, name)
    const rawUnit = item.unit || catProd?.unit || ''
    const rawUnitName = item.unit_name || catProd?.unit_name || ''
    const innerUnit = catProd?.unit || rawUnit || 'kg'

    const unitStr = (bagWeight > 1)
      ? `${rawUnitName || 'Bag'} (${bagWeight} ${innerUnit})`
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
      package_quantity: bagWeight,
      bag_weight: bagWeight,
      bagWeight,
      pack_weight: bagWeight,
      packWeight: bagWeight,
      price_covers: priceCovers,
      price: prodPrice,
      updated_price: updatedPrice,
      unitLabel: unitStr,
      subtext: unitStr
    }
  })
}
