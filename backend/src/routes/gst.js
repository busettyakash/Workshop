import { Router } from 'express'
import pool, { query, querySerial } from '../lib/db.js'
import redis from '../lib/redis.js'
import { clearBillingCache } from './billing.js'
import { requireAuth, hasWorkspacePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import {
  GST_STATE_CODES,
  normalizeGstin,
  validateGstin,
  resolvePlaceOfSupply,
  classifyInvoiceType,
  splitGstTax,
  mapUnitToUqc,
  validateHsnCode,
  formatGstFilingPeriod,
} from '../lib/gstUtils.js'
import { isContainerUomName } from '../lib/packageQuantity.js'
import { parseOfficialHsnXlsxWithMeta } from '../lib/xlsxHsnParser.js'

const router = Router()

router.use(apiLimiter)
router.use(requireAuth)

function requireBillingAccess(req, res, next) {
  if (!hasWorkspacePermission(req, 'billing', 'read')) {
    return res.status(403).json({ error: 'Forbidden: Billing access is required for GST endpoints.' })
  }
  return next()
}

function requireBillingWriteAccess(req, res, next) {
  if (!hasWorkspacePermission(req, 'billing', 'edit')) {
    return res.status(403).json({ error: 'Forbidden: Billing edit access is required to submit GST returns.' })
  }
  return next()
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100
}

function allocateByWeights(totalAmount, weightsInput) {
  const totalPaisa = Math.round((Math.max(0, Number(totalAmount || 0)) + Number.EPSILON) * 100)
  const count = weightsInput.length
  if (count === 0) return []
  if (totalPaisa === 0) return new Array(count).fill(0)
  const sumW = weightsInput.reduce((s, v) => s + Math.max(0, v), 0)
  const weights = sumW > 0
    ? weightsInput.map(v => Math.max(0, v) / sumW)
    : weightsInput.map(() => 1 / count)
  const raw = weights.map(w => w * totalPaisa)
  const base = raw.map(v => Math.floor(v))
  let rem = totalPaisa - base.reduce((s, v) => s + v, 0)
  const order = raw
    .map((v, idx) => ({ idx, frac: v - base[idx] }))
    .sort((a, b) => b.frac - a.frac)
  for (let i = 0; i < order.length && rem > 0; i += 1) {
    base[order[i].idx] += 1
    rem -= 1
  }
  return base.map(p => p / 100)
}

function isValidIsoCalendarDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const d = new Date(`${dateStr}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr
}

export function parseDateRange(rawPeriod, rawFrom, rawTo) {
  const fromStr = String(rawFrom ?? '').trim()
  const toStr = String(rawTo ?? '').trim()
  const hasFrom = fromStr !== ''
  const hasTo = toStr !== ''
  // If either explicit date is supplied, require both to be valid calendar dates with from <= to
  if (hasFrom || hasTo) {
    if (!hasFrom || !hasTo) return null
    if (!isValidIsoCalendarDate(fromStr) || !isValidIsoCalendarDate(toStr)) return null
    if (fromStr > toStr) return null
    const endObj = new Date(`${toStr}T00:00:00Z`)
    endObj.setUTCDate(endObj.getUTCDate() + 1)
    const endDate = endObj.toISOString().slice(0, 10)
    const period = fromStr.slice(0, 7)
    return {
      period,
      fp: formatGstFilingPeriod(period),
      startDate: fromStr,
      endDate,
      fromDate: fromStr,
      toDate: toStr,
    }
  }
  const base = parsePeriodRange(rawPeriod)
  if (!base) return null
  const lastDay = new Date(`${base.endDate}T00:00:00Z`)
  lastDay.setUTCDate(lastDay.getUTCDate() - 1)
  return {
    ...base,
    fromDate: base.startDate,
    toDate: lastDay.toISOString().slice(0, 10),
  }
}

function formatIsoDay(dateVal) {
  const d = new Date(dateVal)
  if (Number.isNaN(d.getTime())) return ''
  // Convert UTC timestamp to Asia/Kolkata calendar date
  const ist = new Date(d.getTime() + (330 * 60 * 1000))
  return ist.toISOString().slice(0, 10)
}

function parsePeriodRange(rawPeriod) {
  const now = new Date()
  const istNow = new Date(now.getTime() + (330 * 60 * 1000))
  const fallback = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, '0')}`
  const trimmed = String(rawPeriod ?? '').trim()
  if (trimmed !== '' && !/^\d{4}-\d{2}$/.test(trimmed)) {
    return null
  }
  const period = trimmed || fallback
  const [yearStr, monthStr] = period.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null
  }
  const startDate = `${period}-01`
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  const endDate = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`
  return { period, fp: formatGstFilingPeriod(period), startDate, endDate }
}

function parseItemsJson(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function formatGstr1Date(dateVal) {
  const d = new Date(dateVal)
  if (Number.isNaN(d.getTime())) return ''
  // Format using Asia/Kolkata calendar day to align with period selection
  const ist = new Date(d.getTime() + (330 * 60 * 1000))
  const dd = String(ist.getUTCDate()).padStart(2, '0')
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = ist.getUTCFullYear()
  return `${dd}-${mm}-${yyyy}`
}

export async function buildGstReportData(workspaceId, range) {
  // Compute UTC timestamps for IST (UTC+05:30) day boundaries so PostgreSQL can use indexes on created_at
  const startUtc = new Date(`${range.startDate}T00:00:00+05:30`).toISOString()
  const endUtc = new Date(`${range.endDate}T00:00:00+05:30`).toISOString()

  // Run all queries on a single pooled connection via querySerial to avoid extra pool.connect/TLS/set_config handshakes
  const [shopRes, billsRes, purchasesRes, uomsRes, prodsRes] = await querySerial([
    {
      text: `SELECT shop_name, gstin, address
             FROM shop_profiles
             WHERE user_id::text = $1::text
             LIMIT 1`,
      params: [workspaceId],
    },
    {
      text: `SELECT b.id, b.bill_number, b.amount, b.discount, b.tax_rate, b.tax_amount, b.status,
                    b.items, b.template_fields, b.created_at,
                    p.name AS customer_name,
                    COALESCE(
                      NULLIF(TRIM(b.template_fields->>'customer_gstin'), ''),
                      NULLIF(TRIM(p.gstin), ''),
                      NULLIF(TRIM(qt.customer_gstin), '')
                    ) AS customer_gstin,
                    p.address AS customer_address
             FROM bills b
             LEFT JOIN people p ON p.id = b.customer_id AND p.user_id::text = b.user_id::text
             LEFT JOIN LATERAL (
               SELECT q.customer_gstin
               FROM quotes q
               WHERE b.order_number IS NOT NULL AND b.order_number <> ''
                 AND q.order_number = b.order_number
                 AND q.user_id::text = b.user_id::text
               ORDER BY q.id DESC
               LIMIT 1
             ) qt ON true
             WHERE b.user_id::text = $1::text
               AND b.created_at >= $2::timestamptz
               AND b.created_at < $3::timestamptz
             ORDER BY b.created_at ASC, b.id ASC`,
      params: [workspaceId, startUtc, endUtc],
    },
    {
      text: `SELECT id, name, official_hsn, stock, buying_price, price_covers, unit, unit_name,
                    COALESCE(package_quantity, 1) AS package_quantity,
                    buyer_name AS supplier_name, buyer_state, created_at
             FROM import_stock
             WHERE user_id::text = $1::text
               AND created_at >= $2::timestamptz
               AND created_at < $3::timestamptz
             ORDER BY id ASC`,
      params: [workspaceId, startUtc, endUtc],
    },
    {
      text: `SELECT code, name, COALESCE(is_bulk, false) AS is_bulk
             FROM uoms
             WHERE user_id::text = $1::text`,
      params: [workspaceId],
    },
    {
      text: `SELECT id, name, official_hsn
             FROM products
             WHERE user_id::text = $1::text`,
      params: [workspaceId],
    },
  ])

  const prodHsnById = new Map()
  const prodHsnByName = new Map()
  for (const p of prodsRes.rows) {
    const h = String(p.official_hsn || '').trim()
    if (!h) continue
    prodHsnById.set(String(p.id), h)
    const nameKey = String(p.name || '').trim().toLowerCase()
    if (nameKey) prodHsnByName.set(nameKey, h)
  }
  const resolveItemOfficialHsn = (item) => {
    const pid = item?.product_id ?? item?.productId ?? item?.id
    if (pid !== undefined && pid !== null && prodHsnById.has(String(pid))) {
      return prodHsnById.get(String(pid))
    }
    const nameKey = String(item?.name || item?.product_name || item?.productName || '').trim().toLowerCase()
    if (nameKey && prodHsnByName.has(nameKey)) {
      return prodHsnByName.get(nameKey)
    }
    const direct = String(item?.official_hsn || '').trim()
    if (direct && !/^SKU-/i.test(direct)) return direct
    return ''
  }

  // Build workspace UOM -> UQC lookup directly from the workspace's `uoms` table
  const workspaceUomMap = new Map()
  const workspaceBaseCodes = new Set()
  const workspaceContainerNames = new Set()
  const setUomKey = (rawKey, mapped) => {
    const key = String(rawKey || '').trim().toLowerCase()
    if (!key) return
    const existing = workspaceUomMap.get(key)
    if (!existing || (existing === 'OTH' && mapped !== 'OTH')) {
      workspaceUomMap.set(key, mapped)
    }
  }
  for (const u of uomsRes.rows) {
    const code = String(u.code || '').trim()
    const name = String(u.name || '').trim()
    const upperCode = code.toUpperCase()
    const mapped = /^[A-Z]{3}$/.test(upperCode) ? upperCode : 'OTH'
    const lowerCode = code.toLowerCase()
    const lowerName = name.toLowerCase()
    if (lowerCode) workspaceBaseCodes.add(lowerCode)
    setUomKey(code, mapped)
    setUomKey(name, mapped)
    const isBulkUom = Boolean(u.is_bulk)
    if (isBulkUom && lowerName && lowerName !== lowerCode) {
      workspaceContainerNames.add(lowerName)
    }
    if (lowerName.length > 3 && lowerName.endsWith('s')) {
      const singular = lowerName.slice(0, -1)
      setUomKey(singular, mapped)
      if (isBulkUom && singular !== lowerCode) workspaceContainerNames.add(singular)
    } else if (lowerName.length > 0 && !lowerName.endsWith('s')) {
      const plural = `${lowerName}s`
      setUomKey(plural, mapped)
      if (isBulkUom && plural !== lowerCode) workspaceContainerNames.add(plural)
    }
  }

  const shop = shopRes.rows[0] || {}
  const sellerGstin = normalizeGstin(shop.gstin)
  const warnings = []

  if (!sellerGstin) {
    warnings.push({
      severity: 'error',
      code: 'MISSING_SELLER_GSTIN',
      message: 'Your shop GSTIN is missing in Settings / Business Profile. Required before filing GSTR-1.',
    })
  } else if (!validateGstin(sellerGstin)) {
    warnings.push({
      severity: 'error',
      code: 'INVALID_SELLER_GSTIN',
      message: `Shop GSTIN "${sellerGstin}" is not a valid 15-character GSTIN.`,
    })
  }

  const b2bMap = new Map()
  const b2clMap = new Map()
  const b2csMap = new Map()
  const hsnMap = new Map()
  const gstInvoices = []
  const dailyMap = new Map()
  const nilByType = new Map()
  let zeroTaxCount = 0
  let zeroTaxAmount = 0
  let unclassifiedZeroTaxCount = 0
  let unclassifiedZeroTaxAmount = 0

  let outputTaxable = 0
  let outputCgst = 0
  let outputSgst = 0
  let outputIgst = 0
  let outputTotalTax = 0
  let cancelledCount = 0
  let activeCount = 0
  let nonGstSkipped = 0
  let docTotalIssued = 0
  let docTotalCancelled = 0
  let docNetIssued = 0
  const docAllBillNumbers = []
  const docSeriesMap = new Map()
  const billNumbers = []
  const invalidBuyerGstins = new Map()

  for (const bill of billsRes.rows) {
    const status = String(bill.status || '').trim().toLowerCase()
    const invNo = String(bill.bill_number || `INV-${bill.id}`)

    // Table 13 (doc_issue) must reflect every issued/cancelled document, grouped by prefix series
    docTotalIssued += 1
    docAllBillNumbers.push(invNo)
    const seriesMatch = /^([A-Za-z]+[-_/]?)/.exec(invNo)
    const seriesKey = (seriesMatch ? seriesMatch[1] : 'OTHER').toUpperCase()
    const series = docSeriesMap.get(seriesKey) || { from: invNo, to: invNo, totnum: 0, cancel: 0, net_issue: 0 }
    if (invNo.localeCompare(series.from, undefined, { numeric: true }) < 0) series.from = invNo
    if (invNo.localeCompare(series.to, undefined, { numeric: true }) > 0) series.to = invNo
    series.totnum += 1
    if (status === 'cancelled') {
      docTotalCancelled += 1
      series.cancel += 1
    } else {
      docNetIssued += 1
      series.net_issue += 1
    }
    docSeriesMap.set(seriesKey, series)

    const taxAmount = round2(bill.tax_amount)
    const taxRate = round2(bill.tax_rate)
    if (taxRate <= 0 && taxAmount <= 0) {
      nonGstSkipped += 1
      if (status !== 'cancelled') {
        const amt = round2(bill.amount)
        zeroTaxCount += 1
        zeroTaxAmount = round2(zeroTaxAmount + amt)
        const zeroTpl = (bill.template_fields && typeof bill.template_fields === 'object') ? bill.template_fields : {}
        const zeroBuyerGstin = normalizeGstin(bill.customer_gstin || zeroTpl.customer_gstin || '')
        const zeroBuyerState =
          zeroTpl.customer_state ||
          zeroTpl.customer_state_code ||
          zeroTpl.customerState ||
          zeroTpl.customerStateCode ||
          zeroTpl.place_of_supply ||
          ''
        const { supplyType: zeroSupplyType } = resolvePlaceOfSupply({
          sellerGstin,
          buyerGstin: zeroBuyerGstin,
          buyerState: zeroBuyerState,
          explicitPlaceOfSupply: zeroTpl.place_of_supply,
        })
        const splyTyKey = `${zeroSupplyType === 'inter' ? 'INTR' : 'INTRA'}${validateGstin(zeroBuyerGstin) ? 'B2B' : 'B2C'}`
        const rawZeroClass = String(
          zeroTpl.zero_tax_type ||
          zeroTpl.supply_classification ||
          zeroTpl.tax_classification ||
          zeroTpl.gst_exemption_type ||
          ''
        ).trim().toLowerCase()
        const bucket = nilByType.get(splyTyKey) || { nil_amt: 0, expt_amt: 0, ngsup_amt: 0 }
        if (rawZeroClass === 'nil' || rawZeroClass === 'nil_rated' || rawZeroClass === 'nil-rated') {
          bucket.nil_amt = round2(bucket.nil_amt + amt)
        } else if (rawZeroClass === 'exempt' || rawZeroClass === 'exempted' || rawZeroClass === 'expt') {
          bucket.expt_amt = round2(bucket.expt_amt + amt)
        } else if (rawZeroClass === 'non_gst' || rawZeroClass === 'non-gst' || rawZeroClass === 'ngsup') {
          bucket.ngsup_amt = round2(bucket.ngsup_amt + amt)
        } else {
          unclassifiedZeroTaxCount += 1
          unclassifiedZeroTaxAmount = round2(unclassifiedZeroTaxAmount + amt)
        }
        nilByType.set(splyTyKey, bucket)

        // Include eligible nil-rated / exempt items in HSN aggregation (not in taxable invoice tables).
        if (rawZeroClass !== 'non_gst' && rawZeroClass !== 'non-gst' && rawZeroClass !== 'ngsup') {
          const zeroItems = parseItemsJson(bill.items)
          const zeroHsnSeg = validateGstin(zeroBuyerGstin) ? 'b2b' : 'b2c'
          const zeroRawLineTotals = zeroItems.map(it => {
            const q = Number(it.qty ?? it.quantity ?? 0)
            const p = Number(it.price ?? it.rate ?? 0)
            const d = Number(it.discount_amount ?? it.discountAmount ?? it.discount ?? 0)
            const explicitTotal = it.line_total ?? it.total
            if (explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== '') {
              return round2(Math.max(0, Number(explicitTotal)))
            }
            return round2(Math.max(0, (q * p) - (Number.isFinite(d) ? d : 0)))
          })
          const zeroLineValues = allocateByWeights(amt, zeroRawLineTotals)
          zeroItems.forEach((item, idx) => {
            const rawQty = Number(item.qty ?? item.quantity ?? 0)
            const pkgQty = Number(item.package_quantity ?? item.packageQuantity ?? 1)
            const itemUnitLower = String(item.unit || '').trim().toLowerCase()
            const isSoldInContainer = Boolean(
              itemUnitLower &&
              workspaceContainerNames.has(itemUnitLower) &&
              !workspaceBaseCodes.has(itemUnitLower)
            )
            const qty = (isSoldInContainer && Number.isFinite(pkgQty) && pkgQty > 1)
              ? round2(rawQty * pkgQty)
              : rawQty
            const lineVal = zeroLineValues[idx] ?? 0
            const hsn = resolveItemOfficialHsn(item)
            if (!hsn || !validateHsnCode(hsn)) {
              const hsnIssue = hsn ? `invalid HSN "${hsn}"` : 'missing HSN code'
              warnings.push({
                severity: zeroHsnSeg === 'b2b' ? 'error' : 'warning',
                code: 'INVALID_HSN',
                billNumber: invNo,
                message: `Bill ${invNo}: Item "${item.name || 'Item'}" has ${hsnIssue}.`,
              })
            }
            const isService = /^99\d*$/.test(hsn)
            const uqcFromUnit = mapUnitToUqc(item.unit, workspaceUomMap)
            const rawUqc = uqcFromUnit !== 'OTH' ? uqcFromUnit : mapUnitToUqc(item.unit_name, workspaceUomMap)
            const uqc = isService ? 'NA' : rawUqc
            const aggQty = isService ? 0 : qty
            const hsnKey = `${zeroHsnSeg}|${hsn || 'MISSING'}|${uqc}|0`
            const entry = hsnMap.get(hsnKey) || {
              segment: zeroHsnSeg,
              hsn_sc: hsn || '',
              desc: String(item.name || '').trim(),
              uqc,
              qty: 0,
              val: 0,
              txval: 0,
              rt: 0,
              iamt: 0,
              camt: 0,
              samt: 0,
              csamt: 0,
              invoiceNumbers: [],
            }
            if (invNo && !entry.invoiceNumbers.includes(invNo)) {
              entry.invoiceNumbers.push(invNo)
            }
            entry.qty = round2(entry.qty + aggQty)
            entry.txval = round2(entry.txval + lineVal)
            entry.val = round2(entry.val + lineVal)
            hsnMap.set(hsnKey, entry)
          })
        }
      }
      continue
    }

    if (status === 'cancelled') {
      cancelledCount += 1
      billNumbers.push(invNo)
      continue
    }
    activeCount += 1
    billNumbers.push(invNo)

    if (invNo.length > 16) {
      warnings.push({
        severity: 'error',
        code: 'INVALID_INV_NUMBER_LENGTH',
        billNumber: invNo,
        message: `Bill ${invNo}: Invoice number exceeds GSTN's 16-character limit (${invNo.length} chars).`,
      })
    }
    if (!/^[A-Za-z0-9/-]+$/.test(invNo)) {
      warnings.push({
        severity: 'error',
        code: 'INVALID_INV_NUMBER_FORMAT',
        billNumber: invNo,
        message: `Bill ${invNo}: Invoice number contains disallowed characters (only letters, digits, "-" and "/" are permitted by GSTN).`,
      })
    }

    const tplFields = (bill.template_fields && typeof bill.template_fields === 'object') ? bill.template_fields : {}
    const buyerGstin = normalizeGstin(bill.customer_gstin || tplFields.customer_gstin || '')
    const buyerState =
      tplFields.customer_state ||
      tplFields.customer_state_code ||
      tplFields.customerState ||
      tplFields.customerStateCode ||
      tplFields.place_of_supply ||
      ''
    const total = round2(bill.amount)
    const taxable = round2(Math.max(0, total - taxAmount))

    const { placeOfSupply, supplyType } = resolvePlaceOfSupply({
      sellerGstin,
      buyerGstin,
      buyerState,
      explicitPlaceOfSupply: tplFields.place_of_supply,
    })

    if (buyerGstin && !validateGstin(buyerGstin)) {
      const isOverride = Boolean(normalizeGstin(tplFields.customer_gstin || '')) && normalizeGstin(tplFields.customer_gstin) === buyerGstin
      const prevBad = invalidBuyerGstins.get(buyerGstin) || { count: 0, hasOverride: false }
      invalidBuyerGstins.set(buyerGstin, {
        count: prevBad.count + 1,
        hasOverride: prevBad.hasOverride || isOverride,
      })
    }

    if (!placeOfSupply) {
      warnings.push({
        severity: 'warning',
        code: 'MISSING_POS',
        billNumber: invNo,
        message: `Bill ${invNo}: Place of supply (state code) could not be determined.`,
      })
    }

    const dayKey = formatIsoDay(bill.created_at)
    const invoicePeriod = dayKey ? dayKey.slice(0, 7) : range.period
    const invoiceType = classifyInvoiceType({
      buyerGstin,
      supplyType,
      invoiceTotal: total,
      period: invoicePeriod,
    })

    const taxSplit = splitGstTax({
      taxableAmount: taxable,
      taxRate,
      taxAmount,
      supplyType,
    })

    let placeOfSupplyLabel = ''
    if (placeOfSupply) {
      const stateName = GST_STATE_CODES[placeOfSupply]
      placeOfSupplyLabel = stateName ? `${placeOfSupply}-${stateName}` : placeOfSupply
    }
    gstInvoices.push({
      id: bill.id,
      billNumber: invNo,
      date: formatGstr1Date(bill.created_at),
      customerName: bill.customer_name || 'General Customer',
      customerGstin: validateGstin(buyerGstin) ? buyerGstin : '',
      placeOfSupply: placeOfSupplyLabel,
      invoiceType,
      supplyType,
      reverseCharge: 'N',
      taxRate,
      taxable,
      cgst: taxSplit.cgst,
      sgst: taxSplit.sgst,
      igst: taxSplit.igst,
      total,
    })

    if (dayKey) {
      const prevDay = dailyMap.get(dayKey) || { date: dayKey, taxable: 0, tax: 0, cgst: 0, sgst: 0, igst: 0, bills: 0, rates: new Set() }
      prevDay.taxable = round2(prevDay.taxable + taxable)
      prevDay.tax = round2(prevDay.tax + taxSplit.taxAmount)
      prevDay.cgst = round2(prevDay.cgst + taxSplit.cgst)
      prevDay.sgst = round2(prevDay.sgst + taxSplit.sgst)
      prevDay.igst = round2(prevDay.igst + taxSplit.igst)
      prevDay.bills += 1
      if (taxRate > 0) prevDay.rates.add(taxRate)
      dailyMap.set(dayKey, prevDay)
    }

    outputTaxable = round2(outputTaxable + taxable)
    outputCgst = round2(outputCgst + taxSplit.cgst)
    outputSgst = round2(outputSgst + taxSplit.sgst)
    outputIgst = round2(outputIgst + taxSplit.igst)
    outputTotalTax = round2(outputTotalTax + taxSplit.taxAmount)

    const posCode = placeOfSupply || '00'
    const invDate = formatGstr1Date(bill.created_at)

    if (invoiceType === 'B2B') {
      const list = b2bMap.get(buyerGstin) || []
      list.push({
        inum: invNo,
        idt: invDate,
        val: total,
        pos: posCode,
        rchrg: 'N',
        inv_typ: 'R',
        itms: [
          {
            num: 1,
            itm_det: {
              txval: taxable,
              rt: taxRate,
              iamt: taxSplit.igst,
              camt: taxSplit.cgst,
              samt: taxSplit.sgst,
              csamt: 0,
            },
          },
        ],
      })
      b2bMap.set(buyerGstin, list)
    } else if (invoiceType === 'B2CL') {
      const list = b2clMap.get(posCode) || []
      list.push({
        inum: invNo,
        idt: invDate,
        val: total,
        itms: [
          {
            num: 1,
            itm_det: {
              txval: taxable,
              rt: taxRate,
              iamt: taxSplit.igst,
              csamt: 0,
            },
          },
        ],
      })
      b2clMap.set(posCode, list)
    } else {
      const key = `${posCode}|${supplyType}|${taxRate}`
      const existing = b2csMap.get(key) || {
        sply_ty: supplyType === 'inter' ? 'INTER' : 'INTRA',
        pos: posCode,
        typ: 'OE',
        rt: taxRate,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0,
      }
      existing.txval = round2(existing.txval + taxable)
      existing.iamt = round2(existing.iamt + taxSplit.igst)
      existing.camt = round2(existing.camt + taxSplit.cgst)
      existing.samt = round2(existing.samt + taxSplit.sgst)
      b2csMap.set(key, existing)
    }

    const items = parseItemsJson(bill.items)
    const hsnSegment = invoiceType === 'B2B' ? 'b2b' : 'b2c'
    const rawLineTotals = items.map(it => {
      const qty = Number(it.qty ?? it.quantity ?? 0)
      const price = Number(it.price ?? it.rate ?? 0)
      const lineDisc = Number(it.discount_amount ?? it.discountAmount ?? it.discount ?? 0)
      const explicitTotal = it.line_total ?? it.total
      if (explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== '') {
        return round2(Math.max(0, Number(explicitTotal)))
      }
      return round2(Math.max(0, (qty * price) - (Number.isFinite(lineDisc) ? lineDisc : 0)))
    })
    const lineTaxables = allocateByWeights(taxable, rawLineTotals)
    const lineIgstList = allocateByWeights(taxSplit.igst, lineTaxables)
    const lineCgstList = allocateByWeights(taxSplit.cgst, lineTaxables)
    const lineSgstList = allocateByWeights(taxSplit.sgst, lineTaxables)
    items.forEach((item, idx) => {
      const hsn = resolveItemOfficialHsn(item)
      if (!hsn || !validateHsnCode(hsn)) {
        const hsnIssue = hsn ? `invalid HSN "${hsn}"` : 'missing HSN code'
        warnings.push({
          severity: invoiceType === 'B2B' ? 'error' : 'warning',
          code: 'INVALID_HSN',
          billNumber: invNo,
          message: `Bill ${invNo}: Item "${item.name || 'Item'}" has ${hsnIssue}.`,
        })
      }
      const rawQty = Number(item.qty ?? item.quantity ?? 0)
      const pkgQty = Number(item.package_quantity ?? item.packageQuantity ?? 1)
      const itemUnitLower = String(item.unit || '').trim().toLowerCase()
      const isSoldInContainer = Boolean(
        itemUnitLower &&
        workspaceContainerNames.has(itemUnitLower) &&
        !workspaceBaseCodes.has(itemUnitLower)
      )
      const qty = (isSoldInContainer && Number.isFinite(pkgQty) && pkgQty > 1)
        ? round2(rawQty * pkgQty)
        : rawQty
      const isService = /^99\d*$/.test(hsn)
      const lineTaxable = lineTaxables[idx]
      const uqcFromUnit = mapUnitToUqc(item.unit, workspaceUomMap)
      const rawUqc = uqcFromUnit !== 'OTH'
        ? uqcFromUnit
        : mapUnitToUqc(item.unit_name, workspaceUomMap)
      const uqc = isService ? 'NA' : rawUqc
      const aggQty = isService ? 0 : qty
      const hsnKey = `${hsnSegment}|${hsn || 'MISSING'}|${uqc}|${taxRate}`
      const lineIgst = lineIgstList[idx] ?? 0
      const lineCgst = lineCgstList[idx] ?? 0
      const lineSgst = lineSgstList[idx] ?? 0
      const lineTaxTotal = round2(lineIgst + lineCgst + lineSgst)

      const entry = hsnMap.get(hsnKey) || {
        segment: hsnSegment,
        hsn_sc: hsn || '',
        desc: String(item.name || '').trim(),
        uqc,
        qty: 0,
        val: 0,
        txval: 0,
        rt: taxRate,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0,
        invoiceNumbers: [],
      }
      if (invNo && !entry.invoiceNumbers.includes(invNo)) {
        entry.invoiceNumbers.push(invNo)
      }
      entry.qty = round2(entry.qty + aggQty)
      entry.txval = round2(entry.txval + lineTaxable)
      entry.val = round2(entry.val + lineTaxable + lineTaxTotal)
      entry.iamt = round2(entry.iamt + lineIgst)
      entry.camt = round2(entry.camt + lineCgst)
      entry.samt = round2(entry.samt + lineSgst)
      hsnMap.set(hsnKey, entry)
    })
  }

  for (const [badGstin, info] of invalidBuyerGstins.entries()) {
    const count = typeof info === 'number' ? info : info.count
    const hasOverride = typeof info === 'object' && Boolean(info.hasOverride)
    const billWord = count === 1 ? 'bill' : 'bills'
    const fixHint = hasOverride
      ? 'Update the invoice customer GSTIN override to classify as B2B.'
      : 'Update it in People to classify as B2B.'
    warnings.push({
      severity: 'warning',
      code: 'INVALID_BUYER_GSTIN',
      message: `Customer GSTIN "${badGstin}" is invalid (affects ${count} GST ${billWord}). ${fixHint}`,
    })
  }

  if (unclassifiedZeroTaxCount > 0) {
    const invWord = unclassifiedZeroTaxCount === 1 ? 'invoice' : 'invoices'
    warnings.push({
      severity: 'error',
      code: 'UNCLASSIFIED_ZERO_TAX',
      message: `${unclassifiedZeroTaxCount} zero-tax ${invWord} (${unclassifiedZeroTaxAmount.toFixed(2)}) lack a nil-rated / exempt / non-GST supply classification. Specify supply classification before filing Table 8.`,
    })
  }

  let purchaseValue = 0
  for (const p of purchasesRes.rows) {
    const qty = Number(p.stock || 0)
    const buyPrice = Number(p.buying_price || 0)
    const rawCovers = Number(p.price_covers || 0)
    const unitNameLower = String(p.unit_name || '').trim().toLowerCase()
    const isContainer = Boolean(unitNameLower) && (isContainerUomName(unitNameLower) || workspaceContainerNames.has(unitNameLower))
    if (rawCovers > 0) {
      const pkgQty = isContainer ? Math.max(1, Number(p.package_quantity || 1)) : 1
      purchaseValue = round2(purchaseValue + (qty * pkgQty * (buyPrice / rawCovers)))
    } else {
      purchaseValue = round2(purchaseValue + (qty * buyPrice))
    }
  }

  const b2b = Array.from(b2bMap.entries()).map(([ctin, inv]) => ({ ctin, inv }))
  const b2cl = Array.from(b2clMap.entries()).map(([pos, inv]) => ({ pos, inv }))
  const b2cs = Array.from(b2csMap.values())
  const hsnSummary = Array.from(hsnMap.values()).map((row, idx) => ({ num: idx + 1, ...row }))
  const dailyTrend = Array.from(dailyMap.values())
    .map(({ rates, ...rest }) => ({
      ...rest,
      rates: Array.from(rates).sort((a, b) => a - b),
    }))
    .sort((a, b) => a.date.localeCompare(b.date))

  const result = {
    period: range.period,
    fromDate: range.fromDate,
    toDate: range.toDate,
    fp: range.fp,
    seller: {
      name: shop.shop_name || '',
      gstin: sellerGstin,
      stateCode: sellerGstin ? sellerGstin.slice(0, 2) : null,
      stateName: sellerGstin && GST_STATE_CODES[sellerGstin.slice(0, 2)] ? GST_STATE_CODES[sellerGstin.slice(0, 2)] : null,
    },
    gstr1: {
      b2b,
      b2cl,
      b2cs,
      hsnSummary,
      invoices: gstInvoices,
      dailyTrend,
      docSummary: {
        totalIssued: docTotalIssued,
        active: activeCount,
        cancelled: docTotalCancelled,
        netIssued: docNetIssued,
        gstCancelled: cancelledCount,
        nonGstSkipped,
        nilCount: zeroTaxCount,
        nilAmount: zeroTaxAmount,
        unclassifiedCount: unclassifiedZeroTaxCount,
        unclassifiedAmount: unclassifiedZeroTaxAmount,
        nilByType: Object.fromEntries(nilByType),
        from: docAllBillNumbers[0] || billNumbers[0] || null,
        to: docAllBillNumbers.at(-1) || billNumbers.at(-1) || null,
        series: Array.from(docSeriesMap.values()).map((s, idx) => ({ num: idx + 1, ...s })),
      },
    },
    gstr3b: {
      outputTaxable,
      outputCgst,
      outputSgst,
      outputIgst,
      outputTotalTax,
      purchaseValue,
      inputItcAvailable: 0,
      netPayable: outputTotalTax,
      note: 'Automatic Input Tax Credit (ITC) calculation is not yet implemented; inputItcAvailable is 0 and netPayable reflects output GST only.',
    },
    validation: {
      ready: warnings.filter(w => w.severity === 'error').length === 0,
      errorCount: warnings.filter(w => w.severity === 'error').length,
      warningCount: warnings.filter(w => w.severity === 'warning').length,
      issues: [
        ...warnings.filter(w => w.severity === 'error'),
        ...warnings.filter(w => w.severity !== 'error'),
      ].slice(0, 50),
    },
  }
  return result
}

