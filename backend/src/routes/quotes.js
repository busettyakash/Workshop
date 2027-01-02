import express from 'express'
import crypto from 'node:crypto'
import { query } from '../lib/db.js'
import { ensureSchemaOnce } from '../lib/schemaReady.js'
import { sendEmail } from '../lib/smtp.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { apiLimiter, emailLimiter } from '../middleware/rateLimit.js'
import { getInvoiceEmailTemplate, getQuoteEmailTemplate } from '../utils/emailTemplates.js'
import { getProductHsnMap, enrichItemsWithCache } from '../lib/productCache.js'
import { mergeLineItemMetadata, parseItemsArray } from '../lib/packDisplay.js'
import { generateWorkspaceBillNumber } from '../lib/invoicePrefix.js'
import { clearProductsCache } from './products.js'
import { deductStockForItemsBatch, insertBillItemsBatch } from '../lib/batchHelpers.js'
import redis from '../lib/redis.js'
import { setCached, deleteCachedPattern, clearMemoryCachePrefix, withTimeout } from '../lib/fastCache.js'
import { generateInvoicePdfBuffer } from '../utils/generateInvoicePdf.js'
import { executeWorkflowPipeline } from './workflows.js'
import { dispatchDurableWorkflowEvent, linkOutboxRunId, setOutboxExecutor } from '../lib/workflowOutbox.js'
import { clearBillingCache } from './billing.js'
import { clearPeopleCache } from './people.js'
import { resolveBackendOrigin } from '../lib/backendUrl.js'
import { parsePaginationParams } from '../utils/pagination.js'

const router = express.Router()
router.use(apiLimiter)

// One-time schema migration — runs in parallel only once per server start
async function initSchema() {
  const checkRes = await query(`
    SELECT
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'quotes'
         AND column_name IN ('tax_rate','order_number','customer_address','customer_gstin','template_fields','created_by_name','created_by_email','created_by_role')) AS q_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bill_items'
         AND column_name IN ('product_name','line_total')) AS bi_cols,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bills'
         AND column_name IN ('order_number','tax_rate','tax_amount','template_fields')) AS b_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'emails'
         AND column_name = 'to_email') AS e_col,
      (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'people'
         AND column_name IN ('address','gstin')) AS ppl_addr_col,
      (SELECT COUNT(*) FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN ('idx_people_user_lower_email','idx_people_user_lower_name','idx_workflows_user_live_updated')) AS perf_idxs
  `).catch(() => ({ rows: [] }))

  const row = checkRes.rows[0]
  if (Number(row?.q_cols) === 8 && Number(row?.bi_cols) === 2 && Number(row?.b_col) === 4 && Number(row?.e_col) === 1 && Number(row?.ppl_addr_col) === 2 && Number(row?.perf_idxs) === 3) {
    return
  }

  await query(`
    CREATE TABLE IF NOT EXISTS bill_items (
      id SERIAL PRIMARY KEY,
      bill_id INT,
      product_id INT,
      product_name TEXT,
      quantity NUMERIC(10,2),
      price NUMERIC(10,2),
      line_total NUMERIC(10,2),
      created_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS product_name TEXT;
    ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS line_total NUMERIC(10,2);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS order_number VARCHAR(50);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_address TEXT;
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_gstin TEXT;
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS template_fields JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
    ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS order_number VARCHAR(50);
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2) DEFAULT 0;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12,2) DEFAULT 0;
    ALTER TABLE bills ADD COLUMN IF NOT EXISTS template_fields JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE emails ADD COLUMN IF NOT EXISTS to_email TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE people ADD COLUMN IF NOT EXISTS gstin TEXT;
    CREATE INDEX IF NOT EXISTS idx_quotes_user_created ON quotes (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_quotes_number ON quotes (quote_number);
    CREATE INDEX IF NOT EXISTS idx_people_user_lower_email ON people (user_id, LOWER(email));
    CREATE INDEX IF NOT EXISTS idx_people_user_lower_name ON people (user_id, LOWER(name));
    CREATE INDEX IF NOT EXISTS idx_workflows_user_live_updated ON workflows (user_id, is_live DESC, updated_at DESC);
  `)
}
router.use(async (_req, _res, next) => {
  try {
    await ensureSchemaOnce('quotes_gstin_tf_idx_v2', initSchema)
    next()
  } catch (err) {
    next(err)
  }
})

const QUOTE_SIGNING_SECRET = process.env.JWT_SECRET || null

export function computeQuoteToken(quoteId, createdAt = '') {
  if (!QUOTE_SIGNING_SECRET) return null
  return crypto.createHmac('sha256', QUOTE_SIGNING_SECRET)
    .update(`${quoteId}:${createdAt}`)
    .digest('hex')
    .slice(0, 32)
}

/* ── PUBLIC RESPONSE ENDPOINT: GET /api/quotes/respond ── */
router.get('/respond', emailLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const { id, action, token } = req.query
    if (!id || !['Accepted', 'Declined'].includes(action)) {
      return res.status(400).send('<h3>Invalid quotation response request.</h3>')
    }

    const quoteRes = await query('SELECT * FROM quotes WHERE id = $1', [id])
    if (quoteRes.rows.length === 0) {
      return res.status(404).send('<h3>Quotation not found.</h3>')
    }

    const quote = quoteRes.rows[0]

    // Verify cryptographic token to prevent IDOR attacks
    const expectedToken = computeQuoteToken(quote.id, quote.created_at)
    const tokenStr = typeof token === 'string' ? token : ''
    const tokenValid = Boolean(
      QUOTE_SIGNING_SECRET &&
      expectedToken?.length &&
      tokenStr.length === expectedToken.length &&
      crypto.timingSafeEqual(Buffer.from(tokenStr), Buffer.from(expectedToken))
    )
    if (!tokenValid) {
      return res.status(403).send('<h3>Forbidden: Invalid or missing quotation response token.</h3>')
    }

    const currentStatus = String(quote.status || '').trim().toLowerCase()
    if (['accepted', 'declined', 'converted', 'expired'].includes(currentStatus)) {
      let billInfo = null
      if (['accepted', 'converted'].includes(currentStatus)) {
        const bRes = await query(
          `SELECT bill_number FROM bills
           WHERE user_id::text = $3::text
             AND (($1::text <> '' AND order_number = $1) OR ($2::text IS NOT NULL AND notes LIKE $2))
           ORDER BY id DESC LIMIT 1`,
          [quote.order_number || '', quote.quote_number ? `%${quote.quote_number}%` : null, quote.user_id]
        ).catch(() => ({ rows: [] }))
        if (bRes.rows.length > 0) billInfo = bRes.rows[0]
      }
      return res.send(buildAlreadyRespondedHtml(quote, billInfo))
    }

    const generatedOrderNum = (quote.order_number && quote.order_number !== 'null') ? quote.order_number : `ORD-${crypto.randomInt(10000, 100000)}`
    const precomputedBillNum = action === 'Accepted'
      ? await generateWorkspaceBillNumber(quote.user_id, 6)
      : null

    // Atomically claim the quotation only if it has not yet been accepted or declined
    const updateRes = await query(
      `UPDATE quotes 
       SET status = $1, order_number = $2, updated_at = NOW() 
       WHERE id = $3 AND LOWER(status) NOT IN ('accepted', 'declined', 'converted', 'expired')
       RETURNING *`,
      [action, generatedOrderNum, id]
    )

    if (updateRes.rows.length === 0) {
      const latestQuote = await query('SELECT * FROM quotes WHERE id = $1', [id]).catch(() => ({ rows: [quote] }))
      const finalQuote = latestQuote.rows[0] || quote
      let billInfo = null
      const bRes = await query(
        `SELECT bill_number FROM bills
         WHERE user_id::text = $3::text
           AND (($1::text <> '' AND order_number = $1) OR ($2::text IS NOT NULL AND notes LIKE $2))
         ORDER BY id DESC LIMIT 1`,
        [finalQuote.order_number || '', finalQuote.quote_number ? `%${finalQuote.quote_number}%` : null, finalQuote.user_id]
      ).catch(() => ({ rows: [] }))
      if (bRes.rows.length > 0) billInfo = bRes.rows[0]
      return res.send(buildAlreadyRespondedHtml(finalQuote, billInfo))
    }

    const updatedQuote = updateRes.rows[0]

    const inboxRecordPromise = query(
      `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, is_read, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'inbox', false, $6, NOW(), NOW())`,
      [
        updatedQuote.customer_name || 'Customer',
        updatedQuote.customer_email || 'customer@workshop.app',
        `Re: Quotation #${updatedQuote.quote_number} ${action}`,
        `<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif; padding:16px; color:#1e293b;">
          <h3 style="margin-top:0; color:#0f172a;">Quotation #${escapeHtml(updatedQuote.quote_number)} ${escapeHtml(action)}</h3>
          <p>Customer <strong>${escapeHtml(updatedQuote.customer_name)}</strong> has <strong>${escapeHtml(action.toLowerCase())}</strong> quotation #${escapeHtml(updatedQuote.quote_number)} for total amount ₹${Number.parseFloat(updatedQuote.total_amount || 0).toFixed(2)}.</p>
          ${action === 'Accepted' ? `<p style="color:#16a34a; font-weight:bold;">✅ Order <strong>${escapeHtml(generatedOrderNum)}</strong> & Invoice generated in Billing.</p>` : ''}
        </div>`,
        `Quotation #${updatedQuote.quote_number} was ${action.toLowerCase()} by ${updatedQuote.customer_name}`,
        updatedQuote.user_id
      ]
    ).catch(eErr => console.error('[Quote Response Inbox Record Error]', eErr.message))

    const autoBillNotice = action === 'Accepted'
      ? await handleQuoteAcceptedResponse(updatedQuote, generatedOrderNum, precomputedBillNum)
      : await handleQuoteDeclinedResponse(updatedQuote)

    await inboxRecordPromise

    res.send(buildQuoteResponseRecordedHtml(updatedQuote, action, autoBillNotice))
  } catch (err) {
    console.error('[Quotes Respond Error]', err)
    res.status(500).send('<h3>Error processing quotation response.</h3>')
  }
})

router.use(requireAuth)

const getUserId = (req) => req.workspaceId || req.user?.id || 'default-user'

export async function clearQuoteCache(userId) {
  try {
    await deleteCachedPattern(redis, `quotes:${userId}:*`)
    await deleteCachedPattern(redis, `quotes:default-user:*`)
    await deleteCachedPattern(redis, `quotes:*`)
  } catch { }
}

