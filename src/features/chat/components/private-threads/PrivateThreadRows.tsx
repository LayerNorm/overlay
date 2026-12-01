'use client'

import { useMemo, type ReactNode } from 'react'
import type { UIMessage } from 'ai'
import { Button } from '@overlay/ui/primitives'
import { MarkdownMessage, ToolApproval, UserMessageBubble } from '@overlay/chat-react'
import { AssistantVisualBlocks, ExchangeLoadingState, responseLoadingPresentation } from '@overlay/chat-react/transcript'
import { buildAssistantVisualSequence } from '@overlay/chat-core'
import { AgentCreature } from '@/components/orb/Creature'
import { formatBytes } from '@/shared/storage/storage-limits'
import { roomMessageDomId } from '../collaboration/room-message-view'
import { NearbyRow, ROW_LABEL_CHARS } from '../timeline/NearbyRow'
import { runPlanFromParts } from '@layernorm/overlay-agent-bridge-protocol/run-plan'
import { RunQuestions } from '../chat/RunQuestions'
import { pendingPrivateApprovals, pendingPrivateQuestions, waitsForPerson } from './private-thread-view'
import type { WorkspaceAgentLike } from './private-thread-types'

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
  const text = message.parts.map((part) => part.type === 'text' ? part.text : '').join('\n').trim()
  if (!text) return null
  return (
    <div className="flex justify-end">
      <div className="flex min-w-0 max-w-[min(92%,36rem)] flex-col items-end sm:max-w-[75%]">
        <UserMessageBubble className="ml-auto max-w-full" contentClassName="whitespace-normal">
          <MarkdownMessage text={text} isStreaming={false} />
        </UserMessageBubble>
      </div>
    </div>
  )
}

export function PrivateAgentMessage({ message, agent, continues, streaming, latest, onApprove, onAnswer }: {
  message: UIMessage
  agent: WorkspaceAgentLike
  /** The same reply as the row above, so it has no avatar or name of its own. */
  continues: boolean
  streaming: boolean
  /** Only the latest reply can still be waiting; what a newer message passed by can no longer be answered. */
  latest: boolean
  onApprove(id: string, approved: boolean): void
  onAnswer(toolCallId: string, answer: string): void
}) {
  const blocks = useMemo(() => buildAssistantVisualSequence(message.parts, { approvalsClosed: !latest }), [latest, message.parts])
  const pending = latest ? pendingPrivateApprovals(message) : []
  const questions = latest ? pendingPrivateQuestions(message) : []
  const plan = useMemo(() => runPlanFromParts(message.parts), [message.parts])
  // While it waits for the person, the agent isn't working.
  const waiting = latest && waitsForPerson(message)
  const working = streaming && !waiting
  return (
    <div className="flex gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden>
        {continues ? null : <AgentCreature agent={agent} size={32} isDefault={agent.isDefault} animated={working} working={working} />}
      </span>
      <div className="min-w-0 flex-1">
        {continues ? null : <p className="mb-0.5 text-[13px] font-medium text-(--foreground)">{agent.name}</p>}
        <AssistantVisualBlocks
          blocks={blocks}
          blockKeyPrefix={message.id}
          markdownKeyPrefix={message.id}
          isStreaming={streaming}
          isTextStreaming={streaming}
          plan={plan ?? undefined}
          planPhase={waiting ? 'waiting' : streaming ? 'active' : 'ended'}
          suppressTypingIndicator
          onOpenDraft={NOOP}
          onCreateAutomationDraft={NOOP}
        />
        {working
          ? <ExchangeLoadingState presentation={responseLoadingPresentation(undefined, true, blocks).loadingPresentation} blocks={blocks} />
          : null}
        {pending.length ? (
          <ToolApproval
            className="mt-2"
            requests={pending}
            onDecide={onApprove}
            onDecideAll={(approved) => { for (const request of pending) onApprove(request.id, approved) }}
          />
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
