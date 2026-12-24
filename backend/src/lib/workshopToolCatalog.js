import { z } from 'zod'

const templateFieldsSchema = z.record(z.string(), z.union([z.string(), z.number()]))

/**
 * Single source of truth for Workshop AI and MCP tools.
 * MCP registers these Zod schemas directly; the AI chat converts them to JSON Schema.
 */
export const WORKSHOP_TOOLS = [
  {
    name: 'query_business_data',
    title: 'Query Workshop Business Data',
    description: 'Read live Workshop datasets across all modules: products, import_stock, bills, orders, quotes, people, notes, deals, revenue_summary, top_products, and quotes_summary. Use "import_stock" for purchased stock batches, supplier payments, or money owed to suppliers; use "bills" for customer sales invoices. Present all returned details clearly in plain text or a table and include the bottom follow-up message returned by the tool.',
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
        'quotes_summary'
      ]).describe('Dataset to query. Use "import_stock" for purchased stock, supplier payments, or supplier balances. Use "bills" for customer sales invoices.'),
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
      code: z.string().min(1).describe('Short lowercase UOM code, e.g. bag, kg, crate, box, ltr'),
      name: z.string().min(1).describe('Display name, e.g. Bags, Kilograms, Crates'),
      category: z.enum(['Count', 'Weight', 'Volume', 'Length', 'Bulk']).optional().describe('UOM category (default Count)'),
      is_bulk: z.boolean().optional().describe('Set true if each unit holds a bulk weight/pack size (like 25kg/50kg bags)'),
      presets: z.string().optional().describe('Comma-separated default pack sizes/presets, e.g. "1" or "25,50"')
    }
  },
  {
    name: 'add_to_import_stock',
    title: 'Add Import Stock',
    description: 'Add a new product batch in import_stock, or update a matching entry when the same name or SKU already exists. Unless the user already provided all details upfront, guide them step by step matching Workshop UI: Step 1 Supplier Details (buyer_name, buyer_phone, buyer_city, buyer_state) -> Step 2 Product, UOM & Pricing (first call list_uoms and use an active UOM code or name; collect required name & selling_price, buying_price, price_covers, stock, package_quantity, sku, hsn_code, category; package_quantity is required for bulk UOMs and defaults to 1 for direct units or the UOM preset; if a new UOM is needed call create_uom first) -> Step 3 show a Review Summary and save only after user confirms.',
    schema: {
      name: z.string().min(1).describe('Product name (required)'),
      selling_price: z.number().positive().optional().describe('Selling/retail price per pack/unit in INR (required)'),
      price: z.number().positive().optional().describe('Fallback selling price'),
      buying_price: z.number().nonnegative().optional().describe('Buying/supplier cost price in INR'),
      price_covers: z.number().positive().optional().describe('Quantity that the buying/selling price covers (e.g. 1 per unit, or 100 for per-100kg)'),
      updated_price: z.number().nonnegative().optional().describe('Updated market/selling price'),
      stock: z.number().nonnegative().optional().describe('Opening stock quantity'),
      unit: z.string().optional().describe('Active UOM code or name from list_uoms (default pcs). Must exist in workspace UOMs.'),
      package_quantity: z.number().positive().optional().describe('Package quantity per pack/roll/bag/box (e.g. 50 for a 50 mtr pipe roll, 25 for a 25kg bag, 1 for pcs). Required for bulk UOMs when no preset exists; defaults to the UOM preset or 1 for direct units.'),
      bag_weight: z.number().positive().optional().describe('Legacy alias for package_quantity. Ignored when package_quantity is set.'),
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
  {
    name: 'update_import_stock',
    title: 'Update Import Stock',
    description: 'Update an existing import stock product by ID, SKU, or name and sync linked catalog products. Use this whenever the user wants to modify an existing product instead of creating a duplicate.',
    schema: {
      id: z.number().optional().describe('Import stock item ID'),
      name: z.string().optional().describe('Product name to find and update (case-insensitive)'),
      sku: z.string().optional().describe('SKU or barcode'),
      hsn_code: z.string().optional().describe('Updated HSN code'),
      category: z.string().optional().describe('Updated category'),
      buying_price: z.number().optional().describe('Updated supplier/buying price'),
      selling_price: z.number().optional().describe('Updated selling price'),
      price: z.number().optional().describe('Fallback selling price'),
      price_covers: z.number().positive().optional().describe('Updated price coverage quantity'),
      updated_price: z.number().nonnegative().optional().describe('Updated market price'),
      stock: z.number().optional().describe('Updated stock quantity'),
      unit: z.string().optional().describe('Updated active UOM code or name from list_uoms. Must exist in workspace UOMs.'),
      package_quantity: z.number().positive().optional().describe('Updated package quantity. Must be positive; required for bulk UOMs when no preset exists.'),
      bag_weight: z.number().positive().optional().describe('Legacy alias for package_quantity. Ignored when package_quantity is set.'),
      buyer_name: z.string().optional().describe('Updated supplier/buyer name'),
      buyer_phone: z.string().optional().describe('Updated supplier/buyer phone'),
      buyer_city: z.string().optional().describe('Updated supplier city'),
      buyer_state: z.string().optional().describe('Updated supplier state'),
      status: z.enum(['pending', 'active', 'added']).optional().describe('Updated status'),
      description: z.string().optional().describe('Updated description'),
      note: z.string().optional().describe('Updated review note')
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
      customer_email: z.string().optional().describe('Customer email address (optional; looked up from People if omitted)'),
      customer_phone: z.string().optional().describe('Customer phone number (optional; looked up from People if omitted)'),
      customer_company: z.string().optional().describe('Customer company name (optional)'),
      shop_name: z.string().optional().describe('Customer shop or business name (optional)'),
      items: z.array(z.object({
        product_id: z.number().optional().describe('Optional catalog product ID'),
        name: z.string().min(1).describe('Product or service name'),
        quantity: z.number().positive().describe('Quantity requested'),
        unit_price: z.number().nonnegative().optional().describe('Selling price per unit in INR (optional if product exists in catalog)'),
        unit: z.string().optional().describe('Unit label such as Bags, Pieces, Boxes, Kg'),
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
      customer_email: z.string().optional().describe('Customer email (optional)'),
      customer_phone: z.string().optional().describe('Customer phone (optional)'),
      customer_company: z.string().optional().describe('Customer company or shop name (optional)'),
      bill_number: z.string().optional().describe('Optional custom bill number; auto-generated when omitted'),
      items: z.array(z.object({
        product_id: z.number().optional().describe('Optional catalog product ID'),
        name: z.string().min(1).describe('Product or service name'),
        quantity: z.number().positive().describe('Quantity sold'),
        unit_price: z.number().nonnegative().optional().describe('Selling price per unit in INR (optional if product exists in catalog)'),
        unit: z.string().optional().describe('Unit label such as Bags, Pieces, Boxes, Kg'),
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
      template_fields: templateFieldsSchema.optional().describe('Optional custom template field values such as vehicleNumber and bankName')
    }
  },
  {
    name: 'update_bill_template_fields',
    title: 'Update Bill Template Fields',
    description: 'Save custom template field values (for example vehicleNumber, bankName, accountNo, ifscCode, branchName) for one existing bill. Merges with existing fields unless replace is true. Use exact placeholder keys from list_bill_templates or get_bill_template.',
    schema: {
      bill_id: z.number().optional().describe('Numeric bill ID'),
      bill_number: z.string().optional().describe('Bill number like INV-12345'),
      fields: templateFieldsSchema.describe('Template placeholder values to save, e.g. { vehicleNumber: "TN 01 AB 1234", bankName: "HDFC Bank" }'),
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
