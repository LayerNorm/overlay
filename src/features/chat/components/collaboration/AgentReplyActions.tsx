'use client'

import { ExchangeActions, type MessageMenuActions } from '@overlay/chat-react/transcript'

/**
 * What a person can do with an agent's reply. Cloud threads (`useAgentThreadTurnActions`) and threads on this computer
 * (`usePrivateTurnActions`) both fill this in and show it with `AgentReplyActions`, so an action added here has to be
 * answered for both. A missing one isn't offered, as in the read-only part of a thread that moved.
 */
export type RoomChatActions = {
  onRegenerate?: () => void
  retryDisabled: boolean
  /** True while the reply's own turn is still running, so it cannot be deleted. */
  actionsLocked: boolean
  onDeleteTurn?: () => void
  /** Replies to the message, or to the words selected in it. */
  onReply?: (words?: string) => void
  onBranch?: () => void
}

/** The right-click menu of an agent's reply: the same actions as the buttons under it. */
export function agentReplyMenu(text: string, actions: RoomChatActions): MessageMenuActions {
  return {
    text,
    onReply: actions.onReply,
    onRetry: actions.retryDisabled ? undefined : actions.onRegenerate,
    onBranch: actions.onBranch,
    onDelete: actions.onDeleteTurn,
    deleteLabel: DELETE_TURN_LABEL,
    locked: actions.actionsLocked,
  }
}

export const DELETE_TURN_LABEL = 'Delete message and reply'

export function AgentReplyActions({ messageId, text, actions }: { messageId: string; text: string; actions: RoomChatActions }) {
  return (
    <ExchangeActions
      copyPlainText={text}
      isExiting={false}
      onRetry={actions.onRegenerate}
      retryDisabled={actions.retryDisabled}
      onDeleteTurn={actions.onDeleteTurn}
      onReply={actions.onReply}
      onBranch={actions.onBranch}
      turnIdForActions={messageId}
      actionsLocked={actions.actionsLocked}
      sources={[]}
      userMsgId={messageId}
      isSourcesOpenForThis={false}
      modelLabel=""
      showModelLabel={false}
      actionVisibility="hover"
    />
  )
}
