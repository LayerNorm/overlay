import 'server-only'

import { ConvexHarnessRepository } from '@/server/harness/ConvexHarnessRepository'
import { logger } from '@/server/observability/logger'
import type { ConversationCollaborationRepository } from '@/server/conversations/ConversationCollaborationRepository'
import { isSharedRoom } from '@/shared/agents/room-access'

/**
 * Whether an agent turn in this conversation is in a room others can read (internal/develop/tool-catalog.md, "Rooms others can read"). Decided
 * on the server from the conversation itself, never from anything the model or a connected agent supplies. If the
 * conversation cannot be read the answer is yes: the safe side is to withhold the person's private reach.
 */
export async function resolveSharedRoom(args: {
  actorUserId: string
  conversationId: string
  workspaceId: string
  collaboration?: Pick<ConversationCollaborationRepository, 'getAccessibleConversation' | 'listParticipants'>
  roomRestrictions?: Pick<ConvexHarnessRepository, 'resolveConversationRoomRestrictions'>
}): Promise<boolean> {
  try {
    if (args.collaboration) {
      const lookup = { actorUserId: args.actorUserId, conversationId: args.conversationId, workspaceId: args.workspaceId }
      const [conversation, participants] = await Promise.all([
        args.collaboration.getAccessibleConversation(lookup),
        args.collaboration.listParticipants(lookup),
      ])
      if (!conversation) return true
      // An agent thread can be shared with the whole workspace with one person in it; Convex decides that below.
      if (!(conversation.conversationType === 'dm' && conversation.agentId)) return isSharedRoom({
        conversationType: conversation.conversationType ?? 'personal',
        channelVisibility: conversation.channelVisibility,
        humanParticipants: participants.filter((participant) => participant.principalType === 'human').length,
      })
    }
    const restrictions = await (args.roomRestrictions ?? new ConvexHarnessRepository()).resolveConversationRoomRestrictions({
        actorUserId: args.actorUserId,
        conversationId: args.conversationId,
        workspaceId: args.workspaceId,
      })
    return restrictions.inheritedSharedRoom
  } catch (error) {
    logger.warn('[workspace-agent] could not tell whether the room is shared; treating it as shared', { error })
    return true
  }
}

