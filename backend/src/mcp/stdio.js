#!/usr/bin/env node
/**
 * Workshop MCP Stdio Server Entrypoint
 *
 * Redirects stdout logging to stderr BEFORE loading application modules so JSON-RPC
 * messages over stdout remain strictly valid MCP frames.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

console.log = (...args) => console.error(...args)
console.info = (...args) => console.error(...args)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '../..')

const dotenv = await import('dotenv')
for (const envPath of [
  path.join(backendRoot, '.env'),
  path.join(backendRoot, '.env.local')
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: envPath.endsWith('.env.local') })
  }
}

const [{ StdioServerTransport }, { createWorkshopMcpServer }, { query, dbLocalStorage }] = await Promise.all([
  import('@modelcontextprotocol/sdk/server/stdio.js'),
  import('./server.js'),
  import('../lib/db.js')
])

async function resolveStdioWorkspace() {
  if (process.env.MCP_WORKSPACE_USER_ID) {
    return {
      userId: process.env.MCP_WORKSPACE_USER_ID.trim(),
      email: process.env.MCP_USER_EMAIL || process.env.SMTP_USER || ''
    }
  }

  const lookupEmail = (process.env.MCP_USER_EMAIL || process.env.SMTP_USER || '').trim().toLowerCase()
  if (lookupEmail) {
    const res = await query(
      'SELECT user_id, email, shop_name FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [lookupEmail]
    ).catch(() => ({ rows: [] }))
    if (res.rows[0]?.user_id) {
      return {
        userId: String(res.rows[0].user_id),
        email: res.rows[0].email || lookupEmail,
        shopName: res.rows[0].shop_name || 'Workshop'
      }
    }
  }

  return {
    userId: 'default-user',
    email: lookupEmail || 'mcp@workshop.local',
    shopName: 'Workshop'
  }
}

const workspace = await resolveStdioWorkspace()
const server = createWorkshopMcpServer({
  userId: workspace.userId,
  user: {
    id: workspace.userId,
    email: workspace.email,
    shopName: workspace.shopName
  }
})

const transport = new StdioServerTransport()
await dbLocalStorage.run(workspace.userId, async () => {
  await server.connect(transport)
  console.error(`[Workshop MCP] Stdio server listening (workspace=${workspace.userId})`)
})
