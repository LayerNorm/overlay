'use client'

import { useMemo, type ReactNode } from 'react'
import { FileText } from 'lucide-react'
import type { UIMessage } from 'ai'
import { Button } from '@overlay/ui/primitives'
import { fileContentUrl, MarkdownMessage, ToolApproval, UserMessageBubble } from '@overlay/chat-react'
import { UserMessageActions, AssistantVisualBlocks, ExchangeLoadingState, responseLoadingPresentation } from '@overlay/chat-react/transcript'
import { privateReplyStatus } from './private-reply-status'
import { AgentCreature } from '@/components/orb/Creature'
import { formatBytes } from '@/shared/storage/storage-limits'
import { roomMessageDomId } from '../collaboration/room-message-view'
import { NearbyRow, ROW_LABEL_CHARS } from '../timeline/NearbyRow'
import { runPlanFromParts } from '@layernorm/overlay-agent-bridge-protocol/run-plan'
import { RunQuestions } from '../chat/RunQuestions'
import type { WorkspaceAgentLike } from './private-thread-types'
import { userMessageContent } from './private-message-files'

const NOOP = () => {}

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

/** Renders a message only near the screen. The live exchange always stays. */
export function PrivateRow({ message, keep, highlighted, children }: {
  message: UIMessage
  keep: boolean
  highlighted: boolean
  children: ReactNode
}) {
  const rowProps = { id: roomMessageDomId(message.id), 'data-room-message': message.id }
  const text = message.parts.find((part) => part.type === 'text')?.text ?? ''
  return (
    <NearbyRow rowProps={rowProps} label={text.slice(0, ROW_LABEL_CHARS) || 'Message'} keep={keep}>
      <div {...rowProps} className={highlighted ? 'rounded-xl ring-2 ring-(--foreground) ring-offset-4 ring-offset-(--background)' : undefined}>{children}</div>
    </NearbyRow>
  )
}

export function PrivateUserMessage({ message }: { message: UIMessage }) {
  const { text, documents, images } = userMessageContent(message)
  if (!text && documents.length === 0 && images.length === 0) return null
  return (
    <div data-overlay-link-scope="" className="group/exchange flex justify-end">
      <div className="flex min-w-0 max-w-[min(92%,36rem)] flex-col items-end gap-1.5 sm:max-w-[75%]">
        {images.length > 0 ? (
          <div className="flex w-full flex-wrap justify-end gap-1.5">
            {images.map((image, index) => (
              // Data URLs from this computer; next/image can't optimize them.
              // eslint-disable-next-line @next/next/no-img-element
              <img key={index} src={image.url} alt={image.name} className="max-h-[200px] max-w-[200px] rounded-xl object-cover" />
            ))}
          </div>
        ) : null}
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
  )
}

/** Enough of an agent to show its replies. */
export type ReplyAgent = Pick<WorkspaceAgentLike, 'name' | 'avatarColor' | 'avatarShape' | 'isDefault'>

export function PrivateAgentMessage({ message, agent, continues, streaming, latest, onApprove, onAnswer }: {
  message: UIMessage
  agent: ReplyAgent
  /** The same reply as the row above, so it has no avatar or name of its own. */
  continues: boolean
  streaming: boolean
  /** Only the latest reply can still be waiting; what a newer message passed by can no longer be answered. */
  latest: boolean
  onApprove(id: string, approved: boolean): void
  onAnswer(toolCallId: string, answer: string): void
}) {
  const { blocks, pending, questions, working, waiting, errors } = useMemo(
    () => privateReplyStatus(message.parts, latest, streaming), [message.parts, latest, streaming],
  )
  const plan = useMemo(() => runPlanFromParts(message.parts), [message.parts])
  return (
    // A continuing reply reads as part of the one above it, so it takes back the list's 16px row gap (`gap-4`) and
    // sits as close as a tool row and text inside one reply.
    <div data-overlay-link-scope="" className={`group/exchange flex gap-2.5 ${continues ? '-mt-4' : ''}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden>
        {continues ? null : <AgentCreature agent={agent} size={32} isDefault={agent.isDefault} animated={working} working={working} />}
      </span>
      <div className="min-w-0 flex-1">
        {continues ? null : <p className="mb-0.5 text-[13px] font-medium text-(--foreground)">{agent.name}</p>}
        <AssistantVisualBlocks
          blocks={blocks}
          blockKeyPrefix={message.id}
          markdownKeyPrefix={message.id}
          isStreaming={working}
          isTextStreaming={working}
          plan={plan ?? undefined}
          planPhase={waiting ? 'waiting' : streaming ? 'active' : 'ended'}
          suppressTypingIndicator
          onOpenDraft={NOOP}
          onCreateAutomationDraft={NOOP}
        />
        {working
          ? <ExchangeLoadingState presentation={responseLoadingPresentation(undefined, true, blocks).loadingPresentation} blocks={blocks} />
          : null}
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
          <UserMessageActions ariaLabel="Copy reply" markdown={blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')} />
        ) : null}
        {streaming ? null : questions.map(({ toolCallId, questions: asked }) => (
          <div key={toolCallId} className="mt-2">
            <RunQuestions questions={asked} onAnswer={(answer) => { if (answer) onAnswer(toolCallId, answer) }} />
          </div>
        ))}
      </div>
    </div>
  )
}
