import 'server-only'

import { z } from 'zod/v3'
import { tool, type ToolSet } from '@/server/ai/sdk'
import { lazyConvex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import type { McpPrincipal } from './McpAccessService'

const id = z.string().min(1).max(100)
const local = 'Execution is on the selected computer only. Never retry through ask_agent or Cloud.'

/** Separate tool names make an older server reject local requests before it can start a hosted turn. */
export function localAgentTools(principal: McpPrincipal): ToolSet {
  if (principal.agentId || !['full', 'admin'].includes(principal.access)) return {}
  const { userId, workspaceId, grantId } = principal
  async function call(operation: 'list' | 'send' | 'read', input: Record<string, unknown>) {
    const args = { ...input, userId, workspaceId, grantId, serverSecret: getInternalApiSecret() }
    const invoke = operation === 'send' ? lazyConvex.mutation : lazyConvex.query
    try {
      const data = await invoke('mcp/localTurns:' + operation + 'ByServer', args, { throwOnError: true })
      if (data != null) return { success: true, execution: 'local', data }
    } catch (error) {
      const reason = error instanceof Error && error.message.match(/\b(COMPUTER_(?:OFFLINE|OFF|NOT_FOUND|BUSY)|LOCAL_ACCESS_DENIED|STALE_TURN|REQUEST_CONFLICT|INVALID_COMMAND)\b/)
      if (reason) return { success: false, error: reason[1], guidance: local }
    }
    return { success: false, error: 'LOCAL_UNAVAILABLE', guidance: 'Delivery uncertain. Reuse the original requestId. ' + local }
  }
  return {
    list_local_agent_targets: tool({
      description: 'List the computer and agent pairs explicitly enabled for this connection in Overlay Desktop Settings → Computers. ' + local,
      inputSchema: z.object({}).strict(),
      execute: async () => call('list', {}),
    }),
    ask_local_agent: tool({
      description: 'Start a visible desktop thread. For a follow-up pass the last completed turnId as previous. Choose a fresh requestId per message and reuse it for retries within 24 hours. Check read_local_agent_reply for status. ' + local,
      inputSchema: z.object({
        targetId: id.describe('Exact computer and agent pair from list_local_agent_targets.'),
        requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/),
        message: z.string().trim().min(1).max(8000),
        previous: id.optional(),
      }).strict(),
      execute: async ({ targetId, requestId, message, previous }) =>
        call('send', { targetId, requestId, message, ...(previous ? { previous } : {}) }),
    }),
    read_local_agent_reply: tool({
      description: 'Read this connection’s local turn status and final text for 24 hours. For unknown status check Desktop before retrying. Approvals stay in Desktop. ' + local,
      inputSchema: z.object({ turnId: id }).strict(),
      execute: async ({ turnId }) => call('read', { turnId }),
    }),
  }
}
