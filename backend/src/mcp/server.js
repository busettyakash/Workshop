import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { executeWorkshopTool, queryBusinessData } from '../services/workshopTools.js'

function formatToolResponse(result) {
  if (result?.error) {
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
    }
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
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
    'add_to_import_stock',
    {
      title: 'Add Import Stock',
      description: 'Add a product batch to staged import stock (or update matching existing entry).',
      inputSchema: {
        name: z.string().min(1).describe('Product name'),
        sku: z.string().optional().describe('SKU or barcode'),
        category: z.string().optional().describe('Product category'),
        buying_price: z.number().optional().describe('Buying/supplier price per unit'),
        selling_price: z.number().optional().describe('Selling/retail price per unit'),
        price: z.number().optional().describe('Fallback selling price'),
        stock: z.number().optional().describe('Quantity in stock'),
        unit: z.string().optional().describe('Unit such as Bags, pcs, Kg'),
        bag_weight: z.number().optional().describe('Weight/size per unit'),
        buyer_name: z.string().optional().describe('Supplier/buyer name'),
        buyer_phone: z.string().optional().describe('Supplier/buyer phone'),
        status: z.enum(['active', 'pending', 'added']).optional().describe('Stock status'),
        description: z.string().optional().describe('Optional description')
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
        category: z.string().optional().describe('Updated category'),
        buying_price: z.number().optional().describe('Updated supplier/buying price'),
        selling_price: z.number().optional().describe('Updated selling price'),
        price: z.number().optional().describe('Fallback selling price'),
        stock: z.number().optional().describe('Updated stock quantity'),
        unit: z.string().optional().describe('Updated unit'),
        bag_weight: z.number().optional().describe('Updated bag weight'),
        buyer_name: z.string().optional().describe('Updated supplier/buyer name'),
        buyer_phone: z.string().optional().describe('Updated supplier/buyer phone'),
        status: z.enum(['active', 'pending', 'added']).optional().describe('Updated status'),
        description: z.string().optional().describe('Updated description')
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
    async () => formatToolResponse({
      status: 'ok',
      server: 'workshop-mcp',
      version: '1.0.0',
      workspaceId: context.userId,
      userEmail: context.user?.email || null
    })
  )
}

/**
 * Creates a configured Workshop MCP server instance scoped to an authenticated workspace.
 */
export function createWorkshopMcpServer({ userId, req = null, user = null } = {}) {
  const effectiveUserId = userId || 'default-user'
  const effectiveReq = req || { user: user || { id: effectiveUserId, email: process.env.MCP_USER_EMAIL || process.env.SMTP_USER || '' } }

  const server = new McpServer({
    name: 'workshop-mcp',
    version: '1.0.0'
  })

  const invokeTool = async (toolName, args) => {
    try {
      const result = await executeWorkshopTool(toolName, args, effectiveUserId, effectiveReq)
      return formatToolResponse(result)
    } catch (err) {
      return formatToolResponse({ error: err?.message || `Failed to execute ${toolName}` })
    }
  }

  registerQuoteTools(server, invokeTool)
  registerDataAndStockTools(server, invokeTool)
  registerCrmAndEmailTools(server, invokeTool, {
    userId: effectiveUserId,
    user: effectiveReq.user
  })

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
