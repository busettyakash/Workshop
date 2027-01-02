# Workshop API Documentation

This document describes the HTTP API exposed by the Workshop backend.

## Base URL and authentication

In development, the frontend normally calls `/api`. In production, use the deployed backend URL followed by `/api`.

Protected endpoints require:

```http
Authorization: Bearer <token>
```

When accessing a workspace different from the signed-in user's own workspace, also send:

```http
x-workspace-id: <workspace-owner-user-id>
```

The backend scopes database queries to the active workspace. Admin/owner-only and permission-controlled endpoints are marked below.

Unless noted otherwise, JSON request and response bodies are used. List endpoints may support pagination, filtering, sorting, and search parameters specific to the module.

## Endpoint summary

### Authentication and workspace management

Prefix: `/api/auth`

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/check-email` | Public | Check whether an email has an account or pending membership. |
| POST | `/send-otp` | Public | Send a registration email verification code. |
| POST | `/verify-otp` | Public | Verify a registration code. |
| POST | `/register` | Public | Create an owner account or complete an invited member registration. |
| POST | `/login` | Public | Authenticate and return a local session token. |
| POST | `/send-reset-otp` | Public | Send a password-reset verification code. |
| POST | `/reset-password` | Public | Set a new password after verification. |
| POST | `/logout` | Public/token-aware | End the current authentication session. |
| GET | `/me` | Token required | Return the current user profile. |
| GET | `/diagnostic` | Authenticated | Return authentication/workspace diagnostic information. |
| GET | `/profile` | Authenticated | Read the current profile. |
| PUT | `/profile` | Authenticated | Update the current profile. |
| PUT | `/workspace` | Owner/admin | Update workspace settings. |
| DELETE | `/workspace` | Owner/admin | Delete the current workspace. |
| POST | `/invite` | Owner/admin | Invite or re-invite a member. |
| GET | `/workspaces` | Authenticated | List workspaces available to the signed-in user. |
| GET | `/members` | Authenticated | List members of the active workspace. |
| PUT | `/members/:id/permissions` | Owner/admin | Change a member's role and permissions. |
| DELETE | `/members/:id` | Owner/admin | Remove a member from the active workspace. |
| POST | `/update-password` | Authenticated | Change the current user's password. |

### Products and inventory

Prefix: `/api/products`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List products. |
| POST | `/` | Create a product. |
| GET | `/:id` | Get one product. |
| PUT | `/:id` | Update a product. |
| DELETE | `/:id` | Delete a product. |
| PATCH | `/:id/stock` | Adjust product stock. Requires `products.edit`. |
| GET | `/:id/price-history` | List price history for a product. |
| POST | `/:id/price-history` | Add a price-history entry. |
| DELETE | `/:id/price-history/:logId` | Delete a price-history entry. |
| GET | `/:id/stock-history` | List stock history for a product. |

### Import stock

Prefix: `/api/import-stock`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List imported stock records. |
| POST | `/` | Create an imported-stock record. |
| GET | `/:id` | Get one imported-stock record. |
| PUT | `/:id` | Update an imported-stock record. |
| DELETE | `/:id` | Delete an imported-stock record. |
| PATCH | `/:id/payment` | Update payment information. Requires `import_stock.edit`. |
| POST | `/:id/payments` | Add a payment. Requires `import_stock.edit`. |
| DELETE | `/:id/payments/:paymentId` | Delete a payment. Requires `import_stock.delete`. |
| POST | `/bulk-add-to-products` | Add multiple imported-stock records to products. |
| POST | `/:id/add-to-products` | Add one imported-stock record to products. |

### People and customers

Prefix: `/api/people`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List people/customers. |
| POST | `/` | Create a person/customer. |
| GET | `/:id` | Get one person/customer. |
| PUT | `/:id` | Update a person/customer. |
| DELETE | `/:id` | Delete a person/customer. |

### Billing and invoices

Prefix: `/api/billing`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List bills/invoices. |
| POST | `/` | Create a bill/invoice. |
| GET | `/summary` | Get billing summary totals. |
| GET | `/daily-stats` | Get daily billing statistics. |
| GET | `/:id` | Get one bill/invoice. |
| PATCH | `/:id/pay` | Mark a bill as paid. |
| DELETE | `/:id` | Delete a bill/invoice. |

### Quotes

Prefix: `/api/quotes`

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/` | Authenticated | List quotes. |
| POST | `/` | Authenticated | Create a quote. |
| GET | `/:id` | Authenticated | Get one quote. |
| PUT | `/:id` | `quotes.edit` | Update a quote. |
| PATCH | `/:id/status` | `quotes.edit` | Change quote status. |
| DELETE | `/:id` | Authenticated | Delete a quote. |
| POST | `/:id/convert-to-bill` | `quotes.edit` | Convert a quote to a bill. |
| POST | `/:id/send-email` | Authenticated | Email a quote. |
| GET | `/respond` | Public/email link | Handle a quote response link. |

