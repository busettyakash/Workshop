import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached, withTimeout } from '../lib/fastCache.js'
import { isContainerUomName, resolvePackageQuantity } from '../lib/packageQuantity.js'
import {
  resolveHistoryDeductionBaseQty,
  resolveLineBaseQty,
  formatSalesQtyLabels
} from '../lib/salesReportQty.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

let salesReportIndexesPromise = null
function ensureSalesReportIndexes() {
  if (!salesReportIndexesPromise) {
    salesReportIndexesPromise = (async () => {
      try {
        const idxCheck = await query(`
          SELECT COUNT(*) AS cnt FROM pg_indexes
          WHERE schemaname = 'public'
            AND indexname IN (
              'idx_import_stock_user_created_at',
              'idx_import_stock_user_created_at_text',
              'idx_import_stock_payments_user_import_text',
              'idx_stock_history_sales_lookup',
              'idx_stock_history_sales_lookup_text',
              'idx_bills_user_created_at_text',
              'idx_bill_items_bill_id',
              'idx_products_user_name_lower'
            )
        `)
        if (Number(idxCheck.rows[0]?.cnt) === 8) return
        await Promise.all([
          query('CREATE INDEX IF NOT EXISTS idx_import_stock_user_created_at ON import_stock (user_id, created_at DESC)'),
          query('CREATE INDEX IF NOT EXISTS idx_import_stock_user_created_at_text ON import_stock ((user_id::text), created_at DESC)'),
          query('CREATE INDEX IF NOT EXISTS idx_import_stock_payments_user_import_text ON import_stock_payments ((user_id::text), import_stock_id)'),
          query('CREATE INDEX IF NOT EXISTS idx_stock_history_sales_lookup ON product_stock_history (user_id, source, change_type, created_at, product_id)'),
          query('CREATE INDEX IF NOT EXISTS idx_stock_history_sales_lookup_text ON product_stock_history ((user_id::text), source, change_type, created_at, product_id)'),
          query('CREATE INDEX IF NOT EXISTS idx_bills_user_created_at_text ON bills ((user_id::text), created_at DESC)'),
          query('CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items (bill_id)'),
          query('CREATE INDEX IF NOT EXISTS idx_products_user_name_lower ON products ((user_id::text), (LOWER(TRIM(name))))')
        ])
      } catch (err) {
        salesReportIndexesPromise = null
        console.warn('[Reports] Sales report index setup failed:', err.message)
      }
    })()
  }
  return salesReportIndexesPromise
}

router.use((_req, _res, next) => {
  void ensureSalesReportIndexes()
  next()
})