const triggerWorkflowForQuote = async (userId, quote, actionName = 'Record created', options = {}) => {
  const { outboxId = null, existingRunId = null, throwOnError = false } = options
  try {
    let effectiveUserId = userId || quote?.user_id || '00000000-0000-0000-0000-000000000000'
    const quoteId = quote?.id || quote?.quote_number || 'new'
    const isDeclined = actionName === 'Declined'
    const branch = isDeclined ? 'declined' : 'accepted'

    // If outbox retry is resuming an already-created workflow run, pick up from next unfinished step
    if (existingRunId) {
      const existingRes = await query('SELECT * FROM workflow_runs WHERE id = $1', [existingRunId]).catch(() => ({ rows: [] }))
      const existingRun = existingRes.rows[0]
      if (existingRun) {
        if (existingRun.status === 'Completed') {
          return { runId: existingRun.id, status: 'Completed' }
        }
        const nextStep = Math.max(1, Number(existingRun.current_step || 0) + 1)
        await executeWorkflowPipeline({ runId: existingRun.id, startStep: nextStep, branch })
        return { runId: existingRun.id, status: 'Completed' }
      }
    }

    // Debounce / Deduplication Lock: Prevent duplicate runner if triggered within 10 seconds for the same quote action
    const dedupKey = `workflow:dedup:quote:${effectiveUserId}:${quoteId}:${actionName}`
    const alreadyTriggered = await redis.get(dedupKey).catch(() => null)
    if (alreadyTriggered && !outboxId) {
      console.log(`[Quote Workflow] ⏸️ Duplicate workflow runner prevented for quote #${quoteId} (Event: ${actionName}). Already dispatched.`)
      return null
    }
    // Set 10s cooldown lock to prevent duplicate runners
    await redis.set(dedupKey, '1', { ex: 10 }).catch(() => { })

    // 1. Fetch only active LIVE workflows
    const wfRes = await query(
      `SELECT id, name, is_live, nodes FROM workflows 
       WHERE is_live = true 
         AND COALESCE(nodes->>'workflowType', 'quotation') = 'quotation'
         AND (user_id::text = $1::text OR user_id::text = '00000000-0000-0000-0000-000000000000' OR $1::text = '00000000-0000-0000-0000-000000000000' OR user_id::text = 'default-user' OR $1::text = 'default-user')
       ORDER BY updated_at DESC LIMIT 1`,
      [effectiveUserId]
    ).catch(e => { console.error('[Quote Workflow Fetch Error]', e.message); return { rows: [] } })

    if (wfRes.rows.length === 0) {
      console.log('[Quote Workflow] ⏸️ Skipping automation: No LIVE workflow found')
      return null
    }
    if (!wfRes.rows[0].is_live) {
      console.log('[Quote Workflow] ⏸️ Skipping automation: Workflow is in Draft mode')
      return null
    }

    const wf = wfRes.rows[0]
    const wfId = wf.id

    // 2. Check Redis live cache for immediate toggle state
    const cachedLive = await redis.get(`workflow:${wfId}:is_live`).catch(() => null)
    if (cachedLive === '0') {
      console.log(`[Quote Workflow] ⏸️ Workflow #${wfId} is paused in Redis. Skipping execution.`)
      return null
    }

    if (wfId && quote) {
      const custName = quote.customer_name || 'Customer'
      const totalVal = Number.parseFloat(quote.total_amount || 0)
      const quoteNum = quote.quote_number || `QT-${quote.id || 'New'}`
      const companyLabel = isDeclined ? `${custName} (${quoteNum}) · Declined` : `${custName} (${quoteNum})`

      const runRes = await query(
        `INSERT INTO workflow_runs (workflow_id, user_id, status, test_company, test_value, current_step, created_at)
         VALUES ($1, $2, 'Executing', $3, $4, 0, NOW()) RETURNING *`,
        [wfId, effectiveUserId, companyLabel, totalVal]
      ).catch(e => { console.error('[Workflow Run Insert Error]', e.message); throw e })

      const run = runRes.rows[0]
      if (run) {
        const logKey = `run:${run.id}:logs`
        clearMemoryCachePrefix('workflow_runs:')
        clearMemoryCachePrefix('workflow_run_logs:')
        await Promise.all([
          outboxId ? linkOutboxRunId(outboxId, run.id) : Promise.resolve(),
          redis.set(`run:${run.id}:quote_id`, String(quote.id), { ex: 86400 }).catch(() => { }),
          redis.rpush(logKey, JSON.stringify({
            time: new Date().toISOString(),
            step: 0,
            text: `Trigger: ${actionName} — Customer '${custName}' (#${quoteNum}) for ₹${totalVal.toLocaleString('en-IN')}`
          })).then(() => redis.expire(logKey, 86400)).catch(() => { }),
          redis.del(`workflows:list:${effectiveUserId}`).catch(() => { }),
        ])

        // Immediately advance workflow pipeline in-process using preloaded run & workflow nodes
        await executeWorkflowPipeline({
          runId: run.id,
          workflowId: wfId,
          startStep: 1,
          branch,
          preloadedRun: run,
          preloadedNodes: wf.nodes,
        })

        console.log(`[Quote Workflow Triggered] ✅ Run #${run.id} started for LIVE workflow #${wfId} (${actionName}, branch: ${branch})`)
        return { runId: run.id, status: 'Completed' }
      }
    }
    if (wfId && quote) throw new Error('Workflow run was not created')
    return { skipped: true, reason: 'no-workflow-run' }
  } catch (err) {
    console.error('[Quote Workflow Trigger Error]', err.message)
    if (throwOnError) throw err
    return null
  }
}

setOutboxExecutor(async (job) => {
  const payload = typeof job.payload === 'string' ? JSON.parse(job.payload) : (job.payload || {})
  return triggerWorkflowForQuote(
    payload.userId || job.user_id,
    payload.quote,
    payload.actionName || 'Accepted',
    { outboxId: job.id, existingRunId: job.run_id, throwOnError: true }
  )
})

async function enqueueQuoteWorkflow(userId, quote, actionName = 'Accepted', { waitUntilFinished = false } = {}) {
  const quoteId = quote?.id || null
  const dedupKey = `quote:${quoteId || quote?.quote_number || 'new'}:${actionName}`
  const eventType = `quote.${String(actionName).toLowerCase()}`
  try {
    await dispatchDurableWorkflowEvent({
      eventType,
      dedupKey,
      userId: userId || quote?.user_id || 'default-user',
      quoteId,
      payload: {
        userId: userId || quote?.user_id || 'default-user',
        quote,
        actionName
      },
      waitUntilFinished
    })
  } catch (err) {
    console.error('[Durable Outbox Enqueue Error, falling back direct]', err.message)
    if (waitUntilFinished) {
      await triggerWorkflowForQuote(userId, quote, actionName)
    } else {
      setImmediate(() => {
        triggerWorkflowForQuote(userId, quote, actionName).catch(() => { })
      })
    }
  }
}

const decreaseProductStockForQuote = async (items, userId, quoteRef) => {
  if (!Array.isArray(items) || items.length === 0) return
  await deductStockForItemsBatch({
    items,
    userId,
    source: 'Quote',
    sourceRef: quoteRef,
    actionLabel: 'quote acceptance',
    dbQuery: (sqlText, sqlParams) => query(sqlText, sqlParams)
  })
  if (userId) {
    await Promise.all([
      clearProductsCache(userId),
      deleteCachedPattern(redis, `import_stock:${userId}*`),
      deleteCachedPattern(redis, `import_stock_note:${userId}*`),
      deleteCachedPattern(redis, `profit_margin:${userId}*`),
    ]).catch(() => { })
  }
}

function isWorkflowNodeEmailStep(s) {
  if (!s) return false
  const tag = String(s.tag || '').toLowerCase()
  const id = String(s.id || '').toLowerCase()
  if (tag === 'billing' || tag === 'inventory' || id === 'step-inventory' || id === 'step-bill') {
    return false
  }

  const badge = String(s.badge || '').toLowerCase()
  const title = String(s.title || '').toLowerCase()
  const icon = String(s.icon || '').toLowerCase()
  const iconType = String(s.iconType || '').toLowerCase()

  return (
    tag === 'email' ||
    tag === 'multi-contact' ||
    badge === 'email' ||
    icon === 'mail' ||
    iconType === 'send' ||
    iconType === 'mail' ||
    id === 'act-multi-recipient' ||
    id === 'step-email' ||
    title.includes('send invoice email') ||
    title.includes('multiple') ||
    title.includes('rejection') ||
    title.includes('decline')
  )
}

function extractWorkflowStepsToCheck(nodes, branch) {
  if (!nodes || typeof nodes !== 'object') return []
  if (branch === 'declined') {
    return Array.isArray(nodes.declinedSteps) ? nodes.declinedSteps : []
  }
  if (Array.isArray(nodes.acceptedSteps)) {
    return nodes.acceptedSteps
  }
  if (Array.isArray(nodes)) {
    return nodes
  }
  return []
}

const isEmailStepActiveInWorkflow = async (userId, branch = 'accepted') => {
  try {
    const wfRes = await query(
      `SELECT nodes, is_live, name FROM workflows 
       WHERE COALESCE(nodes->>'workflowType', 'quotation') = 'quotation'
         AND (user_id::text = $1::text OR user_id::text = '00000000-0000-0000-0000-000000000000' OR $1::text = '00000000-0000-0000-0000-000000000000' OR user_id::text = 'default-user' OR $1::text = 'default-user')
       ORDER BY is_live DESC, updated_at DESC LIMIT 1`,
      [userId || 'default-user']
    ).catch(e => { console.error('[Email Check Fetch Error]', e.message); return { rows: [] } })

    if (!wfRes.rows.length) {
      console.log(`[Email Check] No workflow found for user ${userId} — skipping email`)
      return false
    }
    const wf = wfRes.rows[0]

    if (!wf.is_live) {
      console.log(`[Email Check] Workflow "${wf.name}" is in Draft mode — skipping email`)
      return false
    }

    let nodes = wf.nodes
    if (typeof nodes === 'string') {
      try { nodes = JSON.parse(nodes) } catch { nodes = null }
    }

    const stepsToCheck = extractWorkflowStepsToCheck(nodes, branch)
    const hasEmailStep = stepsToCheck.some(isWorkflowNodeEmailStep)

    console.log(`[Email Check] Workflow "${wf.name}" (${branch}, live: ${wf.is_live}) — hasEmailStep: ${hasEmailStep}`)
    return hasEmailStep
  } catch (e) {
    console.warn('[Email Check Error]', e.message)
    return false
  }
}