/* GET /api/gst/summary?period=YYYY-MM&from=YYYY-MM-DD&to=YYYY-MM-DD */
router.get('/summary', requireBillingAccess, async (req, res) => {
  try {
    const range = parseDateRange(req.query.period, req.query.from, req.query.to)
    if (!range) {
      return res.status(400).json({ error: 'Invalid date range. Expected YYYY-MM-DD.' })
    }
    const report = await buildGstReportData(req.workspaceId, range)
    return res.json(report)
  } catch (err) {
    console.error('[GST Summary Error]', err.message)
    return res.status(500).json({ error: 'Failed to generate GST summary' })
  }
})

export function buildGstr1OfflineJson(report, { includeNonGst = true } = {}) {
  const preserveTaxTotals = (row) => ({ ...row })
  const cleanHsnRow = ({ segment: _seg, invoiceNumbers: _invs, ...rest }, idx) => ({ num: idx + 1, ...preserveTaxTotals(rest) })
  const useSplitHsn = report.period >= '2025-05'
  const mergeHsnRows = (rows) => {
    const merged = new Map()
    for (const row of rows) {
      const key = `${row.hsn_sc}|${row.uqc}|${row.rt}`
      const existing = merged.get(key)
      if (!existing) {
        merged.set(key, { ...row })
      } else {
        existing.qty = round2(existing.qty + Number(row.qty || 0))
        existing.val = round2(existing.val + Number(row.val || 0))
        existing.txval = round2(existing.txval + Number(row.txval || 0))
        existing.iamt = round2(existing.iamt + Number(row.iamt || 0))
        existing.camt = round2(existing.camt + Number(row.camt || 0))
        existing.samt = round2(existing.samt + Number(row.samt || 0))
        existing.csamt = round2(existing.csamt + Number(row.csamt || 0))
      }
    }
    return Array.from(merged.values()).map(r => cleanHsnRow(r))
  }
  const hsnPayload = useSplitHsn
    ? {
      hsn_b2b: report.gstr1.hsnSummary.filter(r => r.segment === 'b2b').map(r => cleanHsnRow(r)),
      hsn_b2c: report.gstr1.hsnSummary.filter(r => r.segment !== 'b2b').map(r => cleanHsnRow(r)),
    }
    : {
      data: mergeHsnRows(report.gstr1.hsnSummary),
    }
  return {
    gstin: report.seller.gstin || '',
    fp: report.fp,
    version: 'GST3.1.6',
    hash: 'hash',
    b2b: report.gstr1.b2b,
    b2cl: report.gstr1.b2cl,
    b2cs: report.gstr1.b2cs.map(preserveTaxTotals),
    ...(includeNonGst && report.gstr1.docSummary.nilCount > 0 ? {
      nil: {
        inv: Object.entries(report.gstr1.docSummary.nilByType || {})
          .map(([splyTy, val]) => {
            if (val && typeof val === 'object') {
              return {
                sply_ty: splyTy,
                nil_amt: round2(val.nil_amt || 0),
                expt_amt: round2(val.expt_amt || 0),
                ngsup_amt: round2(val.ngsup_amt || 0),
              }
            }
            return {
              sply_ty: splyTy,
              nil_amt: round2(val || 0),
              expt_amt: 0,
              ngsup_amt: 0,
            }
          })
          .filter(row => row.nil_amt > 0 || row.expt_amt > 0 || row.ngsup_amt > 0),
      },
    } : {}),
    hsn: hsnPayload,
    doc_issue: {
      doc_det: report.gstr1.docSummary.totalIssued > 0 ? [
        {
          doc_num: 1,
          docs: Array.isArray(report.gstr1.docSummary.series) && report.gstr1.docSummary.series.length > 0
            ? report.gstr1.docSummary.series
            : [
              {
                num: 1,
                from: report.gstr1.docSummary.from,
                to: report.gstr1.docSummary.to,
                totnum: report.gstr1.docSummary.totalIssued,
                cancel: report.gstr1.docSummary.cancelled,
                net_issue: report.gstr1.docSummary.netIssued,
              },
            ],
        },
      ] : [],
    },
  }
}