### Orders

Prefix: `/api/orders`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List orders. |
| GET | `/summary` | Get order summary. |
| GET | `/:id` | Get one order. |

### Reports and analytics

Prefix: `/api/reports`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/sales` | Sales report. |
| GET | `/dashboard` | Dashboard metrics. |
| GET | `/top-products` | Top products report. |
| GET | `/top-customers` | Top customers report. |
| GET | `/business-metrics` | Business metrics. |
| GET | `/category-breakdown` | Category breakdown. |
| GET | `/overview` | Permission-controlled reports overview. Requires `reports.read`. |

Profit-margin reports are exposed through both `/api/profit-margin/` and `/api/reports/profit-margins/`.

### Profit margin

Prefix: `/api/profit-margin`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Get profit-margin data. |
| GET | `/profit-margins` | Alias for the profit-margin report. |

### Workflows and automation

Prefix: `/api/workflows`

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/` | Authenticated | List workflows. |
| POST | `/` | Authenticated | Create a workflow. |
| PUT | `/:id` | Authenticated | Update a workflow. |
| DELETE | `/:id` | Authenticated | Delete a workflow. |
| PATCH | `/:id/toggle-star` | Authenticated | Star/unstar a workflow. |
| PATCH | `/:id/toggle-live` | Authenticated | Enable/disable a workflow. |
| GET | `/all-runs` | Authenticated | List workflow runs. |
| GET | `/:id/runs` | Authenticated | List runs for a workflow. |
| POST | `/:id/runs` | Authenticated | Start a workflow run. |
| PUT | `/:id/runs/:runId` | Authenticated | Update a workflow run. |
| POST | `/:id/runs/:runId/cancel` | Authenticated | Cancel a workflow run. |
| GET | `/:id/runs/:runId/logs` | Authenticated | Get run logs. |
| POST | `/qstash-callback` | QStash signature | Receive an asynchronous workflow callback. |

### Notes

Prefix: `/api/notes`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List notes. |
| POST | `/` | Create a note. |
| GET | `/:id` | Get one note. |
| PUT | `/:id` | Update a note. |
| DELETE | `/:id` | Delete a note. |

### Emails

Prefix: `/api/emails`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List inbox/sent emails. |
| POST | `/` | Create/send an email record. |
| GET | `/:id` | Get one email. |
| POST | `/sync` | Synchronize email messages. |
| POST | `/cleanup` | Clean up email data. |
| PATCH | `/:id/read` | Mark an email read/unread. |
| PATCH | `/:id/star` | Star/unstar an email. |
| DELETE | `/:id` | Delete an email. |

### Bill templates

Prefix: `/api/bill-templates`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List bill templates. |
| POST | `/` | Create a bill template. |
| GET | `/default/active` | Get the active default template. |
| GET | `/:id` | Get one template. |
| PATCH | `/:id/set-default` | Set a template as default. |
| DELETE | `/:id` | Delete a template. |

### Units of measure

Prefix: `/api/uoms`

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/` | Authenticated | List units of measure. |
| POST | `/` | Owner/admin | Create a unit. |
| PUT | `/:id` | Owner/admin | Update a unit. |
| DELETE | `/:id` | Owner/admin | Delete a unit. |
| DELETE | `/all` | Owner/admin | Delete all units for the workspace. |

### Chat

Prefix: `/api/chat`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/` | Send a chat message or start a conversation. |
| GET | `/sessions` | List chat sessions. |
| GET | `/sessions/:id` | Get one chat session. |
| DELETE | `/sessions/:id` | Delete a chat session. |

### MCP

The MCP transport is available at `/api/mcp` and `/mcp`.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/mcp` | Handle MCP JSON-RPC requests. |
| POST | `/mcp` | Handle MCP JSON-RPC requests. |

GET and DELETE requests to these MCP endpoints return method-not-allowed responses.

## Common status codes

| Status | Meaning |
|---|---|
| 200 | Request succeeded. |
| 201 | Resource created. |
| 400 | Invalid request or missing fields. |
| 401 | Missing, expired, or invalid authentication. |
| 403 | Authenticated but not allowed for the workspace/permission. |
| 404 | Resource or route not found. |
| 409 | Conflict, such as duplicate account or record. |
| 429 | Rate limit exceeded. |
| 500 | Unexpected server error. |

## Example request

```bash
curl -X GET "https://your-backend.example.com/api/products" \
  -H "Authorization: Bearer <token>" \
  -H "x-workspace-id: <workspace-owner-user-id>"
```

## Source of truth

The route implementations are in `backend/src/routes/`, and their mount prefixes are defined in `backend/src/index.js`. Keep this document synchronized whenever a route is added, removed, or renamed.
