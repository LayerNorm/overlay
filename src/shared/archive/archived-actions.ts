/** Restores and deletes archived items through the app's API. Shared by the web and the phone. */
import type { OverlayAppClient } from '@overlay/api-client'
import { orderForDelete, type ArchivedItem, type BulkOutcome } from './archived-items'

async function requireOk(response: Response, message: string): Promise<void> {
  if (!response.ok) throw new Error(message)
}

/** Puts one archived item back where it came from. The server decides who may; a refusal throws. */
export async function restoreArchived(client: OverlayAppClient, item: ArchivedItem, workspaceId: string | null): Promise<void> {
  switch (item.kind) {
    case 'chat':
      await client.conversations.updateParticipantState(item.id, { archived: false })
      return
    case 'file':
    case 'folder':
    case 'note':
      await client.scope.restore('files', item.id)
      return
    case 'skill':
      await client.scope.restore('skills', item.id)
      return
    case 'app':
      await client.scope.restore('apps', item.id)
      return
    case 'mcp-server':
      await client.scope.restore('mcp-servers', item.id)
      return
    case 'automation':
      await client.scope.restore('automations', item.id)
      return
    case 'work-item':
      await client.scope.restore('work', item.id)
      return
    case 'agent':
      if (!workspaceId) throw new Error('No workspace')
      await client.agents.restore(workspaceId, item.id)
      return
    case 'agent-thread':
      // Only the thread: the agent's own state is not touched.
      if (!workspaceId || !item.agentId) throw new Error('No workspace')
      await client.agents.setThreadArchived(workspaceId, item.agentId, item.id, false)
      return
  }
}

/** Deletes an app through its live Convex mutation, which checks who may. */
export type RemoveApp = (appId: string) => Promise<unknown>

/**
 * Deletes one archived item for good. Only ever called on rows from the Archived list. Answers with the chats that
 * are gone with it.
 */
export async function deleteArchived(client: OverlayAppClient, item: ArchivedItem, workspaceId: string | null, removeApp?: RemoveApp): Promise<string[]> {
  switch (item.kind) {
    case 'chat':
      await deleteArchivedChat(client, item)
      return [item.id]
    case 'file':
    case 'folder':
      await requireOk(await client.files.deleteResponse({ fileId: item.id }), 'File was not deleted')
      return []
    case 'note':
      await requireOk(await client.notes.deleteResponse({ noteId: item.id }), 'Note was not deleted')
      return []
    case 'skill':
      await requireOk(await client.skills.deleteResponse({ skillId: item.id }), 'Skill was not deleted')
      return []
    case 'app':
      if (!removeApp) throw new Error('Apps are not available')
      await removeApp(item.id)
      return []
    case 'mcp-server':
      await requireOk(await client.mcpServers.deleteResponse({ mcpServerId: item.id }), 'MCP server was not deleted')
      return []
    case 'automation': {
      const response = await client.automations.deleteResponse({ automationId: item.id })
      await requireOk(response, 'Automation was not deleted')
      const payload = await client.automations.parseDeleteResponse(response).catch(() => ({} as { linkedConversationIds?: string[] }))
      return payload.linkedConversationIds ?? []
    }
    case 'work-item':
      // The task and whatever was archived under it. The server refuses a task that is not archived.
      await client.work.remove(item.id)
      return []
    case 'agent':
      // Deletes the archived agent and its threads. A live agent has no row here, and the server refuses it.
      if (!workspaceId) throw new Error('No workspace')
      await client.agents.deleteArchived(workspaceId, item.id)
      return []
    case 'agent-thread':
      // Only this thread. The agent keeps running, and starts a fresh thread the next time it is opened.
      if (!workspaceId || !item.agentId) throw new Error('No workspace')
      await client.agents.deleteThread(workspaceId, item.agentId, item.id)
      return [item.id]
  }
}

/** Channels and direct messages are removed for this person only; other members keep them. */
async function deleteArchivedChat(client: OverlayAppClient, item: ArchivedItem): Promise<void> {
  if (item.conversationType === 'channel' || item.conversationType === 'dm') {
    const { participants, currentPrincipalId } = await client.conversations.participants(item.id)
    // A room must keep one human: when this person is the only one left (a personal channel, an imported Slack room),
    // delete it outright instead of leaving its agents alone in it.
    if (participants.filter((participant) => participant.principalType === 'human').length <= 1) {
      await requireOk(await client.conversations.deleteResponse({ conversationId: item.id, scope: 'self' }), 'Conversation was not deleted')
      return
    }
    const { removed } = await client.conversations.removeParticipant(item.id, currentPrincipalId)
    if (!removed) throw new Error('Conversation was not removed')
    return
  }
  await requireOk(await client.conversations.deleteResponse({ conversationId: item.id, scope: 'self' }), 'Conversation was not deleted')
}

const BULK_CONCURRENCY = 4

/**
 * Runs `act` over every item, a few at a time, and reports each result: one failure (someone else's item, say) never
 * stops the rest. Deletes go threads-first and agents last, so an agent's selected threads are gone before the agent is.
 */
export async function runBulkWith(
  items: readonly ArchivedItem[],
  mode: 'restore' | 'delete',
  act: (item: ArchivedItem) => Promise<void>,
): Promise<BulkOutcome> {
  const ordered = mode === 'delete' ? orderForDelete(items) : [...items]
  const outcome: BulkOutcome = { succeeded: [], failed: [] }
  const lastGroup = mode === 'delete' ? ordered.filter((item) => item.kind === 'agent') : []
  const firstGroup = ordered.filter((item) => !lastGroup.includes(item))
  for (const group of [firstGroup, lastGroup]) {
    let next = 0
    async function worker() {
      while (next < group.length) {
        const item = group[next++]!
        try {
          await act(item)
          outcome.succeeded.push(item.key)
        } catch (error) {
          outcome.failed.push({ key: item.key, message: error instanceof Error ? error.message : 'Failed' })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, group.length) }, worker))
  }
  return outcome
}