/* GET /api/gst/gstr1-json?period=YYYY-MM&from=YYYY-MM-DD&to=YYYY-MM-DD */
router.get('/gstr1-json', requireBillingAccess, async (req, res) => {
  try {
    const range = parseDateRange(req.query.period, req.query.from, req.query.to)
    if (!range) {
      return res.status(400).json({ error: 'Invalid date range. Expected YYYY-MM-DD.' })
    }
    if (range.fromDate.slice(0, 7) !== range.toDate.slice(0, 7)) {
      return res.status(400).json({
        error: 'GSTR-1 JSON export requires a single filing month. Select From and To dates within the same month.',
      })
    }
    const includeNonGst = String(req.query.includeNonGst ?? 'true').toLowerCase() !== 'false'
    const report = await buildGstReportData(req.workspaceId, range)
    const offlineJson = buildGstr1OfflineJson(report, { includeNonGst })
    const fileName = includeNonGst
      ? `GSTR1_${report.fp}.json`
      : `GSTR1_${report.fp}_taxable.json`
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    return res.send(JSON.stringify(offlineJson, null, 2))
  } catch (err) {
    console.error('[GSTR-1 JSON Export Error]', err.message)
    return res.status(500).json({ error: 'Failed to export GSTR-1 JSON' })
  }
})

