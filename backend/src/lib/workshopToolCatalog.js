import { z } from 'zod'

const templateFieldsSchema = z.record(z.string(), z.union([z.string(), z.number()]))

const importStockCommonFields = {
  selling_price: z.number().positive().optional().describe('Selling/retail price per pack/unit in INR'),
  price: z.number().positive().optional().describe('Fallback selling price'),
  buying_price: z.number().nonnegative().optional().describe('Buying/supplier cost price in INR'),
  price_covers: z.number().positive().optional().describe('Quantity that the buying/selling price covers (e.g. 1 per unit, or 100 for per-100kg)'),
  updated_price: z.number().nonnegative().optional().describe('Updated market/selling price'),
  stock: z.number().nonnegative().optional().describe('Stock quantity'),
  unit: z.string().optional().describe('Active UOM code or name from list_uoms. Must exist in workspace UOMs.'),
  package_quantity: z.number().positive().optional().describe('Package quantity per unit. Required for bulk UOMs when no preset exists; defaults to the UOM preset or 1 for direct units.'),
  sku: z.string().optional().describe('SKU or barcode'),
  hsn_code: z.string().optional().describe('HSN / SAC tax code'),
  category: z.string().optional().describe('Product category'),
  buyer_name: z.string().optional().describe('Supplier / buyer name'),
  buyer_phone: z.string().optional().describe('Supplier / buyer phone (7-15 digits)'),
  buyer_city: z.string().optional().describe('Supplier city'),
  buyer_state: z.string().optional().describe('Supplier state'),
  status: z.enum(['pending', 'active', 'added']).optional().describe('Stock status (default pending)'),
  description: z.string().optional().describe('Optional product description'),
  note: z.string().optional().describe('Optional review summary note')
}

const customerContactFields = {
  customer_email: z.string().optional().describe('Customer email address (optional; looked up from People if omitted)'),
  customer_phone: z.string().optional().describe('Customer phone number (optional)'),
  customer_company: z.string().optional().describe('Customer company or shop name (optional)'),
}

const baseLineItemShape = {
  product_id: z.number().optional().describe('Optional catalog product ID'),
  name: z.string().min(1).describe('Product or service name'),
  quantity: z.number().positive().describe('Line item quantity'),
  unit_price: z.number().nonnegative().optional().describe('Selling price per unit in INR (optional if product exists in catalog)'),
  unit: z.string().optional().describe('Unit label from the product UOM'),
}

/**
 * Single source of truth for Workshop AI and MCP tools.
 * MCP registers these Zod schemas directly; the AI chat converts them to JSON Schema.
 */
