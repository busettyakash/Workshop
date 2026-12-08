import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { executeWorkshopTool, queryBusinessData } from '../services/workshopTools.js'
import { formatMcpToolText } from './formatResult.js'

function formatToolResponse(toolName, result, args = {}) {
  const text = formatMcpToolText(toolName, result, args)
  if (result?.error) {
    return {
      isError: true,
      content: [{ type: 'text', text }]
    }
  }
  return {
    content: [{ type: 'text', text }]
  }
}

function registerQuoteTools(server, invokeTool) {
  server.registerTool(
    'create_quote',
    {
      title: 'Create Quotation',
      description: 'Create and save a real quotation in Postgres with an auto-generated QT-XXXXXX quote number, automatic customer lookup, and optional immediate email sending.',
      inputSchema: {
        customer_name: z.string().min(1).describe('Customer full name or contact name'),
        customer_email: z.string().optional().describe('Customer email address (optional; looked up from People if omitted)'),
        customer_phone: z.string().optional().describe('Customer phone number (optional)'),
        customer_company: z.string().optional().describe('Customer company name (optional)'),
        shop_name: z.string().optional().describe('Customer shop or business name (optional)'),
        items: z.array(z.object({
          product_id: z.number().optional().describe('Optional catalog product ID'),
          name: z.string().min(1).describe('Product or service name'),
          quantity: z.number().positive().describe('Quantity requested'),
          unit_price: z.number().nonnegative().optional().describe('Selling price per unit in INR'),
          unit: z.string().optional().describe('Unit label such as Bags, Pieces, Boxes, Kg'),
          discount: z.number().min(0).max(100).optional().describe('Optional percentage discount (0-100)')
        })).min(1).describe('Line items included in the quotation'),
        tax_rate: z.number().min(0).max(100).optional().describe('Optional GST/tax percentage (defaults to 0)'),
        notes: z.string().optional().describe('Optional quotation notes or terms'),
        valid_until: z.string().optional().describe('Optional expiry date in YYYY-MM-DD format'),
        send_email: z.boolean().optional().describe('Set true to immediately email the quote if customer email is present')
      }
    },
    (args) => invokeTool('create_quote', args)
  )

  server.registerTool(
    'send_quote_email',
    {
      title: 'Send Quotation Email',
      description: 'Send an existing quotation by email to its customer with Accept/Decline response links and update status to Sent.',
      inputSchema: {
        quote_number: z.string().optional().describe('Quote number like QT-123456'),
        quote_id: z.number().optional().describe('Numeric quote ID'),
        customer_email: z.string().optional().describe('Optional customer email override to save and send to')
      }
    },
    (args) => invokeTool('send_quote_email', args)
  )
}

