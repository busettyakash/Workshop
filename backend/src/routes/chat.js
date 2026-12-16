import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import redis from '../lib/redis.js'
import { query } from '../lib/db.js'
import crypto from 'crypto'
import insforge from '../lib/insforge.js'
import { getCached, setCached, deleteCachedPattern, clearMemoryCachePrefix, deleteCached } from '../lib/fastCache.js'
import {
  shouldReadChatCache,
  shouldWriteChatCache
} from '../lib/chatQuoteHelpers.js'
import { executeWorkshopTool } from '../services/workshopTools.js'

const router = Router()
router.use(apiLimiter)
router.use(requireAuth)

function getOpenRouterApiKey() {
  return String(process.env.OPENROUTER_API_KEY || '').trim()
}

/* POST /api/chat — send a message and get AI response */
const tools = [
  {
    type: 'function',
    function: {
      name: 'add_to_import_stock',
      description: 'Adds a product/item to the staged import stock (import_stock table). If a product with the same name or SKU already exists, it will automatically update the existing product instead of creating a duplicate.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the product/item' },
          sku: { type: 'string', description: 'Unique SKU code for the product' },
          category: { type: 'string', description: 'Category of the product (e.g. Grain, Flour, Oil)' },
          selling_price: { type: 'number', description: 'Selling price per unit/bag' },
          price: { type: 'number', description: 'Selling price per unit/bag (alias for selling_price)' },
          buying_price: { type: 'number', description: 'Buying price paid to supplier / buyer price (cost from supplier)' },
          buyer_name: { type: 'string', description: 'Supplier or buyer company name (e.g. "Mani Traders")' },
          buyer_phone: { type: 'string', description: 'Supplier or buyer phone number' },
          stock: { type: 'number', description: 'Quantity of stock to import. Defaults to 0.' },
          unit: { type: 'string', description: 'Unit of measurement, e.g. "mtr", "pcs", "kgs", "box", "set". Defaults to "pcs".' },
          package_quantity: { type: 'number', description: 'Package quantity per pack/roll/bag (e.g. 50 for a 50 mtr pipe roll, 25 for a 25 kg bag, 1 for single pcs/box/set). Defaults to 1.' },
          bag_weight: { type: 'number', description: 'Legacy alias for package_quantity.' },
          description: { type: 'string', description: 'Detailed description of the product' },
          status: { type: 'string', enum: ['active', 'pending', 'added'], description: 'Staging status, defaults to "active"' }
        },
        required: ['name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_import_stock',
      description: 'Updates or modifies an existing product/item in the staged import stock (import_stock table). Use this whenever the user wants to modify, edit, change price, change buying/buyer price, change selling price, change category, change status (e.g. active), or adjust stock of an EXISTING product.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Optional ID of the import stock item if known' },
          name: { type: 'string', description: 'Name of the product to find and update (case-insensitive match, e.g. "maida")' },
          sku: { type: 'string', description: 'SKU of the product to find and update' },
          category: { type: 'string', description: 'New/updated category (e.g. Grain)' },
          selling_price: { type: 'number', description: 'New/updated selling price per unit/bag (e.g. 400 or 4000)' },
          price: { type: 'number', description: 'New/updated selling price (alias)' },
          buying_price: { type: 'number', description: 'New/updated buying price / cost from supplier / buyer price (e.g. 3500)' },
          stock: { type: 'number', description: 'New/updated stock quantity' },
          unit: { type: 'string', description: 'Unit of measurement (e.g. "mtr", "pcs", "kgs", "box", "set")' },
          package_quantity: { type: 'number', description: 'Package quantity per pack/roll/bag (length, weight, or item count)' },
          bag_weight: { type: 'number', description: 'Legacy alias for package_quantity' },
          buyer_name: { type: 'string', description: 'Supplier / buyer name (e.g. Mani Traders)' },
          buyer_phone: { type: 'string', description: 'Supplier phone number' },
          status: { type: 'string', enum: ['active', 'pending', 'added'], description: 'New status (e.g. "active", "pending", "added")' },
          description: { type: 'string', description: 'Updated description' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'query_business_data',
      description: 'Queries business data such as products, bills, quotes, people/contacts, import stock, notes, deals, or analytics summaries. Use this to retrieve information about inventory, invoices, quotations, contacts, or sales performance.',
      parameters: {
        type: 'object',
        properties: {
          dataset: {
            type: 'string',
            enum: ['products', 'bills', 'orders', 'quotes', 'people', 'import_stock', 'notes', 'deals', 'top_products', 'revenue_summary', 'quotes_summary'],
            description: 'The dataset to query. Use "import_stock" when asked about purchased stock, supplier payments, money owed to suppliers/buyers for stock batches, or remaining balance on imported products. Use "bills" for customer sales invoices.'
          },
          search: { type: 'string', description: 'Optional keyword to search across names, SKUs, or titles' },
          status: { type: 'string', description: 'Optional status filter (e.g. active, paid, unpaid, pending, accepted)' },
          limit: { type: 'number', description: 'Maximum number of items to retrieve (default 20, max 50)' }
        },
        required: ['dataset']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'send_email',
      description: 'Sends an email to a recipient via SMTP and records it in the database emails table. Use this whenever the user asks you to send, dispatch, or write an email.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'The recipient email address' },
          subject: { type: 'string', description: 'The email subject line' },
          body: { type: 'string', description: 'The body content of the email' }
        },
        required: ['to', 'subject', 'body']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_note',
      description: 'Creates a new note in the database notes table. Use this when the user asks you to take, save, create, or add a note.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Title of the note' },
          body: { type: 'string', description: 'Content/body of the note' }
        },
        required: ['title']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_person',
      description: 'Creates a new person/contact (Lead, Prospect, Customer, Partner, Vendor, or Other) in the database people table. Use this when the user asks to add or create a new contact, customer, lead, vendor, supplier, or partner.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the contact' },
          email: { type: 'string', description: 'Email address of the contact' },
          phone: { type: 'string', description: 'Phone number of the contact' },
          company: { type: 'string', description: 'Company or business name associated with this contact' },
          persona: { type: 'string', enum: ['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other'], description: 'Role or persona of the contact (Lead, Prospect, Customer, Partner, Vendor, Other). When the user asks to add a vendor or supplier, persona MUST be "Vendor". Defaults to "Lead"' },
          notes: { type: 'string', description: 'Any extra notes about this contact' }
        },
        required: ['name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_import_stock',
      description: 'Deletes a product/item or duplicate items from staged import stock (import_stock table). Use this when user asks to delete or remove an item or duplicate from stock.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'ID of the import stock item' },
          name: { type: 'string', description: 'Name of the item to delete (case-insensitive)' },
          sku: { type: 'string', description: 'SKU of the item to delete' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_quote',
      description: 'Creates and saves a real quotation in the database with an auto-generated QT-XXXXXX quote number. ALWAYS call this tool whenever the user asks to create, generate, make, or draft a quote or quotation, or asks for a quote number. Never claim a quote was created or say you cannot generate a quote number without calling this tool.',
      parameters: {
        type: 'object',
        properties: {
          customer_name: { type: 'string', description: 'Customer full name or contact name' },
          customer_email: { type: 'string', description: 'Customer email address (optional; looked up from People if omitted)' },
          customer_phone: { type: 'string', description: 'Customer phone number (optional; looked up from People if omitted)' },
          customer_company: { type: 'string', description: 'Customer company name (optional)' },
          shop_name: { type: 'string', description: 'Customer shop or business name (optional)' },
          items: {
            type: 'array',
            description: 'List of quoted line items/products',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'number', description: 'Optional product ID' },
                name: { type: 'string', description: 'Product or service name' },
                quantity: { type: 'number', description: 'Quantity requested (default 1)' },
                unit_price: { type: 'number', description: 'Selling price per unit in INR (optional if product exists in catalog)' },
                unit: { type: 'string', description: 'Unit label such as Bags, Pieces, Boxes, Kg (optional)' },
                discount: { type: 'number', description: 'Optional discount percentage (0-100)' }
              },
              required: ['name', 'quantity']
            }
          },
          tax_rate: { type: 'number', description: 'Optional GST/tax percentage (default 0 unless user explicitly requests tax/GST)' },
          notes: { type: 'string', description: 'Optional terms or notes on the quotation' },
          valid_until: { type: 'string', description: 'Optional expiry date in YYYY-MM-DD format (defaults to 30 days from today)' },
          send_email: { type: 'boolean', description: 'Set true only if user explicitly asks to email/send the quote right away' }
        },
        required: ['customer_name', 'items']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'send_quote_email',
      description: 'Emails an existing quotation to its customer and updates the quote status to Sent. Use when the user asks to send or email a created quote.',
      parameters: {
        type: 'object',
        properties: {
          quote_number: { type: 'string', description: 'Quote number like QT-123456' },
          quote_id: { type: 'number', description: 'Numeric database ID of the quote (if known)' },
          customer_email: { type: 'string', description: 'Optional customer email to save and send to' }
        }
      }
    }
  }
]

