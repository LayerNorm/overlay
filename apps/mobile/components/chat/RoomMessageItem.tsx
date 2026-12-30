import React from 'react'
import { View } from 'react-native'
import type { Theme } from '../../constants/theme'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { AgentReply, type AgentActions, type AgentIdentity } from '../agents/AgentThreadViews'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { AuthorName, Delivery, ReactionRow, ReplyCount, ReplyQuote, SystemLine, type Hold, type ReactionChip } from './bubbles'
import { MessageRow } from './MessageRow'
import { UserMessageBody } from './UserMessageBody'

export type RoomAuthor = { name: string; photoUrl?: string; agent?: AgentIdentity }

/** The room beside the bubbles for the face of whoever is talking, in conversations with more than two. */
const FACE = 26
const GUTTER = 38

/**
 * One message in a direct message, channel or reply thread, drawn with the same bubbles as an agent's thread. With more
 * than two people, a run of messages from one person has their name above it and their face at its end.
 */
export const RoomMessageItem = React.memo(function RoomMessageItem({
  message, mine, author, group = false, first = true, last = true, reactions = [], replyCount = 0, pinned = false,
  userId, workspaceId, actions, foldWork, reducedMotion, holdFor, onReply, onToggleReaction, onOpenThread, onRetry, onShowTurn, theme, dark,
}: {
  message: RoomMessageRecord
  mine: boolean
  author: RoomAuthor
  group?: boolean
  /** Starts, and ends, a run of messages from the same person. */
  first?: boolean
  last?: boolean
  reactions?: readonly ReactionChip[]
  replyCount?: number
  pinned?: boolean
  userId: string
  workspaceId: string | null
  actions: AgentActions
  foldWork?: boolean
  reducedMotion?: boolean
  /** What holding a message offers. */
  holdFor?: (message: RoomMessageRecord) => Hold
  onReply?: (message: RoomMessageRecord) => void
  onToggleReaction?: (messageId: string, emoji: string) => void
  onOpenThread?: (messageId: string) => void
  onRetry?: (message: RoomMessageRecord) => void
  onShowTurn?: (turnId: string) => void
  theme: Theme
  dark: boolean
}) {
  if (message.deletedAt) return <SystemLine text="Message deleted" theme={theme} />
  if (message.authorKind === 'system') return <SystemLine text={message.content} theme={theme} />
  const agent = message.authorKind === 'human' ? null
    : author.agent ?? { id: message.authorPrincipalId ?? 'agent', name: author.name, agentRole: '', isDefault: false }
  const own = agentBubbleColors({}, dark)
  const face = group && !mine && last && message.status !== 'generating'
  const note = [message.editedAt ? 'Edited' : '', pinned ? 'Pinned' : ''].filter(Boolean).join(' · ')
  return (
    <MessageRow at={message.createdAt} sent={Boolean(message.delivery)} onReply={onReply && !message.delivery && message.status !== 'generating' ? () => onReply(message) : undefined}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
      {group && !mine ? (
        <View style={{ width: GUTTER }}>
          {!face ? null : agent
            ? <AgentAvatar agent={agent} dark={dark} foreground={theme.foreground} size={FACE} reducedMotion={reducedMotion} />
            : <MemberAvatar name={author.name} photoUrl={author.photoUrl} size={FACE} />}
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        {group && !mine && first ? <AuthorName name={author.name} theme={theme} /> : null}
        {message.replySnippet ? (
          <ReplyQuote text={message.replySnippet} mine={mine} theme={theme}
            onPress={onShowTurn && message.replyToTurnId ? () => onShowTurn(message.replyToTurnId!) : undefined} />
        ) : null}
        {agent ? (
          <AgentReply
            message={message}
            agent={agent as AgentIdentity}
            theme={theme}
            dark={dark}
            userId={userId}
            actions={actions}
            foldWork={foldWork}
            reducedMotion={reducedMotion}
            workspaceId={workspaceId}
            holdFor={holdFor}
          />
        ) : (
          <UserMessageBody
            message={message}
            mine={mine}
            workspaceId={workspaceId}
            background={mine ? own.background : theme.surfaceSubtle as string}
            color={mine ? own.text : theme.foreground as string}
            hold={message.delivery !== 'sending' ? holdFor?.(message) : undefined}
            theme={theme}
            dark={dark}
          />
        )}
        <ReactionRow reactions={reactions} mine={mine} theme={theme} onToggle={(emoji) => onToggleReaction?.(message.id, emoji)} />
        {note ? <T style={{ alignSelf: mine ? 'flex-end' : 'flex-start', color: theme.muted, fontSize: 12.5, paddingTop: 3, paddingHorizontal: 15 }}>{note}</T> : null}
        <Delivery state={message.delivery} dark={dark} theme={theme} onRetry={() => onRetry?.(message)} />
        <ReplyCount count={replyCount} mine={mine} dark={dark} onPress={() => onOpenThread?.(message.id)} />
      </View>
    </View>
    </MessageRow>
  )
})
