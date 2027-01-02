import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { Router } from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { requireAuth } from '../middleware/auth.js'
import { apiLimiter } from '../middleware/rateLimit.js'
import { query, dbLocalStorage } from '../lib/db.js'
import { createWorkshopMcpServer } from '../mcp/server.js'

const router = Router()

let cachedApiKeyWorkspace = null

const pbkdf2Async = promisify(crypto.pbkdf2)
const TOKEN_COMPARE_SALT = crypto.randomBytes(16)
const TOKEN_HASH_ITERATIONS = 310000

async function safeCompareTokens(provided, expected) {
  if (!provided || !expected) return false
  const [digestA, digestB] = await Promise.all([
    pbkdf2Async(String(provided), TOKEN_COMPARE_SALT, TOKEN_HASH_ITERATIONS, 32, 'sha256'),
    pbkdf2Async(String(expected), TOKEN_COMPARE_SALT, TOKEN_HASH_ITERATIONS, 32, 'sha256')
  ])
  return crypto.timingSafeEqual(digestA, digestB)
}

async function resolveApiKeyWorkspace() {
  if (process.env.MCP_WORKSPACE_USER_ID) {
    return {
      userId: process.env.MCP_WORKSPACE_USER_ID.trim(),
      email: process.env.MCP_USER_EMAIL || process.env.SMTP_USER || 'mcp@workshop.local'
    }
  }
  if (cachedApiKeyWorkspace) return cachedApiKeyWorkspace

  const lookupEmail = (process.env.MCP_USER_EMAIL || process.env.SMTP_USER || '').trim().toLowerCase()
  if (lookupEmail) {
    const res = await query(
      'SELECT user_id, email FROM shop_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [lookupEmail]
    ).catch(() => ({ rows: [] }))
    if (res.rows[0]?.user_id) {
      cachedApiKeyWorkspace = {
        userId: String(res.rows[0].user_id),
        email: res.rows[0].email || lookupEmail
      }
      return cachedApiKeyWorkspace
    }
  }

  return null
}

function resolveMcpPermissions() {
  try {
    const parsed = JSON.parse(process.env.MCP_PERMISSIONS || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function authenticate(req, res, next) {
  const configuredKey = String(process.env.MCP_API_KEY || '').trim()
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : ''
  const xApiKey = String(req.headers['x-api-key'] || '').trim()
  const rawApiKey = xApiKey || bearerToken

  if (configuredKey && rawApiKey && await safeCompareTokens(rawApiKey, configuredKey)) {
    const workspace = await resolveApiKeyWorkspace()
    if (!workspace?.userId) {
      return res.status(503).json({ error: 'MCP workspace binding is not configured' })
    }
    req.user = {
      id: workspace.userId,
      email: workspace.email,
      shopName: 'Workshop MCP'
    }
    req.workspaceId = workspace.userId
    req.isMcpApiKey = true
    req.memberRole = 'Member'
    req.memberPermissions = resolveMcpPermissions()
    return dbLocalStorage.run(workspace.userId, () => next())
  }

  if (xApiKey || bearerToken.startsWith('wk_mcp_')) {
    const message = configuredKey ? 'Invalid MCP API key' : 'MCP_API_KEY is not configured on the server'
    return res.status(401).json({ error: message })
  }

  if (process.env.NODE_ENV === 'production' && bearerToken === 'mock-dev-token') {
    return res.status(401).json({ error: 'Development identity is not valid in production' })
  }
  return requireAuth(req, res, next)
}

router.use(apiLimiter)
router.use(authenticate)

router.post('/', async (req, res) => {
  const server = createWorkshopMcpServer({
    userId: req.workspaceId,
    req,
    user: req.user
  })

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  })

  res.on('close', () => {
    transport.close().catch(() => { })
    server.close().catch(() => { })
  })

  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (err) {
    console.error('[Workshop MCP HTTP Error]', err)
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal server error'
        },
        id: null
      })
    }
  }
})

function methodNotAllowed(_req, res) {
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed in stateless Streamable HTTP MCP mode.'
    },
    id: null
  })
}

router.get('/', methodNotAllowed)
router.delete('/', methodNotAllowed)

export default router