const sendInvoiceEmailToCustomer = async (quote, bill, billItems, _orderNumber = null) => {
  if (!quote?.customer_email) return

  // Check if "Send Invoice Email" node is enabled in active workflow
  const isEmailEnabled = await isEmailStepActiveInWorkflow(quote.user_id)
  if (!isEmailEnabled) {
    console.log(`[Invoice Email] ⏸️ Skipping automatic invoice email for quote #${quote.quote_number || quote.id}: "Send Invoice Email" node was removed from workflow.`)
    return
  }

  const [shopProfileRes, catalogMap, cachedPdfRes] = await Promise.all([
    query('SELECT shop_name, phone, gstin, email, address FROM shop_profiles WHERE user_id::text = $1::text LIMIT 1', [quote.user_id || 'default-user']).catch(() => ({ rows: [] })),
    getProductHsnMap(quote.user_id),
    quote?.id
      ? query(`SELECT pdf_base64 FROM quote_pdf_cache WHERE quote_id = $1`, [quote.id]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] })
  ])
  const shop = shopProfileRes.rows[0] || {}
  const sellerName = shop.shop_name || shop.name || quote.shop_name || bill?.shop_name || 'Workshop'
  const invNum = bill?.bill_number || `INV-${String(bill?.id || 1).padStart(4, '0')}`
  const totalAmount = Number.parseFloat(bill?.amount || bill?.total_amount || quote?.total_amount || 0)
  const totalFormatted = totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  const billJsonItems = parseItemsArray(bill?.items)
  const fallbackSource = billJsonItems.length > 0 ? billJsonItems : (quote?.line_items || [])
  const mergedBillItems = mergeLineItemMetadata(billItems, fallbackSource)
  const enrichedBillItems = enrichItemsWithCache(mergedBillItems, catalogMap)

  // Generate Email HTML using external template file (invoiceTemplate.js)
  const invoiceHtml = getInvoiceEmailTemplate({ quote, bill, billItems: enrichedBillItems, shop, catalogMap, documentType: 'invoice' })

  let pdfBuffer = cachedPdfRes.rows[0]?.pdf_base64
    ? Buffer.from(cachedPdfRes.rows[0].pdf_base64, 'base64')
    : null
  if (!pdfBuffer || pdfBuffer.length === 0) {
    pdfBuffer = await generateInvoicePdfBuffer({ quote, bill, billItems: enrichedBillItems, shop, type: 'invoice' }).catch(e => {
      console.error('[Invoice PDF Generation Error]', e.message)
      return null
    })
  }

  const attachments = pdfBuffer ? [
    {
      filename: `Tax_Invoice_${invNum}.pdf`,
      content: pdfBuffer,
      contentType: 'application/pdf'
    }
  ] : []

  // 1. Send invoice email to Customer
  await sendEmail({
    to: quote.customer_email,
    subject: `TAX INVOICE ${invNum} from ${sellerName}`,
    html: invoiceHtml,
    attachments
  }).catch(e => console.error('[Invoice Email Send Error Customer]', e.message))

  // 2. Send invoice email copy to Sender (Shop / Workspace)
  const senderEmail = shop.email || process.env.SMTP_USER
  if (senderEmail && senderEmail !== quote.customer_email) {
    await sendEmail({
      to: senderEmail,
      subject: `[Sender Copy] TAX INVOICE ${invNum} issued to ${quote.customer_name}`,
      html: invoiceHtml,
      attachments
    }).catch(e => console.error('[Invoice Email Send Error Sender]', e.message))
  }

  // 3. Save Email Log Record
  await query(
    `INSERT INTO emails (from_name, from_email, to_email, subject, body, preview, direction, user_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'sent', $7, NOW(), NOW())`,
    [
      sellerName,
      quote.customer_email || 'customer@workshop.app',
      quote.customer_email || '',
      `TAX INVOICE ${invNum} from ${sellerName}`,
      invoiceHtml,
      `Tax Invoice #${invNum} for ₹${totalFormatted} sent to ${quote.customer_name}`,
      quote.user_id || 'default-user'
    ]
  ).catch(e => console.error('[Invoice Email Record Save Error]', e.message))
}

/* ── GET /api/quotes ── */
router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const userId = getUserId(req)
    const { page, limit, offset } = parsePaginationParams(req.query, 20)
    const search = req.query.search || ''
    const status = req.query.status || ''
    const _t = req.query._t
    const cacheKey = (!search && !_t) ? `quotes:${userId}:list:${status || 'all'}:${page}:${limit}` : null

    if (cacheKey) {
      const rawCached = await withTimeout(redis.get(cacheKey).catch(() => null), 200)
      if (rawCached !== null && rawCached !== undefined) {
        const cached = typeof rawCached === 'string'
          ? (() => { try { return JSON.parse(rawCached) } catch { return rawCached } })()
          : rawCached
        if (cached) return res.json(cached)
      }
    }

    const searchPattern = search?.trim() ? `%${search.trim()}%` : null
    const statusParam = (status && status !== 'all') ? status : null

    // Paginate first in CTE so shop_profiles and people LATERAL joins run only on the 20 returned rows.
    const dataRes = await query(
      `WITH paged_quotes AS (
         SELECT quotes.*,
           COUNT(*) OVER()::int AS _total
         FROM quotes
         WHERE (quotes.user_id::text = $1::text OR quotes.user_id = 'default-user' OR $1 = 'default-user')
           AND ($2::text IS NULL OR COALESCE(quotes.quote_number, '') ILIKE $2 OR COALESCE(quotes.order_number, '') ILIKE $2 OR COALESCE(quotes.customer_name, '') ILIKE $2 OR COALESCE(quotes.customer_email, '') ILIKE $2)
           AND ($3::text IS NULL OR quotes.status ILIKE $3)
         ORDER BY quotes.created_at DESC
         LIMIT $4 OFFSET $5
       )
       SELECT paged_quotes.*,
         COALESCE(NULLIF(TRIM(paged_quotes.customer_address), ''), cp.address, '') AS customer_address,
         COALESCE(NULLIF(TRIM(paged_quotes.customer_gstin), ''), cp.gstin, '') AS customer_gstin,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone,
         sp.address AS shop_address,
         COALESCE(
           NULLIF(TRIM(paged_quotes.created_by_name), 'Admin'),
           NULLIF(TRIM(CONCAT(sp.first_name, ' ', sp.last_name)), ''),
           sp.shop_name,
           'Admin'
         ) AS created_by_name,
         CASE WHEN paged_quotes.created_by_role ILIKE 'member' THEN 'Member' ELSE 'Admin' END AS created_by_role
       FROM paged_quotes
       LEFT JOIN shop_profiles sp ON paged_quotes.user_id::text = sp.user_id::text
       LEFT JOIN LATERAL (
         SELECT address, gstin FROM people p
         WHERE p.user_id::text = paged_quotes.user_id::text
           AND (
             (NULLIF(TRIM(paged_quotes.customer_email), '') IS NOT NULL AND LOWER(p.email) = LOWER(paged_quotes.customer_email))
             OR (NULLIF(TRIM(paged_quotes.customer_email), '') IS NULL AND LOWER(p.name) = LOWER(paged_quotes.customer_name))
           )
         LIMIT 1
       ) cp ON true
       ORDER BY paged_quotes.created_at DESC`,
      [userId, searchPattern, statusParam, limit, offset]
    )

    let total = dataRes.rows.length > 0 ? Number(dataRes.rows[0]._total || 0) : 0
    if (dataRes.rows.length === 0 && offset > 0) {
      const countRes = await query(
        `SELECT COUNT(*) FROM quotes
         WHERE (user_id::text = $1::text OR user_id = 'default-user' OR $1 = 'default-user')
           AND ($2::text IS NULL OR COALESCE(quote_number, '') ILIKE $2 OR COALESCE(order_number, '') ILIKE $2 OR COALESCE(customer_name, '') ILIKE $2 OR COALESCE(customer_email, '') ILIKE $2)
           AND ($3::text IS NULL OR status ILIKE $3)`,
        [userId, searchPattern, statusParam]
      )
      total = Number.parseInt(countRes.rows[0].count, 10)
    }

    const rows = dataRes.rows.map(({ _total, ...rest }) => rest)

    const payload = {
      data: rows,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1
    }

    if (cacheKey) void setCached(redis, cacheKey, payload, 30)
    res.json(payload)
  } catch (err) {
    console.error('[Quotes GET Error]', err)
    res.status(500).json({ error: 'Failed to fetch quotes' })
  }
})



function resolveQuoteStatusLabel(quote, isAcc, isDec) {
  if (isAcc) return 'Accepted'
  if (isDec) return 'Declined'
  return quote.status || 'Processed'
}

