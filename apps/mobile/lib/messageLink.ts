import { buildWorkspaceHref } from '../../../src/shared/workspaces/routing'

/** The web address of one message. Overlay opens it at that message, here and on the web. */
export function messageLink(base: string, { workspaceId, conversationId, messageId, agentId, channel = false }: {
  workspaceId: string
  conversationId: string
  messageId: string
  /** Set for a message in an agent's thread. */
  agentId?: string
  channel?: boolean
}): string {
  const place = agentId ? `/app/agents?agent=${agentId}&` : `/app/chat?view=${channel ? 'channels' : 'dms'}&`
  return `${base}${buildWorkspaceHref(workspaceId, `${place}id=${conversationId}&message=${messageId}`)}`
}