function registerDataAndStockTools(server, invokeTool) {
  server.registerTool(
    'query_business_data',
    {
      title: 'Query Workshop Business Data',
      description: 'Read live Workshop datasets: products, import_stock, bills, quotes, people, notes, deals, revenue_summary, top_products, and quotes_summary.',
      inputSchema: {
        dataset: z.enum([
          'products',
          'import_stock',
          'bills',
          'quotes',
          'people',
          'notes',
          'deals',
          'revenue_summary',
          'top_products',
          'quotes_summary'
        ]).describe('Dataset to query'),
        search: z.string().optional().describe('Optional search filter'),
        status: z.string().optional().describe('Optional status filter'),
        limit: z.number().int().min(1).max(50).optional().describe('Max rows to return (1-50, default 20)')
      },
      annotations: { readOnlyHint: true }
    },
    (args) => invokeTool('query_business_data', args)
  )

  server.registerTool(
    'list_uoms',
    {
      title: 'List Workspace UOMs',
      description: 'List all Units of Measure (UOMs) configured in the workspace (code, name, category, is_bulk, presets). Always call this during Step 2 of Add New Stock before asking for unit/pack weight.',
      annotations: { readOnlyHint: true }
    },
    () => invokeTool('list_uoms', {})
  )

  server.registerTool(
    'create_uom',
    {
      title: 'Create Unit of Measure (UOM)',
      description: 'Create a new Unit of Measure (UOM) in the workspace if the user needs a unit that is not in list_uoms.',
      inputSchema: {
        code: z.string().min(1).describe('Short lowercase UOM code, e.g. bag, kg, crate, box, ltr'),
        name: z.string().min(1).describe('Display name, e.g. Bags, Kilograms, Crates'),
        category: z.enum(['Count', 'Weight', 'Volume', 'Length', 'Bulk']).optional().describe('UOM category (default Count)'),
        is_bulk: z.boolean().optional().describe('Set true if each unit holds a bulk weight/pack size (like 25kg/50kg bags)'),
        presets: z.string().optional().describe('Comma-separated default pack sizes/presets, e.g. "1" or "25,50"')
      }
    },
    (args) => invokeTool('create_uom', args)
  )

  server.registerTool(
    'add_to_import_stock',
    {
      title: 'Add Import Stock',
      description: 'Save a new product batch in import_stock (or update a matching entry). Follow the 3-step Add Stock wizard (Step 1 Supplier Details -> Step 2 Product, UOM & Pricing -> Step 3 Review & Confirm) before calling unless the user explicitly supplied all details at once.',
      inputSchema: {
        name: z.string().min(1).describe('Product name (required)'),
        selling_price: z.number().positive().optional().describe('Selling/retail price per pack/unit in INR (required)'),
        price: z.number().positive().optional().describe('Fallback selling price'),
        buying_price: z.number().nonnegative().optional().describe('Buying/supplier cost price in INR'),
        price_covers: z.number().positive().optional().describe('Quantity/weight that the buying/selling price covers (e.g. 100 for per-100kg, or 1 per unit)'),
        updated_price: z.number().nonnegative().optional().describe('Updated market/selling price'),
        stock: z.number().nonnegative().optional().describe('Opening stock quantity'),
        unit: z.string().optional().describe('UOM code (from list_uoms or newly created via create_uom)'),
        bag_weight: z.number().positive().optional().describe('Pack weight / size per unit (required for bulk UOMs)'),
        sku: z.string().optional().describe('SKU or barcode'),
        hsn_code: z.string().optional().describe('HSN / SAC tax code'),
        category: z.string().optional().describe('Product category'),
        buyer_name: z.string().optional().describe('Step 1: Supplier / buyer name'),
        buyer_phone: z.string().optional().describe('Step 1: Supplier / buyer phone (7-15 digits)'),
        buyer_city: z.string().optional().describe('Step 1: Supplier city'),
        buyer_state: z.string().optional().describe('Step 1: Supplier state'),
        status: z.enum(['pending', 'active', 'added']).optional().describe('Stock status (default pending)'),
        description: z.string().optional().describe('Optional product description'),
        note: z.string().optional().describe('Optional review summary note')
      }
    },
    (args) => invokeTool('add_to_import_stock', args)
  )

  server.registerTool(
    'update_import_stock',
    {
      title: 'Update Import Stock',
      description: 'Update an existing import stock product by ID, SKU, or name and sync linked catalog products.',
      inputSchema: {
        id: z.number().optional().describe('Import stock item ID'),
        name: z.string().optional().describe('Product name'),
        sku: z.string().optional().describe('SKU or barcode'),
        hsn_code: z.string().optional().describe('Updated HSN code'),
        category: z.string().optional().describe('Updated category'),
        buying_price: z.number().optional().describe('Updated supplier/buying price'),
        selling_price: z.number().optional().describe('Updated selling price'),
        price: z.number().optional().describe('Fallback selling price'),
        price_covers: z.number().positive().optional().describe('Updated price coverage quantity'),
        updated_price: z.number().nonnegative().optional().describe('Updated market price'),
        stock: z.number().optional().describe('Updated stock quantity'),
        unit: z.string().optional().describe('Updated UOM code'),
        bag_weight: z.number().optional().describe('Updated bag/pack weight'),
        buyer_name: z.string().optional().describe('Updated supplier/buyer name'),
        buyer_phone: z.string().optional().describe('Updated supplier/buyer phone'),
        buyer_city: z.string().optional().describe('Updated supplier city'),
        buyer_state: z.string().optional().describe('Updated supplier state'),
        status: z.enum(['pending', 'active', 'added']).optional().describe('Updated status'),
        description: z.string().optional().describe('Updated description'),
        note: z.string().optional().describe('Updated review note')
      }
    },
    (args) => invokeTool('update_import_stock', args)
  )

  server.registerTool(
    'delete_import_stock',
    {
      title: 'Delete Import Stock',
      description: 'Delete an import stock entry by id, sku, or name.',
      inputSchema: {
        id: z.number().optional().describe('Import stock item ID'),
        name: z.string().optional().describe('Exact item name'),
        sku: z.string().optional().describe('Item SKU')
      },
      annotations: { destructiveHint: true }
    },
    (args) => invokeTool('delete_import_stock', args)
  )
}

