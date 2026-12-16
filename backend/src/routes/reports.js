import { Router } from 'express'
import { query } from '../lib/db.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { getCached, setCached } from '../lib/fastCache.js'
import { isContainerUomName } from '../lib/packageQuantity.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)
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

function formatPeriodBucketKey(row, groupBy, buckets) {
  if (groupBy === 'day') {
    const rowDate = row.date_str
    const matched = buckets.find(b =>
      (b.type === 'day' && b.dateStr === rowDate) ||
      (b.type === 'range' && rowDate >= b.startDateStr && rowDate <= b.endDateStr)
    )
    return matched?.key || null
  }
  const m = Number.parseInt(row.month_num, 10)
  const y = Number.parseInt(row.year_num, 10)
  return `${y}-${m}`
}

async function buildBillingOverview(userId, timeConfig) {
  const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds
  const params = [userId, customStart, customEnd, daysBack, monthsBack]
  const { buckets, groupBy } = timeConfig

  const [billsRes, monthlyRes, spreadRes, quotesOpenRes] = await Promise.all([
    query(
      `SELECT b.id, b.bill_number, b.order_number, b.amount, COALESCE(b.discount, 0) AS discount,
              COALESCE(b.status, 'unpaid') AS status, b.due_date, b.paid_at, b.created_at,
              COALESCE(NULLIF(TRIM(c.name), ''), 'Walk-in Customer') AS customer_name,
              COALESCE(c.company, c.company_name, '') AS customer_company,
              COALESCE(bi_agg.subtotal, b.amount) AS net_amount,
              COALESCE(bi_agg.primary_category, 'General') AS primary_category
       FROM bills b
       LEFT JOIN people c ON b.customer_id = c.id
       LEFT JOIN (
         SELECT bi.bill_id,
                SUM(bi.quantity * bi.price) AS subtotal,
                MAX(NULLIF(TRIM(p.category), '')) AS primary_category
         FROM bill_items bi
         LEFT JOIN products p ON bi.product_id = p.id
         GROUP BY bi.bill_id
       ) bi_agg ON bi_agg.bill_id = b.id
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
       ORDER BY
         CASE WHEN LOWER(COALESCE(b.status, 'unpaid')) <> 'paid' THEN 0 ELSE 1 END ASC,
         b.created_at DESC
       LIMIT 300`,
      params
    ),
    groupBy === 'day'
      ? query(
          `SELECT (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date::text AS date_str,
                  COALESCE(SUM(CASE WHEN LOWER(b.status) = 'paid' THEN b.amount ELSE 0 END), 0) AS paid_amount,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(b.status, 'unpaid')) <> 'paid' THEN b.amount ELSE 0 END), 0) AS unpaid_amount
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
           GROUP BY 1`,
          params
        )
      : query(
          `SELECT EXTRACT(MONTH FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS month_num,
                  EXTRACT(YEAR FROM (b.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS year_num,
                  COALESCE(SUM(CASE WHEN LOWER(b.status) = 'paid' THEN b.amount ELSE 0 END), 0) AS paid_amount,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(b.status, 'unpaid')) <> 'paid' THEN b.amount ELSE 0 END), 0) AS unpaid_amount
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
           GROUP BY 1, 2`,
          params
        ),
    query(
      `SELECT COALESCE(NULLIF(TRIM(c.name), ''), 'Walk-in Customer') AS account_name,
              COALESCE(SUM(b.amount), 0) AS total_billed,
              COALESCE(SUM(CASE WHEN LOWER(b.status) = 'paid' THEN b.amount ELSE 0 END), 0) AS paid_amount,
              BOOL_OR(LOWER(COALESCE(b.status, 'unpaid')) <> 'paid') AS has_unpaid
       FROM bills b
       LEFT JOIN people c ON b.customer_id = c.id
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
       GROUP BY 1`,
      params
    ),
    query(
      `SELECT COUNT(*) AS open_quotes
       FROM quotes q
       WHERE (q.user_id::text = $1::text OR q.user_id = 'default-user' OR $1 = 'default-user')
         AND LOWER(COALESCE(q.status, 'draft')) NOT IN ('accepted', 'declined', 'rejected')`,
      [userId]
    ).catch(() => ({ rows: [{ open_quotes: 0 }] }))
  ])

  const bills = billsRes.rows || []
  let grossRevenue = 0
  let netRevenue = 0
  let paidAmount = 0
  let unpaidAmount = 0
  let totalDiscount = 0
  let paidCount = 0
  let unpaidCount = 0
  const customerSet = new Set()

  const rows = bills.map(b => {
    const amt = Number.parseFloat(b.amount) || 0
    const netAmt = Number.parseFloat(b.net_amount) || amt
    const disc = Number.parseFloat(b.discount) || 0
    const isPaid = String(b.status || '').toLowerCase() === 'paid'
    const dueStr = b.due_date ? new Date(b.due_date).toISOString().slice(0, 10) : null

    grossRevenue += amt
    netRevenue += netAmt
    totalDiscount += disc
    customerSet.add(b.customer_name)

    let derivedStatus = 'Unpaid'
    if (isPaid) {
      derivedStatus = 'Paid'
      paidAmount += amt
      paidCount += 1
    } else {
      unpaidAmount += amt
      unpaidCount += 1
    }

    return {
      id: b.id,
      ref: b.bill_number || `INV-${b.id}`,
      secondary: b.primary_category || 'General',
      account: b.customer_name,
      primaryValue: Math.round(amt),
      secondaryValue: isPaid ? 0 : Math.round(amt),
      status: derivedStatus,
      extraMetric: Math.round(disc),
      dateLabel: dueStr || (b.created_at ? new Date(b.created_at).toISOString().slice(0, 10) : '—')
    }
  })

  const bucketMap = {}
  buckets.forEach(b => {
    bucketMap[b.key] = { label: b.label, barA: 0, barB: 0, barC: 0, pct: 0 }
  })
  monthlyRes.rows.forEach(r => {
    const key = formatPeriodBucketKey(r, groupBy, buckets)
    if (key && bucketMap[key]) {
      bucketMap[key].barA += Math.round(Number.parseFloat(r.paid_amount) || 0)
      bucketMap[key].barB += Math.round(Number.parseFloat(r.unpaid_amount) || 0)
    }
  })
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
  spreadRes.rows.forEach(r => {
    const tot = Number.parseFloat(r.total_billed) || 0
    const paid = Number.parseFloat(r.paid_amount) || 0
    const pct = tot > 0 ? (paid / tot) * 100 : 100
    if (r.has_unpaid) spreadBuckets[4].count += 1
    else if (pct < 50) spreadBuckets[0].count += 1
    else if (pct < 80) spreadBuckets[1].count += 1
    else if (pct < 100) spreadBuckets[2].count += 1
    else spreadBuckets[3].count += 1
  })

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
          { label: 'Open quotes', value: Number.parseInt(quotesOpenRes.rows[0]?.open_quotes, 10) || 0, format: 'number', tone: 'neutral' }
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
      subtitle: `Unpaid first, then paid · ${rows.length} invoices`,
      tabs: [
        { key: 'All', label: 'All', count: rows.length },
        { key: 'Unpaid', label: 'Unpaid', count: unpaidCount },
        { key: 'Paid', label: 'Paid', count: paidCount }
      ],
      columns: ['Bill', 'Category', 'Customer', 'Billed', 'Unpaid', 'Status', 'Discount', 'Date / Due'],
      rows
    }
  }
}