router.get('/sales', async (req, res) => {
  const userId = req.workspaceId
  const { from, to, status, _t } = req.query
  const start = from || new Date(Date.now() - 30 * 86400000).toISOString()
  const end = to || new Date().toISOString()
  const statusFilter = (status && status !== 'all') ? status : null
  const cacheKey = !_t ? `reports:sales:${userId}:${start}:${end}:${status || 'all'}` : null
  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 100)
      if (cached) return res.json(cached)
    }
    const { rows } = await query(
      `SELECT (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS date,
              COUNT(*) AS order_count,
              COALESCE(SUM(amount),0) AS total_revenue
       FROM bills
       WHERE user_id = $1
         AND created_at BETWEEN $2 AND $3
         AND ($4::text IS NULL OR status = $4)
       GROUP BY (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date ORDER BY date ASC`,
      [userId, start, end, statusFilter]
    )
    if (cacheKey) void setCached(redis, cacheKey, rows, 60)
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/reports/dashboard — KPI summary */
router.get('/dashboard', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `reports:dashboard:${userId}`
  try {
    const cached = await getCached(redis, cacheKey, 100)
    if (cached) return res.json(cached)

    const [sales, products, customers, unpaid] = await Promise.all([
      query(`SELECT COALESCE(SUM(amount),0) AS today FROM bills WHERE user_id = $1 AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date`, [userId]),
      query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE stock < 5) AS low_stock FROM products WHERE user_id = $1`, [userId]),
      query(`SELECT COUNT(*) AS total FROM people WHERE user_id = $1`, [userId]),
      query(`SELECT COUNT(*) AS count, COALESCE(SUM(amount),0) AS amount FROM bills WHERE status='unpaid' AND user_id = $1`, [userId]),
    ])
    const payload = {
      today_sales: Number.parseFloat(sales.rows[0].today),
      total_products: Number.parseInt(products.rows[0].total),
      low_stock: Number.parseInt(products.rows[0].low_stock),
      total_customers: Number.parseInt(customers.rows[0].total),
      unpaid_count: Number.parseInt(unpaid.rows[0].count),
      unpaid_amount: Number.parseFloat(unpaid.rows[0].amount),
    }
    void setCached(redis, cacheKey, payload, 60)
    res.json(payload)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/reports/top-products */
router.get('/top-products', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `reports:top-products:${userId}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      `SELECT p.name, COALESCE(NULLIF(TRIM(p.category), ''), 'Others') AS category, 
              COALESCE(NULLIF(TRIM(p.unit), ''), 'units') AS uom,
              SUM(bi.quantity) AS units_sold, SUM(bi.quantity * bi.price) AS revenue
       FROM bill_items bi JOIN products p ON bi.product_id = p.id
       JOIN bills b ON bi.bill_id = b.id
       WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
       GROUP BY p.id, p.name, p.category, p.unit ORDER BY revenue DESC LIMIT 15`,
      [userId]
    )
    void setCached(redis, cacheKey, rows, 120)
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/reports/top-customers */
router.get('/top-customers', async (req, res) => {
  const userId = req.workspaceId
  const cacheKey = `reports:top-customers:${userId}`
  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const { rows } = await query(
      `SELECT COALESCE(NULLIF(TRIM(c.name), ''), 'Walking Customer') AS name, 
              MAX(COALESCE(c.email, '—')) AS email, 
              COUNT(DISTINCT b.id) AS orders, 
              COALESCE(SUM(b.amount), 0) AS total_spent
       FROM bills b
       LEFT JOIN people c ON b.customer_id = c.id
       WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
       GROUP BY COALESCE(NULLIF(TRIM(c.name), ''), 'Walking Customer')
       ORDER BY total_spent DESC LIMIT 15`,
      [userId]
    )
    void setCached(redis, cacheKey, rows, 120)
    res.json(rows)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

const COLOR_PALETTE = [
  '#10b981', // emerald
  '#f59e0b', // amber
  '#3b82f6', // blue
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#f97316', // orange
  '#64748b', // slate
]

function buildLast7DaysBuckets(d) {
  const buckets = []
  for (let i = 6; i >= 0; i--) {
    const past = new Date(d)
    past.setDate(past.getDate() - i)
    const iso = past.toISOString().slice(0, 10)
    const label = past.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
    buckets.push({ key: iso, label, type: 'day', dateStr: iso })
  }
  return {
    buckets,
    dateBounds: { customStart: null, customEnd: null, daysBack: 6, monthsBack: null },
    groupBy: 'day'
  }
}

function buildLast30DaysBuckets(d) {
  const buckets = []
  for (let i = 4; i >= 0; i--) {
    const startD = new Date(d)
    startD.setDate(startD.getDate() - (i * 6 + 5))
    const endD = new Date(d)
    endD.setDate(endD.getDate() - (i * 6))
    const label = startD.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' - ' + endD.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
    buckets.push({
      key: `r_${i}`,
      label,
      type: 'range',
      startDateStr: startD.toISOString().slice(0, 10),
      endDateStr: endD.toISOString().slice(0, 10)
    })
  }
  return {
    buckets,
    dateBounds: { customStart: null, customEnd: null, daysBack: 29, monthsBack: null },
    groupBy: 'day'
  }
}

function buildCustomBuckets(d, startDate, endDate) {
  const s = startDate ? new Date(startDate) : new Date(d.getTime() - 6 * 86400000)
  const e = endDate ? new Date(endDate) : new Date(d)
  const startIso = s.toISOString().slice(0, 10)
  const endIso = e.toISOString().slice(0, 10)
  const diffDays = Math.max(1, Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1)

  if (diffDays <= 31) {
    const buckets = []
    for (let cur = new Date(s); cur <= e; cur = new Date(cur.getTime() + 86400000)) {
      const iso = cur.toISOString().slice(0, 10)
      const label = cur.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
      buckets.push({ key: iso, label, type: 'day', dateStr: iso })
    }
    return {
      buckets,
      dateBounds: { customStart: startIso, customEnd: endIso, daysBack: null, monthsBack: null },
      groupBy: 'day'
    }
  }

  const buckets = []
  const endMonth = new Date(e.getFullYear(), e.getMonth(), 1)
  for (let cur = new Date(s.getFullYear(), s.getMonth(), 1); cur <= endMonth; cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1)) {
    const num = cur.getMonth() + 1
    const year = cur.getFullYear()
    const label = cur.toLocaleString('default', { month: 'short' }) + ' ' + year
    buckets.push({ key: `${year}-${num}`, label, num, year, type: 'month' })
  }
  return {
    buckets,
    dateBounds: { customStart: startIso, customEnd: endIso, daysBack: null, monthsBack: null },
    groupBy: 'month'
  }
}

function buildMonthSpanBuckets(d, dayFilter) {
  let count = d.getMonth() + 1
  let monthsBack = 11
  if (dayFilter === 'Last 3 months') {
    count = 3
    monthsBack = 2
  } else if (dayFilter === 'Last 6 months') {
    count = 6
    monthsBack = 5
  }
  const buckets = []
  for (let i = count - 1; i >= 0; i--) {
    const past = new Date(d.getFullYear(), d.getMonth() - i, 1)
    const num = past.getMonth() + 1
    const year = past.getFullYear()
    const label = past.toLocaleString('default', { month: 'short' }) + ' ' + year
    buckets.push({ key: `${year}-${num}`, label, num, year, type: 'month' })
  }
  return {
    buckets,
    dateBounds: { customStart: null, customEnd: null, daysBack: null, monthsBack },
    groupBy: 'month'
  }
}

function buildTimeBuckets(dayFilter, anchorDate = new Date(), startDate = '', endDate = '') {
  const d = anchorDate instanceof Date && !Number.isNaN(anchorDate.getTime()) ? anchorDate : new Date()

  if (dayFilter === 'Last 7 days') return buildLast7DaysBuckets(d)
  if (dayFilter === 'Last 30 days') return buildLast30DaysBuckets(d)
  if (dayFilter === 'Custom date' || dayFilter === 'Custom range' || dayFilter === 'Custom Date' || (startDate && endDate)) {
    return buildCustomBuckets(d, startDate, endDate)
  }
  return buildMonthSpanBuckets(d, dayFilter)
}

async function getDistinctCategories(userId) {
  const catCacheKey = `reports:categories:${userId}`
  const cached = await getCached(redis, catCacheKey, 150)
  if (cached) return cached

  const catRes = await query(
    `SELECT DISTINCT TRIM(p.category) AS category
     FROM products p
     WHERE (p.user_id::text = $1::text OR p.user_id = 'default-user' OR $1 = 'default-user')
       AND p.category IS NOT NULL AND TRIM(p.category) != ''
     ORDER BY TRIM(p.category) ASC`,
    [userId]
  )
  const cats = catRes.rows.map(r => r.category).filter(Boolean)

  const categoryColors = {}
  cats.forEach((cat, idx) => {
    categoryColors[cat] = COLOR_PALETTE[idx % COLOR_PALETTE.length]
  })

  const series = cats.map(cat => ({
    key: cat.toLowerCase().replace(/[^a-z0-9]/g, '_'),
    label: cat,
    color: categoryColors[cat] || '#10b981'
  }))

  const result = { cats, categoryColors, series }
  void setCached(redis, catCacheKey, result, 300)
  return result
}

function resolveStatusValue(statusFilter) {
  const s = String(statusFilter || '').toLowerCase().trim()
  if (s === 'paid' || s === 'paid only') return 'paid'
  if (s === 'unpaid' || s === 'unpaid only' || s === 'pending') return 'unpaid'
  return null
}

function resolveCustomerFilterValues(customerFilter) {
  const hasCustomerFilter = Boolean(customerFilter && customerFilter !== 'All Customers')
  if (!hasCustomerFilter) return { isWalkIn: false, customerName: null }
  const lower = customerFilter.toLowerCase()
  if (lower.includes('walk') || lower.includes('general')) {
    return { isWalkIn: true, customerName: null }
  }
  return { isWalkIn: false, customerName: customerFilter }
}

async function queryBarData({ timeConfig, series, params }) {
  const { buckets, groupBy } = timeConfig

  const barRes = groupBy === 'day'
    ? await query(
      `SELECT
           (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date::text AS date_str,
           COALESCE(NULLIF(TRIM(p.category), ''), 'Others') AS category,
           COALESCE(SUM(bi.quantity * bi.price), 0) AS category_revenue,
           COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS category_revenue_with_gst
         FROM bills b
         JOIN bill_items bi ON bi.bill_id = b.id
         LEFT JOIN products p ON bi.product_id = p.id
         LEFT JOIN people c ON b.customer_id = c.id
         LEFT JOIN (
           SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
           FROM bill_items bi2
           JOIN bills b2 ON b2.id = bi2.bill_id
           WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
           GROUP BY bi2.bill_id
         ) bt ON bt.bill_id = b.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND (
             CASE
               WHEN $2::date IS NOT NULL AND $3::date IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
               WHEN $4::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($4::integer, 0)))
               WHEN $5::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($5::integer, 0)))
               ELSE TRUE
             END
           )
           AND ($6::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
           AND ($7::text IS NULL OR c.name = $7 OR c.name ILIKE $7)
           AND ($8::text IS NULL OR p.name = $8 OR p.name ILIKE $8)
           AND ($9::text IS NULL OR b.status = $9)
         GROUP BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, COALESCE(NULLIF(TRIM(p.category), ''), 'Others')`,
      params
    )
    : await query(
      `SELECT
           EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS month_num,
           EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS year_num,
           COALESCE(NULLIF(TRIM(p.category), ''), 'Others') AS category,
           COALESCE(SUM(bi.quantity * bi.price), 0) AS category_revenue,
           COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS category_revenue_with_gst
         FROM bills b
         JOIN bill_items bi ON bi.bill_id = b.id
         LEFT JOIN products p ON bi.product_id = p.id
         LEFT JOIN people c ON b.customer_id = c.id
         LEFT JOIN (
           SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
           FROM bill_items bi2
           JOIN bills b2 ON b2.id = bi2.bill_id
           WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
           GROUP BY bi2.bill_id
         ) bt ON bt.bill_id = b.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND (
             CASE
               WHEN $2::date IS NOT NULL AND $3::date IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
               WHEN $4::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($4::integer, 0)))
               WHEN $5::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($5::integer, 0)))
               ELSE TRUE
             END
           )
           AND ($6::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
           AND ($7::text IS NULL OR c.name = $7 OR c.name ILIKE $7)
           AND ($8::text IS NULL OR p.name = $8 OR p.name ILIKE $8)
           AND ($9::text IS NULL OR b.status = $9)
         GROUP BY EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')), EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')), COALESCE(NULLIF(TRIM(p.category), ''), 'Others')`,
      params
    )

  const barDataMap = {}
  buckets.forEach(b => {
    const entry = { label: b.label, total_without_gst: 0, total_with_gst: 0 }
    series.forEach(s => {
      entry[s.key] = 0
      entry[`${s.key}_with_gst`] = 0
    })
    barDataMap[b.key] = entry
  })

  barRes.rows.forEach(r => {
    const rawCat = r.category || 'Others'
    const seriesKey = rawCat.toLowerCase().replace(/[^a-z0-9]/g, '_')
    const rev = Number.parseFloat(r.category_revenue) || 0
    const revWithGst = Number.parseFloat(r.category_revenue_with_gst) || rev

    if (groupBy === 'day') {
      const rowDate = r.date_str
      buckets.forEach(b => {
        const matches = (b.type === 'day' && b.dateStr === rowDate) || (b.type === 'range' && rowDate >= b.startDateStr && rowDate <= b.endDateStr)

        if (matches && barDataMap[b.key]) {
          const sKey = barDataMap[b.key][seriesKey] !== undefined ? seriesKey : 'others'
          barDataMap[b.key][sKey] = (barDataMap[b.key][sKey] || 0) + Math.round(rev)
          barDataMap[b.key][`${sKey}_with_gst`] = (barDataMap[b.key][`${sKey}_with_gst`] || 0) + Math.round(revWithGst)
          barDataMap[b.key].total_without_gst += Math.round(rev)
          barDataMap[b.key].total_with_gst += Math.round(revWithGst)
        }
      })
    } else {
      const m = Number.parseInt(r.month_num, 10)
      const y = Number.parseInt(r.year_num, 10)
      const key = `${y}-${m}`
      if (barDataMap[key]) {
        const sKey = barDataMap[key][seriesKey] !== undefined ? seriesKey : 'others'
        barDataMap[key][sKey] = (barDataMap[key][sKey] || 0) + Math.round(rev)
        barDataMap[key][`${sKey}_with_gst`] = (barDataMap[key][`${sKey}_with_gst`] || 0) + Math.round(revWithGst)
        barDataMap[key].total_without_gst += Math.round(rev)
        barDataMap[key].total_with_gst += Math.round(revWithGst)
      }
    }
  })

  return {
    barData: buckets.map(b => barDataMap[b.key]),
    barRows: barRes.rows
  }
}

async function queryDonutData({ params, categoryColors }) {
  const donutRes = await query(
    `SELECT 
       COALESCE(NULLIF(TRIM(p.category), ''), 'Others') AS label,
       COUNT(DISTINCT b.id) AS count,
       COALESCE(SUM(bi.quantity * bi.price), 0) AS total_revenue,
       COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS total_revenue_with_gst
     FROM bills b
     JOIN bill_items bi ON bi.bill_id = b.id
     LEFT JOIN products p ON bi.product_id = p.id
     LEFT JOIN people c ON b.customer_id = c.id
     LEFT JOIN (
       SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
       FROM bill_items bi2
       JOIN bills b2 ON b2.id = bi2.bill_id
       WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
       GROUP BY bi2.bill_id
     ) bt ON bt.bill_id = b.id
     WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
       AND (
         CASE
           WHEN $2::date IS NOT NULL AND $3::date IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
           WHEN $4::integer IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($4::integer, 0)))
           WHEN $5::integer IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($5::integer, 0)))
           ELSE TRUE
         END
       )
       AND ($6::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
       AND ($7::text IS NULL OR c.name = $7 OR c.name ILIKE $7)
       AND ($8::text IS NULL OR p.name = $8 OR p.name ILIKE $8)
       AND ($9::text IS NULL OR b.status = $9)
     GROUP BY COALESCE(NULLIF(TRIM(p.category), ''), 'Others')
     ORDER BY count DESC`,
    params
  )
  const totalCount = donutRes.rows.reduce((sum, r) => sum + Number.parseInt(r.count, 10), 0)

  return donutRes.rows.map(r => {
    const cnt = Number.parseInt(r.count, 10)
    const pct = totalCount > 0 ? Math.round((cnt / totalCount) * 100) : 0
    const rev = Number.parseFloat(r.total_revenue) || 0
    const revWithGst = Number.parseFloat(r.total_revenue_with_gst) || rev
    return {
      label: r.label,
      count: cnt,
      revenue: rev,
      revenue_with_gst: revWithGst,
      pct,
      color: categoryColors[r.label] || '#64748b'
    }
  })
}

function computeTooltipData(buckets, barData, series) {
  const tooltipData = []
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i]
    const dataEntry = barData[i] || {}

    let topCategory = 'N/A'
    let maxRev = -1
    let revenueWithoutGst = 0
    let revenueWithGst = 0

    series.forEach(s => {
      const rev = Number(dataEntry[s.key]) || 0
      const revGst = Number(dataEntry[`${s.key}_with_gst`]) || rev
      revenueWithoutGst += rev
      revenueWithGst += revGst
      if (rev > maxRev && rev > 0) {
        maxRev = rev
        topCategory = s.label
      }
    })

    const gstAmount = Math.max(0, revenueWithGst - revenueWithoutGst)
    const revenueUSD = revenueWithoutGst / 83.0

    let change = '+0%'
    if (i > 0) {
      const prevData = barData[i - 1] || {}
      let prevRevenue = 0
      series.forEach(s => {
        prevRevenue += Number(prevData[s.key]) || 0
      })
      if (prevRevenue > 0) {
        const diffPct = ((revenueWithoutGst - prevRevenue) / prevRevenue) * 100
        const sign = diffPct >= 0 ? '+' : ''
        change = `${sign}${Math.round(diffPct)}%`
      }
    }

    tooltipData.push({
      month: b.label,
      product: topCategory,
      inr: '₹' + Math.round(revenueWithoutGst).toLocaleString('en-IN'),
      inrWithGst: '₹' + Math.round(revenueWithGst).toLocaleString('en-IN'),
      withoutGst: Math.round(revenueWithoutGst),
      withGst: Math.round(revenueWithGst),
      gstAmount: Math.round(gstAmount),
      gstFormatted: '₹' + Math.round(gstAmount).toLocaleString('en-IN'),
      usd: 'USD ' + Math.round(revenueUSD).toLocaleString('en-US'),
      change
    })
  }
  return tooltipData
}

/* GET /api/reports/business-metrics — Dynamic metrics for the charts */
router.get('/business-metrics', async (req, res) => {
  const userId = req.workspaceId
  const { dayFilter = 'Last 30 days', customerFilter = 'All Customers', productFilter = 'All Products', statusFilter = 'All Bills', startDate = '', endDate = '' } = req.query
  const cacheKey = `reports:bm:${userId}:${dayFilter}:${customerFilter}:${productFilter}:${statusFilter}:${startDate}:${endDate}`

  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const timeConfig = buildTimeBuckets(dayFilter, new Date(), startDate, endDate)
    const statusValue = resolveStatusValue(statusFilter)
    const { isWalkIn, customerName } = resolveCustomerFilterValues(customerFilter)
    const productName = (productFilter && productFilter !== 'All Products') ? productFilter : null
    const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds

    const params = [userId, customStart, customEnd, daysBack, monthsBack, isWalkIn, customerName, productName, statusValue]

    const { categoryColors, series } = await getDistinctCategories(userId)

    const [{ barData }, donutData] = await Promise.all([
      queryBarData({ timeConfig, series, params }),
      queryDonutData({ params, categoryColors })
    ])

    const tooltipData = computeTooltipData(timeConfig.buckets, barData, series)
    const result = { series, barData, donutData, tooltipData }

    void setCached(redis, cacheKey, result, 120)
    res.json(result)
  } catch (err) {
    console.error('[BUSINESS METRICS ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

function buildCategorySeries(allCategoryProducts, productFilter) {
  const isProductFiltered = Boolean(productFilter && productFilter !== 'All Products')
  const filteredProds = isProductFiltered
    ? allCategoryProducts.filter(p => p.name.toLowerCase() === productFilter.toLowerCase())
    : allCategoryProducts

  const series = (filteredProds.length > 0 ? filteredProds : allCategoryProducts).map((prod) => {
    const originalIdx = allCategoryProducts.findIndex(p => p.id === prod.id)
    return {
      key: `prod_${prod.id}`,
      id: prod.id,
      label: prod.name,
      unit: prod.unit,
      color: COLOR_PALETTE[Math.max(originalIdx, 0) % COLOR_PALETTE.length]
    }
  })

  return { isProductFiltered, filteredProds, series }
}

function buildCategoryBreakdownParams(userId, category, customerFilter, productFilter, isProductFiltered, timeConfig, statusFilter) {
  const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds
  const { isWalkIn, customerName } = resolveCustomerFilterValues(customerFilter)
  const productName = isProductFiltered ? productFilter : null
  const statusValue = resolveStatusValue(statusFilter)
  return [userId, category, customStart, customEnd, daysBack, monthsBack, isWalkIn, customerName, productName, statusValue]
}

function aggregateCategoryBarRows(rows, buckets, groupBy, series) {
  const barDataMap = {}
  buckets.forEach(b => {
    const entry = { label: b.label, total_without_gst: 0, total_with_gst: 0 }
    series.forEach(s => {
      entry[s.key] = 0
      entry[`${s.key}_with_gst`] = 0
    })
    barDataMap[b.key] = entry
  })

  rows.forEach(r => {
    const seriesKey = `prod_${r.product_id}`
    const rev = Number.parseFloat(r.product_revenue) || 0
    const revWithGst = Number.parseFloat(r.product_revenue_with_gst) || rev

    if (groupBy === 'day') {
      const rowDate = r.date_str
      buckets.forEach(b => {
        const matches = (b.type === 'day' && b.dateStr === rowDate) || (b.type === 'range' && rowDate >= b.startDateStr && rowDate <= b.endDateStr)
        if (matches && barDataMap[b.key]?.[seriesKey] !== undefined) {
          barDataMap[b.key][seriesKey] = (barDataMap[b.key][seriesKey] || 0) + Math.round(rev)
          barDataMap[b.key][`${seriesKey}_with_gst`] = (barDataMap[b.key][`${seriesKey}_with_gst`] || 0) + Math.round(revWithGst)
          barDataMap[b.key].total_without_gst += Math.round(rev)
          barDataMap[b.key].total_with_gst += Math.round(revWithGst)
        }
      })
    } else {
      const m = Number.parseInt(r.month_num, 10)
      const y = Number.parseInt(r.year_num, 10)
      const key = `${y}-${m}`
      if (barDataMap[key]?.[seriesKey] !== undefined) {
        barDataMap[key][seriesKey] = (barDataMap[key][seriesKey] || 0) + Math.round(rev)
        barDataMap[key][`${seriesKey}_with_gst`] = (barDataMap[key][`${seriesKey}_with_gst`] || 0) + Math.round(revWithGst)
        barDataMap[key].total_without_gst += Math.round(rev)
        barDataMap[key].total_with_gst += Math.round(revWithGst)
      }
    }
  })

  return buckets.map(b => barDataMap[b.key])
}

async function queryCategoryBarData({ timeConfig, series, params }) {
  const { buckets, groupBy } = timeConfig
  const barRes = groupBy === 'day'
    ? await query(
      `SELECT
           (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date::text AS date_str,
           p.id AS product_id,
           p.name AS product_name,
           COALESCE(SUM(bi.quantity), 0) AS units_sold,
           COALESCE(SUM(bi.quantity * bi.price), 0) AS product_revenue,
           COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS product_revenue_with_gst
         FROM bills b
         JOIN bill_items bi ON bi.bill_id = b.id
         JOIN products p ON bi.product_id = p.id
         LEFT JOIN people c ON b.customer_id = c.id
         LEFT JOIN (
           SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
           FROM bill_items bi2
           JOIN bills b2 ON b2.id = bi2.bill_id
           WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
           GROUP BY bi2.bill_id
         ) bt ON bt.bill_id = b.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND COALESCE(NULLIF(TRIM(p.category), ''), 'Others') ILIKE $2
           AND (
             CASE
               WHEN $3::date IS NOT NULL AND $4::date IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3::date AND $4::date
               WHEN $5::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($5::integer, 0)))
               WHEN $6::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($6::integer, 0)))
               ELSE TRUE
             END
           )
           AND ($7::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
           AND ($8::text IS NULL OR c.name = $8 OR c.name ILIKE $8)
           AND ($9::text IS NULL OR p.name = $9 OR p.name ILIKE $9)
           AND ($10::text IS NULL OR b.status = $10)
         GROUP BY (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, p.id, p.name`,
      params
    )
    : await query(
      `SELECT
           EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS month_num,
           EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS year_num,
           p.id AS product_id,
           p.name AS product_name,
           COALESCE(SUM(bi.quantity), 0) AS units_sold,
           COALESCE(SUM(bi.quantity * bi.price), 0) AS product_revenue,
           COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS product_revenue_with_gst
         FROM bills b
         JOIN bill_items bi ON bi.bill_id = b.id
         JOIN products p ON bi.product_id = p.id
         LEFT JOIN people c ON b.customer_id = c.id
         LEFT JOIN (
           SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
           FROM bill_items bi2
           JOIN bills b2 ON b2.id = bi2.bill_id
           WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
           GROUP BY bi2.bill_id
         ) bt ON bt.bill_id = b.id
         WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
           AND COALESCE(NULLIF(TRIM(p.category), ''), 'Others') ILIKE $2
           AND (
             CASE
               WHEN $3::date IS NOT NULL AND $4::date IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3::date AND $4::date
               WHEN $5::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($5::integer, 0)))
               WHEN $6::integer IS NOT NULL
                 THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($6::integer, 0)))
               ELSE TRUE
             END
           )
           AND ($7::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
           AND ($8::text IS NULL OR c.name = $8 OR c.name ILIKE $8)
           AND ($9::text IS NULL OR p.name = $9 OR p.name ILIKE $9)
           AND ($10::text IS NULL OR b.status = $10)
         GROUP BY EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')), EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')), p.id, p.name`,
      params
    )
  return aggregateCategoryBarRows(barRes.rows, buckets, groupBy, series)
}

async function queryCategoryDonutData({ params, isProductFiltered, filteredProds, series }) {
  const donutRes = await query(
    `SELECT 
       p.id AS product_id,
       p.name AS label,
       COALESCE(NULLIF(TRIM(p.unit), ''), 'pcs') AS unit,
       COALESCE(p.package_quantity, 1) AS package_quantity,
       COALESCE(p.package_quantity, 1) AS bag_weight,
       COUNT(DISTINCT b.id) AS count,
       COALESCE(SUM(bi.quantity), 0) AS total_units,
       COALESCE(SUM(CASE WHEN COALESCE(p.package_quantity, 1) > 1 AND bi.price >= p.price * 0.5 THEN bi.quantity ELSE 0 END), 0) AS total_bags,
       COALESCE(SUM(CASE WHEN COALESCE(p.package_quantity, 1) > 1 AND bi.price < p.price * 0.5 THEN bi.quantity ELSE 0 END), 0) AS total_loose_kg,
       COALESCE(SUM(CASE 
         WHEN COALESCE(p.package_quantity, 1) > 1 AND bi.price >= p.price * 0.5 THEN bi.quantity * COALESCE(p.package_quantity, 1) 
         WHEN COALESCE(p.package_quantity, 1) > 1 AND bi.price < p.price * 0.5 THEN bi.quantity 
         ELSE bi.quantity 
       END), 0) AS total_weight_kg,
       COALESCE(SUM(bi.quantity * bi.price), 0) AS total_revenue,
       COALESCE(SUM(CASE WHEN bt.subtotal > 0 THEN (bi.quantity * bi.price) * (b.amount / bt.subtotal) ELSE (bi.quantity * bi.price) END), 0) AS total_revenue_with_gst
     FROM bills b
     JOIN bill_items bi ON bi.bill_id = b.id
     JOIN products p ON bi.product_id = p.id
     LEFT JOIN people c ON b.customer_id = c.id
     LEFT JOIN (
       SELECT bi2.bill_id, NULLIF(SUM(bi2.quantity * bi2.price), 0) AS subtotal
       FROM bill_items bi2
       JOIN bills b2 ON b2.id = bi2.bill_id
       WHERE (b2.user_id::text = $1::text OR b2.user_id = 'default-user' OR $1 = 'default-user')
       GROUP BY bi2.bill_id
     ) bt ON bt.bill_id = b.id
     WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
       AND COALESCE(NULLIF(TRIM(p.category), ''), 'Others') ILIKE $2
       AND (
         CASE
           WHEN $3::date IS NOT NULL AND $4::date IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $3::date AND $4::date
           WHEN $5::integer IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($5::integer, 0)))
           WHEN $6::integer IS NOT NULL
             THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($6::integer, 0)))
           ELSE TRUE
         END
       )
       AND ($7::boolean = false OR b.customer_id IS NULL OR c.name ILIKE '%walk%' OR c.name IS NULL)
       AND ($8::text IS NULL OR c.name = $8 OR c.name ILIKE $8)
       AND ($9::text IS NULL OR p.name = $9 OR p.name ILIKE $9)
       AND ($10::text IS NULL OR b.status = $10)
     GROUP BY p.id, p.name, p.unit, COALESCE(p.package_quantity, 1), p.price
     ORDER BY total_revenue DESC`,
    params
  )
  const totalRevAll = donutRes.rows.reduce((sum, r) => sum + Number.parseFloat(r.total_revenue || 0), 0)

  if (donutRes.rows.length === 0 && isProductFiltered && filteredProds.length > 0) {
    const selProd = filteredProds[0]
    const matchedSeries = series.find(s => String(s.id) === String(selProd.id))
    return {
      donutRes,
      totalRevAll,
      donutData: [{
        id: selProd.id,
        label: selProd.name,
        unit: selProd.unit,
        package_quantity: 1,
        bag_weight: 1,
        count: 0,
        units_sold: 0,
        total_bags: 0,
        total_loose_kg: 0,
        total_weight_kg: 0,
        revenue: 0,
        revenue_with_gst: 0,
        pct: 0,
        color: matchedSeries ? matchedSeries.color : COLOR_PALETTE[0]
      }]
    }
  }

  const donutData = donutRes.rows.map((r, idx) => {
    const rev = Number.parseFloat(r.total_revenue) || 0
    const revWithGst = Number.parseFloat(r.total_revenue_with_gst) || rev
    const pct = totalRevAll > 0 ? Math.round((rev / totalRevAll) * 100) : 0
    const matchedSeries = series.find(s => String(s.id) === String(r.product_id))
    const pkgQty = Number.parseFloat(r.package_quantity ?? r.bag_weight) || 1
    const totalWeight = Number.parseFloat(r.total_weight_kg) || 0
    const totalBags = Number.parseFloat(r.total_bags) || 0
    const totalLoose = Number.parseFloat(r.total_loose_kg) || 0

    return {
      id: r.product_id,
      label: r.label,
      unit: r.unit,
      package_quantity: pkgQty,
      bag_weight: pkgQty,
      count: Number.parseInt(r.count, 10),
      units_sold: Number.parseFloat(r.total_units) || 0,
      total_bags: totalBags,
      total_loose_kg: totalLoose,
      total_weight_kg: totalWeight,
      revenue: rev,
      revenue_with_gst: revWithGst,
      pct,
      color: matchedSeries ? matchedSeries.color : COLOR_PALETTE[idx % COLOR_PALETTE.length]
    }
  })

  return { donutRes, totalRevAll, donutData }
}

/* GET /api/reports/category-breakdown — Product-level breakdown for a specific category */
router.get('/category-breakdown', async (req, res) => {
  const userId = req.workspaceId
  const { category = 'Grains', dayFilter = 'Last 7 days', customerFilter = 'All Customers', productFilter = 'All Products', statusFilter = 'All Bills', startDate = '', endDate = '' } = req.query
  const cacheKey = `reports:cat-breakdown:${userId}:${category}:${dayFilter}:${customerFilter}:${productFilter}:${statusFilter}:${startDate}:${endDate}`

  try {
    const cached = await getCached(redis, cacheKey, 200)
    if (cached) return res.json(cached)

    const timeConfig = buildTimeBuckets(dayFilter, new Date(), startDate, endDate)

    // 1. Get ALL distinct products in this category
    const allProdRes = await query(
      `SELECT DISTINCT p.id, p.name, COALESCE(NULLIF(TRIM(p.unit), ''), 'pcs') AS unit
       FROM products p
       WHERE (p.user_id::text = $1::text OR p.user_id = 'default-user' OR $1 = 'default-user')
         AND COALESCE(NULLIF(TRIM(p.category), ''), 'Others') ILIKE $2
       ORDER BY p.name ASC`,
      [userId, category]
    )

    const allCategoryProducts = allProdRes.rows
    const { isProductFiltered, filteredProds, series } = buildCategorySeries(allCategoryProducts, productFilter)
    const params = buildCategoryBreakdownParams(userId, category, customerFilter, productFilter, isProductFiltered, timeConfig, statusFilter)

    const [barData, { donutRes, totalRevAll, donutData }] = await Promise.all([
      queryCategoryBarData({ timeConfig, series, params }),
      queryCategoryDonutData({ params, isProductFiltered, filteredProds, series })
    ])

    const tooltipData = computeTooltipData(timeConfig.buckets, barData, series)

    const result = {
      category,
      series,
      allCategoryProducts: allCategoryProducts.map(p => p.name),
      barData,
      donutData,
      tooltipData,
      totalRevenue: totalRevAll,
      totalOrders: donutRes.rows.reduce((sum, r) => sum + Number.parseInt(r.count, 10), 0),
      totalUnits: donutRes.rows.reduce((sum, r) => sum + Number.parseFloat(r.total_units, 10), 0),
      totalProductsCount: allCategoryProducts.length
    }

    void setCached(redis, cacheKey, result, 120)
    res.json(result)
  } catch (err) {
    console.error('[CATEGORY BREAKDOWN ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

function getRateTone(val, highThreshold, midThreshold) {
  if (val >= highThreshold) return 'green'
  if (val >= midThreshold) return 'amber'
  return 'red'
}

const KOLKATA_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

function resolveKolkataBucketKey(createdAt, groupBy, buckets) {
  if (!createdAt) return null
  const dt = new Date(createdAt)
  if (Number.isNaN(dt.getTime())) return null
  const dateStr = KOLKATA_DAY_FMT.format(dt)
  if (groupBy === 'day') {
    const found = buckets.find(b =>
      (b.type === 'day' && b.dateStr === dateStr)
      || (b.type === 'range' && dateStr >= b.startDateStr && dateStr <= b.endDateStr)
    )
    return found ? found.key : null
  }
  const [yStr, mStr] = dateStr.split('-')
  return `${Number.parseInt(yStr, 10)}-${Number.parseInt(mStr, 10)}`
}

async function buildBillingOverview(userId, timeConfig) {
  const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds
  const params = [userId, customStart, customEnd, daysBack, monthsBack]
  const { buckets, groupBy } = timeConfig

  const billsRes = await query(
    `WITH filtered_bills AS (
       SELECT b.id, b.bill_number, b.order_number, b.amount, COALESCE(b.discount, 0) AS discount,
              COALESCE(b.status, 'unpaid') AS status, b.due_date, b.paid_at, b.created_at,
              b.customer_id
       FROM bills b
       WHERE (b.user_id::text = $1::text OR b.user_id = 'default-user' OR $1 = 'default-user')
         AND (
           CASE
             WHEN $2::date IS NOT NULL AND $3::date IS NOT NULL
               THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
             WHEN $4::integer IS NOT NULL
               THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($4::integer, 0)))
             WHEN $5::integer IS NOT NULL
               THEN (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($5::integer, 0)))
             ELSE TRUE
           END
         )
     ),
     bi_agg AS (
       SELECT bi.bill_id,
              SUM(bi.quantity * bi.price) AS subtotal,
              MAX(NULLIF(TRIM(p.category), '')) AS primary_category
       FROM bill_items bi
       JOIN filtered_bills fb ON fb.id = bi.bill_id
       LEFT JOIN products p ON bi.product_id = p.id
       GROUP BY bi.bill_id
     ),
     open_q AS (
       SELECT COUNT(*)::int AS open_quotes
       FROM quotes q
       WHERE (q.user_id::text = $1::text OR q.user_id = 'default-user' OR $1 = 'default-user')
         AND LOWER(COALESCE(q.status, 'draft')) NOT IN ('accepted', 'declined', 'rejected')
     )
     SELECT fb.id, fb.bill_number, fb.order_number, fb.amount, fb.discount,
            fb.status, fb.due_date, fb.paid_at, fb.created_at, fb.customer_id,
            COALESCE(NULLIF(TRIM(c.name), ''), 'Walk-in Customer') AS customer_name,
            COALESCE(c.company, c.company_name, '') AS customer_company,
            COALESCE(ba.subtotal, fb.amount) AS net_amount,
            COALESCE(ba.primary_category, 'General') AS primary_category,
            oq.open_quotes
     FROM open_q oq
     LEFT JOIN filtered_bills fb ON true
     LEFT JOIN people c ON fb.customer_id = c.id
     LEFT JOIN bi_agg ba ON ba.bill_id = fb.id
     ORDER BY
       CASE WHEN LOWER(COALESCE(fb.status, 'unpaid')) <> 'paid' THEN 0 ELSE 1 END ASC,
       fb.created_at DESC`,
    params
  )

  const openQuotesCount = Number.parseInt(billsRes.rows?.[0]?.open_quotes, 10) || 0
  const bills = (billsRes.rows || []).filter(b => b.id !== null)

  let grossRevenue = 0
  let netRevenue = 0
  let paidAmount = 0
  let unpaidAmount = 0
  let totalDiscount = 0
  let paidCount = 0
  let unpaidCount = 0
  const customerSet = new Set()
  const accountSpreadMap = new Map()
  const bucketMap = {}
  buckets.forEach(b => {
    bucketMap[b.key] = { label: b.label, barA: 0, barB: 0, barC: 0, pct: 0 }
  })

  const tableRows = []

  for (const b of bills) {
    const amt = Number.parseFloat(b.amount) || 0
    const netAmt = Number.parseFloat(b.net_amount) || amt
    const disc = Number.parseFloat(b.discount) || 0
    const isPaid = String(b.status || '').toLowerCase() === 'paid'
    const dueStr = b.due_date ? new Date(b.due_date).toISOString().slice(0, 10) : null

    grossRevenue += amt
    netRevenue += netAmt
    totalDiscount += disc
    customerSet.add(b.customer_name)

    if (isPaid) {
      paidAmount += amt
      paidCount += 1
    } else {
      unpaidAmount += amt
      unpaidCount += 1
    }

    const bucketKey = resolveKolkataBucketKey(b.created_at, groupBy, buckets)
    if (bucketKey && bucketMap[bucketKey]) {
      if (isPaid) bucketMap[bucketKey].barA += Math.round(amt)
      else bucketMap[bucketKey].barB += Math.round(amt)
    }

    const accKey = b.customer_id ? `cid:${b.customer_id}` : `name:${b.customer_name}`
    if (!accountSpreadMap.has(accKey)) {
      accountSpreadMap.set(accKey, { total_billed: 0, paid_amount: 0, has_unpaid: false })
    }
    const accEntry = accountSpreadMap.get(accKey)
    accEntry.total_billed += amt
    if (isPaid) accEntry.paid_amount += amt
    else accEntry.has_unpaid = true

    if (tableRows.length < 300) {
      tableRows.push({
        id: b.id,
        ref: b.bill_number || `INV-${b.id}`,
        secondary: b.primary_category || 'General',
        account: b.customer_name,
        primaryValue: Math.round(amt),
        secondaryValue: isPaid ? 0 : Math.round(amt),
        status: isPaid ? 'Paid' : 'Unpaid',
        extraMetric: Math.round(disc),
        dateLabel: dueStr || (b.created_at ? new Date(b.created_at).toISOString().slice(0, 10) : '—')
      })
    }
  }

  const monthlySeries = buckets.map(b => {
    const entry = bucketMap[b.key]
    const total = entry.barA + entry.barB
    entry.pct = total > 0 ? Math.round((entry.barA / total) * 100) : 0
    return entry
  })

  const spreadBuckets = [
    { label: '< 50%', count: 0, tone: 'amber' },
    { label: '50–80%', count: 0, tone: 'amber' },
    { label: '80–99%', count: 0, tone: 'green' },
    { label: '100% Paid', count: 0, tone: 'green' },
    { label: 'Has Unpaid', count: 0, tone: 'red' }
  ]
  for (const r of accountSpreadMap.values()) {
    const pct = r.total_billed > 0 ? (r.paid_amount / r.total_billed) * 100 : 100
    if (r.has_unpaid) spreadBuckets[4].count += 1
    else if (pct < 50) spreadBuckets[0].count += 1
    else if (pct < 80) spreadBuckets[1].count += 1
    else if (pct < 100) spreadBuckets[2].count += 1
    else spreadBuckets[3].count += 1
  }

  const totalBills = bills.length
  const gstAmount = Math.max(0, grossRevenue - netRevenue)
  const collectionRate = grossRevenue > 0 ? Number(((paidAmount / grossRevenue) * 100).toFixed(1)) : 0
  const periodDivisor = Math.max(buckets.length, 1)

  return {
    summary: {
      card1: {
        title: 'Billed value',
        leftLabel: 'Gross (with GST)',
        leftValue: Math.round(grossRevenue),
        leftSub: `${totalBills} total bills`,
        rightLabel: 'Net (without GST)',
        rightValue: Math.round(netRevenue),
        rightSub: 'Before tax & charges',
        footerText: `${customerSet.size} active customer account${customerSet.size === 1 ? '' : 's'}`
      },
      card2: {
        title: 'Collected revenue',
        value: Math.round(paidAmount),
        sub: `${paidCount} paid bills · ${customerSet.size} accounts`,
        metrics: [
          { label: 'Paid', value: Math.round(paidAmount), format: 'currency', tone: 'neutral' },
          { label: 'Unpaid', value: Math.round(unpaidAmount), format: 'currency', tone: unpaidAmount > 0 ? 'red' : 'neutral' },
          { label: 'Discounts', value: Math.round(totalDiscount), format: 'currency', tone: 'neutral' },
          { label: 'GST Tax', value: Math.round(gstAmount), format: 'currency', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Billing health',
        value: totalBills,
        sub: 'Invoices by payment status',
        metrics: [
          { label: 'Paid', value: paidCount, format: 'number', tone: 'green' },
          { label: 'Unpaid', value: unpaidCount, format: 'number', tone: unpaidCount > 0 ? 'red' : 'neutral' },
          { label: 'Avg bill', value: totalBills > 0 ? Math.round(grossRevenue / totalBills) : 0, format: 'currency', tone: 'neutral' },
          { label: 'Open quotes', value: openQuotesCount, format: 'number', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Collection rate',
        pct: collectionRate,
        sub: 'Paid share of total billed amount',
        tone: getRateTone(collectionRate, 80, 50),
        leftLabel: 'Avg / period',
        leftValue: Math.round(grossRevenue / periodDivisor),
        rightLabel: 'Healthy range',
        rightValue: '80–100%'
      }
    },
    monthlyChart: {
      title: 'Billed vs collected by period',
      subtitle: 'Paid next to unpaid · collection % on top',
      legend: [
        { key: 'barA', label: 'Paid', color: '#8baac9' },
        { key: 'barB', label: 'Unpaid', color: '#fc5c5c' }
      ],
      data: monthlySeries
    },
    spreadChart: {
      title: 'Collection spread',
      subtitle: 'Accounts per collection tier',
      legend: [
        { label: 'Under-collected (<80%)', color: '#f5b82e' },
        { label: 'Healthy (80–100%)', color: '#89dd8d' },
        { label: 'Has unpaid', color: '#fb5656' }
      ],
      data: spreadBuckets
    },
    table: {
      title: 'Bills needing action',
      subtitle: `Unpaid first, then paid · ${tableRows.length} invoices`,
      tabs: [
        { key: 'All', label: 'All', count: tableRows.length },
        { key: 'Unpaid', label: 'Unpaid', count: unpaidCount },
        { key: 'Paid', label: 'Paid', count: paidCount }
      ],
      columns: ['Bill', 'Category', 'Customer', 'Billed', 'Unpaid', 'Status', 'Discount', 'Date / Due'],
      rows: tableRows
    }
  }
}

function resolveInventoryPackMeta(rawUnit) {
  const raw = String(rawUnit || '').trim()
  const u = raw.toLowerCase()
  const unitCode = ['lit', 'lite', 'liter', 'liters', 'litre', 'litres'].includes(u) ? 'ltr' : raw

  if (['bag', 'bags'].includes(u)) {
    return { normalizedUnit: raw, name: 'Bag', plural: 'Bags', looseShort: 'kgs' }
  }
  if (['kg', 'kgs', 'kilogram', 'kilograms', 'ton', 'tons', 'quintal', 'qtl'].includes(u)) {
    return { normalizedUnit: raw, name: 'Bag', plural: 'Bags', looseShort: u.startsWith('k') ? raw : '' }
  }
  if (['g', 'gm', 'gram', 'grams'].includes(u)) {
    return { normalizedUnit: raw, name: 'Pack', plural: 'Packs', looseShort: raw || 'g' }
  }
  if (['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l'].some(k => u.includes(k))) {
    return { normalizedUnit: unitCode, name: 'Drum', plural: 'Drums', looseShort: unitCode || 'ltr' }
  }
  if (['ml', 'milliliter', 'milliliters'].includes(u)) {
    return { normalizedUnit: raw, name: 'Bottle', plural: 'Bottles', looseShort: raw || 'ml' }
  }
  if (['meters', 'meter', 'mtr', 'mtrs', 'm'].some(k => u.includes(k))) {
    return { normalizedUnit: raw, name: 'Roll', plural: 'Rolls', looseShort: raw || 'mtr' }
  }
  if (['ft', 'feet', 'foot'].includes(u)) {
    return { normalizedUnit: raw, name: 'Bundle', plural: 'Bundles', looseShort: 'ft' }
  }
  if (['box', 'boxes', 'pack', 'pkt', 'ctn', 'carton'].includes(u)) {
    return { normalizedUnit: raw, name: 'Box', plural: 'Boxes', looseShort: 'pcs' }
  }
  if (['doz', 'dozen'].includes(u)) {
    return { normalizedUnit: raw, name: 'Dozen', plural: 'Dozen', looseShort: 'doz' }
  }
  return { normalizedUnit: unitCode, name: 'Pack', plural: 'Packs', looseShort: unitCode }
}

function resolveCustomUnitNameForms(unitName) {
  const clean = String(unitName || '').trim()
  if (!clean) return null
  const low = clean.toLowerCase()
  const irregular = {
    box: ['Box', 'Boxes'],
    boxes: ['Box', 'Boxes'],
    dozen: ['Dozen', 'Dozen'],
    pcs: ['Piece', 'Pieces'],
    pieces: ['Piece', 'Pieces'],
    piece: ['Piece', 'Pieces']
  }
  if (irregular[low]) return { singular: irregular[low][0], plural: irregular[low][1] }
  if (low.endsWith('s') && low.length > 2) {
    return { singular: clean.slice(0, -1), plural: clean }
  }
  return { singular: clean, plural: clean }
}

function formatInventoryStockLabels(stock, bagWeight, unit, looseKg, unitName = '') {
  const numericStock = Number.parseFloat(stock) || 0
  const bw = Number.parseFloat(bagWeight) || 1
  const loose = Math.round((Number.parseFloat(looseKg) || 0) * 100) / 100
  const meta = resolveInventoryPackMeta(unit)
  const customForms = resolveCustomUnitNameForms(unitName)

  if ((isContainerUomName(unitName) && bw > 1) || loose > 0) {
    const fullPacks = Math.floor(numericStock)
    const derivedLoose = loose > 0 ? loose : Math.max(0, Math.round((numericStock - fullPacks) * bw * 100) / 100)
    const totalBaseLeft = Math.round(((fullPacks * Math.max(bw, 1)) + derivedLoose) * 100) / 100
    const singular = customForms?.singular || meta.name
    const plural = customForms?.plural || meta.plural
    const packLabel = fullPacks === 1 ? singular : plural

    let qtyLabel = `0 ${packLabel}`
    if (fullPacks > 0 && derivedLoose > 0) {
      qtyLabel = `${fullPacks} ${packLabel} ${derivedLoose} ${meta.looseShort}`
    } else if (fullPacks > 0) {
      qtyLabel = `${fullPacks} ${packLabel}`
    } else if (derivedLoose > 0) {
      qtyLabel = `${derivedLoose} ${meta.looseShort}`
    }

    return {
      qtyLabel,
      looseVal: derivedLoose,
      looseLabel: `${derivedLoose} ${meta.looseShort}`,
      totalBaseLeft,
      stockDetailLabel: `${totalBaseLeft.toLocaleString('en-IN')} ${meta.looseShort} left`
    }
  }

  let scalarUnitLabel = meta.normalizedUnit
  if (customForms) {
    scalarUnitLabel = Number(numericStock) === 1 ? customForms.singular : customForms.plural
  }

  return {
    qtyLabel: `${numericStock} ${scalarUnitLabel}`,
    looseVal: 0,
    looseLabel: `0 ${meta.looseShort}`,
    totalBaseLeft: numericStock,
    stockDetailLabel: ''
  }
}

async function buildInventoryOverview(userId) {
  const { rows: prods } = await query(
    `SELECT id, name, COALESCE(NULLIF(TRIM(sku), ''), NULLIF(TRIM(hsn_code), ''), '—') AS sku_ref,
            COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') AS category,
            COALESCE(price, 0) AS price, COALESCE(stock, 0) AS stock,
            COALESCE(package_quantity, 1) AS package_quantity,
            COALESCE(package_quantity, 1) AS bag_weight,
            COALESCE(loose_kg, 0) AS loose_kg, COALESCE(NULLIF(TRIM(unit), ''), 'pcs') AS unit,
            unit_name,
            COALESCE(status, 'active') AS prod_status, updated_at
     FROM products
     WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
       AND COALESCE(status, 'active') = 'active'
     ORDER BY stock ASC, updated_at DESC
     LIMIT 400`,
    [userId]
  )

  const { rows: salesHistory } = await query(
    `SELECT product_id, source, COALESCE(qty_change, 0) AS qty_change, notes
     FROM product_stock_history
     WHERE user_id::text = $1::text
       AND change_type = 'deducted'
       AND source IN ('Bill', 'Quote')`,
    [userId]
  )
  const soldByProductId = new Map()
  const productsById = new Map(prods.map(product => [String(product.id), product]))
  for (const sale of salesHistory) {
    if (!sale.product_id) continue
    const key = String(sale.product_id)
    const current = soldByProductId.get(key) || { bill: 0, quote: 0 }
    const sourceKey = String(sale.source || '').toLowerCase() === 'quote' ? 'quote' : 'bill'
    const resolved = resolveHistoryDeductionBaseQty(sale, productsById.get(key))
    current[sourceKey] += resolved.baseQty
    soldByProductId.set(key, current)
  }

  let totalValue = 0
  let totalStock = 0
  let healthyCount = 0
  let lowCount = 0
  let outCount = 0
  const catMap = {}
  const spreadBuckets = [
    { label: 'Out (0)', count: 0, tone: 'red' },
    { label: 'Critical (1–4)', count: 0, tone: 'red' },
    { label: 'Low (5–15)', count: 0, tone: 'amber' },
    { label: 'Healthy (16–50)', count: 0, tone: 'green' },
    { label: 'High (50+)', count: 0, tone: 'green' }
  ]

  const rows = prods.map(p => {
    const stock = Number.parseFloat(p.stock) || 0
    const price = Number.parseFloat(p.price) || 0
    const val = Math.round(stock * price)
    totalValue += val
    totalStock += stock

    if (!catMap[p.category]) catMap[p.category] = { label: p.category, barA: 0, barB: 0, barC: 0, total: 0 }
    catMap[p.category].total += 1

    let statusLabel = 'Healthy'
    if (stock <= 0) {
      statusLabel = 'Out of Stock'
      outCount += 1
      spreadBuckets[0].count += 1
      catMap[p.category].barC += val
    } else if (stock < 5) {
      statusLabel = 'Low Stock'
      lowCount += 1
      spreadBuckets[1].count += 1
      catMap[p.category].barB += val
    } else if (stock <= 15) {
      statusLabel = 'Low Stock'
      lowCount += 1
      spreadBuckets[2].count += 1
      catMap[p.category].barB += val
    } else if (stock <= 50) {
      healthyCount += 1
      spreadBuckets[3].count += 1
      catMap[p.category].barA += val
    } else {
      healthyCount += 1
      spreadBuckets[4].count += 1
      catMap[p.category].barA += val
    }

    const stockLabels = formatInventoryStockLabels(stock, p.package_quantity ?? p.bag_weight, p.unit, p.loose_kg, p.unit_name)
    const sold = soldByProductId.get(String(p.id)) || { bill: 0, quote: 0 }
    const packMeta = resolveInventoryPackMeta(p.unit)
    const customForms = resolveCustomUnitNameForms(p.unit_name)
    const forcePack = isContainerUomName(p.unit_name) || isContainerUomName(p.unit)
    const formatSold = baseQty => formatSalesQtyLabels({
      baseQty,
      pkgQty: p.package_quantity,
      unit: p.unit,
      unitName: p.unit_name,
      forceContainerMode: forcePack,
      packMeta,
      customForms
    }).label

    return {
      id: p.id,
      ref: p.name,
      secondary: p.category,
      account: p.sku_ref,
      primaryValue: val,
      secondaryValue: Math.round(price),
      status: statusLabel,
      qtyLabel: stockLabels.qtyLabel,
      billQtyDisplay: formatSold(sold.bill),
      quoteQtyDisplay: formatSold(sold.quote),
      dateLabel: p.updated_at ? new Date(p.updated_at).toISOString().slice(0, 10) : '—'
    }
  })

  const totalProducts = prods.length
  const availablePct = totalProducts > 0 ? Number((((totalProducts - outCount) / totalProducts) * 100).toFixed(1)) : 0
  const categorySeries = Object.values(catMap)
    .sort((a, b) => (b.barA + b.barB + b.barC) - (a.barA + a.barB + a.barC))
    .slice(0, 8)
    .map(c => {
      const sum = c.barA + c.barB + c.barC
      return {
        label: c.label,
        barA: c.barA,
        barB: c.barB,
        barC: c.barC,
        pct: sum > 0 ? Math.round((c.barA / sum) * 100) : 0
      }
    })

  return {
    summary: {
      card1: {
        title: 'Inventory valuation',
        leftLabel: 'Total stock value',
        leftValue: Math.round(totalValue),
        leftSub: `${totalProducts} catalog SKUs`,
        rightLabel: 'Avg SKU value',
        rightValue: totalProducts > 0 ? Math.round(totalValue / totalProducts) : 0,
        rightSub: 'Per product average',
        footerText: `${Object.keys(catMap).length} product categories tracked`
      },
      card2: {
        title: 'Stock units',
        value: Math.round(totalStock),
        sub: `${totalProducts - outCount} in-stock SKUs · ${Object.keys(catMap).length} categories`,
        metrics: [
          { label: 'In stock', value: totalProducts - outCount, format: 'number', tone: 'green' },
          { label: 'Low stock', value: lowCount, format: 'number', tone: lowCount > 0 ? 'amber' : 'neutral' },
          { label: 'Out of stock', value: outCount, format: 'number', tone: outCount > 0 ? 'red' : 'neutral' },
          { label: 'Categories', value: Object.keys(catMap).length, format: 'number', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Catalog health',
        value: totalProducts,
        sub: 'Products by stock threshold',
        metrics: [
          { label: 'Healthy (16+)', value: healthyCount, format: 'number', tone: 'green' },
          { label: 'Low (1–15)', value: lowCount, format: 'number', tone: 'amber' },
          { label: 'Out (0)', value: outCount, format: 'number', tone: 'red' },
          { label: 'Avg units', value: totalProducts > 0 ? Math.round(totalStock / totalProducts) : 0, format: 'number', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Availability rate',
        pct: availablePct,
        sub: 'In-stock share of active catalog',
        tone: getRateTone(availablePct, 85, 60),
        leftLabel: 'Avg value / cat',
        leftValue: Object.keys(catMap).length > 0 ? Math.round(totalValue / Object.keys(catMap).length) : 0,
        rightLabel: 'Healthy range',
        rightValue: '85–100%'
      }
    },
    monthlyChart: {
      title: 'Stock value by category',
      subtitle: 'Healthy stock value next to low & critical stock · healthy % on top',
      legend: [
        { key: 'barA', label: 'Healthy value', color: '#8baac9' },
        { key: 'barB', label: 'Low stock value', color: '#9de3a0' },
        { key: 'barC', label: 'Critical (<5) value', color: '#fc5c5c' }
      ],
      data: categorySeries
    },
    spreadChart: {
      title: 'Stock level spread',
      subtitle: 'Products per quantity range',
      legend: [
        { label: 'Low (5–15)', color: '#f5b82e' },
        { label: 'Healthy (16+)', color: '#89dd8d' },
        { label: 'Out / Critical (<5)', color: '#fb5656' }
      ],
      data: spreadBuckets
    },
    table: {
      title: 'Products needing restock',
      subtitle: `Out-of-stock first, then low stock · ${rows.length} items`,
      tabs: [
        { key: 'All', label: 'All', count: rows.length },
        { key: 'Out of Stock', label: 'Out of Stock', count: outCount },
        { key: 'Low Stock', label: 'Low Stock', count: lowCount },
        { key: 'Healthy', label: 'Healthy', count: healthyCount }
      ],
      columns: ['Product', 'Category', 'SKU / HSN', 'Stock Value', 'Unit Price', 'Status', 'On Hand', 'Via Bill', 'Via Quote', 'Updated'],
      rows
    }
  }
}

async function buildQuotesOverview(userId, timeConfig) {
  const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds
  const params = [userId, customStart, customEnd, daysBack, monthsBack]
  const { buckets, groupBy } = timeConfig

  const quotesRes = await query(
    `SELECT q.id, q.quote_number, q.order_number, q.customer_name, q.customer_company,
            COALESCE(q.total_amount, 0) AS total_amount, COALESCE(q.tax_amount, 0) AS tax_amount,
            COALESCE(q.status, 'Draft') AS status, q.issue_date, q.valid_until, q.created_at
     FROM quotes q
     WHERE (q.user_id::text = $1::text OR q.user_id = 'default-user' OR $1 = 'default-user')
       AND (
         CASE
           WHEN $2::date IS NOT NULL AND $3::date IS NOT NULL
             THEN (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
           WHEN $4::integer IS NOT NULL
             THEN (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - make_interval(days => COALESCE($4::integer, 0)))
           WHEN $5::integer IS NOT NULL
             THEN (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => COALESCE($5::integer, 0)))
           ELSE TRUE
         END
       )
     ORDER BY
       CASE
         WHEN LOWER(COALESCE(q.status, 'draft')) IN ('sent', 'draft', 'pending') THEN 0
         WHEN LOWER(COALESCE(q.status, '')) IN ('declined', 'rejected') THEN 1
         ELSE 2
       END ASC,
       q.created_at DESC`,
    params
  )

  const quotes = quotesRes.rows || []
  let totalQuoted = 0
  let acceptedAmt = 0
  let pendingAmt = 0
  let declinedAmt = 0
  let totalTax = 0
  let acceptedCount = 0
  let pendingCount = 0
  let declinedCount = 0
  const custSet = new Set()
  const spreadBuckets = [
    { label: '< ₹5K', count: 0, tone: 'amber' },
    { label: '₹5K–₹25K', count: 0, tone: 'amber' },
    { label: '₹25K–₹1L', count: 0, tone: 'green' },
    { label: '₹1L+', count: 0, tone: 'green' },
    { label: 'Declined', count: 0, tone: 'red' }
  ]
  const bucketMap = {}
  buckets.forEach(b => {
    bucketMap[b.key] = { label: b.label, barA: 0, barB: 0, barC: 0, pct: 0 }
  })

  const tableRows = []
  for (const q of quotes) {
    const amt = Number.parseFloat(q.total_amount) || 0
    const tax = Number.parseFloat(q.tax_amount) || 0
    const st = String(q.status || 'Draft').toLowerCase()
    totalQuoted += amt
    totalTax += tax
    custSet.add(q.customer_name || 'Customer')

    let normalizedStatus = 'Pending'
    if (st === 'accepted') {
      normalizedStatus = 'Accepted'
      acceptedAmt += amt
      acceptedCount += 1
    } else if (st === 'declined' || st === 'rejected') {
      normalizedStatus = 'Declined'
      declinedAmt += amt
      declinedCount += 1
      spreadBuckets[4].count += 1
    } else {
      pendingAmt += amt
      pendingCount += 1
    }

    if (normalizedStatus !== 'Declined') {
      if (amt < 5000) spreadBuckets[0].count += 1
      else if (amt < 25000) spreadBuckets[1].count += 1
      else if (amt < 100000) spreadBuckets[2].count += 1
      else spreadBuckets[3].count += 1
    }

    const bucketKey = resolveKolkataBucketKey(q.created_at, groupBy, buckets)
    if (bucketKey && bucketMap[bucketKey]) {
      if (normalizedStatus === 'Accepted') bucketMap[bucketKey].barA += Math.round(amt)
      else if (normalizedStatus === 'Declined') bucketMap[bucketKey].barC += Math.round(amt)
      else bucketMap[bucketKey].barB += Math.round(amt)
    }

    if (tableRows.length < 300) {
      tableRows.push({
        id: q.id,
        ref: q.quote_number || `QT-${q.id}`,
        secondary: q.order_number || 'Quotation',
        account: q.customer_company || q.customer_name || 'Customer',
        primaryValue: Math.round(amt),
        secondaryValue: Math.round(tax),
        status: normalizedStatus,
        extraMetric: Math.round(amt - tax),
        dateLabel: q.valid_until ? new Date(q.valid_until).toISOString().slice(0, 10) : '—'
      })
    }
  }

  const monthlySeries = buckets.map(b => {
    const entry = bucketMap[b.key]
    const tot = entry.barA + entry.barB + entry.barC
    entry.pct = tot > 0 ? Math.round((entry.barA / tot) * 100) : 0
    return entry
  })

  const totalQuotes = quotes.length
  const winRate = totalQuotes > 0 ? Number(((acceptedCount / totalQuotes) * 100).toFixed(1)) : 0
  const periodDivisor = Math.max(buckets.length, 1)

  return {
    summary: {
      card1: {
        title: 'Quote pipeline',
        leftLabel: 'Total quoted',
        leftValue: Math.round(totalQuoted),
        leftSub: `${totalQuotes} quotes issued`,
        rightLabel: 'Converted orders',
        rightValue: Math.round(acceptedAmt),
        rightSub: `${acceptedCount} accepted`,
        footerText: `${custSet.size} customer account${custSet.size === 1 ? '' : 's'} quoted`
      },
      card2: {
        title: 'Accepted value',
        value: Math.round(acceptedAmt),
        sub: `${acceptedCount} won quotes · ${custSet.size} accounts`,
        metrics: [
          { label: 'Accepted', value: Math.round(acceptedAmt), format: 'currency', tone: 'green' },
          { label: 'Pending', value: Math.round(pendingAmt), format: 'currency', tone: 'amber' },
          { label: 'Declined', value: Math.round(declinedAmt), format: 'currency', tone: declinedAmt > 0 ? 'red' : 'neutral' },
          { label: 'GST Tax', value: Math.round(totalTax), format: 'currency', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Pipeline health',
        value: totalQuotes,
        sub: 'Quotes by response state',
        metrics: [
          { label: 'Accepted', value: acceptedCount, format: 'number', tone: 'green' },
          { label: 'Pending', value: pendingCount, format: 'number', tone: 'amber' },
          { label: 'Declined', value: declinedCount, format: 'number', tone: 'red' },
          { label: 'Avg quote', value: totalQuotes > 0 ? Math.round(totalQuoted / totalQuotes) : 0, format: 'currency', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Win rate',
        pct: winRate,
        sub: 'Accepted share of total quotes',
        tone: getRateTone(winRate, 40, 20),
        leftLabel: 'Avg / period',
        leftValue: Math.round(totalQuoted / periodDivisor),
        rightLabel: 'Target range',
        rightValue: '40–100%'
      }
    },
    monthlyChart: {
      title: 'Quoted vs accepted by period',
      subtitle: 'Accepted next to pending · declined · win % on top',
      legend: [
        { key: 'barA', label: 'Accepted', color: '#8baac9' },
        { key: 'barB', label: 'Pending', color: '#9de3a0' },
        { key: 'barC', label: 'Declined', color: '#fc5c5c' }
      ],
      data: monthlySeries
    },
    spreadChart: {
      title: 'Quote size spread',
      subtitle: 'Quotes per ticket size',
      legend: [
        { label: 'Small (< ₹25K)', color: '#f5b82e' },
        { label: 'High value (₹25K+)', color: '#89dd8d' },
        { label: 'Declined', color: '#fb5656' }
      ],
      data: spreadBuckets
    },
    table: {
      title: 'Quotes needing follow-up',
      subtitle: `Pending first, then declined · ${tableRows.length} quotes`,
      tabs: [
        { key: 'All', label: 'All', count: tableRows.length },
        { key: 'Pending', label: 'Pending', count: pendingCount },
        { key: 'Accepted', label: 'Accepted', count: acceptedCount },
        { key: 'Declined', label: 'Declined', count: declinedCount }
      ],
      columns: ['Quote', 'Order Ref', 'Customer', 'Total', 'Tax', 'Status', 'Subtotal', 'Valid Until'],
      rows: tableRows
    }
  }
}

/**
 * Resolve Kolkata calendar date bounds for Sales & Purchase report queries.
 */
function resolveReportDateBounds(dayFilter = 'Last 6 months', startDate = '', endDate = '') {
  if (dayFilter === 'All time') {
    return { customStart: null, customEnd: null, daysBack: null, monthsBack: null, startLabel: 'All time', endLabel: 'Present' }
  }
  if (dayFilter === 'This year') {
    const now = new Date()
    const yearStart = `${now.getFullYear()}-01-01`
    const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now)
    return {
      customStart: yearStart,
      customEnd: todayIso,
      daysBack: null,
      monthsBack: null,
      startLabel: `01 Jan ${now.getFullYear()}`,
      endLabel: now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    }
  }
  const tc = buildTimeBuckets(dayFilter, new Date(), startDate, endDate)
  return {
    ...tc.dateBounds,
    startLabel: tc.buckets[0]?.label || '',
    endLabel: tc.buckets.at(-1)?.label || ''
  }
}

function parseBillItemsPayload(rawItems) {
  if (Array.isArray(rawItems)) return rawItems
  if (typeof rawItems === 'string' && rawItems.trim()) {
    try {
      const parsed = JSON.parse(rawItems)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function formatQtyWithUnit(qty, unit, unitName, pkgQty = 1) {
  const rounded = Math.round((Number(qty) || 0) * 100) / 100
  const baseUnit = String(unit || '').trim() || 'units'
  const cleanName = String(unitName || '').trim()
  let label = baseUnit
  if (cleanName) {
    const useContainerName = isContainerUomName(cleanName) && (Number(pkgQty) > 1 || cleanName.toLowerCase() !== baseUnit.toLowerCase())
    if (useContainerName) label = cleanName
  } else if (Number(pkgQty) > 1) {
    const packMeta = resolveInventoryPackMeta(baseUnit)
    label = rounded === 1 ? packMeta.name : packMeta.plural
  }
  return `${rounded.toLocaleString('en-IN')} ${label}`
}

function formatBaseTotalNote(qty, unit, unitName, pkgQty = 1) {
  const pkg = Number(pkgQty) || 1
  if (!isContainerUomName(unitName) || pkg <= 1) return ''
  const totalBase = Math.round((Number(qty) || 0) * pkg * 100) / 100
  const baseUnit = String(unit || '').trim() || 'units'
  return `${totalBase.toLocaleString('en-IN')} ${baseUnit}`
}

function buildUtcBoundsFromReportFilter(dateBounds) {
  const { customStart, customEnd, daysBack, monthsBack } = dateBounds || {}
  if (customStart && customEnd) {
    const startIso = new Date(`${customStart}T00:00:00+05:30`).toISOString()
    const endIso = new Date(new Date(`${customEnd}T00:00:00+05:30`).getTime() + 86400000).toISOString()
    return { rangeStartUtc: startIso, rangeEndUtc: endIso }
  }
  const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  if (daysBack !== null && daysBack !== undefined) {
    const todayStartMs = new Date(`${todayIst}T00:00:00+05:30`).getTime()
    return { rangeStartUtc: new Date(todayStartMs - (Number(daysBack) || 0) * 86400000).toISOString(), rangeEndUtc: null }
  }
  if (monthsBack !== null && monthsBack !== undefined) {
    const [yr, mo] = todayIst.split('-').map(Number)
    const target = new Date(Date.UTC(yr, mo - 1 - (Number(monthsBack) || 0), 1))
    const y = target.getUTCFullYear()
    const m = String(target.getUTCMonth() + 1).padStart(2, '0')
    return { rangeStartUtc: new Date(`${y}-${m}-01T00:00:00+05:30`).toISOString(), rangeEndUtc: null }
  }
  return { rangeStartUtc: null, rangeEndUtc: null }
}

async function buildSalesReportPayload(userId, dateBounds) {
  const { rangeStartUtc, rangeEndUtc } = buildUtcBoundsFromReportFilter(dateBounds)
  const params = [userId, rangeStartUtc, rangeEndUtc]
  const prodParams = [userId]

  const [billsRes, prodsRes, purchasesRes, stockHistoryRes] = await Promise.all([
    query(
      `WITH filtered_bills AS (
         SELECT b.id, b.bill_number, b.order_number, b.amount, COALESCE(b.discount, 0) AS discount,
                b.status, b.due_date, b.created_at, b.items, b.customer_id, b.notes
         FROM bills b
         WHERE b.user_id::text = $1::text
           AND ($2::timestamptz IS NULL OR b.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR b.created_at < $3::timestamptz)
       ),
       bi_grouped AS (
         SELECT bi.bill_id,
                JSON_AGG(
                  json_build_object(
                    'product_id', bi.product_id,
                    'product_name', bi.product_name,
                    'quantity', bi.quantity,
                    'price', bi.price,
                    'line_total', bi.line_total
                  )
                ) AS db_items
         FROM bill_items bi
         JOIN filtered_bills fb ON fb.id = bi.bill_id
         GROUP BY bi.bill_id
       )
       SELECT fb.id, fb.bill_number, fb.order_number, fb.amount, fb.discount,
              fb.status, fb.due_date, fb.created_at,
              CASE WHEN bg.db_items IS NULL THEN fb.items ELSE NULL END AS items,
              fb.notes,
              COALESCE(NULLIF(TRIM(c.name), ''), 'Walk-in Customer') AS customer_name,
              COALESCE(c.phone, '') AS customer_phone,
              bg.db_items
       FROM filtered_bills fb
       LEFT JOIN people c ON fb.customer_id = c.id
       LEFT JOIN bi_grouped bg ON bg.bill_id = fb.id
       ORDER BY fb.created_at DESC`,
      params
    ),
    query(
      `SELECT id, name, sku, hsn_code, category, unit, unit_name, stock, loose_kg,
              COALESCE(package_quantity, 1) AS package_quantity
       FROM products
       WHERE user_id::text = $1::text`,
      prodParams
    ),
    query(
      `SELECT name, sku, hsn_code,
              SUM(COALESCE(stock, add_stock_qty, 0)) AS purchased_qty
       FROM import_stock i
       WHERE i.user_id::text = $1::text
         AND ($2::timestamptz IS NULL OR i.created_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR i.created_at < $3::timestamptz)
       GROUP BY name, sku, hsn_code`,
      params
    ),
    query(
      `SELECT product_id, source, qty_change, stock_before, stock_after, loose_kg_after, notes
       FROM product_stock_history
       WHERE user_id::text = $1::text
         AND change_type = 'deducted'
         AND source IN ('Bill', 'Quote')
         AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)`,
      params
    )
  ])

  const productsById = new Map()
  const productsBySku = new Map()
  const productsByName = new Map()
  const productsByNormName = new Map()
  const normalizeNameKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const purchasedByKey = new Map()
  const addPurchasedQty = (key, qty) => {
    if (!key) return
    purchasedByKey.set(key, (purchasedByKey.get(key) || 0) + qty)
  }
  for (const purchase of purchasesRes.rows) {
    const qty = Number.parseFloat(purchase.purchased_qty ?? purchase.stock ?? purchase.add_stock_qty ?? 0) || 0
    if (qty <= 0) continue
    const skuKey = String(purchase.sku || purchase.hsn_code || '').trim().toLowerCase()
    const nameKey = normalizeNameKey(purchase.name)
    if (skuKey) addPurchasedQty(`sku:${skuKey}`, qty)
    if (nameKey) addPurchasedQty(`name:${nameKey}`, qty)
  }
  for (const p of prodsRes.rows) {
    productsById.set(String(p.id), p)
    if (p.sku && p.sku !== 'N/A') productsBySku.set(String(p.sku).trim().toLowerCase(), p)
    if (p.hsn_code) productsBySku.set(String(p.hsn_code).trim().toLowerCase(), p)
    if (p.name) {
      productsByName.set(String(p.name).trim().toLowerCase(), p)
      const norm = normalizeNameKey(p.name)
      if (norm) productsByNormName.set(norm, p)
    }
  }

  const soldByProductId = new Map()
  for (const h of stockHistoryRes.rows) {
    if (!h.product_id) continue
    const key = String(h.product_id)
    const prod = productsById.get(key) || null
    const { baseQty, isContainerSale, inferredPkgQty } = resolveHistoryDeductionBaseQty(h, prod)
    if (baseQty <= 0) continue
    const curr = soldByProductId.get(key) || {
      billBaseSold: 0,
      quoteBaseSold: 0,
      hasContainerSale: false,
      inferredPkgQty: 1
    }
    if (h.source === 'Quote') {
      curr.quoteBaseSold += baseQty
    } else {
      curr.billBaseSold += baseQty
    }
    if (isContainerSale) curr.hasContainerSale = true
    if (inferredPkgQty > curr.inferredPkgQty) curr.inferredPkgQty = inferredPkgQty
    soldByProductId.set(key, curr)
  }

  const productAgg = new Map()
  const categorySet = new Set()
  const customerSet = new Set()

  let totalRevenue = 0
  let paidRevenue = 0
  let unpaidRevenue = 0
  let totalDiscount = 0
  let paidBills = 0
  let unpaidBills = 0
  let totalQtySold = 0

  const invoiceRows = []

  for (const b of billsRes.rows) {
    const billAmt = Number.parseFloat(b.amount || 0) || 0
    const billDiscount = Number.parseFloat(b.discount || 0) || 0
    const isPaid = String(b.status || '').toLowerCase() === 'paid'
    const isQuoteBill = String(b.notes || '').toLowerCase().includes('quotation')
    totalRevenue += billAmt
    totalDiscount += billDiscount
    if (isPaid) {
      paidRevenue += billAmt
      paidBills += 1
    } else {
      unpaidRevenue += billAmt
      unpaidBills += 1
    }
    customerSet.add(b.customer_name)

    const rawJsonItems = parseBillItemsPayload(b.items)
    let lines = Array.isArray(b.db_items) ? b.db_items : []
    if (lines.length === 0) {
      lines = rawJsonItems.map(it => {
        const prodId = it?.product_id || it?.id || it?.productId || null
        const rawName = String(it?.name || it?.product_name || it?.productName || 'Item').trim()
        const rawSku = String(it?.sku || it?.hsn_code || '').trim().toLowerCase()
        const matched = (prodId && productsById.get(String(prodId)))
          || (rawSku && productsBySku.get(rawSku))
          || productsByName.get(rawName.toLowerCase())
          || productsByNormName.get(normalizeNameKey(rawName))
          || null
        const qty = Number.parseFloat(it?.qty ?? it?.quantity ?? 0) || 0
        const price = Number.parseFloat(it?.price ?? it?.rate ?? 0) || 0
        const lineTotal = Number.parseFloat(it?.line_total ?? it?.amount ?? (qty * price)) || 0
        return {
          product_id: matched?.id || prodId,
          product_name: matched?.name || rawName,
          quantity: qty,
          price,
          line_total: lineTotal,
          sku: matched?.sku || it?.sku || '',
          hsn_code: matched?.hsn_code || it?.hsn_code || '',
          category: matched?.category || it?.category || 'General',
          unit: it?.unit || it?.unitLabel || matched?.unit || '',
          sold_unit: it?.unit || it?.unitLabel || '',
          unit_name: it?.unit_name || matched?.unit_name || '',
          stock: matched?.stock ?? null,
          loose_kg: matched?.loose_kg ?? 0,
          package_quantity: matched?.package_quantity ?? 1
        }
      })
    } else if (rawJsonItems.length > 0) {
      // Backfill missing product names/units on legacy bill_items rows from bills.items JSON
      lines = lines.map((l, idx) => {
        const fb = rawJsonItems[idx] || {}
        return {
          ...l,
          product_name: l.product_name || fb.product_name || fb.name || fb.productName || 'Unnamed Item',
          sku: l.sku || fb.sku || '',
          hsn_code: l.hsn_code || fb.hsn_code || '',
          sold_unit: fb.unit || fb.unitLabel || l.sold_unit || '',
          unit: fb.unit || fb.unitLabel || l.prod_unit || l.unit || '',
          unit_name: fb.unit_name || l.prod_unit_name || l.unit_name || '',
        }
      })
    }

    const billGrossSubtotal = lines.reduce((sum, l) => {
      const q = Number.parseFloat(l.quantity || 0) || 0
      const pr = Number.parseFloat(l.price || 0) || 0
      const lt = Number.parseFloat(l.line_total ?? (q * pr)) || 0
      return sum + lt
    }, 0)

    const itemSummaryParts = []
    let billTotalQty = 0
    const billCategories = new Set()

    for (const line of lines) {
      const qty = Number.parseFloat(line.quantity || 0) || 0
      const unitPrice = Number.parseFloat(line.price || 0) || 0
      const grossLine = Number.parseFloat(line.line_total ?? (qty * unitPrice)) || 0
      if (qty <= 0 && grossLine <= 0) continue

      const lineSkuKey = String(line.sku || line.hsn_code || '').trim().toLowerCase()
      const lineNameClean = String(line.product_name || '').trim().toLowerCase()
      const prod = (line.product_id && productsById.get(String(line.product_id)))
        || (lineSkuKey && productsBySku.get(lineSkuKey))
        || (lineNameClean && productsByName.get(lineNameClean))
        || productsByNormName.get(normalizeNameKey(lineNameClean))
        || null
      const productName = prod?.name || String(line.product_name || 'Unnamed Item').trim()
      const category = String(prod?.category || line.category || 'Uncategorized').trim() || 'Uncategorized'
      const unit = String(prod?.unit || line.unit || '').trim()
      const unitName = String(prod?.unit_name || line.unit_name || '').trim()
      const sku = String(prod?.sku || line.sku || '').trim()
      const hsnCode = String(prod?.hsn_code || line.hsn_code || '').trim()
      const purchasedQty = purchasedByKey.get(`sku:${(sku || hsnCode).toLowerCase()}`)
        || purchasedByKey.get(`name:${normalizeNameKey(productName)}`)
        || 0

      categorySet.add(category)
      billCategories.add(category)
      billTotalQty += qty

      const share = billGrossSubtotal > 0 ? (grossLine / billGrossSubtotal) : (1 / Math.max(lines.length, 1))
      const netLine = billAmt * share

      const soldLineUnit = String(line.sold_unit || line.unit || unit).trim() || unit
      itemSummaryParts.push(`${productName} (${qty} ${soldLineUnit})`)

      const aggKey = prod?.id ? `id:${prod.id}` : `name:${normalizeNameKey(productName) || productName.toLowerCase()}`
      if (!productAgg.has(aggKey)) {
        const stockLabels = prod
          ? formatInventoryStockLabels(prod.stock || 0, prod.package_quantity || 1, unit, prod.loose_kg || 0, unitName)
          : { qtyLabel: '—', stockDetailLabel: '', totalBaseLeft: null }
        productAgg.set(aggKey, {
          key: aggKey,
          productId: prod?.id || line.product_id || null,
          productName,
          sku: sku || '—',
          hsnCode: hsnCode || '—',
          category,
          unit,
          unitName,
          packageQuantity: resolvePackageQuantity(prod, 1),
          looseKg: Number.parseFloat(prod?.loose_kg || 0) || 0,
          billIds: new Set(),
          paidBillIds: new Set(),
          unpaidBillIds: new Set(),
          billBaseSold: 0,
          quoteBaseSold: 0,
          hasContainerSale: false,
          purchasedQty: 0,
          grossSales: 0,
          netRevenue: 0,
          paidRevenue: 0,
          unpaidRevenue: 0,
          currentStock: prod ? (Number.parseFloat(prod.stock || 0) || 0) : null,
          currentStockBaseLeft: stockLabels.totalBaseLeft ?? null,
          currentStockLabel: stockLabels.qtyLabel,
          currentStockDetail: stockLabels.stockDetailLabel || '',
          lastSoldAt: b.created_at
        })
      }

      const entry = productAgg.get(aggKey)
      entry.billIds.add(b.id)
      if (isPaid) {
        entry.paidBillIds.add(b.id)
        entry.paidRevenue += netLine
      } else {
        entry.unpaidBillIds.add(b.id)
        entry.unpaidRevenue += netLine
      }
      const { baseQty: lineBaseQty, isContainerSale: lineIsContainer } = resolveLineBaseQty(qty, soldLineUnit, prod)
      if (isQuoteBill) {
        entry.quoteBaseSold += lineBaseQty
      } else {
        entry.billBaseSold += lineBaseQty
      }
      if (lineIsContainer) entry.hasContainerSale = true
      entry.purchasedQty = Math.max(entry.purchasedQty, purchasedQty)
      entry.grossSales += grossLine
      entry.netRevenue += netLine
      if (new Date(b.created_at) > new Date(entry.lastSoldAt)) {
        entry.lastSoldAt = b.created_at
      }
    }

    if (invoiceRows.length < 500) {
      invoiceRows.push({
        id: b.id,
        billNumber: b.bill_number || `INV-${b.id}`,
        orderNumber: b.order_number || '—',
        customerName: b.customer_name,
        customerPhone: b.customer_phone || '',
        category: Array.from(billCategories).join(', ') || 'General',
        itemsSummary: itemSummaryParts.length > 0 ? itemSummaryParts.join(', ') : '—',
        itemCount: lines.length,
        totalQty: Math.round(billTotalQty * 100) / 100,
        subtotal: Math.round(billGrossSubtotal * 100) / 100,
        discount: Math.round(billDiscount * 100) / 100,
        amount: Math.round(billAmt * 100) / 100,
        status: isPaid ? 'Paid' : 'Unpaid',
        dueDate: b.due_date ? new Date(b.due_date).toISOString().slice(0, 10) : '—',
        createdAt: b.created_at ? new Date(b.created_at).toISOString().slice(0, 10) : '—'
      })
    }
  }

  for (const entry of productAgg.values()) {
    const history = entry.productId ? soldByProductId.get(String(entry.productId)) : undefined
    if (history) {
      if (history.billBaseSold > 0 || entry.billBaseSold === 0) {
        entry.billBaseSold = history.billBaseSold
      }
      if (history.quoteBaseSold > 0 || entry.quoteBaseSold === 0) {
        entry.quoteBaseSold = history.quoteBaseSold
      }
      if (history.hasContainerSale) {
        entry.hasContainerSale = true
      }
      if ((!entry.packageQuantity || entry.packageQuantity <= 1) && history.inferredPkgQty > 1) {
        entry.packageQuantity = history.inferredPkgQty
      }
    }
    entry.billBaseSold = Math.round(entry.billBaseSold * 100) / 100
    entry.quoteBaseSold = Math.round(entry.quoteBaseSold * 100) / 100
    entry.totalBaseSold = Math.round((entry.billBaseSold + entry.quoteBaseSold) * 100) / 100
  }

  totalQtySold = 0
  const productSales = Array.from(productAgg.values())
    .map(p => {
      const packMeta = resolveInventoryPackMeta(p.unit)
      const customForms = resolveCustomUnitNameForms(p.unitName)
      const forcePack = Boolean(p.hasContainerSale || Number(p.looseKg || 0) > 0)
      const billFmt = formatSalesQtyLabels({
        baseQty: p.billBaseSold,
        pkgQty: p.packageQuantity,
        unit: p.unit,
        unitName: p.unitName,
        forceContainerMode: forcePack,
        packMeta,
        customForms
      })
      const quoteFmt = formatSalesQtyLabels({
        baseQty: p.quoteBaseSold,
        pkgQty: p.packageQuantity,
        unit: p.unit,
        unitName: p.unitName,
        forceContainerMode: forcePack,
        packMeta,
        customForms
      })
      const totalFmt = formatSalesQtyLabels({
        baseQty: p.totalBaseSold,
        pkgQty: p.packageQuantity,
        unit: p.unit,
        unitName: p.unitName,
        forceContainerMode: forcePack,
        packMeta,
        customForms
      })
      totalQtySold += totalFmt.qtyNumeric
      return {
        key: p.key,
        productId: p.productId,
        productName: p.productName,
        sku: p.sku,
        hsnCode: p.hsnCode,
        category: p.category,
        unit: p.unit,
        unitName: p.unitName,
        ordersCount: p.billIds.size,
        paidOrdersCount: p.paidBillIds.size,
        unpaidOrdersCount: p.unpaidBillIds.size,
        billQtySold: billFmt.qtyNumeric,
        billQtyDisplay: billFmt.label,
        billQtyBaseNote: billFmt.baseNote,
        quoteQtySold: quoteFmt.qtyNumeric,
        quoteQtyDisplay: quoteFmt.label,
        quoteQtyBaseNote: quoteFmt.baseNote,
        qtySold: totalFmt.qtyNumeric,
        qtyDisplay: totalFmt.label,
        qtyBaseNote: totalFmt.baseNote,
        purchasedQty: Math.round(p.purchasedQty * 100) / 100,
        purchasedQtyDisplay: formatQtyWithUnit(p.purchasedQty, p.unit, p.unitName, p.packageQuantity),
        avgSellPrice: totalFmt.qtyNumeric > 0 ? Math.round((p.grossSales / totalFmt.qtyNumeric) * 100) / 100 : 0,
        grossSales: Math.round(p.grossSales * 100) / 100,
        netRevenue: Math.round(p.netRevenue * 100) / 100,
        paidRevenue: Math.round(p.paidRevenue * 100) / 100,
        unpaidRevenue: Math.round(p.unpaidRevenue * 100) / 100,
        currentStock: p.currentStock,
        currentStockBaseLeft: p.currentStockBaseLeft,
        currentStockLabel: p.currentStockLabel,
        currentStockDetail: p.currentStockDetail,
        lastSoldAt: p.lastSoldAt ? new Date(p.lastSoldAt).toISOString().slice(0, 10) : '—'
      }
    })
    .sort((a, b) => b.netRevenue - a.netRevenue)

  const topProduct = productSales[0] || null

  return {
    summary: {
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      paidRevenue: Math.round(paidRevenue * 100) / 100,
      unpaidRevenue: Math.round(unpaidRevenue * 100) / 100,
      totalDiscount: Math.round(totalDiscount * 100) / 100,
      totalBills: billsRes.rows.length,
      paidBills,
      unpaidBills,
      totalProductsSold: productSales.length,
      totalQtySold: Math.round(totalQtySold * 100) / 100,
      topProduct: topProduct
        ? {
          name: topProduct.productName,
          revenue: topProduct.netRevenue,
          qtyDisplay: topProduct.qtyDisplay,
          ordersCount: topProduct.ordersCount
        }
        : null
    },
    productSales,
    invoiceRows,
    filters: {
      categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
      customers: Array.from(customerSet).sort((a, b) => a.localeCompare(b))
    }
  }
}

async function buildPurchaseReportPayload(userId, dateBounds) {
  const { rangeStartUtc, rangeEndUtc } = buildUtcBoundsFromReportFilter(dateBounds)
  const params = [userId, rangeStartUtc, rangeEndUtc]

  const [importsRes, prodsRes] = await Promise.all([
    query(
      `SELECT
         i.*,
         COALESCE(pay.payments_sum, 0) AS payments_sum
       FROM import_stock i
       LEFT JOIN (
         SELECT import_stock_id, SUM(amount) AS payments_sum
         FROM import_stock_payments
         WHERE user_id::text = $1::text
         GROUP BY import_stock_id
       ) pay ON pay.import_stock_id = i.id
       WHERE i.user_id::text = $1::text
         AND ($2::timestamptz IS NULL OR i.created_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR i.created_at < $3::timestamptz)
       ORDER BY i.created_at DESC, i.id DESC`,
      params
    ),
    query(
      `SELECT id, name, sku, hsn_code, price, stock, loose_kg, unit, unit_name,
              COALESCE(package_quantity, 1) AS package_quantity
       FROM products
       WHERE user_id::text = $1::text
       ORDER BY updated_at DESC, created_at DESC`,
      [userId]
    )
  ])

  const catalogBySku = new Map()
  const catalogByName = new Map()
  for (const p of prodsRes.rows) {
    const skuKey = String(p.sku || '').trim().toLowerCase()
    const hsnKey = String(p.hsn_code || '').trim().toLowerCase()
    const nameKey = String(p.name || '').trim().toLowerCase()
    if (skuKey && skuKey !== 'n/a' && !catalogBySku.has(skuKey)) catalogBySku.set(skuKey, p)
    if (hsnKey && !catalogBySku.has(hsnKey)) catalogBySku.set(hsnKey, p)
    if (nameKey && !catalogByName.has(nameKey)) catalogByName.set(nameKey, p)
  }

  const rows = []
  for (const i of importsRes.rows) {
    const skuLookup = String(i.sku || '').trim().toLowerCase()
    const nameLookup = String(i.name || '').trim().toLowerCase()
    const p = (skuLookup && skuLookup !== 'n/a' ? catalogBySku.get(skuLookup) : null)
      || (nameLookup ? catalogByName.get(nameLookup) : null)
      || null
    if (String(i.status || '').toLowerCase() === 'added' && !p?.id) continue
    rows.push({
      ...i,
      catalog_product_id: p?.id || null,
      catalog_stock: p?.stock ?? null,
      catalog_loose_kg: p?.loose_kg ?? null,
      catalog_price: p?.price ?? null,
      catalog_unit: p?.unit ?? null,
      catalog_unit_name: p?.unit_name ?? null,
      resolved_pkg_qty: p?.package_quantity ?? i.package_quantity ?? 1
    })
  }

  const itemAgg = new Map()
  const categorySet = new Set()
  const supplierSet = new Set()

  let totalPurchaseValue = 0
  let totalPaid = 0
  let totalBalanceDue = 0
  let addedCount = 0
  let pendingCount = 0
  let totalQtyPurchased = 0

  const purchaseRows = []

  for (const r of rows) {
    const productName = String(r.name || 'Unnamed Item').trim()
    const category = String(r.category || 'Uncategorized').trim() || 'Uncategorized'
    const unit = String(r.unit || r.catalog_unit || '').trim()
    const unitName = String(r.unit_name || r.catalog_unit_name || '').trim()
    const sku = String(r.sku || '').trim()
    const hsnCode = String(r.hsn_code || '').trim()
    const supplierName = String(r.buyer_name || '').trim() || 'Direct Supplier'
    const locationParts = [r.buyer_city, r.buyer_state].filter(v => v && String(v).trim()).map(v => String(v).trim())
    const supplierLocation = locationParts.join(', ')

    const qtyPurchased = Number.parseFloat(r.stock ?? r.add_stock_qty ?? 0) || 0
    const rawPkgQty = resolvePackageQuantity(r, 1)
    const pkgMultiplier = isContainerUomName(unitName) ? rawPkgQty : 1
    const buyingPrice = Number.parseFloat(r.buying_price || 0) || 0
    const priceCovers = Number.parseFloat(r.price_covers || 0) || 0
    // `price` is the product's selling price. `updated_price` is the market-price field.
    const sellingPrice = Number.parseFloat(r.price ?? r.catalog_price ?? 0) || 0

    let totalCost = Number.parseFloat(r.total_amount || 0) || 0
    if (totalCost <= 0 && buyingPrice > 0 && qtyPurchased > 0) {
      totalCost = priceCovers > 0
        ? qtyPurchased * pkgMultiplier * (buyingPrice / priceCovers)
        : qtyPurchased * buyingPrice
    }
    totalCost = Math.round(totalCost * 100) / 100

    const paidAmt = Math.round(
      Math.max(
        Number.parseFloat(r.paid_amount || 0) || 0,
        Number.parseFloat(r.amount_paid || 0) || 0,
        Number.parseFloat(r.payments_sum || 0) || 0
      ) * 100
    ) / 100
    const balanceDue = Math.max(0, Math.round((totalCost - paidAmt) * 100) / 100)
    const isAdded = String(r.status || '').toLowerCase() === 'added'

    if (isAdded) addedCount += 1
    else pendingCount += 1

    totalPurchaseValue += totalCost
    totalPaid += paidAmt
    totalBalanceDue += balanceDue
    totalQtyPurchased += qtyPurchased

    categorySet.add(category)
    supplierSet.add(supplierName)

    const qtyDisplay = formatQtyWithUnit(qtyPurchased, unit, unitName, pkgMultiplier)
    const qtyDetail = formatBaseTotalNote(qtyPurchased, unit, unitName, pkgMultiplier)
    const coversQty = Math.max(priceCovers, 1)
    const rateSubtext = buyingPrice > 0 ? `per ${coversQty} ${unit}` : ''
    const aggKey = r.catalog_product_id ? `pid:${r.catalog_product_id}` : `name:${productName.toLowerCase()}`

    if (!itemAgg.has(aggKey)) {
      const catalogStockLabels = r.catalog_product_id
        ? formatInventoryStockLabels(r.catalog_stock || 0, r.resolved_pkg_qty || 1, unit, r.catalog_loose_kg || 0, unitName)
        : { qtyLabel: 'Not synced', stockDetailLabel: '', totalBaseLeft: null }
      itemAgg.set(aggKey, {
        key: aggKey,
        productId: r.catalog_product_id || null,
        productName,
        sku: sku || '—',
        hsnCode: hsnCode || '—',
        category,
        unit,
        unitName,
        pkgMultiplier,
        suppliers: new Set(),
        purchaseCount: 0,
        addedLots: 0,
        pendingLots: 0,
        totalQtyPurchased: 0,
        weightedBuySum: 0,
        qtyWithBuyPrice: 0,
        latestSellPrice: sellingPrice,
        latestRateSubtext: rateSubtext,
        totalSpend: 0,
        totalPaid: 0,
        balanceDue: 0,
        currentCatalogStockBaseLeft: catalogStockLabels.totalBaseLeft ?? null,
        currentCatalogStockLabel: catalogStockLabels.qtyLabel,
        currentCatalogStockDetail: catalogStockLabels.stockDetailLabel || '',
        lastPurchasedAt: r.created_at
      })
    }

    const entry = itemAgg.get(aggKey)
    entry.purchaseCount += 1
    if (isAdded) entry.addedLots += 1
    else entry.pendingLots += 1
    entry.suppliers.add(supplierName)
    entry.totalQtyPurchased += qtyPurchased
    if (buyingPrice > 0) {
      entry.weightedBuySum += buyingPrice * Math.max(qtyPurchased, 1)
      entry.qtyWithBuyPrice += Math.max(qtyPurchased, 1)
    }
    entry.totalSpend += totalCost
    entry.totalPaid += paidAmt
    entry.balanceDue += balanceDue
    if (new Date(r.created_at) > new Date(entry.lastPurchasedAt)) {
      entry.lastPurchasedAt = r.created_at
      if (sellingPrice > 0) entry.latestSellPrice = sellingPrice
      if (rateSubtext) entry.latestRateSubtext = rateSubtext
    }

    if (purchaseRows.length < 500) {
      purchaseRows.push({
        id: r.id,
        productName,
        sku: sku || '—',
        hsnCode: hsnCode || '—',
        category,
        supplierName,
        supplierPhone: r.buyer_phone || '',
        supplierLocation: supplierLocation || '—',
        qtyPurchased: Math.round(qtyPurchased * 100) / 100,
        qtyDisplay,
        qtyDetail,
        buyingPrice: Math.round(buyingPrice * 100) / 100,
        rateSubtext,
        priceCovers: priceCovers || 1,
        sellingPrice: Math.round(sellingPrice * 100) / 100,
        totalCost,
        paidAmount: paidAmt,
        balanceDue,
        paymentMode: r.payment_mode || '—',
        status: isAdded ? 'Added' : 'Pending',
        createdAt: r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : '—'
      })
    }
  }

  const itemSummary = Array.from(itemAgg.values())
    .map(item => ({
      key: item.key,
      productId: item.productId,
      productName: item.productName,
      sku: item.sku,
      hsnCode: item.hsnCode,
      category: item.category,
      unit: item.unit,
      unitName: item.unitName,
      purchaseCount: item.purchaseCount,
      addedLots: item.addedLots,
      pendingLots: item.pendingLots,
      suppliersCount: item.suppliers.size,
      suppliersLabel: Array.from(item.suppliers).join(', '),
      totalQtyPurchased: Math.round(item.totalQtyPurchased * 100) / 100,
      qtyDisplay: formatQtyWithUnit(item.totalQtyPurchased, item.unit, item.unitName, item.pkgMultiplier),
      qtyDetail: formatBaseTotalNote(item.totalQtyPurchased, item.unit, item.unitName, item.pkgMultiplier),
      avgBuyingPrice: item.qtyWithBuyPrice > 0 ? Math.round((item.weightedBuySum / item.qtyWithBuyPrice) * 100) / 100 : 0,
      rateSubtext: item.latestRateSubtext || '',
      sellingPrice: Math.round((item.latestSellPrice || 0) * 100) / 100,
      totalSpend: Math.round(item.totalSpend * 100) / 100,
      totalPaid: Math.round(item.totalPaid * 100) / 100,
      balanceDue: Math.round(item.balanceDue * 100) / 100,
      currentCatalogStockBaseLeft: item.currentCatalogStockBaseLeft,
      currentCatalogStockLabel: item.currentCatalogStockLabel,
      currentCatalogStockDetail: item.currentCatalogStockDetail,
      lastPurchasedAt: item.lastPurchasedAt ? new Date(item.lastPurchasedAt).toISOString().slice(0, 10) : '—'
    }))
    .sort((a, b) => b.totalSpend - a.totalSpend)

  const topItem = itemSummary[0] || null

  return {
    summary: {
      totalPurchaseValue: Math.round(totalPurchaseValue * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      totalBalanceDue: Math.round(totalBalanceDue * 100) / 100,
      totalLots: rows.length,
      addedCount,
      pendingCount,
      uniqueItemsPurchased: itemSummary.length,
      uniqueSuppliers: supplierSet.size,
      totalQtyPurchased: Math.round(totalQtyPurchased * 100) / 100,
      topItem: topItem
        ? {
          name: topItem.productName,
          spend: topItem.totalSpend,
          qtyDisplay: topItem.qtyDisplay,
          purchaseCount: topItem.purchaseCount
        }
        : null
    },
    itemSummary,
    purchaseRows,
    filters: {
      categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
      suppliers: Array.from(supplierSet).sort((a, b) => a.localeCompare(b))
    }
  }
}

/* GET /api/reports/sales-report — Tabular product-wise & invoice sales report */
router.get('/sales-report', requirePermission('reports', 'read'), async (req, res) => {
  const userId = req.workspaceId
  const {
    dayFilter = 'Last 6 months',
    startDate = '',
    endDate = '',
    _t = ''
  } = req.query

  const cacheKey = !_t
    ? `reports:sales-report:v5:${userId}:${dayFilter}:${startDate}:${endDate}`
    : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 150)
      if (cached) return res.json(cached)
    }

    const dateBounds = resolveReportDateBounds(dayFilter, startDate, endDate)
    const payload = await buildSalesReportPayload(userId, dateBounds)
    const result = {
      dayFilter,
      periodLabels: { start: dateBounds.startLabel, end: dateBounds.endLabel },
      ...payload
    }

    if (cacheKey) {
      if (process.env.VERCEL) {
        await withTimeout(setCached(redis, cacheKey, result, 180), 300)
      } else {
        void setCached(redis, cacheKey, result, 180)
      }
    }
    res.json(result)
  } catch (err) {
    console.error('[SALES REPORT ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/reports/purchase-report — Tabular item-wise & supplier purchase report */
router.get('/purchase-report', requirePermission('reports', 'read'), async (req, res) => {
  const userId = req.workspaceId
  const {
    dayFilter = 'Last 6 months',
    startDate = '',
    endDate = '',
    _t = ''
  } = req.query

  const cacheKey = !_t
    ? `reports:purchase-report:v3:${userId}:${dayFilter}:${startDate}:${endDate}`
    : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 150)
      if (cached) return res.json(cached)
    }

    const dateBounds = resolveReportDateBounds(dayFilter, startDate, endDate)
    const payload = await buildPurchaseReportPayload(userId, dateBounds)
    const result = {
      dayFilter,
      periodLabels: { start: dateBounds.startLabel, end: dateBounds.endLabel },
      ...payload
    }

    if (cacheKey) {
      if (process.env.VERCEL) {
        await withTimeout(setCached(redis, cacheKey, result, 180), 300)
      } else {
        void setCached(redis, cacheKey, result, 180)
      }
    }
    res.json(result)
  } catch (err) {
    console.error('[PURCHASE REPORT ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

/* GET /api/reports/overview — Unified CPQ-style executive reports payload */
router.get('/overview', requirePermission('reports', 'read'), async (req, res) => {
  const userId = req.workspaceId
  const {
    tab = 'billing',
    dayFilter = 'Last 6 months',
    startDate = '',
    endDate = '',
    _t = ''
  } = req.query

  const safeTab = ['billing', 'inventory', 'quotes'].includes(tab) ? tab : 'billing'
  const cacheKey = !_t
    ? `reports:overview:v5:${userId}:${safeTab}:${dayFilter}:${startDate}:${endDate}`
    : null

  try {
    if (cacheKey) {
      const cached = await getCached(redis, cacheKey, 150)
      if (cached) return res.json(cached)
    }

    const timeConfig = buildTimeBuckets(dayFilter, new Date(), startDate, endDate)
    let payload
    if (safeTab === 'inventory') {
      payload = await buildInventoryOverview(userId)
    } else if (safeTab === 'quotes') {
      payload = await buildQuotesOverview(userId, timeConfig)
    } else {
      payload = await buildBillingOverview(userId, timeConfig)
    }

    const result = {
      tab: safeTab,
      dayFilter,
      periodLabels: {
        start: timeConfig.buckets[0]?.label || '',
        end: timeConfig.buckets.at(-1)?.label || ''
      },
      ...payload
    }

    if (cacheKey) {
      if (process.env.VERCEL) {
        await withTimeout(setCached(redis, cacheKey, result, 180), 300)
      } else {
        void setCached(redis, cacheKey, result, 180)
      }
    }
    res.json(result)
  } catch (err) {
    console.error('[REPORTS OVERVIEW ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

export default router
