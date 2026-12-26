import express from 'express'
import { query } from '../lib/db.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached } from '../lib/fastCache.js'
import { resolvePackageQuantity, isContainerUomName } from '../lib/packageQuantity.js'

const router = express.Router()

router.use(apiLimiter)
router.use(requireAuth)

function calculateBuyRatePerUnit(buyerPrice, pc, bw) {
  if (buyerPrice <= 0) return 0
  if (pc > 0) return buyerPrice / pc
  if (bw > 0) return buyerPrice / bw
  return buyerPrice
}

function calculateSellRatePerUnit(sellerPrice, bw, pc) {
  if (sellerPrice <= 0) return 0
  if (bw > 0) return sellerPrice / bw
  if (pc > 0) return sellerPrice / pc
  return sellerPrice
}

function calculateMargin(buyRate, sellRate, buyerPrice, sellerPrice) {
  if (buyRate > 0 && sellRate > 0) {
    const marginPerUnit = sellRate - buyRate
    const marginPct = sellRate > 0 ? (marginPerUnit / sellRate) * 100 : 0
    return { marginPerUnit, marginPct }
  }
  if (buyerPrice > 0 && sellerPrice > 0) {
    const marginPerUnit = sellerPrice - buyerPrice
    const marginPct = sellerPrice > 0 ? (marginPerUnit / sellerPrice) * 100 : 0
    return { marginPerUnit, marginPct }
  }
  return { marginPerUnit: 0, marginPct: 0 }
}

function computeItemProfitMargin(r) {
  const rawBuyerPrice = Number.parseFloat(r.buyer_price) || 0
  const rawSellerPrice = Number.parseFloat(r.seller_price) || 0
  const stock = Number.parseFloat(r.stock) || 0
  const looseKg = Number.parseFloat(r.loose_kg) || 0
  const pkgQty = resolvePackageQuantity(r, 1)
  const bw = pkgQty
  const pc = Number.parseFloat(r.price_covers) || 1

  const buyRatePerUnit = calculateBuyRatePerUnit(rawBuyerPrice, pc, bw)
  const sellRatePerUnit = calculateSellRatePerUnit(rawSellerPrice, bw, pc)
  const { marginPerUnit, marginPct } = calculateMargin(buyRatePerUnit, sellRatePerUnit, rawBuyerPrice, rawSellerPrice)

  // Compute normalized benchmark display prices (e.g. per price_covers / 100 kgs)
  // so that Buyer Price and Seller Price are always compared at the exact same scale
  let effectiveBuyerPrice = rawBuyerPrice
  if (pc > 0 && bw > 0 && pc !== bw) {
    effectiveBuyerPrice = rawBuyerPrice
  } else if (pc > 0) {
    effectiveBuyerPrice = buyRatePerUnit * pc
  } else if (bw > 0) {
    effectiveBuyerPrice = buyRatePerUnit * bw
  }

  let effectiveSellerPrice = rawSellerPrice
  if (pc > 0 && bw > 0 && pc !== bw) {
    effectiveSellerPrice = (rawSellerPrice / bw) * pc
  }

  // Compute pack-level prices (for 1 bag of bag_weight)
  const buyerPackPrice = bw > 0 ? (buyRatePerUnit * bw) : rawBuyerPrice
  const sellerPackPrice = rawSellerPrice > 0 ? rawSellerPrice : (sellRatePerUnit * bw)
  const profitPerPack = sellerPackPrice - buyerPackPrice

  // Present stock remaining (reduces as sales happen in Billing)
  const stockFactor = isContainerUomName(r.unit_name) ? Math.max(bw, 1) : 1
  const fullBagUnits = stock * stockFactor
  const presentUnits = fullBagUnits + looseKg
  const presentProfit = Math.round(marginPerUnit * presentUnits)

  // Full stock imported lot (initial total batch)
  const fullLotStock = Number.parseFloat(r.initial_full_stock) || stock
  const fullUnits = fullLotStock * stockFactor
  const fullStockProfit = Math.round(marginPerUnit * fullUnits)

  return {
    id: r.id,
    name: r.name,
    sku: r.sku,
    hsn_code: r.hsn_code,
    category: r.category,
    unit: r.unit,
    unit_name: r.unit_name || null,
    stock,
    loose_kg: looseKg,
    package_quantity: pkgQty,
    bag_weight: pkgQty,
    price_covers: pc,
    buyer_price: Number(effectiveBuyerPrice.toFixed(2)),
    seller_price: Number(effectiveSellerPrice.toFixed(2)),
    buyer_pack_price: Number(buyerPackPrice.toFixed(2)),
    seller_pack_price: Number(sellerPackPrice.toFixed(2)),
    profit_per_pack: Number(profitPerPack.toFixed(2)),
    buy_rate_per_unit: Number(buyRatePerUnit.toFixed(2)),
    sell_rate_per_unit: Number(sellRatePerUnit.toFixed(2)),
    margin_per_unit: Number(marginPerUnit.toFixed(2)),
    margin_pct: Number(marginPct.toFixed(1)),
    present_units: presentUnits,
    present_profit: presentProfit,
    full_lot_stock: fullLotStock,
    full_units: fullUnits,
    full_stock_profit: fullStockProfit,
    total_units_in_stock: presentUnits,
    total_potential_profit: presentProfit,
    buyer_name: r.buyer_name,
    is_loss: marginPerUnit < 0
  }
}