function getStatusTheme(isAcc, isDec) {
  if (isAcc) {
    return {
      bg: '#dcfce7',
      color: '#15803d',
      border: '#bbf7d0',
      icon: '✓',
      infoBg: '#f0fdf4',
      infoColor: '#166534',
      infoBorder: '#bbf7d0'
    }
  }
  if (isDec) {
    return {
      bg: '#fee2e2',
      color: '#b91c1c',
      border: '#fecaca',
      icon: '✕',
      infoBg: '#f1f5f9',
      infoColor: '#475569',
      infoBorder: '#e2e8f0'
    }
  }
  return {
    bg: '#fef3c7',
    color: '#b45309',
    border: '#fde68a',
    icon: '⏳',
    infoBg: '#f1f5f9',
    infoColor: '#475569',
    infoBorder: '#e2e8f0'
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return ''
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function getStatusText(quote, isAcc, isDec, statusLabel) {
  const safeQuoteNum = escapeHtml(quote.quote_number || '')
  const safeStatusLabel = escapeHtml(statusLabel)
  if (isAcc) {
    return {
      title: 'Quotation Confirmed & Accepted',
      heading: 'Quotation Confirmed!',
      subtitle: `Quotation <strong>#${safeQuoteNum}</strong> was accepted and has been registered in our system.`,
      info: '✅ <strong>Order Recorded & Invoiced.</strong> Your order is safely confirmed. If you have questions or need any adjustments, please contact us.'
    }
  }
  if (isDec) {
    return {
      title: 'Quotation Declined',
      heading: 'Quotation Declined',
      subtitle: `Quotation <strong>#${safeQuoteNum}</strong> has been marked as declined.`,
      info: 'No orders or invoices were generated. If you would like an updated quote, please reach out to us.'
    }
  }
  return {
    title: `Quotation ${safeStatusLabel}`,
    heading: `Quotation ${safeStatusLabel}`,
    subtitle: `Quotation <strong>#${safeQuoteNum}</strong> has already been ${safeStatusLabel.toLowerCase()}.`,
    info: 'No further action is required. Please contact us if you have questions.'
  }
}

function buildAlreadyRespondedHtml(quote, billInfo = null) {
  const currentStatus = String(quote.status || '').toLowerCase()
  const isAcc = ['accepted', 'converted'].includes(currentStatus)
  const isDec = currentStatus === 'declined'
  const statusLabel = resolveQuoteStatusLabel(quote, isAcc, isDec)
  const safeStatusLabel = escapeHtml(statusLabel)

  const theme = getStatusTheme(isAcc, isDec)
  const text = getStatusText(quote, isAcc, isDec, statusLabel)

  const safeQuoteNumber = escapeHtml(quote.quote_number || 'N/A')
  const safeTitleQuoteNumber = escapeHtml(quote.quote_number || '')
  const safeOrderNumber = escapeHtml(quote.order_number || '')
  const safeBillNumber = escapeHtml(billInfo?.bill_number || '')
  const safeCustomerName = escapeHtml(quote.customer_name || 'Valued Customer')
  const formattedAmount = Number.parseFloat(quote.total_amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })

  return `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>${text.title} · #${safeTitleQuoteNumber}</title>
        <style>
          * { box-sizing: border-box; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: #f8fafc;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            padding: 24px 16px;
          }
          .card {
            background: #ffffff;
            border-radius: 18px;
            border: 1px solid #e2e8f0;
            padding: 38px 32px;
            max-width: 490px;
            width: 100%;
            text-align: center;
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.05);
          }
          .icon-wrapper {
            width: 60px;
            height: 60px;
            margin: 0 auto 16px;
            border-radius: 50%;
            background: ${theme.bg};
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 28px;
            font-weight: 800;
            color: ${theme.color};
            box-shadow: 0 4px 12px ${isAcc ? 'rgba(21,128,61,0.12)' : 'rgba(0,0,0,0.04)'};
          }
          .badge {
            display: inline-block;
            padding: 6px 18px;
            border-radius: 20px;
            font-weight: 700;
            font-size: 0.85rem;
            background: ${theme.bg};
            color: ${theme.color};
            border: 1px solid ${theme.border};
            margin-bottom: 14px;
          }
          h2 {
            margin: 0 0 10px;
            color: #0f172a;
            font-size: 1.35rem;
            font-weight: 700;
          }
          .subtitle {
            color: #64748b;
            font-size: 0.92rem;
            line-height: 1.55;
            margin: 0 0 20px;
          }
          .details-card {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 12px;
            padding: 14px 18px;
            margin-bottom: 20px;
            text-align: left;
          }
          .detail-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 7px 0;
            font-size: 0.88rem;
            border-bottom: 1px dashed #e2e8f0;
          }
          .detail-row:last-child {
            border-bottom: none;
            padding-bottom: 0;
          }
          .detail-label {
            color: #64748b;
            font-weight: 500;
          }
          .detail-val {
            color: #0f172a;
            font-weight: 600;
          }
          .info-box {
            background: ${theme.infoBg};
            border-radius: 10px;
            padding: 14px 16px;
            font-size: 0.85rem;
            color: ${theme.infoColor};
            line-height: 1.5;
            border: 1px solid ${theme.infoBorder};
            text-align: center;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon-wrapper">${theme.icon}</div>
          <div class="badge">Quotation ${safeStatusLabel}</div>
          <h2>${text.heading}</h2>
          <p class="subtitle">${text.subtitle}</p>

          <div class="details-card">
            <div class="detail-row">
              <span class="detail-label">Quotation ID</span>
              <span class="detail-val">#${safeQuoteNumber}</span>
            </div>
            ${safeOrderNumber ? `
            <div class="detail-row">
              <span class="detail-label">Order Number</span>
              <span class="detail-val">${safeOrderNumber}</span>
            </div>` : ''}
            ${safeBillNumber ? `
            <div class="detail-row">
              <span class="detail-label">Invoice Generated</span>
              <span class="detail-val">#${safeBillNumber}</span>
            </div>` : ''}
            <div class="detail-row">
              <span class="detail-label">Customer</span>
              <span class="detail-val">${safeCustomerName}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">Total Amount</span>
              <span class="detail-val" style="color: #0f172a; font-size: 0.95rem; font-weight: 700;">₹${formattedAmount}</span>
            </div>
          </div>

          <div class="info-box">
            ${text.info}
          </div>
        </div>
      </body>
    </html>
  `
}

async function resolveCustomerForQuote(quote, userId) {
  let customerId = quote.person_id || null
  if (customerId) return customerId

  const effectiveUser = userId || 'default-user'
  const cleanEmail = String(quote.customer_email || '').trim().toLowerCase()
  const cleanName = String(quote.customer_name || '').trim().toLowerCase()

  // Match by customer name first so test/shared emails never link a bill to a different person.
  // Fall back to email-only matching only when the quote has no customer name.
  const personRes = await query(
    `SELECT id FROM people
     WHERE (user_id::text = $1::text OR user_id = 'default-user')
       AND (
         (
           $3 <> ''
           AND LOWER(TRIM(name)) = $3
           AND ($2 = '' OR NULLIF(TRIM(email), '') IS NULL OR LOWER(TRIM(email)) = $2)
         )
         OR ($3 = '' AND $2 <> '' AND LOWER(TRIM(email)) = $2)
       )
     ORDER BY CASE WHEN $2 <> '' AND LOWER(TRIM(email)) = $2 THEN 0 ELSE 1 END
     LIMIT 1`,
    [effectiveUser, cleanEmail, cleanName]
  ).catch(() => ({ rows: [] }))

  if (personRes.rows.length > 0) {
    return personRes.rows[0].id
  }

  const newPerson = await query(
    `INSERT INTO people (name, phone, email, address, gstin, persona, user_id) VALUES ($1, $2, $3, $4, $5, 'Customer', $6) RETURNING id`,
    [quote.customer_name || 'Customer', quote.customer_phone || '', quote.customer_email || '', quote.customer_address || '', String(quote.customer_gstin || '').trim().toUpperCase().slice(0, 15) || null, userId || 'default-user']
  ).catch(e => {
    console.error('[Person Insert Error]', e.message)
    return { rows: [] }
  })
  const createdId = newPerson.rows[0]?.id || null
  if (createdId && userId) {
    clearPeopleCache(userId).catch(() => { })
  }
  return createdId
}

function parseQuoteLineItems(lineItems) {
  let items = []
  if (Array.isArray(lineItems)) {
    items = lineItems
  } else if (typeof lineItems === 'string') {
    try { items = JSON.parse(lineItems) } catch { items = [] }
  }
  return Array.isArray(items) ? items : []
}

async function insertBillItemsForConvertedQuote(billId, items) {
  const validItems = (Array.isArray(items) ? items : []).filter(item => item && (item.name || item.product_id))
  const createdItems = await insertBillItemsBatch({
    billId,
    items: validItems,
    dbQuery: (sqlText, sqlParams) => query(sqlText, sqlParams),
    returnRows: true
  })
  clearMemoryCachePrefix('reports:')
  await deleteCachedPattern(redis, 'reports:*').catch(() => { })
  return createdItems
}

async function handleQuoteAcceptedResponse(quote, generatedOrderNum, precomputedBillNum = null) {
  let createdBill = null
  try {
    const items = parseQuoteLineItems(quote.line_items)
    const [customerId, catalogMap, autoBillNum] = await Promise.all([
      resolveCustomerForQuote(quote, quote.user_id),
      getProductHsnMap(quote.user_id),
      precomputedBillNum ? Promise.resolve(precomputedBillNum) : generateWorkspaceBillNumber(quote.user_id, 6),
    ])
    const enrichedItems = enrichItemsWithCache(items, catalogMap)

    const lineSum = enrichedItems.reduce((acc, it) => acc + (Number.parseFloat(it.quantity || 1) * Number.parseFloat(it.rate || it.price || 0)), 0)
    const quoteTotal = Number.parseFloat(quote.total_amount || 0)
    const numericDiscount = lineSum > quoteTotal ? (lineSum - quoteTotal) : 0

    const templateFieldsJson = JSON.stringify(
      quote.template_fields && typeof quote.template_fields === 'object' && !Array.isArray(quote.template_fields)
        ? quote.template_fields
        : {}
    )
    const billRes = await query(
      `INSERT INTO bills (customer_id, bill_number, order_number, items, amount, discount, tax_rate, tax_amount, status, due_date, notes, user_id, template_fields, paid_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'unpaid', NOW() + INTERVAL '15 days', $9, $10, $11::jsonb, NULL, NOW())
       RETURNING *`,
      [
        customerId,
        autoBillNum,
        generatedOrderNum,
        JSON.stringify(enrichedItems),
        quoteTotal,
        numericDiscount,
        Number.parseFloat(quote.tax_rate || 0),
        Number.parseFloat(quote.tax_amount || 0),
        `Generated from Quotation #${quote.quote_number} (Order ${generatedOrderNum})`,
        quote.user_id || 'default-user',
        templateFieldsJson
      ]
    )

    const bill = billRes.rows[0]
    createdBill = bill
    await insertBillItemsForConvertedQuote(bill.id, items)
    const [, isEmailEnabled] = await Promise.all([
      decreaseProductStockForQuote(items, quote.user_id, quote.quote_number || quote.id),
      isEmailStepActiveInWorkflow(quote.user_id),
      clearBillingCache(quote.user_id),
      clearQuoteCache(quote.user_id),
    ])
    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.RENDER || process.env.PREVIEW)
    await enqueueQuoteWorkflow(
      quote.user_id || 'default-user',
      { ...quote, status: 'Accepted', order_number: generatedOrderNum },
      'Accepted',
      { waitUntilFinished: isServerless }
    )

    const safeCustomerEmail = escapeHtml(quote.customer_email || 'your email')
    const safeOrderNum = escapeHtml(generatedOrderNum)
    const safeBillNum = escapeHtml(bill.bill_number || autoBillNum)
    const emailNoticeText = isEmailEnabled
      ? ` The official billing invoice will come to your mail (<strong>${safeCustomerEmail}</strong>) — please check your inbox!`
      : ''

    return `<div style="background:#ecfdf5; border:1px solid #a7f3d0; color:#065f46; padding:20px; border-radius:12px; margin-top:20px; text-align:center;">
      <div style="font-size:1.15rem; font-weight:800; margin-bottom:6px; color:#047857;">Official Billing Invoice Issued Successfully</div>
      <div style="font-size:0.95rem; line-height:1.5;">Order <strong>${safeOrderNum}</strong> · Invoice <strong>#${safeBillNum}</strong> has been generated and sent to Unpaid Bills.${emailNoticeText}</div>
    </div>`
  } catch (billErr) {
    console.error('[Auto Bill Generation Error]', billErr.message)
    const safeOrderNum = escapeHtml(generatedOrderNum)
    if (createdBill) {
      const createdBillNum = createdBill.bill_number || `#${createdBill.id}`
      const safeCreatedBillNum = escapeHtml(createdBillNum)
      console.error('[Quote Acceptance Post-Bill Processing Incomplete]', {
        quoteId: quote.id,
        quoteNumber: quote.quote_number,
        orderNumber: generatedOrderNum,
        billId: createdBill.id,
        billNumber: createdBillNum,
        error: billErr.message,
      })
      await query(
        `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, is_read, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'inbox', false, $6, NOW(), NOW())`,
        [
          'Workshop System',
          'system@workshop.app',
          `Action needed: Quotation #${quote.quote_number || quote.id} invoice ${createdBillNum}`,
          `<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif; padding:16px; color:#1e293b;">
            <h3 style="margin-top:0; color:#b45309;">Invoice Created — Processing Incomplete</h3>
            <p>Quotation <strong>#${escapeHtml(quote.quote_number || quote.id)}</strong> was accepted (Order <strong>${safeOrderNum}</strong>) and Invoice <strong>${safeCreatedBillNum}</strong> (Bill ID <strong>${escapeHtml(createdBill.id)}</strong>) was created, but follow-up processing did not finish.</p>
            <p>Please complete stock sync / email follow-up without creating a duplicate invoice.</p>
          </div>`,
          `Invoice ${createdBillNum} (ID ${createdBill.id}) needs follow-up processing`,
          quote.user_id,
        ]
      ).catch(eErr => console.error('[Quote Incomplete Processing Inbox Error]', eErr.message))
      return `<div style="background:#ecfdf5; border:1px solid #a7f3d0; color:#065f46; padding:20px; border-radius:12px; margin-top:20px; text-align:center;">
        <div style="font-size:1.1rem; font-weight:800; margin-bottom:6px; color:#047857;">Quotation Accepted</div>
        <div style="font-size:0.95rem; line-height:1.5;">Order <strong>${safeOrderNum}</strong> · Invoice <strong>${safeCreatedBillNum}</strong> is being finalized. We will follow up with you shortly.</div>
      </div>`
    }
    return `<div style="background:#fffbeb; border:1px solid #fde68a; color:#92400e; padding:20px; border-radius:12px; margin-top:20px; text-align:center;">
      <div style="font-size:1.1rem; font-weight:800; margin-bottom:6px; color:#b45309;">Quotation Accepted — Invoice Pending</div>
      <div style="font-size:0.95rem; line-height:1.5;">Order <strong>${safeOrderNum}</strong> has been recorded, but the invoice could not be generated automatically. Please retry generating the invoice from Workshop.</div>
    </div>`
  }
}