const HSN_MASTER_CACHE_TTL_MS = 60_000
const HSN_MASTER_REDIS_KEY = 'gst:hsn_master_meta_v1'
let hsnMasterCacheGen = 0
let hsnMasterCache = { exists: null, totalCount: 0, meta: null, cachedAt: 0 }

/* GET /api/gst/hsn-search?q=...&searchBy=byCode|byDesc&category=goods|services&limit=30 */
router.get('/hsn-search', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim()
    const searchBy = req.query.searchBy === 'byCode' ? 'byCode' : 'byDesc'
    const category = req.query.category === 'services' ? 'services' : 'goods'
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 50)

    const cacheExpired = !hsnMasterCache.cachedAt || (Date.now() - hsnMasterCache.cachedAt > HSN_MASTER_CACHE_TTL_MS)
    if (hsnMasterCache.exists === null || cacheExpired) {
      const startGen = hsnMasterCacheGen
      let fromRedis = null
      try {
        const raw = await redis.get(HSN_MASTER_REDIS_KEY)
        if (raw) fromRedis = typeof raw === 'string' ? JSON.parse(raw) : raw
      } catch { }
      if (fromRedis && typeof fromRedis.exists === 'boolean') {
        if (startGen === hsnMasterCacheGen) {
          hsnMasterCache = { ...fromRedis, cachedAt: Date.now() }
        }
      } else {
        const nextCache = { exists: false, totalCount: 0, meta: null, cachedAt: Date.now() }
        const existsRes = await query(`SELECT to_regclass('public.hsn_sac_master') IS NOT NULL AS exists`)
        nextCache.exists = Boolean(existsRes.rows[0]?.exists)
        if (nextCache.exists) {
          const countRes = await query(`SELECT COUNT(*)::int AS cnt FROM hsn_sac_master`)
          nextCache.totalCount = countRes.rows[0]?.cnt || 0
          const metaExists = await query(`SELECT to_regclass('public.hsn_sac_meta') IS NOT NULL AS exists`)
          if (metaExists.rows[0]?.exists) {
            const metaRes = await query(`SELECT file_name, row_count, file_created_at, file_modified_at, uploaded_at FROM hsn_sac_meta WHERE id = 1`)
            if (metaRes.rows[0]) {
              const m = metaRes.rows[0]
              nextCache.meta = {
                fileName: m.file_name || 'HSN_SAC.xlsx',
                rowCount: m.row_count || nextCache.totalCount,
                fileCreatedAt: m.file_created_at || null,
                fileModifiedAt: m.file_modified_at || null,
                uploadedAt: m.uploaded_at || null,
              }
            }
          }
        }
        if (startGen === hsnMasterCacheGen) {
          hsnMasterCache = nextCache
          redis.set(HSN_MASTER_REDIS_KEY, JSON.stringify({ exists: nextCache.exists, totalCount: nextCache.totalCount, meta: nextCache.meta }), { ex: 300 }).catch(() => { })
        }
      }
    }
    if (!hsnMasterCache.exists || hsnMasterCache.totalCount === 0) {
      return res.json({ matches: [], totalCount: 0, meta: hsnMasterCache.meta })
    }
    const totalCount = hsnMasterCache.totalCount

    let sql
    let params
    if (!q) {
      sql = `SELECT code, description, category FROM hsn_sac_master WHERE category = $1 ORDER BY LENGTH(code) ASC, code ASC LIMIT $2`
      params = [category, limit]
    } else if (searchBy === 'byCode') {
      const codeQuery = q.replace(/\D/g, '')
      if (!codeQuery) return res.json({ matches: [], totalCount, meta: hsnMasterCache.meta })
      sql = `SELECT code, description, category FROM hsn_sac_master WHERE category = $1 AND code LIKE $2 ORDER BY LENGTH(code) ASC, code ASC LIMIT $3`
      params = [category, `${codeQuery}%`, limit]
    } else {
      sql = `SELECT code, description, category FROM hsn_sac_master WHERE category = $1 AND description ILIKE $2 ORDER BY LENGTH(code) DESC, code ASC LIMIT $3`
      params = [category, `%${q}%`, limit]
    }

    const rowsRes = await query(sql, params)
    const matches = rowsRes.rows.map(r => ({
      code: r.code,
      chapter: r.code.slice(0, 2),
      description: r.description,
      category: r.category,
    }))
    return res.json({ matches, totalCount, meta: hsnMasterCache.meta })
  } catch (err) {
    console.error('[HSN Search Error]', err.message)
    return res.status(500).json({ error: 'Failed to search HSN/SAC codes' })
  }
})