async function handleDealP2PChat(conversationId, userId, lastMsg) {
  if (!conversationId?.startsWith('deal-')) return null
  const dealIdStr = conversationId.split('-')[1]
  const dealId = Number.parseInt(dealIdStr, 10)
  if (Number.isNaN(dealId)) return null

  const dealCheck = await query('SELECT * FROM deals WHERE id = $1 AND (user_id = $2 OR company_shop_id = $2)', [dealId, userId])
  if (!dealCheck.rows.length) return null

  const deal = dealCheck.rows[0]
  const senderName = deal.user_id === userId ? 'Seller' : 'Buyer'

  const currentSession = await query('SELECT messages FROM chat_sessions WHERE conversation_id = $1', [conversationId])
  const dbMessages = currentSession.rows[0]?.messages || []

  dbMessages.push({
    id: Date.now(),
    role: 'user',
    content: `**${senderName}:** ${lastMsg}`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  })

  await query(
    `UPDATE chat_sessions SET messages = $1::jsonb, last_message = $2, updated_at = NOW() WHERE conversation_id = $3`,
    [JSON.stringify(dbMessages), lastMsg.slice(0, 255), conversationId]
  )

  const targetUserId = deal.user_id === userId ? deal.company_shop_id : deal.user_id
  if (targetUserId) {
    try {
      const notifTitle = `New message from ${senderName}`
      const notifBody = `New message in deal "${deal.title}": ${lastMsg}`
      const notifLink = deal.user_id === targetUserId ? `/deals/edit/${deal.id}` : `/deals/review/${deal.id}`

      await query(
        `INSERT INTO notifications (user_id, title, body, type, read, link, created_at)
         VALUES ($1, $2, $3, 'info', false, $4, NOW())`,
        [targetUserId, notifTitle, notifBody, notifLink]
      )

      await insforge.realtime.publish(`notifications:${targetUserId}`, {
        event: 'new_notification',
        payload: { title: notifTitle, body: notifBody, link: notifLink }
      }).catch(() => { })
    } catch (_err) {
      console.error('Failed to notify counterparty:', _err.message)
    }
  }

  return `*Message delivered to ${senderName === 'Seller' ? 'Buyer' : 'Seller'}.*`
}