async function handleQuoteDeclinedResponse(quote) {
  const isEmailEnabled = await isEmailStepActiveInWorkflow(quote.user_id, 'declined')
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.RENDER || process.env.PREVIEW)
  await enqueueQuoteWorkflow(
    quote.user_id || 'default-user',
    { ...quote, status: 'Declined' },
    'Declined',
    { waitUntilFinished: isServerless }
  )

  await clearQuoteCache(quote.user_id)
  const safeCustomerEmail = escapeHtml(quote.customer_email || 'your email')
  const emailNoticeText = isEmailEnabled
    ? ` A confirmation and follow-up has been sent to your email (<strong>${safeCustomerEmail}</strong>).`
    : ''

  return `<div style="background:#fef2f2; border:1px solid #fecaca; color:#991b1b; padding:18px 20px; border-radius:12px; margin-top:20px; text-align:center;">
    <div style="font-size:1.1rem; font-weight:800; color:#dc2626; margin-bottom:4px;">Quotation Declined</div>
    <div style="font-size:0.9rem; color:#7f1d1d; line-height:1.5;">No charges or billing invoices have been issued.${emailNoticeText} If you need a revised quotation or customized pricing, feel free to reply or contact us!</div>
  </div>`
}

function buildQuoteResponseRecordedHtml(quote, action, autoBillNotice) {
  const isAcc = action === 'Accepted'
  const safeAction = escapeHtml(action)
  const safeCustomerName = escapeHtml(quote.customer_name || 'Customer')
  const safeQuoteNumber = escapeHtml(quote.quote_number || '')
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <title>Quotation Response Recorded</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; padding: 60px 20px; display: flex; justify-content: center; }
          .card { background: #ffffff; max-width: 520px; width: 100%; border-radius: 16px; border: 1px solid #e2e8f0; padding: 36px; box-shadow: 0 10px 30px rgba(0,0,0,0.06); text-align: center; }
          .badge { display: inline-block; padding: 6px 18px; border-radius: 20px; font-weight: 800; font-size: 0.9rem; margin-bottom: 18px; }
          .accepted { background: #dcfce7; color: #15803d; border: 1px solid #bbf7d0; }
          .declined { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; }
        </style>
      </head>
      <body>
        <div class="card">
          <div style="font-size:3rem; margin-bottom:12px;">${isAcc ? '🎉' : '📋'}</div>
          <div class="badge ${isAcc ? 'accepted' : 'declined'}">
            Quotation ${safeAction}
          </div>
          <h2 style="margin:0 0 8px; color:#0f172a; font-size:1.4rem;">Thank you, ${safeCustomerName}!</h2>
          <p style="color:#64748b; margin:0 0 16px; line-height:1.5;">Your response for Quotation <strong>#${safeQuoteNumber}</strong> has been saved.</p>
          ${autoBillNotice}
        </div>
      </body>
    </html>
  `
}

async function convertQuoteToBillRecord(quote, userId) {
  const customerId = await resolveCustomerForQuote(quote, userId)
  const items = parseQuoteLineItems(quote.line_items)

  const lineSum = items.reduce((acc, it) => acc + (Number.parseFloat(it.quantity || 1) * Number.parseFloat(it.rate || it.price || 0)), 0)
  const quoteTotal = Number.parseFloat(quote.total_amount || 0)
  const numericDiscount = lineSum > quoteTotal ? (lineSum - quoteTotal) : 0

  const templateFieldsJson = JSON.stringify(
    quote.template_fields && typeof quote.template_fields === 'object' && !Array.isArray(quote.template_fields)
      ? quote.template_fields
      : {}
  )
  const orderNum = quote.order_number || `ORD-${quote.quote_number ? quote.quote_number.replace(/^QT-?/i, '') : quote.id}`
  const billRes = await query(
    `INSERT INTO bills (customer_id, order_number, items, amount, discount, tax_rate, tax_amount, status, due_date, notes, user_id, template_fields, paid_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'unpaid', NOW() + INTERVAL '15 days', $8, $9, $10::jsonb, NULL, NOW())
     RETURNING *`,
    [
      customerId,
      orderNum,
      JSON.stringify(items),
      quoteTotal,
      numericDiscount,
      Number.parseFloat(quote.tax_rate || 0),
      Number.parseFloat(quote.tax_amount || 0),
      `Generated from Quotation #${quote.quote_number}`,
      userId,
      templateFieldsJson
    ]
  )

  const bill = billRes.rows[0]
  const createdItems = await insertBillItemsForConvertedQuote(bill.id, items)
  await clearBillingCache(userId)

  await query("UPDATE quotes SET status = 'Accepted', order_number = $1, updated_at = NOW() WHERE id = $2", [orderNum, quote.id])

  await decreaseProductStockForQuote(items, userId, quote.quote_number || quote.id)

  const updatedQuote = { ...quote, status: 'Accepted', order_number: orderNum }
  const emailItems = createdItems.length > 0 ? mergeLineItemMetadata(createdItems, items) : items
  await sendInvoiceEmailToCustomer(updatedQuote, bill, emailItems)
  await enqueueQuoteWorkflow(userId, updatedQuote, 'Accepted', { waitUntilFinished: Boolean(process.env.VERCEL) })

  return bill
}

/* ── POST /api/quotes/:id/convert-to-bill ── */
router.post('/:id/convert-to-bill', requirePermission('quotes', 'edit'), async (req, res) => {
  try {
    const userId = getUserId(req)
    const { id } = req.params

    const quoteRes = await query('SELECT * FROM quotes WHERE id = $1 AND user_id = $2', [id, userId])
    if (quoteRes.rows.length === 0) {
      return res.status(404).json({ error: 'Quote not found' })
    }

    const existingQuote = quoteRes.rows[0]
    if (String(existingQuote.status || '').trim().toLowerCase() === 'accepted') {
      const orderNum = existingQuote.order_number || `ORD-${existingQuote.quote_number ? existingQuote.quote_number.replace(/^QT-?/i, '') : existingQuote.id}`
      const existingBillRes = await query(
        'SELECT * FROM bills WHERE (notes ILIKE $1 OR order_number = $2) AND (user_id::text = $3::text OR user_id = \'default-user\') ORDER BY id DESC LIMIT 1',
        [`%Quotation #${existingQuote.quote_number}%`, orderNum, userId]
      ).catch(() => ({ rows: [] }))
      if (existingBillRes.rows.length > 0) {
        return res.json({ message: 'Quote already converted to bill', bill: existingBillRes.rows[0] })
      }
    }

    const bill = await convertQuoteToBillRecord(existingQuote, userId)
    await clearQuoteCache(userId)
    res.json({ message: 'Converted to bill successfully and invoice sent to customer', bill })
  } catch (err) {
    console.error('[Convert to Bill Error]', err)
    res.status(500).json({ error: 'Failed to convert quote to bill' })
  }
})

async function markQuoteSendFailed(quoteId, userId, currentStatus) {
  if (!quoteId || String(currentStatus || '').trim().toLowerCase() === 'accepted') return
  await query(
    "UPDATE quotes SET status = 'Send Failed', updated_at = NOW() WHERE id = $1 AND user_id = $2",
    [quoteId, userId]
  ).catch((e) => console.warn('[Mark Quote Send Failed Warning]', e.message))
  await clearQuoteCache(userId)
}