function registerCrmAndEmailTools(server, invokeTool, context) {
  server.registerTool(
    'create_person',
    {
      title: 'Create Contact',
      description: 'Create a customer, lead, prospect, partner, or vendor in Workshop People.',
      inputSchema: {
        name: z.string().min(1).describe('Full contact name'),
        email: z.string().optional().describe('Email address'),
        phone: z.string().optional().describe('Phone number'),
        company: z.string().optional().describe('Company or shop name'),
        persona: z.enum(['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other']).optional().describe('Contact persona'),
        notes: z.string().optional().describe('Optional notes')
      }
    },
    (args) => invokeTool('create_person', args)
  )

  server.registerTool(
    'add_note',
    {
      title: 'Add Workspace Note',
      description: 'Save a note in Workshop Notes.',
      inputSchema: {
        title: z.string().min(1).describe('Note title'),
        body: z.string().optional().describe('Note body')
      }
    },
    (args) => invokeTool('add_note', args)
  )

  server.registerTool(
    'send_email',
    {
      title: 'Send Email',
      description: 'Send an email via Workshop SMTP and record it in the emails table.',
      inputSchema: {
        to: z.string().min(3).describe('Recipient email address'),
        subject: z.string().min(1).describe('Email subject'),
        body: z.string().min(1).describe('Email plain text body')
      }
    },
    (args) => invokeTool('send_email', args)
  )

  server.registerTool(
    'read_emails',
    {
      title: 'Read Workspace Emails',
      description: 'List recent inbox or sent emails for the workspace, optionally syncing new emails from Gmail IMAP first.',
      inputSchema: {
        direction: z.enum(['inbox', 'sent']).optional().describe('Mailbox folder (default inbox)'),
        search: z.string().optional().describe('Filter by sender, recipient, subject, or body'),
        limit: z.number().int().min(1).max(50).optional().describe('Max emails to return (1-50, default 20)'),
        sync: z.boolean().optional().describe('Sync unseen emails via IMAP before reading')
      },
      annotations: { readOnlyHint: true }
    },
    (args) => invokeTool('read_emails', args)
  )

  server.registerTool(
    'get_workspace_info',
    {
      title: 'Get MCP Workspace Info',
      description: 'Return active Workshop MCP connection status, workspace ID, and authenticated user identity.',
      annotations: { readOnlyHint: true }
    },
    async () => formatToolResponse('get_workspace_info', {
      status: 'ok',
      server: 'workshop-mcp',
      version: '1.0.0',
      workspaceId: context.userId,
      userEmail: context.user?.email || null
    })
  )
}

