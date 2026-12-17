import 'server-only'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod/v3'
import { lazyConvex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { ComposioEvents } from '@/server/integrations/composio-events'

type Context = {
  conversationId: string
  actorUserId: string
  workspaceId: string
  grant: { agentId: string }
  directRequestAt?: number
  paid: boolean
  computerApprovalContext?: string
}

export function eventTools(args: Context, provider = new ComposioEvents()): ToolSet {
  if (!args.paid || args.computerApprovalContext !== 'work') return {}
  const ownerId = args.actorUserId
  const scope = () => ({ ownerId, agentId: args.grant.agentId, workspaceId: args.workspaceId, serverSecret: getInternalApiSecret() })
  return {
    discover_triggers: tool({
      description: 'Discover current Composio events by app slug. For gmail also list connected accounts, draft rules and recent outcomes. Only Gmail inbox reply drafts can be enabled. If configured is false explain that the webhook is unavailable. Never claim activation without an active rule. Never substitute a timer for an event.',
      inputSchema: z.object({ toolkit: z.string().regex(/^[a-z0-9_-]{1,80}$/i), cursor: z.string().max(2048).optional() }),
      execute: async ({ toolkit, cursor }) => {
        if (!args.directRequestAt) return { error: 'A direct request is required.' }
        const catalog = await provider.discover(toolkit.toLowerCase(), cursor)
        if (toolkit.toLowerCase() !== 'gmail') return catalog
        const status = await lazyConvex.query<{ configured: boolean; rules: unknown[] }>('automations/events:list', scope())
        if (!status) return { ...catalog, configured: false }
        const ids = await provider.gmailAccounts(ownerId)
        const accounts = await Promise.all(ids.map(async connectionId => ({
          connectionId, email: await provider.address(connectionId).catch((_error) => null),
        })))
        return { ...catalog, ...status, accounts }
      },
    }),
    gmail_draft_automation: tool({
      description: 'After discover_triggers for gmail, enable, replace or pause automatic unsent reply drafts on new inbox mail. Use the exact discovered email and connectionId. Ask which if ambiguous. Instructions describe writing style only. The user approves here once. Every result and draft is posted in the original private agent thread. Never send.',
      needsApproval: true,
      inputSchema: z.object({
        operation: z.enum(['enable', 'pause']), connectionId: z.string().min(1).max(256),
        email: z.string().email(), instructions: z.string().trim().min(1).max(4000).optional(),
      }),
      execute: async ({ operation, connectionId, email, instructions }, options) => {
        if (!args.directRequestAt || !('harnessApproved' in options && options.harnessApproved === true))
          return { error: 'Direct approval required.' }
        const configure = async (input: Record<string, unknown>) => {
          const result = await lazyConvex.mutation<{ revision: number; triggerId?: string }>(
            'automations/events:configure', { ...scope(), connectionId, email: email.toLowerCase(), ...input }, { throwOnError: true })
          if (!result) throw new Error('Rule unavailable')
          return result
        }
        let pending: number | undefined
        try {
          if (operation === 'pause') {
            const rule = await configure({ operation: 'pause' })
            const cleanupPending = rule.triggerId
              ? await provider.disable(rule.triggerId).then(() => false, () => true) : false
            return { state: 'paused', connectionId, cleanupPending }
          }
          if (!(await provider.gmailAccounts(ownerId)).includes(connectionId)
            || (await provider.address(connectionId)).toLowerCase() !== email.toLowerCase())
            return { error: 'Check the selected Gmail connection.' }
          const { revision } = await configure({ operation: 'begin', conversationId: args.conversationId, instructions: instructions ?? 'Write a concise professional reply.' })
          pending = revision
          const result = await provider.activate(ownerId, connectionId)
          const delivery = result.polling_interval ? 'Polling interval in seconds ' + result.polling_interval : result.type
          await configure({ operation: 'activate', revision, delivery, triggerId: result.trigger_id })
          return { state: 'active', email, delivery, draftsOnly: true }
        } catch (_error) {
          if (pending !== undefined) await configure({ operation: 'pause', revision: pending }).catch((_failure) => null)
          return { error: 'Could not confirm the change. Check discover_triggers for rule status, Gmail access and webhook setup.' }
        }
      },
    }),
  }
}
