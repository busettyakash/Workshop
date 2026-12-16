import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolvePackageQuantity,
  parsePackageQuantityInput,
  withPackageQuantity,
  resolveContainerUnitLabel
} from '../src/lib/packageQuantity.js'
import { deductStockForItemsBatch } from '../src/lib/batchHelpers.js'
import { normalizeQuoteLineItems } from '../src/lib/chatQuoteHelpers.js'

test('packageQuantity helpers resolve canonical package_quantity with bag_weight fallback', () => {
  assert.equal(resolvePackageQuantity({ package_quantity: 50, bag_weight: 25 }), 50)
  assert.equal(resolvePackageQuantity({ bag_weight: 25 }), 25)
  assert.equal(resolvePackageQuantity({ package_quantity: null, bag_weight: null }), 1)
  assert.equal(parsePackageQuantityInput({ package_quantity: '25' }, 1), 25)
  assert.equal(parsePackageQuantityInput({ bag_weight: '50' }, 1), 50)
  assert.equal(parsePackageQuantityInput({}, 1), 1)

  assert.deepEqual(withPackageQuantity({ id: 1, bag_weight: 50 }), {
    id: 1,
    package_quantity: 50,
    bag_weight: 50
  })
})

test('resolveContainerUnitLabel returns hardware-appropriate container names', () => {
  assert.equal(resolveContainerUnitLabel('mtr', 1), 'Roll')
  assert.equal(resolveContainerUnitLabel('mtr', 4), 'Rolls')
  assert.equal(resolveContainerUnitLabel('ft', 2), 'Bundles')
  assert.equal(resolveContainerUnitLabel('kgs', 5), 'Bags')
  assert.equal(resolveContainerUnitLabel('box', 1), 'Box')
  assert.equal(resolveContainerUnitLabel('box', 3), 'Boxes')
  assert.equal(resolveContainerUnitLabel('set', 2), 'Sets')
})

function createBatchMockDb(dbProducts, captureUpdate) {
  return async (sql, params) => {
    if (sql.includes('FROM products')) return { rows: dbProducts.map(p => ({ ...p })) }
    if (sql.includes('UPDATE products AS p')) {
      captureUpdate(params)
      return { rows: [] }
    }
    return { rows: [] }
  }
}