/* POST /api/gst/hsn-master/upload — Load official GST portal HSN_SAC.xlsx into PostgreSQL */
router.post('/hsn-master/upload', requireAuth, async (req, res) => {
  try {
    const role = String(req?.memberRole || '').trim().toLowerCase()
    const isAdminOrOwner = !req?.memberRole || role === 'owner' || role === 'admin'
    if (!isAdminOrOwner) {
      return res.status(403).json({ error: 'Forbidden: Only workspace Owners or Admins can upload HSN_SAC.xlsx. Please ask your Admin to upload it.' })
    }
    const allowlist = String(process.env.HSN_ADMIN_EMAILS || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
    const callerEmail = String(req?.user?.email || '').trim().toLowerCase()
    if (allowlist.length > 0 && (!callerEmail || !allowlist.includes(callerEmail))) {
      return res.status(403).json({ error: 'Forbidden: Only authorized administrators can replace the shared HSN/SAC catalog.' })
    }
    const fileBase64 = String(req.body?.fileBase64 || '')
    const fileName = String(req.body?.fileName || 'HSN_SAC.xlsx').trim().slice(0, 120) || 'HSN_SAC.xlsx'
    if (!fileBase64) {
      return res.status(400).json({ error: 'Missing HSN_SAC.xlsx file payload.' })
    }
    const buf = Buffer.from(fileBase64, 'base64')
    if (buf.length === 0 || buf.length > 20 * 1024 * 1024) {
      return res.status(400).json({ error: 'Invalid file size (must be under 20 MB).' })
    }
    const { rows, meta: parsedMeta } = parseOfficialHsnXlsxWithMeta(buf)
    if (rows.length === 0) {
      return res.status(400).json({ error: 'No valid HSN/SAC rows found in the uploaded .xlsx file.' })
    }

    const client = await pool.connect()
    try {
      // Schema, indexes, and RLS policies for hsn_sac_master & hsn_sac_meta are managed in backend/init-db.js.
      await client.query('BEGIN')
      // Transaction-local bypass so FORCE ROW LEVEL SECURITY allows the admin upload without affecting other queries.
      await client.query(`SELECT set_config('app.bypass_rls', 'on', true)`)
      const codes = rows.map(r => r.code)
      // Upsert + prune stale codes instead of TRUNCATE to avoid ACCESS EXCLUSIVE lock blocking live searches.
      await client.query(
        `INSERT INTO hsn_sac_master (code, description, category, updated_at)
         SELECT u.code, u.description, u.category, NOW()
         FROM UNNEST($1::varchar[], $2::text[], $3::varchar[]) AS u(code, description, category)
         ON CONFLICT (code) DO UPDATE
           SET description = EXCLUDED.description, category = EXCLUDED.category, updated_at = NOW()`,
        [codes, rows.map(r => r.description), rows.map(r => r.category)]
      )
      await client.query(
        `DELETE FROM hsn_sac_master WHERE NOT (code = ANY($1::varchar[]))`,
        [codes]
      )
      await client.query(
        `INSERT INTO hsn_sac_meta (id, file_name, row_count, file_created_at, file_modified_at, uploaded_at)
         VALUES (1, $1, $2, $3, $4, NOW())
         ON CONFLICT (id) DO UPDATE
           SET file_name = EXCLUDED.file_name,
               row_count = EXCLUDED.row_count,
               file_created_at = EXCLUDED.file_created_at,
               file_modified_at = EXCLUDED.file_modified_at,
               uploaded_at = NOW()`,
        [fileName, rows.length, parsedMeta.fileCreatedAt, parsedMeta.fileModifiedAt]
      )
      await client.query('COMMIT')
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => { })
      throw txErr
    } finally {
      client.release()
    }

    const meta = {
      fileName,
      rowCount: rows.length,
      fileCreatedAt: parsedMeta.fileCreatedAt,
      fileModifiedAt: parsedMeta.fileModifiedAt,
      uploadedAt: new Date().toISOString(),
    }
    hsnMasterCacheGen += 1
    hsnMasterCache = { exists: true, totalCount: rows.length, meta, cachedAt: Date.now() }
    redis.set(HSN_MASTER_REDIS_KEY, JSON.stringify({ exists: true, totalCount: rows.length, meta }), { ex: 300 }).catch(() => { })
    return res.json({ count: rows.length, meta })
  } catch (err) {
    console.error('[HSN Master Upload Error]', err.message)
    return res.status(500).json({ error: err.message || 'Failed to import HSN_SAC.xlsx' })
  }
})

