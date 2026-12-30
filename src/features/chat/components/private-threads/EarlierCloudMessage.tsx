'use client'

import { useRouter } from 'next/navigation'
import { RoomMessageItem } from '../collaboration/RoomMessageItem'
import { toRoomMessageView, type RoomMessageRecord } from '../collaboration/room-message-view'
import { useAgentThreadTurnActions } from '../collaboration/useAgentThreadTurnActions'
import { useThreadPartActions } from '../thread-work/ThreadPartActions'
import type { ReplyAgent } from './PrivateThreadRows'

export type EarlierCloudRow = {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: number
  /** Missing from a server older than this page. */
  message?: RoomMessageRecord
}

const NOOP = () => {}
const NOT_SENT = async () => ({ accepted: false })
/** Everyone's messages in this thread sit on the right, as the person wrote them. */
const AUTHOR = 'author'

/**
 * One message of the cloud part of a thread that moved to a computer, drawn by the cloud thread's own row, so nothing
 * the person already read changes: tool rows, plan, images, times and actions. It can be quoted and branched from. It
 * can't be retried or deleted, because the agent here was given these words when the thread moved.
 */
export function EarlierCloudMessage({ workspaceId, conversationId, row, agent }: {
  workspaceId: string
  conversationId: string
  row: EarlierCloudRow
  agent: ReplyAgent & { id?: string }
}) {
  const router = useRouter()
  const { onQuote, onOpenAttachmentPreview = NOOP } = useThreadPartActions()
  const turns = useAgentThreadTurnActions({
    workspaceId, agentId: agent.id, conversationId, mainMessages: [], sendMessage: NOT_SENT, router,
  })
  const isReply = row.role === 'assistant'
  const saved: RoomMessageRecord = row.message ?? {
    id: row.id, turnId: row.id, authorKind: isReply ? 'agent' : 'human', content: row.text, createdAt: row.createdAt,
  }
  const message: RoomMessageRecord = {
    ...saved, authorKind: isReply ? 'agent' : 'human', authorPrincipalId: isReply ? undefined : AUTHOR,
    // Nothing runs here any more, even if the reply was cut off by the move.
    status: saved.status === 'generating' ? 'completed' : saved.status,
  }
  const view = toRoomMessageView({
    message, currentPrincipalId: AUTHOR, authorName: isReply ? agent.name : 'You',
    authorColor: agent.avatarColor, authorShape: agent.avatarShape, authorIsDefault: agent.isDefault,
  })
  const onBranch = turns?.actionsFor(message, NOOP).onBranch
  return (
    <RoomMessageItem
      readOnly personalChatStyle message={view} reactions={[]} replyCount={0} pinned={false} saved={false} editing={false} editingContent=""
      onEditingContentChange={NOOP} onSaveEdit={NOOP} onCancelEdit={NOOP} onStartEdit={NOOP} onDelete={NOOP} onReport={NOOP}
      onToggleReaction={NOOP} onTogglePinned={NOOP} onToggleSaved={NOOP} onOpenThread={NOOP} onQuoteReply={NOOP} onRetrySend={NOOP}
      onCopyPermalink={NOOP} onOpenAttachmentPreview={onOpenAttachmentPreview}
      chatActions={{
        retryDisabled: true, actionsLocked: false,
        ...(onQuote ? { onReply: (words?: string) => onQuote(words ?? view.text) } : {}),
        ...(onBranch ? { onBranch } : {}),
      }}
    />
  )
}