async function callOpenRouterWithFallback(apiMessages, options = {}) {
  const { stream = false, signal = null } = options
  const apiKey = getOpenRouterApiKey()
  const MODELS = ['openai/gpt-4o-mini', 'openrouter/free', 'meta-llama/llama-3.3-70b-instruct']
  let lastErrText = ''
  let lastStatus = 502

    async function tryModelAt(index) {
      if (index >= MODELS.length) {
        return { ok: false, status: lastStatus, error: lastErrText }
      }
      if (signal?.aborted) {
        return { ok: false, status: 499, error: 'Request aborted' }
      }
      const modelCandidate = MODELS[index]
      const timeoutSignal = AbortSignal.timeout(stream ? 45000 : 25000)
      const combinedSignal = signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : (signal || timeoutSignal)
      try {
        const resCandidate = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://workshop.app',
            'X-Title': 'Workshop AI Assistant'
          },
          body: JSON.stringify({
            model: modelCandidate,
            messages: apiMessages,
            tools: tools,
            max_tokens: 1024,
            temperature: 0.7,
            stream: Boolean(stream)
          }),
          signal: combinedSignal
        })

        if (resCandidate.ok) {
          return { ok: true, response: resCandidate }
        }
        lastStatus = resCandidate.status
        lastErrText = await resCandidate.text()
        console.warn('[OPENROUTER MODEL FAIL] model=%s status=%s', modelCandidate, resCandidate.status)
        if (resCandidate.status === 401 || resCandidate.status === 403) {
          console.error('[OPENROUTER AUTH FAIL] Invalid or revoked OPENROUTER_API_KEY (status=%s)', resCandidate.status)
          return { ok: false, status: resCandidate.status, error: lastErrText }
        }
      } catch (fetchErr) {
        lastErrText = fetchErr.message
        console.warn('[OPENROUTER FETCH ERROR] model=%s', modelCandidate)
      }
      return tryModelAt(index + 1)
    }

    return tryModelAt(0)
}