/**
 * GET /api/profit-margin
 * Calculates product procurement cost, active retail prices, unit margins, and inventory profit potentials.
 */
router.get(['/', '/profit-margins'], async (req, res) => {
  const isOwnerOrAdmin = !req.memberRole || req.memberRole === 'Owner' || req.memberRole === 'Admin'
  if (!isOwnerOrAdmin && req.memberPermissions?.profit_margin?.read !== true) {
    return res.status(403).json({ error: 'You do not have permission to access Profit Margin. Please ask your administrator to grant access.' })
  }

  const userId = req.workspaceId
  const cacheKey = `profit_margin:${userId}`

  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)
    const { rows } = await query(
      `SELECT 
        p.id as id,
        p.name as name,
        COALESCE(p.sku, i.sku, '—') as sku,
        COALESCE(p.hsn_code, i.hsn_code, p.sku, i.sku, '—') as hsn_code,
        COALESCE(p.category, i.category, 'Others') as category,
        COALESCE(p.unit, i.unit, 'kgs') as unit,
        COALESCE(p.unit_name, i.unit_name) as unit_name,
        COALESCE(p.stock, 0) as stock,
        COALESCE(p.loose_kg, 0) as loose_kg,
        COALESCE(i.stock, p.stock, 0) as initial_full_stock,
        COALESCE(
          NULLIF(p.package_quantity, 1),
          NULLIF(i.package_quantity, 1),
          p.package_quantity,
          i.package_quantity,
          1
        ) as package_quantity,
        COALESCE(
          NULLIF(p.package_quantity, 1),
          NULLIF(i.package_quantity, 1),
          p.package_quantity,
          i.package_quantity,
          1
        ) as bag_weight,
        COALESCE(NULLIF(p.price_covers, 1), NULLIF(i.price_covers, 1), p.price_covers, i.price_covers, 1) as price_covers,
        COALESCE(i.buying_price, 0) as buyer_price,
        COALESCE(NULLIF(p.updated_price, 0), NULLIF(p.price, 0), NULLIF(i.updated_price, 0), NULLIF(i.price, 0), 0) as seller_price,
        COALESCE(p.updated_price, i.updated_price, 0) as updated_price,
        COALESCE(p.price, i.price, 0) as base_price,
        COALESCE(i.buyer_name, '—') as buyer_name
       FROM products p
       LEFT JOIN LATERAL (
         SELECT im.*
         FROM import_stock im
         WHERE im.user_id::text = p.user_id::text
           AND (
             (p.sku IS NOT NULL AND p.sku <> '' AND p.sku <> 'N/A' AND (im.sku = p.sku OR im.hsn_code = p.sku))
             OR LOWER(TRIM(im.name)) = LOWER(TRIM(p.name))
           )
         ORDER BY im.created_at DESC, im.id DESC
         LIMIT 1
       ) i ON true
       WHERE (p.user_id::text = $1::text OR p.user_id = 'default-user' OR $1 = 'default-user')
         AND COALESCE(p.status, 'active') = 'active'
         AND p.name IS NOT NULL
       ORDER BY p.name ASC`,
      [userId]
    )

    const processed = rows.map(computeItemProfitMargin)
    void setCached(redis, cacheKey, processed, 60)
    res.json(processed)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