function formatQuoteEmailDate(d) {
  if (!d) return '—'
  try {
    const dateObj = new Date(d)
    if (Number.isNaN(dateObj.getTime())) return String(d)
    return dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return String(d)
  }
}

export async function dispatchQuoteEmail({ quote, userId, req, catalogMap = null, pdfAttachment = null }) {
  if (!quote) {
    return { ok: false, statusCode: 404, error: 'Quote not found' }
  }
  if (String(quote.status || '').trim().toLowerCase() === 'accepted') {
    return { ok: false, statusCode: 400, error: 'Cannot resend an already accepted quotation' }
  }
  if (!quote.customer_email) {
    return { ok: false, statusCode: 400, error: 'Customer email is missing for this quote' }
  }

  const backendResolution = resolveBackendOrigin(req)
  if (!backendResolution.origin) {
    await markQuoteSendFailed(quote.id, userId, quote.status)
    return {
      ok: false,
      statusCode: backendResolution.errorStatus || 500,
      error: backendResolution.errorMessage,
      status: 'Send Failed'
    }
  }

  const token = computeQuoteToken(quote.id, quote.created_at)
  if (!token) {
    await markQuoteSendFailed(quote.id, userId, quote.status)
    return {
      ok: false,
      statusCode: 500,
      error: 'Quote response signing secret is not configured',
      status: 'Send Failed'
    }
  }

  const [resolvedCatalog, shopRes, personRes] = await Promise.all([
    catalogMap ? Promise.resolve(catalogMap) : getProductHsnMap(userId),
    query(
      `SELECT shop_name, gstin, phone, address, email FROM shop_profiles WHERE user_id::text = $1::text LIMIT 1`,
      [userId]
    ).catch(() => ({ rows: [] })),
    quote.customer_address
      ? Promise.resolve({ rows: [] })
      : query(
        `SELECT address FROM people WHERE user_id::text = $1::text AND (LOWER(email) = LOWER($2) OR LOWER(name) = LOWER($3)) LIMIT 1`,
        [userId, quote.customer_email || '', quote.customer_name || '']
      ).catch(() => ({ rows: [] }))
  ])
  const shop = shopRes.rows[0] || {}
  const resolvedCustomerAddress = quote.customer_address || personRes.rows[0]?.address || ''
  const acceptUrl = `${backendResolution.origin}/api/quotes/respond?id=${quote.id}&token=${token}&action=Accepted`
  const declineUrl = `${backendResolution.origin}/api/quotes/respond?id=${quote.id}&token=${token}&action=Declined`

  const rawItems = parseQuoteLineItems(quote.line_items)
  const enrichedItems = enrichItemsWithCache(rawItems, resolvedCatalog)

  const emailHtml = getQuoteEmailTemplate({
    quote: {
      ...quote,
      customer_address: resolvedCustomerAddress,
      shop_address: quote.shop_address || shop.address || '',
      shop_gstin: quote.shop_gstin || shop.gstin || '',
      shop_phone: quote.shop_phone || shop.phone || '',
      line_items: enrichedItems
    },
    shop,
    acceptUrl,
    declineUrl,
    issueDateFmt: formatQuoteEmailDate(quote.issue_date),
    validUntilFmt: formatQuoteEmailDate(quote.valid_until),
    catalogMap: resolvedCatalog
  })

  const attachments = pdfAttachment?.content
    ? [{
      filename: pdfAttachment.filename || `Quotation_${quote.quote_number || quote.id}.pdf`,
      content: pdfAttachment.content,
      contentType: 'application/pdf'
    }]
    : []

  const { data, error } = await sendEmail({
    to: quote.customer_email,
    subject: `Quotation #${quote.quote_number} from Workshop`,
    html: emailHtml,
    attachments
  })

  if (error) {
    await markQuoteSendFailed(quote.id, userId, quote.status)
    return { ok: false, statusCode: 500, error: error.message, status: 'Send Failed' }
  }

  await Promise.all([
    query("UPDATE quotes SET status = 'Sent', updated_at = NOW() WHERE id = $1", [quote.id]),
    query(
      `INSERT INTO emails (from_name, from_email, subject, body, preview, direction, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'sent', $6, NOW(), NOW())`,
      [
        quote.customer_name || quote.customer_email,
        quote.customer_email,
        `Quotation #${quote.quote_number} from Workshop`,
        emailHtml,
        `Quotation #${quote.quote_number} for ₹${Number.parseFloat(quote.total_amount || 0).toFixed(2)} sent to ${quote.customer_name}`,
        userId
      ]
    ).catch(eErr => console.error('[Quote Email Save Error]', eErr.message))
  ])

  await clearQuoteCache(userId)
  return {
    ok: true,
    statusCode: 200,
    message: `Quotation sent successfully to ${quote.customer_email}`,
    mailId: data?.id
  }
}

/* ── POST /api/quotes/:id/send-email ── */
router.post('/:id/send-email', emailLimiter, async (req, res) => {
  let quote = null
  const userId = getUserId(req)
  const { id } = req.params
  try {
    const [quoteRes, catalogMap] = await Promise.all([
      query('SELECT * FROM quotes WHERE id = $1 AND user_id = $2', [id, userId]),
      getProductHsnMap(userId)
    ])
    if (quoteRes.rows.length === 0) {
      return res.status(404).json({ error: 'Quote not found' })
    }

    quote = quoteRes.rows[0]
    const rawTplFields = req.body?.templateFields
    if (rawTplFields !== undefined && rawTplFields !== null) {
      if (typeof rawTplFields !== 'object' || Array.isArray(rawTplFields)) {
        return res.status(400).json({ error: 'templateFields must be an object' })
      }
      const entries = Object.entries(rawTplFields)
      const sanitizedTpl = {}
      let count = 0
      for (const [k, v] of entries) {
        const cleanKey = String(k || '').trim()
        if (cleanKey.length > 80) {
          return res.status(400).json({ error: `Template field name "${cleanKey.slice(0, 40)}…" exceeds 80 characters` })
        }
        const rawVal = String(v ?? '').trim()
        if (rawVal.length > 500) {
          return res.status(400).json({ error: `Template field "${cleanKey || 'field'}" exceeds 500 characters` })
        }
        if (cleanKey && rawVal) {
          count += 1
          if (count > 40) {
            return res.status(400).json({ error: 'A maximum of 40 template fields is allowed per quotation email' })
          }
          sanitizedTpl[cleanKey] = rawVal
        }
      }
      if (Object.keys(sanitizedTpl).length > 0) {
        quote = { ...quote, template_fields: sanitizedTpl }
      }
    }
    let cachePdfPromise = Promise.resolve()
    const rawPdfBase64 = typeof req.body?.pdfBase64 === 'string' ? req.body.pdfBase64.trim() : ''
    if (rawPdfBase64 && rawPdfBase64.length <= 2_000_000 && /^[A-Za-z0-9+/=]+$/.test(rawPdfBase64)) {
      const rawFilename = typeof req.body?.pdfFilename === 'string' ? req.body.pdfFilename : ''
      const safeBase = rawFilename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '')
      const pdfFilename = safeBase ? `${safeBase}.pdf` : `Quotation_${quote.quote_number || quote.id}.pdf`
      cachePdfPromise = query(
        `INSERT INTO quote_pdf_cache (quote_id, user_id, pdf_base64, filename, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (quote_id) DO UPDATE SET pdf_base64 = EXCLUDED.pdf_base64, filename = EXCLUDED.filename, updated_at = NOW()`,
        [quote.id, userId, rawPdfBase64, pdfFilename]
      ).catch(e => console.warn('[Quote PDF Cache Save Warning]', e.message))
    }
    const [result] = await Promise.all([
      dispatchQuoteEmail({ quote, userId, req, catalogMap }),
      cachePdfPromise
    ])
    if (!result.ok) {
      const payload = { error: result.error }
      if (result.status) payload.status = result.status
      return res.status(result.statusCode || 500).json(payload)
    }

    res.json({ message: result.message, mailId: result.mailId })
  } catch (err) {
    console.error('[Send Quote Email Error]', err)
    await markQuoteSendFailed(quote?.id, userId, quote?.status)
    res.status(500).json({ error: 'Failed to send quote email', status: 'Send Failed' })
  }
})

function validateQuoteTemplateFields(rawTplFields) {
  if (rawTplFields === undefined || rawTplFields === null) {
    return { ok: true, value: undefined }
  }
  if (typeof rawTplFields !== 'object' || Array.isArray(rawTplFields)) {
    return { ok: false, error: 'template_fields must be an object' }
  }
  const sanitized = {}
  let count = 0
  for (const [k, v] of Object.entries(rawTplFields)) {
    const cleanKey = String(k || '').trim()
    if (cleanKey.length > 80) {
      return { ok: false, error: `Template field name "${cleanKey.slice(0, 40)}…" exceeds 80 characters` }
    }
    const rawVal = String(v ?? '').trim()
    if (rawVal.length > 500) {
      return { ok: false, error: `Template field "${cleanKey || 'field'}" exceeds 500 characters` }
    }
    if (cleanKey && rawVal) {
      count += 1
      if (count > 40) {
        return { ok: false, error: 'A maximum of 40 template fields is allowed per quotation' }
      }
      sanitized[cleanKey] = rawVal
    }
  }
  return { ok: true, value: sanitized }
}

function validateQuoteNumericFields({ total_amount, tax_amount, tax_rate, line_items }) {
  for (const [val, label] of [
    [total_amount, 'total_amount'],
    [tax_amount, 'tax_amount'],
    [tax_rate, 'tax_rate'],
  ]) {
    if (val !== undefined && val !== null && val !== '') {
      const parsed = Number.parseFloat(val)
      if (!Number.isFinite(parsed) || parsed < 0) {
        return { ok: false, error: `${label} must be a non-negative number` }
      }
      if (label === 'tax_rate' && parsed > 100) {
        return { ok: false, error: 'tax_rate cannot exceed 100%' }
      }
    }
  }
  if (Array.isArray(line_items)) {
    for (const item of line_items) {
      const qty = Number.parseFloat(item?.quantity ?? item?.qty ?? 1)
      if (!Number.isFinite(qty) || qty <= 0) {
        return { ok: false, error: 'Each quote item quantity must be greater than zero' }
      }
      const rawPrice = item?.price ?? item?.rate ?? item?.unit_price
      if (rawPrice !== undefined && rawPrice !== null && rawPrice !== '') {
        const price = Number.parseFloat(rawPrice)
        if (!Number.isFinite(price) || price < 0) {
          return { ok: false, error: 'Each quote item price must be a non-negative number' }
        }
      }
    }
  }
  return { ok: true }
}