const WORKSHOP_MCP_INSTRUCTIONS = `You are connected to Workshop MCP.
Follow these strict workflows when helping the user:

ADD NEW STOCK (3-STEP WIZARD):
When the user says "add new stock", "add stock", or "import stock" (and hasn't given all required fields yet), guide them interactively ONE STEP AT A TIME matching Workshop's UI:
- Step 1 — Supplier / Buyer Details:
  Ask ONLY for Step 1 first: Supplier Name, Phone (7-15 digits if provided), City, and State (tell them optional fields can be skipped). Wait for their reply before moving to Step 2.
- Step 2 — Product, UOM & Pricing Details:
  First call "list_uoms" so you can show the workspace's existing Units of Measure (UOMs).
  Then ask for Step 2 fields:
  1. Product Name (required)
  2. Selling Price in ₹ (required, > 0)
  3. UOM / Unit — ask them to pick from the list OR create a new UOM (if new UOM: ask for code, name, category [Count/Weight/Volume], is_bulk [true/false], and presets/pack sizes, then call "create_uom" before continuing)
  4. Pack Size / Bag Weight (required if the chosen UOM is bulk) & Price Covers (e.g. price per 1 unit or per 100 kg)
  5. Buying Price (₹), Opening Stock Quantity, Category, SKU, HSN Code, and Description.
- Step 3 — Review & Save:
  Show a clean Review Summary combining Step 1 (Supplier details) + Step 2 (Product, UOM, Unit rates, Total Supplier Payable, and Selling Price) and ask the user to confirm ("Reply 'confirm' or 'save' to save").
  ONLY call "add_to_import_stock" after the user confirms Step 3!

RESPONSE STYLE:
Never display raw JSON payloads in your reply; summarize tool results cleanly in plain text or markdown tables.`

/**
 * Creates a configured Workshop MCP server instance scoped to an authenticated workspace.
 */
export function createWorkshopMcpServer({ userId, req = null, user = null } = {}) {
  const effectiveUserId = userId || 'default-user'
  const effectiveReq = req || { user: user || { id: effectiveUserId, email: process.env.MCP_USER_EMAIL || process.env.SMTP_USER || '' } }

  const server = new McpServer(
    {
      name: 'workshop-mcp',
      version: '1.0.0'
    },
    {
      instructions: WORKSHOP_MCP_INSTRUCTIONS
    }
  )

  const invokeTool = async (toolName, args) => {
    try {
      const result = await executeWorkshopTool(toolName, args, effectiveUserId, effectiveReq)
      return formatToolResponse(toolName, result, args)
    } catch (err) {
      return formatToolResponse(toolName, { error: err?.message || `Failed to execute ${toolName}` }, args)
    }
  }

  registerQuoteTools(server, invokeTool)
  registerDataAndStockTools(server, invokeTool)
  registerCrmAndEmailTools(server, invokeTool, {
    userId: effectiveUserId,
    user: effectiveReq.user
  })

  server.registerPrompt(
    'add-new-stock',
    {
      title: 'Add New Stock (3-Step Wizard)',
      description: 'Interactive 3-step guided workflow: Step 1 Supplier Details -> Step 2 Product, UOM & Pricing -> Step 3 Review & Save.'
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Start the 3-step Add New Stock workflow (Step 1: Supplier Details, Step 2: Product & UOM [calling list_uoms / create_uom if new], Step 3: Review & Save). Begin by asking me for Step 1 now.'
          }
        }
      ]
    })
  )

  server.registerResource(
    'workspace-summary',
    'workshop://workspace/summary',
    {
      title: 'Workshop Workspace Summary',
      description: 'Live revenue and quotation status summary for the active Workshop workspace.',
      mimeType: 'application/json'
    },
    async (uri) => {
      const [quotesSummary, revenueSummary] = await Promise.all([
        queryBusinessData({ dataset: 'quotes_summary', limit: 20 }, effectiveUserId, effectiveReq),
        queryBusinessData({ dataset: 'revenue_summary', limit: 7 }, effectiveUserId, effectiveReq)
      ])
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ workspaceId: effectiveUserId, quotesSummary, revenueSummary }, null, 2)
          }
        ]
      }
    }
  )

  return server
}