/* POST /api/gst/classify-zero-tax — Bulk-classify unclassified zero-tax invoices in the selected date range */
router.post('/classify-zero-tax', requireBillingWriteAccess, async (req, res) => {
  try {
    const classification = String(req.body?.classification || '').trim().toLowerCase()
    if (!['nil_rated', 'exempt', 'non_gst'].includes(classification)) {
      return res.status(400).json({ error: 'Classification must be nil_rated, exempt, or non_gst.' })
    }
    const range = parseDateRange(req.body?.period, req.body?.from, req.body?.to)
    if (!range) {
      return res.status(400).json({ error: 'Invalid date range. Expected YYYY-MM-DD.' })
    }
    const startUtc = new Date(`${range.startDate}T00:00:00+05:30`).toISOString()
    const endUtc = new Date(`${range.endDate}T00:00:00+05:30`).toISOString()

    const result = await query(
      `UPDATE bills
       SET template_fields = (
         CASE WHEN jsonb_typeof(template_fields) = 'object' THEN template_fields ELSE '{}'::jsonb END
       ) || jsonb_build_object(
         'supply_classification', $1::text,
         'zero_tax_type', $1::text
       )
       WHERE user_id::text = $2::text
         AND created_at >= $3::timestamptz
         AND created_at < $4::timestamptz
         AND COALESCE(LOWER(status), '') <> 'cancelled'
         AND COALESCE(tax_rate, 0) <= 0
         AND COALESCE(tax_amount, 0) <= 0
         AND LOWER(TRIM(COALESCE(
           NULLIF(TRIM(template_fields->>'zero_tax_type'), ''),
           NULLIF(TRIM(template_fields->>'supply_classification'), ''),
           NULLIF(TRIM(template_fields->>'tax_classification'), ''),
           NULLIF(TRIM(template_fields->>'gst_exemption_type'), ''),
           ''
         ))) NOT IN ('nil', 'nil_rated', 'nil-rated', 'exempt', 'exempted', 'expt', 'non_gst', 'non-gst', 'ngsup')`,
      [classification, req.workspaceId, startUtc, endUtc]
    )
    await clearBillingCache(req.workspaceId).catch(() => { })
    return res.json({ updated: result.rowCount || 0, classification })
  } catch (err) {
    console.error('[GST Classify Zero-Tax Error]', err.message)
    return res.status(500).json({ error: 'Failed to classify zero-tax invoices' })
  }
})

export default router