test('hardware catalog products compute stock deductions accurately via package_quantity', async () => {
  const dbProducts = [
    { id: 1, name: 'Flexible pipe roll', sku: 'PIPE-MTR', unit: 'mtr', stock: 4, loose_kg: 0, package_quantity: 50, bag_weight: 50 },
    { id: 2, name: 'PVC pipe (fixed)', sku: 'PIPE-PCS', unit: 'pcs', stock: 20, loose_kg: 0, package_quantity: 1, bag_weight: 1 },
    { id: 3, name: 'Loose bolts', sku: 'BOLT-KGS', unit: 'kgs', stock: 10, loose_kg: 0, package_quantity: 25, bag_weight: 25 },
    { id: 4, name: 'Nails', sku: 'NAIL-KGS', unit: 'kgs', stock: 2, loose_kg: 0, package_quantity: 50, bag_weight: 50 },
    { id: 5, name: 'Sealed bolt box', sku: 'BOLT-BOX', unit: 'box', stock: 10, loose_kg: 0, package_quantity: 1, bag_weight: 1 },
    { id: 6, name: 'Plywood sheet', sku: 'PLY-PCS', unit: 'pcs', stock: 15, loose_kg: 0, package_quantity: 1, bag_weight: 1 },
    { id: 7, name: 'Spanner', sku: 'SPAN-PCS', unit: 'pcs', stock: 30, loose_kg: 0, package_quantity: 1, bag_weight: 1 },
    { id: 8, name: 'Spanner kit', sku: 'SPAN-SET', unit: 'set', stock: 6, loose_kg: 0, package_quantity: 1, bag_weight: 1 }
  ]

  let capturedUpdateParams = null
  const mockDbQuery = createBatchMockDb(dbProducts, (params) => { capturedUpdateParams = params })

  await deductStockForItemsBatch({
    userId: 'ws-test',
    source: 'Bill',
    dbQuery: mockDbQuery,
    items: [
      { product_id: 1, name: 'Flexible pipe roll', qty: 12, unit: 'mtr' },
      { product_id: 2, name: 'PVC pipe (fixed)', qty: 3, unit: 'pcs' },
      { product_id: 3, name: 'Loose bolts', qty: 3.5, unit: 'kgs' },
      { product_id: 4, name: 'Nails', qty: 10, unit: 'kgs' },
      { product_id: 5, name: 'Sealed bolt box', qty: 2, unit: 'box' },
      { product_id: 6, name: 'Plywood sheet', qty: 4, unit: 'pcs' },
      { product_id: 7, name: 'Spanner', qty: 5, unit: 'pcs' },
      { product_id: 8, name: 'Spanner kit', qty: 1, unit: 'set' }
    ]
  })

  assert.ok(capturedUpdateParams, 'expected batch update params')
  const [ids, stocks, looseQtys] = capturedUpdateParams
  const byId = Object.fromEntries(ids.map((id, i) => [id, { stock: stocks[i], loose: looseQtys[i] }]))

  assert.deepEqual(byId[1], { stock: 3, loose: 38 })   // 200 mtr - 12 mtr = 3 rolls + 38 mtr
  assert.deepEqual(byId[2], { stock: 17, loose: 0 })   // 20 pcs - 3 pcs = 17 pcs
  assert.deepEqual(byId[3], { stock: 9, loose: 21.5 }) // 250 kg - 3.5 kg = 9 bags + 21.5 kg
  assert.deepEqual(byId[4], { stock: 1, loose: 40 })   // 100 kg - 10 kg = 1 bag + 40 kg
  assert.deepEqual(byId[5], { stock: 8, loose: 0 })    // 10 box - 2 box = 8 box
  assert.deepEqual(byId[6], { stock: 11, loose: 0 })   // 15 pcs - 4 pcs = 11 pcs
  assert.deepEqual(byId[7], { stock: 25, loose: 0 })   // 30 pcs - 5 pcs = 25 pcs
  assert.deepEqual(byId[8], { stock: 5, loose: 0 })    // 6 set - 1 set = 5 set
})

test('normalizeQuoteLineItems attaches package_quantity for hardware catalog items', () => {
  const catalog = {
    'flexible pipe roll': { id: 1, name: 'Flexible pipe roll', unit: 'mtr', package_quantity: 50, price: 6000 }
  }
  const res = normalizeQuoteLineItems(
    [{ name: 'Flexible pipe roll', quantity: 2, unit: 'mtr', unit_price: 120 }],
    catalog
  )
  assert.equal(res.error, undefined)
  assert.equal(res.items[0].package_quantity, 50)
  assert.equal(res.items[0].bag_weight, 50)
  assert.equal(res.subtotal, 240)
})

test('direct base-unit UOMs (Kilograms) deduct exact kg without container division while Bags stay container-based', async () => {
  const dbProducts = [
    { id: 26, name: 'bolts', sku: '61233027', unit: 'kgs', unit_name: 'Kilograms', stock: 200, loose_kg: 0, package_quantity: 10 },
    { id: 27, name: 'Toor Dal', sku: '19384060', unit: 'kgs', unit_name: 'Bags', stock: 20, loose_kg: 0, package_quantity: 50 }
  ]

  let capturedUpdateParams = null
  const mockDbQuery = createBatchMockDb(dbProducts, (params) => { capturedUpdateParams = params })

  await deductStockForItemsBatch({
    userId: 'ws-test',
    source: 'Bill',
    dbQuery: mockDbQuery,
    items: [
      { product_id: 26, name: 'bolts', qty: 10, unit: 'kgs' },
      { product_id: 26, name: 'bolts', qty: 10, unit: 'kgs' },
      { product_id: 27, name: 'Toor Dal', qty: 75, unit: 'kgs' }
    ]
  })

  const [ids, stocks, looseQtys] = capturedUpdateParams
  const byId = Object.fromEntries(ids.map((id, i) => [id, { stock: stocks[i], loose: looseQtys[i] }]))

  assert.deepEqual(byId[26], { stock: 180, loose: 0 }) // 200 kgs - 10 kgs - 10 kgs = 180 kgs (NOT 198)
  assert.deepEqual(byId[27], { stock: 18, loose: 25 }) // 20 Bags (50kg) - 75 kg = 18 Bags + 25 kg
})