/* ── POST /api/quotes ── */
router.post('/', async (req, res) => {
  try {
    const userId = getUserId(req)
    const {
      quote_number,
      shop_name = 'Workshop Store',
      customer_company = '',
      customer_name,
      customer_phone,
      customer_email,
      customer_address = '',
      customer_gstin = '',
      template_fields,
      total_amount,
      tax_amount,
      tax_rate = 18,
      status = 'Draft',
      issue_date = new Date().toISOString().split('T')[0],
      valid_until,
      notes = '',
      line_items = []
    } = req.body

    const numCheck = validateQuoteNumericFields({ total_amount, tax_amount, tax_rate, line_items })
    if (!numCheck.ok) {
      return res.status(400).json({ error: numCheck.error })
    }

    const tplCheck = validateQuoteTemplateFields(template_fields)
    if (!tplCheck.ok) {
      return res.status(400).json({ error: tplCheck.error })
    }
    const templateFieldsJson = JSON.stringify(tplCheck.value || {})

    let finalShopName = shop_name
    if (!finalShopName || finalShopName === 'Workshop Store') {
      const shopRes = await query(
        'SELECT shop_name FROM shop_profiles WHERE user_id::text = $1 OR email = $2 LIMIT 1',
        [userId, req.user?.email || '']
      ).catch(() => ({ rows: [] }))
      if (shopRes.rows[0]?.shop_name) {
        finalShopName = shopRes.rows[0].shop_name
      } else {
        // shop_name already defaults to 'Workshop Store' from destructuring; no reassignment needed
      }
    }

    const qNum = quote_number || `QT-${Date.now().toString().slice(-6)}`
    const itemsJson = JSON.stringify(line_items)

    // Check if quote with this quote_number already exists for this user/workspace
    const existingQuoteRes = await query(
      `SELECT * FROM quotes WHERE quote_number = $1 AND (user_id::text = $2::text OR user_id = 'default-user' OR $2::text = 'default-user') LIMIT 1`,
      [qNum, userId]
    ).catch(() => ({ rows: [] }))

    const creatorName = (req.user?.firstName || req.user?.first_name)
      ? `${req.user.firstName || req.user.first_name} ${req.user?.lastName || req.user?.last_name || ''}`.trim()
      : (req.user?.shopName || req.user?.email?.split('@')[0] || 'Admin')
    const creatorEmail = req.user?.email || ''
    const creatorRole = req.memberRole?.toLowerCase() === 'member' ? 'Member' : 'Admin'

    const requestedOrderNum = typeof req.body?.order_number === 'string' ? req.body.order_number.trim() : ''
    let quoteRecord
    if (existingQuoteRes.rows.length > 0) {
      const existingId = existingQuoteRes.rows[0].id
      // If the quote was already Accepted, preserve its accepted status unless explicitly changing
      const targetStatus = (existingQuoteRes.rows[0].status === 'Accepted' && status === 'Draft')
        ? 'Accepted'
        : (status || existingQuoteRes.rows[0].status)
      const fallbackOrderNum = requestedOrderNum || `ORD-${crypto.randomInt(10000, 100000)}`

      const normalizedCustomerGstin = String(customer_gstin || '').trim().toUpperCase().slice(0, 15)
      const updateRes = await query(
        `UPDATE quotes SET
          shop_name = COALESCE($1, shop_name),
          customer_company = $2,
          customer_name = $3,
          customer_phone = $4,
          customer_email = $5,
          customer_address = $6,
          customer_gstin = $17,
          template_fields = $18::jsonb,
          total_amount = $7,
          tax_amount = $8,
          tax_rate = $9,
          status = $10,
          issue_date = $11,
          valid_until = $12,
          notes = $13,
          line_items = $14,
          order_number = COALESCE(NULLIF(order_number, ''), $16),
          updated_at = NOW()
        WHERE id = $15
        RETURNING *`,
        [
          finalShopName, customer_company, customer_name, customer_phone, customer_email, customer_address,
          Number.parseFloat(total_amount || 0), Number.parseFloat(tax_amount || 0), Number.parseFloat(tax_rate || 0),
          targetStatus, issue_date, valid_until || null, notes, itemsJson, existingId, fallbackOrderNum, normalizedCustomerGstin, templateFieldsJson
        ]
      )
      quoteRecord = updateRes.rows[0]
    } else {
      const normalizedCustomerGstin = String(customer_gstin || '').trim().toUpperCase().slice(0, 15)
      const orderNum = requestedOrderNum || `ORD-${crypto.randomInt(10000, 100000)}`
      const result = await query(
        `INSERT INTO quotes (
          quote_number, order_number, shop_name, customer_company, customer_name, customer_phone, customer_email, customer_address, customer_gstin, template_fields,
          total_amount, tax_amount, tax_rate, status, issue_date, valid_until, 
          notes, line_items, user_id, created_by_name, created_by_email, created_by_role
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $22::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
        RETURNING *`,
        [
          qNum, orderNum, finalShopName, customer_company, customer_name, customer_phone, customer_email, customer_address, normalizedCustomerGstin,
          Number.parseFloat(total_amount || 0), Number.parseFloat(tax_amount || 0), Number.parseFloat(tax_rate || 0),
          status, issue_date, valid_until || null, notes, itemsJson, userId,
          creatorName, creatorEmail, creatorRole, templateFieldsJson
        ]
      )
      quoteRecord = result.rows[0]
    }

    // Trigger workflow automation only when quote is marked Accepted
    if (quoteRecord.status === 'Accepted' && existingQuoteRes.rows.length === 0) {
      await enqueueQuoteWorkflow(userId, quoteRecord, 'Accepted', { waitUntilFinished: Boolean(process.env.VERCEL) })
    }

    await clearQuoteCache(userId)
    res.status(existingQuoteRes.rows.length > 0 ? 200 : 201).json(quoteRecord)
  } catch (err) {
    console.error('[Quotes POST Error]', err)
    res.status(500).json({ error: 'Failed to create quote' })
  }
})

async function handleQuoteUpdateAccepted(updatedQuote, userId, precomputedBillNum = null) {
  const orderNum = updatedQuote.order_number || `ORD-${crypto.randomInt(10000, 100000)}`
  const autoBillNum = precomputedBillNum || await generateWorkspaceBillNumber(userId, 6)

  await query(
    "UPDATE quotes SET order_number = $1, updated_at = NOW() WHERE id = $2",
    [orderNum, updatedQuote.id]
  ).catch(() => { })
  updatedQuote.order_number = orderNum

  const itemsToDeduct = parseQuoteLineItems(updatedQuote.line_items)
  if (itemsToDeduct.length > 0) {
    await decreaseProductStockForQuote(itemsToDeduct, userId, updatedQuote.quote_number || updatedQuote.id)
  }

  // Re-check after stock deduction in case a concurrent acceptance created or removed the bill.
  // Only allow matching legacy 'default-user' bills when the quote itself is a legacy 'default-user' quote.
  const isLegacyDefaultQuote = updatedQuote.user_id === 'default-user'
  const recheckBillRes = isLegacyDefaultQuote
    ? await query(
      'SELECT id FROM bills WHERE (notes ILIKE $1 OR order_number = $2) AND (user_id::text = $3::text OR user_id = \'default-user\') LIMIT 1',
      [`%Quotation #${updatedQuote.quote_number}%`, orderNum, userId]
    ).catch(() => ({ rows: [] }))
    : await query(
      'SELECT id FROM bills WHERE (notes ILIKE $1 OR order_number = $2) AND user_id::text = $3::text LIMIT 1',
      [`%Quotation #${updatedQuote.quote_number}%`, orderNum, userId]
    ).catch(() => ({ rows: [] }))

  if (recheckBillRes.rows.length === 0) {
    const quoteTotal = Number.parseFloat(updatedQuote.total_amount || 0)
    const templateFieldsJson = JSON.stringify(
      updatedQuote.template_fields && typeof updatedQuote.template_fields === 'object' && !Array.isArray(updatedQuote.template_fields)
        ? updatedQuote.template_fields
        : {}
    )
    await query(
      `INSERT INTO bills (bill_number, order_number, items, amount, tax_rate, tax_amount, status, due_date, notes, user_id, template_fields, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'unpaid', NOW() + INTERVAL '15 days', $7, $8, $9::jsonb, NOW())`,
      [
        autoBillNum,
        orderNum,
        JSON.stringify(itemsToDeduct),
        quoteTotal,
        Number.parseFloat(updatedQuote.tax_rate || 0),
        Number.parseFloat(updatedQuote.tax_amount || 0),
        `Generated from Quotation #${updatedQuote.quote_number} (Order ${orderNum})`,
        userId,
        templateFieldsJson
      ]
    ).catch(() => ({ rows: [] }))
    await clearBillingCache(userId)
  }

  await enqueueQuoteWorkflow(userId, updatedQuote, 'Accepted', { waitUntilFinished: Boolean(process.env.VERCEL) })
}