function resolveInventoryPackMeta(rawUnit) {
  const raw = String(rawUnit || '').trim()
  const u = raw.toLowerCase()
  const unitCode = ['lit', 'lite', 'liter', 'liters', 'litre', 'litres'].includes(u) ? 'ltr' : raw

  if (['kg', 'kgs', 'kilogram', 'kilograms', 'ton', 'tons', 'quintal', 'qtl'].includes(u)) {
    return { normalizedUnit: raw || 'kgs', name: 'Bag', plural: 'Bags', looseShort: 'kg' }
  }
  if (['g', 'gm', 'gram', 'grams'].includes(u)) {
    return { normalizedUnit: raw, name: 'Pack', plural: 'Packs', looseShort: 'g' }
  }
  if (['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l'].some(k => u.includes(k))) {
    return { normalizedUnit: unitCode, name: 'Drum', plural: 'Drums', looseShort: 'ltr' }
  }
  if (['ml', 'milliliter', 'milliliters'].includes(u)) {
    return { normalizedUnit: raw, name: 'Bottle', plural: 'Bottles', looseShort: 'ml' }
  }
  if (['meters', 'meter', 'mtr', 'mtrs', 'm'].some(k => u.includes(k))) {
    return { normalizedUnit: raw, name: 'Roll', plural: 'Rolls', looseShort: 'mtr' }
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
  return { normalizedUnit: unitCode || 'pcs', name: 'Pack', plural: 'Packs', looseShort: unitCode || 'pcs' }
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
  return { singular: clean, plural: `${clean}s` }
}

function formatInventoryStockLabels(stock, bagWeight, unit, looseKg, unitName = '') {
  const bw = Number.parseFloat(bagWeight) || 1
  const loose = Math.round((Number.parseFloat(looseKg) || 0) * 100) / 100
  const meta = resolveInventoryPackMeta(unit)
  const customForms = resolveCustomUnitNameForms(unitName)

  if ((isContainerUomName(unitName) && bw > 1) || loose > 0) {
    const fullPacks = Math.floor(stock)
    const derivedLoose = loose > 0 ? loose : Math.round((stock - fullPacks) * bw * 100) / 100
    const singular = customForms?.singular || meta.name
    const plural = customForms?.plural || meta.plural
    const packLabel = fullPacks === 1 ? singular : plural
    return {
      qtyLabel: `${fullPacks} ${packLabel}`,
      looseVal: derivedLoose,
      looseLabel: `${derivedLoose} ${meta.looseShort}`
    }
  }

  let scalarUnitLabel = meta.normalizedUnit
  if (customForms) {
    scalarUnitLabel = Number(stock) === 1 ? customForms.singular : customForms.plural
  }

  return {
    qtyLabel: `${stock} ${scalarUnitLabel}`,
    looseVal: 0,
    looseLabel: `0 ${meta.looseShort}`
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
     ORDER BY stock ASC, updated_at DESC
     LIMIT 400`,
    [userId]
  )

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

    return {
      id: p.id,
      ref: p.name,
      secondary: p.category,
      account: p.sku_ref,
      primaryValue: val,
      secondaryValue: Math.round(price),
      status: statusLabel,
      qtyLabel: stockLabels.qtyLabel,
      extraMetric: stockLabels.looseVal,
      looseLabel: stockLabels.looseLabel,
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
      columns: ['Product', 'Category', 'SKU / HSN', 'Stock Value', 'Unit Price', 'Status', 'On Hand', 'Loose (kg)', 'Updated'],
      rows
    }
  }
}

async function buildQuotesOverview(userId, timeConfig) {
  const { customStart, customEnd, daysBack, monthsBack } = timeConfig.dateBounds
  const params = [userId, customStart, customEnd, daysBack, monthsBack]
  const { buckets, groupBy } = timeConfig

  const [quotesRes, monthlyRes] = await Promise.all([
    query(
      `SELECT q.id, q.quote_number, q.order_number, q.customer_name, q.customer_company,
              COALESCE(q.total_amount, 0) AS total_amount, COALESCE(q.tax_amount, 0) AS tax_amount,
              COALESCE(q.status, 'Draft') AS status, q.issue_date, q.valid_until, q.line_items, q.created_at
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
         q.created_at DESC
       LIMIT 300`,
      params
    ),
    groupBy === 'day'
      ? query(
          `SELECT (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date::text AS date_str,
                  COALESCE(SUM(CASE WHEN LOWER(q.status) = 'accepted' THEN q.total_amount ELSE 0 END), 0) AS accepted_amt,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(q.status, 'draft')) NOT IN ('accepted', 'declined', 'rejected') THEN q.total_amount ELSE 0 END), 0) AS pending_amt,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(q.status, '')) IN ('declined', 'rejected') THEN q.total_amount ELSE 0 END), 0) AS declined_amt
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
           GROUP BY 1`,
          params
        )
      : query(
          `SELECT EXTRACT(MONTH FROM (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS month_num,
                  EXTRACT(YEAR FROM (q.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS year_num,
                  COALESCE(SUM(CASE WHEN LOWER(q.status) = 'accepted' THEN q.total_amount ELSE 0 END), 0) AS accepted_amt,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(q.status, 'draft')) NOT IN ('accepted', 'declined', 'rejected') THEN q.total_amount ELSE 0 END), 0) AS pending_amt,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(q.status, '')) IN ('declined', 'rejected') THEN q.total_amount ELSE 0 END), 0) AS declined_amt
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
           GROUP BY 1, 2`,
          params
        )
  ])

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

  const rows = quotes.map(q => {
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

    return {
      id: q.id,
      ref: q.quote_number || `QT-${q.id}`,
      secondary: q.order_number || 'Quotation',
      account: q.customer_company || q.customer_name || 'Customer',
      primaryValue: Math.round(amt),
      secondaryValue: Math.round(tax),
      status: normalizedStatus,
      extraMetric: Math.round(amt - tax),
      dateLabel: q.valid_until ? new Date(q.valid_until).toISOString().slice(0, 10) : '—'
    }
  })

  const bucketMap = {}
  buckets.forEach(b => {
    bucketMap[b.key] = { label: b.label, barA: 0, barB: 0, barC: 0, pct: 0 }
  })
  monthlyRes.rows.forEach(r => {
    const key = formatPeriodBucketKey(r, groupBy, buckets)
    if (key && bucketMap[key]) {
      bucketMap[key].barA += Math.round(Number.parseFloat(r.accepted_amt) || 0)
      bucketMap[key].barB += Math.round(Number.parseFloat(r.pending_amt) || 0)
      bucketMap[key].barC += Math.round(Number.parseFloat(r.declined_amt) || 0)
    }
  })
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
      subtitle: `Pending first, then declined · ${rows.length} quotes`,
      tabs: [
        { key: 'All', label: 'All', count: rows.length },
        { key: 'Pending', label: 'Pending', count: pendingCount },
        { key: 'Accepted', label: 'Accepted', count: acceptedCount },
        { key: 'Declined', label: 'Declined', count: declinedCount }
      ],
      columns: ['Quote', 'Order Ref', 'Customer', 'Total', 'Tax', 'Status', 'Subtotal', 'Valid Until'],
      rows
    }
  }
}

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
    ? `reports:overview:v4:${userId}:${safeTab}:${dayFilter}:${startDate}:${endDate}`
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

    if (cacheKey) void setCached(redis, cacheKey, result, 60)
    res.json(result)
  } catch (err) {
    console.error('[REPORTS OVERVIEW ERROR]', err)
    res.status(500).json({ error: err.message })
  }
})

export default router
