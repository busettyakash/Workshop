import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Duplex } from 'node:stream'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

process.env.NODE_ENV = 'test'
process.env.MCP_API_KEY = 'test-mcp-secret-key'
process.env.MCP_WORKSPACE_USER_ID = 'ws-test-123'
process.env.MCP_USER_EMAIL = 'test@workshop.local'

const [{ createWorkshopMcpServer }, { default: mcpRouter }] = await Promise.all([
  import('../src/mcp/server.js'),
  import('../src/routes/mcp.js')
])

function invokeRouter(router, { method = 'POST', url = '/', headers = {}, body = undefined }) {
  return new Promise((resolve, reject) => {
    const socket = new Duplex({
      read() { },
      write(_chunk, _enc, cb) { cb() }
    })
    socket.remoteAddress = '127.0.0.1'

    const req = new http.IncomingMessage(socket)
    req.method = method
    req.url = url
    req.originalUrl = url
    req.headers = { host: 'localhost', ...headers }
    req.rawHeaders = Object.entries(req.headers).flatMap(([k, v]) => [k, String(v)])
    req.body = body
    req.ip = '127.0.0.1'
    req.app = { get: () => false }
    req.push(body ? JSON.stringify(body) : null)
    req.push(null)

    const res = new http.ServerResponse(req)
    const chunks = []
    res.assignSocket(socket)

    const origWrite = res.write.bind(res)
    const origEnd = res.end.bind(res)
    res.write = (chunk, encoding, cb) => {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      return origWrite(chunk, encoding, cb)
    }
    res.end = (chunk, encoding, cb) => {
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      return origEnd(chunk, encoding, cb)
    }

    res.on('finish', () => {
      res.emit('close')
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString('utf8')
      })
    })

    // Add minimal Express response helpers used by auth/rateLimit/mcp router
    res.status = (code) => {
      res.statusCode = code
      return res
    }
    res.set = (k, v) => {
      res.setHeader(k, v)
      return res
    }
    res.json = (payload) => {
      if (!res.hasHeader('content-type')) {
        res.setHeader('content-type', 'application/json')
      }
      return res.end(JSON.stringify(payload))
    }

    router.handle(req, res, (err) => {
      if (err) reject(err)
      else reject(new Error('Router fell through unexpectedly'))
    })
  })
}

test('MCP router rejects unauthenticated requests and 405s GET in stateless mode', async () => {
  const unauthRes = await invokeRouter(mcpRouter, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method: 'initialize' }
  })
  assert.equal(unauthRes.status, 401)

  const wrongKeyRes = await invokeRouter(mcpRouter, {
    method: 'POST',
    headers: {
      authorization: 'Bearer wk_mcp_wrong_key',
      'content-type': 'application/json'
    },
    body: { jsonrpc: '2.0', id: 1, method: 'initialize' }
  })
  assert.equal(wrongKeyRes.status, 401)

  const getRes = await invokeRouter(mcpRouter, {
    method: 'GET',
    headers: { authorization: 'Bearer test-mcp-secret-key' }
  })
  assert.equal(getRes.status, 405)
})

test('MCP HTTP router handles Streamable HTTP JSON-RPC initialize over Express', async () => {
  const initRes = await invokeRouter(mcpRouter, {
    method: 'POST',
    headers: {
      'x-api-key': 'test-mcp-secret-key',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'http-test-client', version: '1.0.0' }
      }
    }
  })

  assert.equal(initRes.status, 200, initRes.body)
  assert.match(initRes.body, /workshop-mcp/)
})

test('Workshop MCP server lists all 11 tools, resources, and invokes get_workspace_info', async () => {
  const server = createWorkshopMcpServer({
    userId: 'ws-test-123',
    user: { id: 'ws-test-123', email: 'test@workshop.local' }
  })
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport)
  ])

  try {
    const toolsRes = await client.listTools()
    const toolNames = toolsRes.tools.map((t) => t.name).sort((a, b) => a.localeCompare(b))
    assert.deepEqual(toolNames, [
      'add_note',
      'add_to_import_stock',
      'create_person',
      'create_quote',
      'delete_import_stock',
      'get_workspace_info',
      'query_business_data',
      'read_emails',
      'send_email',
      'send_quote_email',
      'update_import_stock'
    ])

    const resourcesRes = await client.listResources()
    assert.ok(resourcesRes.resources.some((r) => r.uri === 'workshop://workspace/summary'))

    const infoCall = await client.callTool({ name: 'get_workspace_info', arguments: {} })
    assert.equal(infoCall.isError, undefined)
    const parsed = JSON.parse(infoCall.content[0].text)
    assert.equal(parsed.status, 'ok')
    assert.equal(parsed.server, 'workshop-mcp')
    assert.equal(parsed.workspaceId, 'ws-test-123')
    assert.equal(parsed.userEmail, 'test@workshop.local')
  } finally {
    await clientTransport.close()
    await serverTransport.close()
  }
})
