'use client'

import { useCallback } from 'react'
import { useMutation } from 'convex/react'
import { toast, type MenuGroups } from '@overlay/ui/primitives'
import { confirmAction } from '@/components/dialogs/confirm-action'
import { shareItem } from '@/components/dialogs/item-dialogs'
import { conversationMenu } from '@/components/menus/conversation-menu'
import { useCollaborationRealtime } from './collaboration/CollaborationRealtimeProvider'
import { usePersonalChatDirectory, type PersonalChatSummary } from '@/components/providers/PersonalChatProvider'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { copyLink } from '@/shared/app/copy-link'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import type { Conversation } from './ChatInlinePanel'

const failed = () => { toast.error('Could not update this conversation.') }

/** What right-clicking a chat, direct message or channel in the sidebar offers. */
export function useChatMenu({ workspaceId, hrefFor, getNativeSummary, activeId, beginRename, requestArchive, navigateAway }: {
  workspaceId?: string | null
  hrefFor(chat: Conversation): string
  /** The person's own AI chat, or undefined for a room. */
  getNativeSummary(chatId: string): PersonalChatSummary | undefined
  activeId: string | null
  beginRename(chat: Conversation): void
  requestArchive(chat: Conversation): void
  navigateAway(chatId: string): void
}) {
  const { setPinned, setRead } = usePersonalChatDirectory()
  const { markConversationRead } = useCollaborationRealtime()
  const { viewerPrincipalId } = useAgentDirectory()
  const updateRoom = useMutation(api.collaboration.rooms.updateMyState)
  const removeParticipant = useMutation(api.collaboration.rooms.removeParticipant)

  return useCallback((chat: Conversation, unread: boolean): MenuGroups => {
    const summary = getNativeSummary(chat._id)
    const shared = {
      pinned: Boolean(chat.pinnedAt),
      unread,
      onCopyLink: () => void copyLink(hrefFor(chat)),
      onArchive: () => requestArchive(chat),
    }
    if (summary) {
      return conversationMenu({
        ...shared,
        onRename: () => beginRename(chat),
        onPin: (pinned) => void setPinned(summary, pinned).catch(failed),
        // Reading needs the message it was read up to, which an empty chat doesn't have.
        onUnread: summary.lastMessageId ? (next) => void setRead(summary, next, next ? undefined : summary.lastMessageId).catch(failed) : undefined,
        onShare: () => shareItem(summary.workspaceId, { id: chat._id, type: 'chat', title: chat.title }),
      })
    }
    if (!workspaceId) return []
    const conversationId = chat._id as Id<'conversations'>
    const update = (state: { pinned?: boolean; markRead?: boolean; markUnread?: boolean; notificationLevel?: 'all' | 'muted' }) => {
      void updateRoom({ workspaceId, conversationId, ...state }).catch(failed)
    }
    const leave = async () => {
      const name = `#${chat.title.replace(/^#/, '')}`
      if (!await confirmAction({
        title: `Leave ${name}?`, description: 'You stop seeing its messages. Someone in it can add you again.', confirmLabel: 'Leave', destructive: true,
      })) return
      try {
        await removeParticipant({ workspaceId, conversationId, principalId: viewerPrincipalId! })
        navigateAway(chat._id)
        toast.success(`You left ${name}`)
      } catch {
        toast.error('Could not leave this channel.')
      }
    }
    return conversationMenu({
      ...shared,
      onPin: (pinned) => update({ pinned }),
      onUnread: (next) => {
        update(next ? { markUnread: true } : { markRead: true })
        if (!next) markConversationRead(chat._id)
      },
      muted: chat.muted,
      onMute: (muted) => update({ notificationLevel: muted ? 'muted' : 'all' }),
      // A personal channel has nobody else in it, so it is archived instead.
      onLeave: chat.conversationType === 'channel' && chat.scope !== 'personal' && viewerPrincipalId ? () => void leave() : undefined,
    })
  }, [beginRename, getNativeSummary, hrefFor, markConversationRead, navigateAway, removeParticipant, requestArchive, setPinned, setRead, updateRoom, viewerPrincipalId, workspaceId])
}
