import test from 'node:test'
import assert from 'node:assert/strict'
import {
  generateQuoteNumber,
  resolveValidUntilDate,
  normalizeQuoteLineItems,
  calculateQuoteTotals,
  shouldReadChatCache,
  shouldWriteChatCache
} from '../src/lib/chatQuoteHelpers.js'

test('generateQuoteNumber produces QT-XXXXXX 6-digit format', () => {
  for (let i = 0; i < 20; i++) {
    const qn = generateQuoteNumber()
    assert.match(qn, /^QT-\d{6}$/)
  }
})

test('resolveValidUntilDate uses explicit valid date or defaults to +30 days', () => {
  const base = new Date('2026-04-01T00:00:00.000Z')
  assert.equal(resolveValidUntilDate('2026-05-15', base), '2026-05-15')
  assert.equal(resolveValidUntilDate(null, base), '2026-05-01')
  assert.equal(resolveValidUntilDate('not-a-date', base), '2026-05-01')
})

test('normalizeQuoteLineItems calculates explicit item price and totals accurately', () => {
  const result = normalizeQuoteLineItems([
    { name: 'Pasalu', quantity: 5, unit: 'Bags', unit_price: 3000 }
  ])

  assert.equal(result.error, undefined)
  assert.equal(result.subtotal, 15000)
  assert.equal(result.items.length, 1)
  assert.deepEqual(result.items[0], {
    id: 1,
    product_id: null,
    name: 'Pasalu',
    unit: 'Bags',
    package_quantity: null,
    bag_weight: null,
    quantity: 5,
    rate: 3000,
    discount: 0,
    discount_amount: 0,
    amount: 15000
  })
})

test('normalizeQuoteLineItems resolves catalog product price and unit when omitted', () => {
  const catalog = {
    'basmati rice': { id: 42, name: 'Basmati Rice', unit: 'Bag', package_quantity: 25, bag_weight: 25, price: 2400, updated_price: 2500 }
  }
  const result = normalizeQuoteLineItems(
    [{ name: 'Basmati-Rice', quantity: 4, discount: 10 }],
    { ...catalog, 'basmati rice': catalog['basmati rice'] }
  )

  assert.equal(result.error, undefined)
  assert.equal(result.subtotal, 9000)
  assert.equal(result.items[0].product_id, 42)
  assert.equal(result.items[0].unit, 'Bag')
  assert.equal(result.items[0].rate, 2500)
  assert.equal(result.items[0].discount_amount, 1000)
  assert.equal(result.items[0].amount, 9000)
})

test('normalizeQuoteLineItems rejects unknown items without price or invalid qty', () => {
  const missingPrice = normalizeQuoteLineItems([{ name: 'Custom Item', quantity: 2 }])
  assert.match(missingPrice.error, /Unit price is required/)

  const badQty = normalizeQuoteLineItems([{ name: 'Pasalu', quantity: 0, unit_price: 3000 }])
  assert.match(badQty.error, /greater than zero/)
})

test('calculateQuoteTotals defaults tax to 0 and computes GST when requested', () => {
  assert.deepEqual(calculateQuoteTotals(15000), {
    subtotal: 15000,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: 15000
  })

  assert.deepEqual(calculateQuoteTotals(15000, 18), {
    subtotal: 15000,
    taxRate: 18,
    taxAmount: 2700,
    totalAmount: 17700
  })
})

test('chat cache helpers skip multi-turn chats and tool-backed replies', () => {
  const singleTurn = [{ role: 'user', content: 'hi' }]
  const multiTurn = [
    { role: 'user', content: 'create quote' },
    { role: 'assistant', content: 'done' },
    { role: 'user', content: 'quote number?' }
  ]

  assert.equal(shouldReadChatCache(singleTurn), true)
  assert.equal(shouldReadChatCache(multiTurn), false)
  assert.equal(shouldWriteChatCache(singleTurn, 0), true)
  assert.equal(shouldWriteChatCache(singleTurn, 1), false)
  assert.equal(shouldWriteChatCache(multiTurn, 0), false)
})
