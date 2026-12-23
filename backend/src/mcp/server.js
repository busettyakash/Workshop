import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { executeWorkshopTool, queryBusinessData } from '../services/workshopTools.js'
import { WORKSHOP_TOOLS } from '../lib/workshopToolCatalog.js'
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
      return formatToolResponse(toolName, result, args)
    } catch (err) {
      return formatToolResponse(toolName, { error: err?.message || `Failed to execute ${toolName}` }, args)
    }
  }

  for (const tool of WORKSHOP_TOOLS) {
    const config = {
      title: tool.title,
      description: tool.description,
      ...(tool.schema ? { inputSchema: tool.schema } : {}),
      ...(tool.annotations ? { annotations: tool.annotations } : {})
    }
    server.registerTool(tool.name, config, (args = {}) => invokeTool(tool.name, args))
  }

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
      workspaceId: effectiveUserId,
      userEmail: effectiveReq.user?.email || null
    })
  )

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
