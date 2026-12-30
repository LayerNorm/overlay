'use client'

import { useMemo, type ReactNode } from 'react'
import { FileText, RotateCw } from 'lucide-react'
import type { UIMessage } from 'ai'
import { Button } from '@overlay/ui/primitives'
import { fileContentUrl, MarkdownMessage, ToolApproval, UserMessageBubble } from '@overlay/chat-react'
import { MessageContextMenu, UserMessageActions, AssistantVisualBlocks, ExchangeLoadingState, responseLoadingPresentation } from '@overlay/chat-react/transcript'
import { privateReplyStatus } from './private-reply-status'
import { AgentCreature } from '@/components/orb/Creature'
import { formatBytes } from '@/shared/storage/storage-limits'
import { useOptionalAppSettings } from '@/components/providers/AppSettingsProvider'
import { AgentReplyActions, agentReplyMenu, DELETE_TURN_LABEL, type RoomChatActions } from '../collaboration/AgentReplyActions'
import { RoomMessageAttachments } from '../collaboration/RoomMessageItem'
import { useThreadPartActions } from '../thread-work/ThreadPartActions'
import { roomMessageDomId } from '../collaboration/room-message-view'
import { NearbyRow, ROW_LABEL_CHARS } from '../timeline/NearbyRow'
import { runPlanFromParts } from '@layernorm/overlay-agent-bridge-protocol/run-plan'
import { RunQuestions } from '../chat/RunQuestions'
import type { WorkspaceAgentLike } from './private-thread-types'
import { userMessageContent } from './private-message-files'


/** Loads by itself as the reader gets near; the button is for the keyboard, and to try again. */
export function LoadMessages({ label, loading, onLoad }: { label: 'earlier' | 'newer'; loading: boolean; onLoad(): void }) {
  return (
    <div className="flex justify-center">
      <Button variant="ghost" size="sm" type="button" disabled={loading} onClick={onLoad}>
        {loading ? `Loading ${label} messages…` : `Load ${label} messages`}
      </Button>
    </div>
  )
}

/** Loads the next part of a message too large to load at once. It sits where that part will appear, or below. */
export function ShowMore({ bytes, loading, onLoad }: { bytes: number; loading: boolean; onLoad(): void }) {
  return (
    <div className="flex justify-center py-1">
      <Button variant="ghost" size="sm" type="button" disabled={loading} onClick={onLoad}>
        {loading ? 'Loading…' : `Show more of this message (${formatBytes(bytes)} left)`}
      </Button>
    </div>
  )
}

/**
 * Renders a message only near the screen. The live exchange always stays. A reply saved as several messages is one row;
 * `ids` lists them all, so going to any of them (from search, say) finds the reply.
 */
export function PrivateRow({ message, ids = [message.id], keep, highlighted, children }: {
  message: UIMessage
  ids?: readonly string[]
  keep: boolean
  highlighted: boolean
  children: ReactNode
}) {
  const rowProps = { id: roomMessageDomId(message.id), 'data-room-message': message.id }
  const text = message.parts.find((part) => part.type === 'text')?.text ?? ''
  return (
    <div>
      {ids.filter((id) => id !== message.id).map((id) => (
        <span key={id} id={roomMessageDomId(id)} data-room-message={id} aria-hidden className="block" />
      ))}
      <NearbyRow rowProps={rowProps} label={text.slice(0, ROW_LABEL_CHARS) || 'Message'} keep={keep}>
        <div {...rowProps} className={highlighted ? 'rounded-xl ring-2 ring-(--foreground) ring-offset-4 ring-offset-(--background)' : undefined}>{children}</div>
      </NearbyRow>
    </div>
  )
}

const NOOP = () => {}

export function PrivateUserMessage({ message, onDelete, locked }: {
  message: UIMessage
  /** Deletes the message and its reply. */
  onDelete?: () => void
  locked?: boolean
}) {
  const { text, documents, images } = userMessageContent(message)
  const { onOpenAttachmentPreview = NOOP } = useThreadPartActions()
  if (!text && documents.length === 0 && images.length === 0) return null
  return (
    <MessageContextMenu actions={{ text, onDelete, deleteLabel: DELETE_TURN_LABEL, locked }}>
    <div data-overlay-link-scope="" className="group/exchange flex justify-end">
      <div className="flex min-w-0 max-w-[min(92%,36rem)] flex-col items-end gap-1.5 sm:max-w-[75%]">
        <RoomMessageAttachments message={{ images, documentNames: [], mine: true }} onOpenAttachmentPreview={onOpenAttachmentPreview} />
        {documents.length > 0 ? (
          <div className="flex w-full flex-wrap justify-end gap-1.5">
            {documents.map(({ name, fileId }, index) => {
              const chip = <><FileText size={13} className="shrink-0" /><span className="truncate font-medium text-(--foreground)">{name}</span></>
              const className = 'flex max-w-[220px] items-center gap-1.5 rounded-xl bg-(--surface-elevated) px-2.5 py-1.5 text-xs text-(--muted)'
              return fileId
                ? <a key={index} href={fileContentUrl(fileId)} className={className}>{chip}</a>
                : <span key={index} className={className}>{chip}</span>
            })}
          </div>
        ) : null}
        {text ? (
          <UserMessageBubble className="ml-auto max-w-full" contentClassName="whitespace-normal">
            <MarkdownMessage text={text} isStreaming={false} />
          </UserMessageBubble>
        ) : null}
        <UserMessageActions markdown={text} />
      </div>
    </div>
    </MessageContextMenu>
  )
}