/* ── GET /api/quotes/:id ── */
router.get('/:id', async (req, res, next) => {
  if (req.params.id === 'respond') return next()
  res.set('Cache-Control', 'no-store')
  try {
    const userId = getUserId(req)
    const { id } = req.params
    const _t = req.query._t
    const cacheKey = !_t ? `quotes:${userId}:item:${id}` : null
    if (cacheKey) {
      const rawCached = await withTimeout(redis.get(cacheKey).catch(() => null), 200)
      if (rawCached !== null && rawCached !== undefined) {
        const cached = typeof rawCached === 'string'
          ? (() => { try { return JSON.parse(rawCached) } catch { return rawCached } })()
          : rawCached
        if (cached) return res.json(cached)
      }
    }

    const { rows } = await query(
      `SELECT quotes.*,
         COALESCE(NULLIF(TRIM(quotes.customer_address), ''), cp.address, '') AS customer_address,
         COALESCE(NULLIF(TRIM(quotes.customer_gstin), ''), cp.gstin, '') AS customer_gstin,
         sp.gstin AS shop_gstin,
         sp.phone AS shop_phone,
         sp.address AS shop_address
       FROM quotes
       LEFT JOIN shop_profiles sp ON quotes.user_id::text = sp.user_id::text
       LEFT JOIN LATERAL (
         SELECT address, gstin FROM people p
         WHERE p.user_id::text = quotes.user_id::text
           AND (
             (NULLIF(TRIM(quotes.customer_email), '') IS NOT NULL AND LOWER(p.email) = LOWER(quotes.customer_email))
             OR (NULLIF(TRIM(quotes.customer_email), '') IS NULL AND LOWER(p.name) = LOWER(quotes.customer_name))
           )
         LIMIT 1
       ) cp ON true
       WHERE (quotes.id::text = $1 OR quotes.quote_number = $1)
         AND (quotes.user_id::text = $2::text OR quotes.user_id = 'default-user' OR $2 = 'default-user')
       LIMIT 1`,
      [id, userId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Quote not found' })
    if (cacheKey) void setCached(redis, cacheKey, rows[0], 60)
    res.json(rows[0])
  } catch (err) {
    console.error('[Quote GET :id Error]', err)
    res.status(500).json({ error: 'Failed to fetch quote' })
  }
})

/* ── PUT /api/quotes/:id ── */
router.put('/:id', requirePermission('quotes', 'edit'), async (req, res) => {
  try {
    const userId = getUserId(req)
    const { id } = req.params

    const {
      quote_number,
      shop_name,
      customer_company,
      customer_name,
      customer_phone,
      customer_email,
      customer_address,
      customer_gstin,
      template_fields,
      total_amount,
      tax_amount,
      tax_rate,
      status,
      issue_date,
      valid_until,
      notes,
      line_items
    } = req.body

    const prevQuoteRes = await query(
      "SELECT status, quote_number, order_number FROM quotes WHERE id = $1 AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user') LIMIT 1",
      [id, userId]
    ).catch(() => ({ rows: [] }))
    const prevQuote = prevQuoteRes.rows[0]
    const prevStatus = String(prevQuote?.status || '').trim().toLowerCase()
    let precomputedBillNum = null
    if (status === 'Accepted' && prevStatus !== 'accepted') {
      const existingBillRes = await query(
        'SELECT id FROM bills WHERE (notes ILIKE $1 OR (NULLIF($2, \'\') IS NOT NULL AND order_number = $2)) AND (user_id::text = $3::text OR user_id = \'default-user\') LIMIT 1',
        [`%Quotation #${prevQuote?.quote_number || quote_number || ''}%`, String(prevQuote?.order_number || ''), userId]
      ).catch(() => ({ rows: [] }))
      if (existingBillRes.rows.length === 0) {
        precomputedBillNum = await generateWorkspaceBillNumber(userId, 6)
      }
    }

    const itemsJson = line_items !== undefined ? JSON.stringify(line_items) : null

    const numCheck = validateQuoteNumericFields({ total_amount, tax_amount, tax_rate, line_items })
    if (!numCheck.ok) {
      return res.status(400).json({ error: numCheck.error })
    }

    const tplCheck = validateQuoteTemplateFields(template_fields)
    if (!tplCheck.ok) {
      return res.status(400).json({ error: tplCheck.error })
    }
    const templateFieldsJson = tplCheck.value !== undefined ? JSON.stringify(tplCheck.value) : null
    const normalizedCustomerGstin = customer_gstin !== undefined ? String(customer_gstin || '').trim().toUpperCase().slice(0, 15) : null
    const result = await query(
      `UPDATE quotes SET
        quote_number = COALESCE($1, quote_number),
        shop_name = COALESCE($2, shop_name),
        customer_company = COALESCE($3, customer_company),
        customer_name = COALESCE($4, customer_name),
        customer_phone = COALESCE($5, customer_phone),
        customer_email = COALESCE($6, customer_email),
        customer_address = COALESCE($7, customer_address),
        customer_gstin = COALESCE($18, customer_gstin),
        template_fields = COALESCE($19::jsonb, template_fields),
        total_amount = COALESCE($8, total_amount),
        tax_amount = COALESCE($9, tax_amount),
        tax_rate = COALESCE($10, tax_rate),
        status = COALESCE($11, status),
        issue_date = COALESCE($12, issue_date),
        valid_until = COALESCE($13, valid_until),
        notes = COALESCE($14, notes),
        line_items = COALESCE($15, line_items),
        updated_at = NOW()
      WHERE id = $16 AND (user_id::text = $17::text OR user_id = 'default-user' OR $17 = 'default-user')
      RETURNING *`,
      [
        quote_number, shop_name, customer_company, customer_name, customer_phone, customer_email, customer_address,
        total_amount !== undefined ? Number.parseFloat(total_amount) : null,
        tax_amount !== undefined ? Number.parseFloat(tax_amount) : null,
        tax_rate !== undefined ? Number.parseFloat(tax_rate) : null,
        status, issue_date, valid_until, notes, itemsJson, id, userId, normalizedCustomerGstin, templateFieldsJson
      ]
    )

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Quote not found' })
    }

    const updatedQuote = result.rows[0]

    if (updatedQuote.status === 'Accepted' && prevStatus !== 'accepted') {
      await handleQuoteUpdateAccepted(updatedQuote, userId, precomputedBillNum)
    }

    await clearQuoteCache(userId)
    res.json(updatedQuote)
  } catch (err) {
    console.error('[Quotes PUT Error]', err)
    res.status(500).json({ error: 'Failed to update quote' })
  }
})

/* ── PATCH /api/quotes/:id/status ── */
router.patch('/:id/status', requirePermission('quotes', 'edit'), async (req, res) => {
  try {
    const userId = getUserId(req)
    const { id } = req.params
    const { status } = req.body

    if (!status) {
      return res.status(400).json({ error: 'Status is required' })
    }

    const quoteRes = await query(
      'SELECT * FROM quotes WHERE id = $1 AND (user_id::text = $2::text OR user_id = \'default-user\' OR $2 = \'default-user\')',
      [id, userId]
    )
    if (quoteRes.rows.length === 0) {
      return res.status(404).json({ error: 'Quote not found' })
    }

    const quote = quoteRes.rows[0]
    const prevStatus = String(quote.status || '').trim().toLowerCase()
    let orderNum = quote.order_number

    if (status === 'Accepted' && prevStatus !== 'accepted') {
      if (!orderNum || orderNum === 'null') {
        orderNum = `ORD-${crypto.randomInt(10000, 100000)}`
      }
      // Resolve existing bill & generate invoice number BEFORE stock deduction
      const existingBillRes = await query(
        'SELECT id FROM bills WHERE (notes ILIKE $1 OR order_number = $2) AND (user_id::text = $3::text OR user_id = \'default-user\') LIMIT 1',
        [`%Quotation #${quote.quote_number}%`, orderNum, userId]
      ).catch(() => ({ rows: [] }))
      const needsNewBill = existingBillRes.rows.length === 0
      const autoBillNum = needsNewBill ? await generateWorkspaceBillNumber(userId, 6) : null

      let itemsToDeduct = []
      if (Array.isArray(quote.line_items)) {
        itemsToDeduct = quote.line_items
      } else if (typeof quote.line_items === 'string') {
        try { itemsToDeduct = JSON.parse(quote.line_items) } catch { }
      }
      if (itemsToDeduct.length > 0) {
        await decreaseProductStockForQuote(itemsToDeduct, userId, quote.quote_number || quote.id)
      }

      // Re-check after stock deduction in case a concurrent acceptance created or removed the bill.
      const recheckBillRes = await query(
        'SELECT id FROM bills WHERE (notes ILIKE $1 OR order_number = $2) AND (user_id::text = $3::text OR user_id = \'default-user\') LIMIT 1',
        [`%Quotation #${quote.quote_number}%`, orderNum, userId]
      ).catch(() => ({ rows: [] }))

      if (recheckBillRes.rows.length === 0) {
        const billNumToInsert = autoBillNum || await generateWorkspaceBillNumber(userId, 6)
        const quoteTotal = Number.parseFloat(quote.total_amount || 0)
        const templateFieldsJson = JSON.stringify(
          quote.template_fields && typeof quote.template_fields === 'object' && !Array.isArray(quote.template_fields)
            ? quote.template_fields
            : {}
        )
        await query(
          `INSERT INTO bills (bill_number, order_number, items, amount, tax_rate, tax_amount, status, due_date, notes, user_id, template_fields, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'unpaid', NOW() + INTERVAL '15 days', $7, $8, $9::jsonb, NOW())`,
          [
            billNumToInsert,
            orderNum,
            JSON.stringify(itemsToDeduct),
            quoteTotal,
            Number.parseFloat(quote.tax_rate || 0),
            Number.parseFloat(quote.tax_amount || 0),
            `Generated from Quotation #${quote.quote_number} (Order ${orderNum})`,
            userId,
            templateFieldsJson
          ]
        ).catch((err) => {
          console.error('[Quotes PATCH Status Bill Creation Error]', err.message)
        })
        await clearBillingCache(userId)
      }
    }

    const updateRes = await query(
      'UPDATE quotes SET status = $1, order_number = COALESCE($2, order_number), updated_at = NOW() WHERE id = $3 RETURNING *',
      [status, orderNum || null, id]
    )

    const updatedQuote = updateRes.rows[0]

    // Persist workflow event durably in PostgreSQL outbox before returning response
    if (status === 'Accepted' && prevStatus !== 'accepted') {
      await enqueueQuoteWorkflow(userId, updatedQuote, 'Accepted', { waitUntilFinished: Boolean(process.env.VERCEL) })
    }

    await clearQuoteCache(userId)
    res.json(updatedQuote)
  } catch (err) {
    console.error('[Quotes Status PATCH Error]', err)
    res.status(500).json({ error: 'Failed to update quote status' })
  }
})

/* ── DELETE /api/quotes/:id ── */
router.delete('/:id', async (req, res) => {
  try {
    const userId = getUserId(req)
    const { id } = req.params

    const result = await query(
      `DELETE FROM quotes 
       WHERE (id::text = $1::text OR quote_number = $1)
         AND (user_id::text = $2::text OR user_id = 'default-user' OR $2 = 'default-user')
       RETURNING id`,
      [id, userId]
    )

    await clearQuoteCache(userId)

    if (result.rows.length === 0) {
      const exists = await query(
        'SELECT id FROM quotes WHERE id::text = $1::text OR quote_number = $1',
        [id]
      ).catch(() => ({ rows: [] }))

      if (exists.rows.length === 0) {
        return res.json({ message: 'Quote already deleted', id })
      }
      return res.status(404).json({ error: 'Quote not found in workspace' })
    }

    res.json({ message: 'Quote deleted successfully', id })
  } catch (err) {
    console.error('[Quotes DELETE Error]', err)
    res.status(500).json({ error: 'Failed to delete quote' })
  }
})

export default router
