import crypto from 'node:crypto'

/**
 * Generates a unique 6-digit quotation number prefixed with QT-.
 */
export function generateQuoteNumber() {
  return `QT-${crypto.randomInt(100000, 1000000)}`
}

/**
 * Resolves a valid-until date string in YYYY-MM-DD format, defaulting to +30 days.
 */
export function resolveValidUntilDate(rawValidUntil, now = new Date()) {
  if (rawValidUntil) {
    const parsed = new Date(rawValidUntil)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().split('T')[0]
    }
  }
  const fallback = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  return fallback.toISOString().split('T')[0]
}

function resolveItemUnitPrice(item, matchedProduct) {
  const explicit = item.unit_price ?? item.rate ?? item.price
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    const parsed = Number(explicit)
    if (!Number.isFinite(parsed) || parsed < 0) return null
    return parsed
  }
  if (matchedProduct) {
    const catalogPrice = Number(
      matchedProduct.updated_price ?? matchedProduct.selling_price ?? matchedProduct.unit_price ?? matchedProduct.price
    )
    if (Number.isFinite(catalogPrice) && catalogPrice >= 0) return catalogPrice
  }
  return null
}

function lookupCatalogProduct(catalogMap, item, name) {
  if (!catalogMap) return null
  const byId = catalogMap.byId || catalogMap
  const byName = catalogMap.byName || catalogMap
  if (item.product_id && byId[String(item.product_id)]) {
    return byId[String(item.product_id)]
  }
  if (name) {
    const clean = name.toLowerCase()
    const norm = clean.replaceAll('-', ' ').replaceAll('_', ' ')
    return byName[clean] || byName[norm] || null
  }
  return null
}

/**
 * Normalizes quote line items against an optional product lookup map and computes subtotal.
 */
export function normalizeQuoteLineItems(rawItems, catalogLookup = {}) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: 'At least one quote item with name and quantity is required.' }
  }

  const normalized = []
  let subtotal = 0

  for (let index = 0; index < rawItems.length; index++) {
    const item = rawItems[index] || {}
    const name = String(item.name || '').trim()
    const matched = lookupCatalogProduct(catalogLookup, item, name)

    const resolvedName = name || matched?.name || ''
    if (!resolvedName) {
      return { error: `Item #${index + 1} is missing a product name.` }
    }

    const quantity = Number(item.quantity ?? item.qty ?? 1)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { error: `Quantity for "${resolvedName}" must be greater than zero.` }
    }

    const rate = resolveItemUnitPrice(item, matched)
    if (rate === null) {
      return { error: `Unit price is required for "${resolvedName}" because it was not found in your product catalog.` }
    }

    const rawDiscount = Number(item.discount ?? 0)
    const discount = Number.isFinite(rawDiscount) ? Math.min(100, Math.max(0, rawDiscount)) : 0
    const gross = quantity * rate
    const discountAmount = Number(((gross * discount) / 100).toFixed(2))
    const amount = Number((gross - discountAmount).toFixed(2))
    subtotal += amount
    if (![gross, discountAmount, amount, subtotal].every(Number.isFinite)) {
      return { error: `Computed amounts for "${resolvedName}" are outside the supported range.` }
    }

    normalized.push({
      id: matched?.id || index + 1,
      product_id: matched?.id || item.product_id || null,
      name: resolvedName,
      unit: String(item.unit || matched?.unit || 'Unit').trim() || 'Unit',
      package_quantity: matched?.package_quantity || matched?.bag_weight || item.package_quantity || item.bag_weight || null,
      bag_weight: matched?.package_quantity || matched?.bag_weight || item.package_quantity || item.bag_weight || null,
      quantity,
      rate,
      discount,
      discount_amount: discountAmount,
      amount
    })
  }

  return {
    items: normalized,
    subtotal: Number(subtotal.toFixed(2))
  }
}

/**
 * Computes subtotal, tax amount, and grand total for a quotation.
 */
export function calculateQuoteTotals(subtotal, rawTaxRate = 0) {
  const safeSubtotal = Number((Number(subtotal) || 0).toFixed(2))
  const parsedTax = Number(rawTaxRate ?? 0)
  const taxRate = Number.isFinite(parsedTax) ? Math.min(100, Math.max(0, parsedTax)) : 0
  const taxAmount = Number(((safeSubtotal * taxRate) / 100).toFixed(2))
  const totalAmount = Number((safeSubtotal + taxAmount).toFixed(2))
  return { subtotal: safeSubtotal, taxRate, taxAmount, totalAmount }
}

/**
 * Cache only standalone non-tool turns so multi-turn follow-ups and live actions never replay stale replies.
 */
export function shouldReadChatCache(messages) {
  return Array.isArray(messages) && messages.length === 1
}

export function shouldWriteChatCache(messages, loopCount) {
  return shouldReadChatCache(messages) && loopCount === 0
}