export const WORKSHOP_TOOLS = [
  {
    name: 'query_business_data',
    title: 'Query Workshop Business Data',
    description: 'Read live Workshop datasets across all modules: products, import_stock, bills, orders, quotes, people, notes, deals, revenue_summary, top_products, quotes_summary, and recent_activity. Use "recent_activity" for what changed recently (sales revenue up/down vs previous billing day, pending bills change, and products whose price increased or decreased). Use "import_stock" for purchased stock batches, supplier payments, or money owed to suppliers; use "bills" for customer sales invoices. Present all returned details clearly in plain text or a table and include the bottom follow-up message returned by the tool.',
    annotations: { readOnlyHint: true },
    schema: {
      dataset: z.enum([
        'products',
        'import_stock',
        'bills',
        'orders',
        'quotes',
        'people',
        'notes',
        'deals',
        'revenue_summary',
        'top_products',
        'quotes_summary',
        'recent_activity'
      ]).describe('Dataset to query. Use "recent_activity" for what changed recently (sales revenue, pending bills, price increases/decreases). Use "import_stock" for purchased stock, supplier payments, or supplier balances. Use "bills" for customer sales invoices.'),
      search: z.string().optional().describe('Optional keyword to search across names, SKUs, bill numbers, or titles'),
      status: z.string().optional().describe('Optional status filter (e.g. active, paid, unpaid, pending, accepted)'),
      limit: z.number().int().min(1).max(50).optional().describe('Max rows to return (1-50, default 20)')
    }
  },
  {
    name: 'list_uoms',
    title: 'List Workspace UOMs',
    description: 'List all Units of Measure (UOMs) configured in the workspace (code, name, category, is_bulk, presets). Always call this during Step 2 of Add New Stock before asking for unit/pack weight.',
    annotations: { readOnlyHint: true }
  },
  {
    name: 'create_uom',
    title: 'Create Unit of Measure (UOM)',
    description: 'Create a new Unit of Measure (UOM) in the workspace when the user needs a unit that is not in list_uoms.',
    schema: {
      code: z.string().min(1).describe('Short lowercase UOM code'),
      name: z.string().min(1).describe('Display name for the unit of measure'),
      category: z.enum(['Count', 'Weight', 'Volume', 'Length', 'Bulk']).optional().describe('UOM category (default Count)'),
      is_bulk: z.boolean().optional().describe('Set true if each unit holds a configurable pack/package quantity'),
      presets: z.string().optional().describe('Comma-separated default pack sizes/presets')
    }
  },
  {
    name: 'add_to_import_stock',
    title: 'Add Import Stock',
    description: 'Add a new product batch in import_stock, or update a matching entry when the same name or SKU already exists. Unless the user already provided all details upfront, guide them step by step matching Workshop UI: Step 1 Supplier Details (buyer_name, buyer_phone, buyer_city, buyer_state) -> Step 2 Product, UOM & Pricing (first call list_uoms and use an active UOM code or name; collect required name & selling_price, buying_price, price_covers, stock, package_quantity, sku, hsn_code, category; package_quantity is required for bulk UOMs and defaults to 1 for direct units or the UOM preset; if a new UOM is needed call create_uom first) -> Step 3 show a Review Summary and save only after user confirms.',
    schema: {
      name: z.string().min(1).describe('Product name (required)'),
      ...importStockCommonFields
    }
  },
  {
    name: 'update_import_stock',
    title: 'Update Import Stock',
    description: 'Update an existing import stock product by ID, SKU, or name and sync linked catalog products. Use this whenever the user wants to modify an existing product instead of creating a duplicate.',
    schema: {
      id: z.number().optional().describe('Import stock item ID'),
      name: z.string().optional().describe('Product name to find and update (case-insensitive)'),
      ...importStockCommonFields
    }
  },
  {
    name: 'delete_import_stock',
    title: 'Delete Import Stock',
    description: 'Delete an import stock entry by id, sku, or name. Use when the user asks to delete or remove an item or duplicate from stock.',
    annotations: { destructiveHint: true },
    schema: {
      id: z.number().optional().describe('Import stock item ID'),
      name: z.string().optional().describe('Exact item name'),
      sku: z.string().optional().describe('Item SKU')
    }
  },
  {
    name: 'add_import_stock_payment',
    title: 'Add Supplier Payment',
    description: 'Record a payment made to the supplier for an import stock batch and recalculate total paid and remaining balance due. Identify the batch by id, name, or sku.',
    schema: {
      id: z.number().optional().describe('Import stock item ID'),
      name: z.string().optional().describe('Import stock product name'),
      sku: z.string().optional().describe('Import stock SKU'),
      amount: z.number().positive().describe('Payment amount in INR'),
      payment_mode: z.string().optional().describe('Payment mode such as Cash, UPI, Bank Transfer, Cheque (default Cash)'),
      payment_date: z.string().optional().describe('Payment date in YYYY-MM-DD format (default today)'),
      note: z.string().optional().describe('Optional payment note')
    }
  },
  {
    name: 'create_quote',
    title: 'Create Quotation',
    description: 'Create and save a real quotation in Postgres with an auto-generated QT-XXXXXX quote number, automatic customer lookup, and optional immediate email sending. ALWAYS call this tool whenever the user asks to create, generate, make, or draft a quote or quotation, or asks for a quote number. Never claim a quote was created or say you cannot generate a quote number without calling this tool.',
    schema: {
      customer_name: z.string().min(1).describe('Customer full name or contact name'),
      ...customerContactFields,
      shop_name: z.string().optional().describe('Customer shop or business name (optional)'),
      items: z.array(z.object({
        ...baseLineItemShape,
        discount: z.number().min(0).max(100).optional().describe('Optional percentage discount (0-100)')
      })).min(1).describe('Line items included in the quotation'),
      tax_rate: z.number().min(0).max(100).optional().describe('Optional GST/tax percentage (default 0 unless user explicitly requests tax/GST)'),
      notes: z.string().optional().describe('Optional quotation notes or terms'),
      valid_until: z.string().optional().describe('Optional expiry date in YYYY-MM-DD format (defaults to 30 days from today)'),
      send_email: z.boolean().optional().describe('Set true only if the user explicitly asks to email the quote right away')
    }
  },
  {
    name: 'send_quote_email',
    title: 'Send Quotation Email',
    description: 'Send an existing quotation by email to its customer with Accept/Decline response links and update status to Sent. Use when the user asks to send or email a created quote.',
    schema: {
      quote_number: z.string().optional().describe('Quote number like QT-123456'),
      quote_id: z.number().optional().describe('Numeric quote ID'),
      customer_email: z.string().optional().describe('Optional customer email override to save and send to')
    }
  },
  {
    name: 'create_bill',
    title: 'Create Invoice / Bill',
    description: 'Create and save a real customer sales invoice (bill) with bill number, line items, tax, discount, optional template fields, and automatic stock deduction. Looks up or creates the customer in People when only a name/email is given. ALWAYS call this when the user asks to create, generate, or make an invoice or bill; never claim a bill was created without calling the tool.',
    schema: {
      customer_id: z.number().optional().describe('Existing customer/people ID'),
      customer_name: z.string().optional().describe('Customer name; matched to People or created as a Customer when not found'),
      ...customerContactFields,
      bill_number: z.string().optional().describe('Optional custom bill number; auto-generated when omitted'),
      items: z.array(z.object({
        ...baseLineItemShape,
        hsn_code: z.string().optional().describe('HSN / SAC code (optional)'),
        discount_amount: z.number().nonnegative().optional().describe('Line discount amount in INR'),
        discount_percent: z.number().min(0).max(100).optional().describe('Line discount percentage (0-100)')
      })).min(1).describe('Bill line items'),
      discount: z.number().nonnegative().optional().describe('Order-level discount amount in INR'),
      tax_rate: z.number().min(0).max(100).optional().describe('GST/tax percentage (default 0 unless user explicitly requests tax/GST)'),
      tax_amount: z.number().nonnegative().optional().describe('Optional explicit tax amount in INR'),
      status: z.enum(['unpaid', 'paid']).optional().describe('Bill status (default unpaid)'),
      due_date: z.string().optional().describe('Due date in YYYY-MM-DD format for unpaid bills'),
      notes: z.string().optional().describe('Optional bill notes'),
      template_fields: templateFieldsSchema.optional().describe('Optional custom template field values matching keys from get_bill_template')
    }
  },
  {
    name: 'update_bill_template_fields',
    title: 'Update Bill Template Fields',
    description: 'Save custom template field values for one existing bill. Merges with existing fields unless replace is true. Use exact placeholder keys from list_bill_templates or get_bill_template.',
    schema: {
      bill_id: z.number().optional().describe('Numeric bill ID'),
      bill_number: z.string().optional().describe('Bill number'),
      fields: templateFieldsSchema.describe('Template placeholder key-value pairs from get_bill_template to save'),
      replace: z.boolean().optional().describe('Set true to replace all template fields instead of merging')
    }
  },
  {
    name: 'mark_bill_paid',
    title: 'Mark Bill as Paid',
    description: 'Mark an existing customer bill/invoice as paid by bill ID or bill number.',
    schema: {
      bill_id: z.number().optional().describe('Numeric bill ID'),
      bill_number: z.string().optional().describe('Bill number like INV-12345')
    }
  },
  {
    name: 'cancel_bill',
    title: 'Cancel Bill & Restore Stock',
    description: 'Cancel an existing customer bill/invoice by bill ID or bill number and atomically restore its deducted product stock.',
    schema: {
      bill_id: z.number().optional().describe('Numeric bill ID'),
      bill_number: z.string().optional().describe('Bill number like Bill-74292 or INV-12345')
    }
  },
  {
    name: 'list_bill_templates',
    title: 'List Bill Templates',
    description: 'List uploaded bill/invoice templates with their placeholder fields and custom fields. Use this to know which fields can be filled on a bill.',
    annotations: { readOnlyHint: true },
    schema: {
      include_html: z.boolean().optional().describe('Set true to include raw HTML (default false)')
    }
  },
  {
    name: 'get_bill_template',
    title: 'Get Bill Template',
    description: 'Get one bill template by ID, or the active default template, with its placeholder fields and custom fields. Use this to know which fields can be filled on a bill.',
    annotations: { readOnlyHint: true },
    schema: {
      template_id: z.number().optional().describe('Template ID (omit to get the active default template)'),
      include_html: z.boolean().optional().describe('Set true to include raw HTML (default false)')
    }
  },
  {
    name: 'create_person',
    title: 'Create Contact',
    description: 'Create a customer, lead, prospect, partner, or vendor in Workshop People. Use when the user asks to add or create a new contact, customer, lead, vendor, supplier, or partner.',
    schema: {
      name: z.string().min(1).describe('Full contact name'),
      email: z.string().optional().describe('Email address'),
      phone: z.string().optional().describe('Phone number'),
      company: z.string().optional().describe('Company or shop name'),
      persona: z.enum(['Lead', 'Prospect', 'Customer', 'Partner', 'Vendor', 'Other']).optional().describe('Role or persona of the contact. Use "Vendor" when the user adds a supplier or vendor. Defaults to "Lead".'),
      notes: z.string().optional().describe('Optional notes')
    }
  },
  {
    name: 'add_note',
    title: 'Add Workspace Note',
    description: 'Save a note in Workshop Notes. Use when the user asks to take, save, create, or add a note.',
    schema: {
      title: z.string().min(1).describe('Note title'),
      body: z.string().optional().describe('Note body')
    }
  },
  {
    name: 'send_email',
    title: 'Send Email',
    description: 'Send an email via Workshop SMTP and record it in the emails table. Use whenever the user asks to send, dispatch, or write an email.',
    schema: {
      to: z.string().min(3).describe('Recipient email address'),
      subject: z.string().min(1).describe('Email subject'),
      body: z.string().min(1).describe('Email plain text body')
    }
  },
  {
    name: 'read_emails',
    title: 'Read Workspace Emails',
    description: 'List recent inbox or sent emails for the workspace, optionally syncing new emails from Gmail IMAP first. Include the bottom follow-up message returned by the tool.',
    annotations: { readOnlyHint: true },
    schema: {
      direction: z.enum(['inbox', 'sent']).optional().describe('Mailbox folder (default inbox)'),
      search: z.string().optional().describe('Filter by sender, recipient, subject, or body'),
      limit: z.number().int().min(1).max(50).optional().describe('Max emails to return (1-50, default 20)'),
      sync: z.boolean().optional().describe('Sync unseen emails via IMAP before reading')
    }
  },
  {
    name: 'get_gst_summary',
    title: 'Get GST Summary (GSTR-1 / GSTR-3B)',
    description: 'Fetch the workspace GST summary for a filing month (YYYY-MM) or date range (from/to): seller GSTIN, B2B/B2CL/B2CS breakdown, Table 8 nil/non-GST totals, Table 12 HSN summary (with B2B/B2C segment and invoice numbers), Table 13 doc_issue series, GSTR-3B output tax totals, and pre-filing validation issues.',
    annotations: { readOnlyHint: true },
    schema: {
      period: z.string().optional().describe('Filing month in YYYY-MM format (defaults to current month)'),
      from: z.string().optional().describe('Optional start date in YYYY-MM-DD format'),
      to: z.string().optional().describe('Optional end date in YYYY-MM-DD format')
    }
  },
  {
    name: 'get_gstr1_json',
    title: 'Get GSTR-1 Offline JSON',
    description: 'Generate and return the GSTN offline upload JSON (version GST3.1.6) for a single filing month (YYYY-MM). Use includeNonGst=false for GST Only JSON (excludes Table 8 nil/non-GST supplies).',
    annotations: { readOnlyHint: true },
    schema: {
      period: z.string().optional().describe('Filing month in YYYY-MM format (defaults to current month)'),
      from: z.string().optional().describe('Optional start date in YYYY-MM-DD format'),
      to: z.string().optional().describe('Optional end date in YYYY-MM-DD format'),
      includeNonGst: z.boolean().optional().describe('Include Table 8 nil/non-GST summary (default true)')
    }
  },
  {
    name: 'search_hsn_sac',
    title: 'Search Official HSN/SAC Codes',
    description: 'Search the official GST portal HSN/SAC directory (hsn_sac_master) by code prefix or product/service description to look up official 4, 6, or 8-digit HSN/SAC codes and technical descriptions.',
    annotations: { readOnlyHint: true },
    schema: {
      query: z.string().describe('HSN/SAC code digits (e.g. "1006" or "9983") or product/service description (e.g. "Basmati Rice", "software")'),
      searchBy: z.enum(['byCode', 'byDesc']).optional().describe('Search mode: "byCode" for numeric code prefix or "byDesc" for description (auto-detected if omitted)'),
      category: z.enum(['goods', 'services', 'all']).optional().describe('Filter by goods, services, or all (default all)'),
      limit: z.number().int().min(1).max(30).optional().describe('Maximum matching codes to return (default 15)')
    }
  }
]

function sanitizeJsonSchema(node) {
  if (Array.isArray(node)) return node.map(sanitizeJsonSchema)
  if (!node || typeof node !== 'object') return node
  const clean = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema' || key === 'propertyNames') continue
    if (key === 'additionalProperties' && value === false) continue
    clean[key] = sanitizeJsonSchema(value)
  }
  return clean
}

/**
 * Converts the shared Zod schemas into OpenAI/OpenRouter tool definitions.
 */
export const WORKSHOP_CHAT_TOOLS = WORKSHOP_TOOLS.map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.schema
      ? sanitizeJsonSchema(z.toJSONSchema(z.object(tool.schema)))
      : { type: 'object', properties: {} }
  }
}))