function mergeToolCallDeltas(toolCallsMap, deltaToolCalls) {
  if (!Array.isArray(deltaToolCalls)) return
  for (const tc of deltaToolCalls) {
    const idx = tc.index ?? 0
    if (!toolCallsMap.has(idx)) {
      toolCallsMap.set(idx, {
        id: tc.id || `call_${idx}_${Date.now()}`,
        type: tc.type || 'function',
        function: {
          name: tc.function?.name || '',
          arguments: tc.function?.arguments || ''
        }
      })
    } else {
      const existing = toolCallsMap.get(idx)
      if (tc.id) existing.id = tc.id
      if (tc.function?.name) existing.function.name += tc.function.name
      if (tc.function?.arguments) existing.function.arguments += tc.function.arguments
    }
  }
}

async function parseOpenRouterStream(response, onDelta) {
  const contentType = String(response.headers.get('content-type') || '').toLowerCase()
  if (contentType.includes('application/json') || !response.body) {
    const data = await response.json()
    const message = data.choices?.[0]?.message
    if (!message) {
      throw new Error('Empty response from AI model')
    }
    if (message.content) {
      onDelta(message.content)
    }
    return {
      content: message.content || '',
      toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : []
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const toolCallsMap = new Map()

  const processLine = (rawLine) => {
    const line = rawLine.trim()
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return false
    const payloadStr = line.slice(5).trim()
    if (payloadStr === '[DONE]') return true

    try {
      const parsed = JSON.parse(payloadStr)
      const choice = parsed.choices?.[0]
      const delta = choice?.delta
      if (delta?.content) {
        content += delta.content
        onDelta(delta.content)
      }
      if (delta?.tool_calls) {
        mergeToolCallDeltas(toolCallsMap, delta.tool_calls)
      }
    } catch {
      // Ignore partial JSON frames; buffered across reads
    }
    return false
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    let finished = false
    for (const line of lines) {
      if (processLine(line)) {
        finished = true
        break
      }
    }
    if (finished) break
  }

  if (buffer.trim()) {
    processLine(buffer)
  }

  const toolCalls = Array.from(toolCallsMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => tc)

  return { content, toolCalls }
}

  const executeToolCall = executeWorkshopTool

  /* POST /api/chat — send a message and get AI response (supports SSE streaming) */
  router.post('/', async (req, res) => {
    const { messages, conversationId, title, stream } = req.body

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array is required' })
    }

    const wantsStream = Boolean(stream) || String(req.headers.accept || '').includes('text/event-stream')
    let sseStarted = false
    const initSse = () => {
      if (sseStarted) return
      sseStarted = true
      res.status(200)
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders?.()
    }

    const userId = req.workspaceId
    const lastMsg = messages.at(-1)?.content || ''

    const cacheKey = `chat_cache:v2:${userId}:${crypto.createHash('sha256').update(lastMsg.toLowerCase().trim()).digest('hex')}`
    if (shouldReadChatCache(messages)) {
      try {
        const cached = await redis.get(cacheKey)
        if (cached) {
          console.log('[REDIS] Chat cache hit')
          saveSession(userId, conversationId, messages, cached, title).catch(() => { })
          if (wantsStream) {
            initSse()
            res.write(`data: ${JSON.stringify({ delta: cached, cached: true })}\n\n`)
            res.write(`data: ${JSON.stringify({ done: true, cached: true })}\n\n`)
            res.write('data: [DONE]\n\n')
            return res.end()
          }
          return res.json({ content: cached, cached: true })
        }
      } catch { }
    }

    const streamController = new AbortController()
    const streamTimeout = setTimeout(() => streamController.abort(new Error('AI timeout')), 50000)
    const onResClose = () => {
      if (!res.writableEnded) streamController.abort(new Error('Client disconnected'))
    }
    res.on('close', onResClose)

    try {
      const dealChatResponse = await handleDealP2PChat(conversationId, userId, lastMsg)
      if (dealChatResponse) {
        if (wantsStream) {
          initSse()
          res.write(`data: ${JSON.stringify({ delta: dealChatResponse, cached: false })}\n\n`)
          res.write(`data: ${JSON.stringify({ done: true, cached: false })}\n\n`)
          res.write('data: [DONE]\n\n')
          return res.end()
        }
        return res.json({ content: dealChatResponse, cached: false })
      }

      if (!getOpenRouterApiKey()) {
        return res.status(500).json({ error: 'OpenRouter API key not configured' })
      }

      const systemPrompt = {
        role: 'system',
        content: `You are Workshop AI, a helpful business assistant for a retail/wholesale management platform called Workshop. 
You help users with: sales analysis, inventory management, customer relations, billing, workflow automation, and business insights.
Be concise, friendly, and actionable. Use markdown for formatting when helpful. Current context: Indian retail/wholesale business platform.

CRITICAL ROLE & BUSINESS CONTEXT:
- The user is the MERCHANT / SHOP OWNER (Seller / Supplier, e.g. Akash Traders).
- "bills": Contains SALES INVOICES issued to customers. Unpaid bills represent money customers owe to the merchant (Accounts Receivable).
- "import_stock": Contains STOCK BATCHES PURCHASED FROM SUPPLIERS (the supplier details are listed as "Supplier / Buyer", e.g. Mani Traders).
  When the user asks "how much amount to pay to the supplier / buyer for this product/batch" or "what is the remaining balance / due amount to pay for product [SKU/barcode/name]" (e.g. SKU 48765977), ALWAYS query "import_stock". This returns the supplier name, total supplier cost, total paid so far, and remaining balance due to the supplier.
- Format all currency and prices with the Rupee symbol (₹).

CRITICAL STOCK EDITING & DEDUPLICATION RULES:
- When the user asks to modify, update, change prices, change category, change status, or edit an EXISTING product/stock item (or supplies follow-up/updated values like "buyer price is 3500 and selling price is 400 and catageroy is grain and make satus active"):
  NEVER create a new product! ALWAYS call the "update_import_stock" tool!
- Calling "add_to_import_stock" when modifying an existing item causes unwanted duplicate products.
- PRICE FIELDS DISTINCTION:
  * "buyer price", "buying price", "purchase price", "cost price", "supplier price" -> maps to "buying_price" (cost from the supplier/buyer).
  * "selling price", "retail price", "sale price", "market price", "price" -> maps to "selling_price" (or "price") (price charged to customers).
  * "buyer name", "supplier name" -> maps to "buyer_name" (e.g. "Mani Traders").
  * "category" -> maps to "category" (e.g. "Grain", "Oil", "Spices").
  * "status" -> maps to "status" ("active", "pending", "added").
- Always clearly display both Buying Price (₹) and Selling Price (₹) in your confirmation reply so the merchant has complete transparency.

CRITICAL QUOTATION CREATION RULES:
- When the user asks to create, generate, make, or draft a quote/quotation, or asks for a quote number for a quote:
  NEVER claim a quote has been created or say you cannot generate a quote number! ALWAYS call the "create_quote" tool first.
- "create_quote" saves the quote in the database and generates an official sequential/unique Quote Number (e.g. "QT-123456").
- Only pass "tax_rate" if the user explicitly asks for GST/tax; otherwise omit it (defaults to 0%).
- If the user also asks to email/send an existing quote (or the quote you just created), use "send_quote_email" (or pass "send_email: true" when customer email is available).
- In your confirmation reply, always show the exact returned Quote Number (QT-XXXXXX), Status, Customer Name, Items breakdown, and Total Amount (₹).

You have access to tools to query business data (products, bills, quotes, people, notes, deals, revenue_summary, import_stock), create quotes (create_quote), email quotes (send_quote_email), create contacts, add notes, stage import stock (add_to_import_stock), modify stock (update_import_stock), and remove stock (delete_import_stock).
When presenting data tables, format them cleanly with proper columns and values.`
      }

      const apiMessages = [systemPrompt, ...messages.map(m => ({ role: m.role, content: m.content }))]
      let loopCount = 0
      let finalContent = ''
      let streamedAnyDelta = false

      while (loopCount < 5) {
        const openRouterResult = await callOpenRouterWithFallback(apiMessages, {
          stream: wantsStream,
          signal: streamController.signal
        })
        if (!openRouterResult.ok) {
          const isAuthFail = openRouterResult.status === 401 || openRouterResult.status === 403
          const errorMsg = isAuthFail
            ? 'AI provider rejected OPENROUTER_API_KEY (401/403). Update OPENROUTER_API_KEY in .env/.env.local.'
            : 'AI service unavailable'
          if (sseStarted) {
            res.write(`data: ${JSON.stringify({ error: errorMsg })}\n\n`)
            res.write('data: [DONE]\n\n')
            return res.end()
          }
          return res.status(502).json({ error: errorMsg, details: openRouterResult.error })
        }

        let assistantMessage = null
        let toolCalls = []

        if (wantsStream) {
          initSse()
          const parsedStream = await parseOpenRouterStream(openRouterResult.response, (delta) => {
            streamedAnyDelta = true
            if (!res.writableEnded) {
              res.write(`data: ${JSON.stringify({ delta })}\n\n`)
            }
          })
          toolCalls = parsedStream.toolCalls
          assistantMessage = {
            role: 'assistant',
            content: parsedStream.content || null,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
          }
        } else {
          const data = await openRouterResult.response.json()
          assistantMessage = data.choices?.[0]?.message
          if (!assistantMessage) {
            throw new Error('Empty response from AI model')
          }
          toolCalls = assistantMessage.tool_calls || []
        }

        if (toolCalls.length > 0) {
          apiMessages.push(assistantMessage)

          const toolMessages = await Promise.all(
            toolCalls.map(async (toolCall) => {
              const { name: toolName, arguments: toolArgsStr } = toolCall.function
              let args = {}
              try {
                args = JSON.parse(toolArgsStr)
              } catch { }

              let toolResult
              try {
                toolResult = await executeToolCall(toolName, args, userId, req)
              } catch (err) {
                toolResult = { error: err.message }
              }

              return {
                role: 'tool',
                tool_call_id: toolCall.id,
                name: toolName,
                content: JSON.stringify(toolResult)
              }
            })
          )
          apiMessages.push(...toolMessages)
          if (assistantMessage.content) {
            finalContent += assistantMessage.content
          }
          loopCount++
        } else {
          finalContent += assistantMessage.content || ''
          break
        }
      }

      const content = finalContent.trim() || 'Sorry, I could not generate a response.'

      if (shouldWriteChatCache(messages, loopCount)) {
        redis.set(cacheKey, content, { ex: 3600 }).catch(() => { })
      }
      saveSession(userId, conversationId, messages, content, title).catch(() => { })

      if (wantsStream) {
        initSse()
        if (!streamedAnyDelta && !res.writableEnded) {
          res.write(`data: ${JSON.stringify({ delta: content })}\n\n`)
        }
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ done: true, cached: false })}\n\n`)
          res.write('data: [DONE]\n\n')
          return res.end()
        }
        return undefined
      }

      return res.json({ content, cached: false })
    } catch (err) {
      console.error('[CHAT ERROR]', err)
      if (sseStarted && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: err.message || 'AI response failed' })}\n\n`)
        res.write('data: [DONE]\n\n')
        return res.end()
      }
      return res.status(500).json({ error: err.message })
    } finally {
      clearTimeout(streamTimeout)
      res.off('close', onResClose)
    }
  })

  /* GET /api/chat/sessions — list chat sessions for the user */
  router.get('/sessions', async (req, res) => {
    const cacheKey = req.query._t ? null : `chat:sessions:${req.workspaceId}`
    try {
      if (cacheKey) {
        const cached = await getCached(redis, cacheKey, 200)
        if (cached) return res.json(cached)
      }
      const { rows } = await query(
        `SELECT id, conversation_id, title, last_message, updated_at 
       FROM chat_sessions 
       WHERE user_id = $1 
       ORDER BY updated_at DESC 
       LIMIT 20`,
        [req.workspaceId]
      )
      if (cacheKey) void setCached(redis, cacheKey, rows, 120)
      res.json(rows)
    } catch (err) {
      console.error('Sessions list error')
      res.status(500).json({ error: err.message })
    }
  })

  /* GET /api/chat/sessions/:id — get full session details and messages */
  router.get('/sessions/:id', async (req, res) => {
    const cacheKey = `chat:session:${req.workspaceId}:${req.params.id}`
    try {
      const cached = await getCached(redis, cacheKey, 200)
      if (cached) return res.json(cached)

      const { rows } = await query(
        `SELECT id, conversation_id, title, messages, last_message, updated_at 
       FROM chat_sessions 
       WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.workspaceId]
      )

      if (rows.length > 0) {
        const payload = {
          id: rows[0].id,
          conversation_id: rows[0].conversation_id,
          title: rows[0].title,
          messages: rows[0].messages || [],
          last_message: rows[0].last_message,
          updated_at: rows[0].updated_at
        }
        void setCached(redis, cacheKey, payload, 120)
        return res.json(payload)
      }

      // Fallback check for deal peer-to-peer chats if needed
      const dealRows = await query(
        `SELECT cs.id, cs.conversation_id, cs.title, cs.messages, cs.last_message, cs.updated_at 
       FROM chat_sessions cs
       WHERE cs.id = $1 AND cs.conversation_id IN (
         SELECT 'deal-' || id FROM deals WHERE user_id = $2::text OR company_shop_id = $2::text
       )`,
        [req.params.id, req.workspaceId]
      )

      if (!dealRows.length) return res.status(404).json({ error: 'Session not found' })

      const dealPayload = {
        id: dealRows[0].id,
        conversation_id: dealRows[0].conversation_id,
        title: dealRows[0].title,
        messages: dealRows[0].messages || [],
        last_message: dealRows[0].last_message,
        updated_at: dealRows[0].updated_at
      }
      void setCached(redis, cacheKey, dealPayload, 60)
      res.json(dealPayload)
    } catch (err) {
      console.error('Session load error')
      res.status(500).json({ error: err.message })
    }
  })

  /* DELETE /api/chat/sessions/:id */
  router.delete('/sessions/:id', async (req, res) => {
    try {
      await query(
        `DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.workspaceId]
      )
      await Promise.all([
        deleteCached(redis, `chat:sessions:${req.workspaceId}`),
        deleteCached(redis, `chat:session:${req.workspaceId}:${req.params.id}`)
      ]).catch(() => { })
      res.json({ message: 'Session deleted' })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  // Helper: save/update chat session in DB
  async function saveSession(userId, conversationId, messages, aiResponse, title) {
    const allMessages = [
      ...messages,
      { role: 'assistant', content: aiResponse }
    ]
    const lastUserMsg = messages.filter(m => m.role === 'user').pop()?.content || ''
    const sessionTitle = title || (lastUserMsg.length > 50 ? lastUserMsg.slice(0, 50) + '...' : lastUserMsg)

    if (conversationId) {
      // Upsert by conversation_id
      await query(
        `INSERT INTO chat_sessions (user_id, conversation_id, title, messages, last_message, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
       ON CONFLICT (conversation_id) DO UPDATE 
         SET messages = $4::jsonb, 
             last_message = $5, 
             title = COALESCE(EXCLUDED.title, chat_sessions.title),
             updated_at = NOW()`,
        [userId, conversationId, sessionTitle, JSON.stringify(allMessages), lastUserMsg.slice(0, 255)]
      )
    } else {
      await query(
        `INSERT INTO chat_sessions (user_id, title, messages, last_message, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, NOW())`,
        [userId, sessionTitle, JSON.stringify(allMessages), lastUserMsg.slice(0, 255)]
      )
    }
    clearMemoryCachePrefix(`chat:session:${userId}:`)
    await Promise.all([
      deleteCached(redis, `chat:sessions:${userId}`),
      deleteCachedPattern(redis, `chat:session:${userId}:*`)
    ]).catch(() => { })
  }

  export default router