/** The words of a reply, for copying and quoting. */
export function replyText(blocks: ReturnType<typeof privateReplyStatus>['blocks']): string {
  return blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')
}

/** Enough of an agent to show its replies. */
export type ReplyAgent = Pick<WorkspaceAgentLike, 'name' | 'avatarColor' | 'avatarShape' | 'isDefault'>

export function PrivateAgentMessage({ message, agent, streaming, latest, actions, onApprove, onAnswer }: {
  /** The whole reply, with every message it was saved as joined (`joinedReply`). */
  message: UIMessage
  agent: ReplyAgent
  streaming: boolean
  /** Only the latest reply can still be waiting; what a newer message passed by can no longer be answered. */
  latest: boolean
  /** What the person can do with the finished reply, as under a cloud thread's. */
  actions: RoomChatActions
  onApprove(id: string, approved: boolean): void
  onAnswer(toolCallId: string, answer: string): void
}) {
  const { blocks, pending, questions, working, waiting, errors } = useMemo(
    () => privateReplyStatus(message.parts, latest, streaming), [message.parts, latest, streaming],
  )
  const plan = useMemo(() => runPlanFromParts(message.parts), [message.parts])
  const collapseAgentWork = useOptionalAppSettings()?.settings.collapseAgentWork !== false
  const { onOpenAttachmentPreview } = useThreadPartActions()
  return (
    <MessageContextMenu actions={streaming || waiting ? { text: replyText(blocks) } : agentReplyMenu(replyText(blocks), actions)}>
    <div data-overlay-link-scope="" className="group/exchange flex gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden>
        <AgentCreature agent={agent} size={32} isDefault={agent.isDefault} animated={working} working={working} />
      </span>
      <div className="reply-column min-w-0 flex-1">
        <p className="mb-0.5 text-[13px] font-medium text-(--foreground)">{agent.name}</p>
        <AssistantVisualBlocks
          blocks={blocks}
          blockKeyPrefix={message.id}
          markdownKeyPrefix={message.id}
          foldWorkIntoSummary={collapseAgentWork}
          onOpenAttachmentPreview={onOpenAttachmentPreview}
          isStreaming={working}
          isTextStreaming={working}
          plan={plan ?? undefined}
          planPhase={waiting ? 'waiting' : streaming ? 'active' : 'ended'}
          suppressTypingIndicator
          workingLine={working
            ? (onScreen) => <ExchangeLoadingState presentation={responseLoadingPresentation(undefined, true, blocks).loadingPresentation} {...onScreen} />
            : undefined}
        />
        {errors.map(error => (
          <p key={error} role="alert" className="mt-2 wrap-anywhere text-sm text-destructive">{error}</p>
        ))}
        {pending.length ? (
          <ToolApproval
            className="mt-2"
            requests={pending}
            onDecide={onApprove}
            onDecideAll={(approved) => { for (const request of pending) onApprove(request.id, approved) }}
          />
        ) : null}
        {!streaming && !waiting ? (
          <AgentReplyActions messageId={message.id} text={replyText(blocks)} actions={actions} />
        ) : null}
        {streaming ? null : questions.map(({ toolCallId, questions: asked }) => (
          <div key={toolCallId} className="mt-2">
            <RunQuestions questions={asked} onAnswer={(answer) => { if (answer) onAnswer(toolCallId, answer) }} />
          </div>
        ))}
      </div>
    </div>
    </MessageContextMenu>
  )
}

/** Under a message whose reply never came or was deleted: sends it again. The error, if any, is already shown above. */
export function UnansweredMessage({ failed, disabled, onRetry }: { failed: boolean; disabled: boolean; onRetry(): void }) {
  return (
    <div className="flex items-center gap-2 pl-[46px] text-sm text-(--muted)">
      {failed ? null : <p>This message got no reply.</p>}
      <Button variant="secondary" size="sm" disabled={disabled} onClick={onRetry}>
        <RotateCw size={13} strokeWidth={1.75} />
        Try again
      </Button>
    </div>
  )
}
