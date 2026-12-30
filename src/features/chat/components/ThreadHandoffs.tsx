'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Bot, ChevronRight } from 'lucide-react'
import { formatWorkDuration } from '@overlay/chat-core'
import { Button } from '@overlay/ui/primitives'
import { api } from '../../../../convex/_generated/api'
import { AgentCreature } from '@/components/orb/Creature'
import { useRoomTranscript } from '@/components/providers/RoomTranscriptProvider'
import { THREAD_ACTIVITY_LABELS, type ThreadActivityStatus } from '@/shared/agents/thread-activity'
import { assignmentActivityStatus } from '@/shared/agents/assignment-status'
import { useConversationAssignments } from './AgentAssignmentSubscription'
import { roomMessageDomId, scrollRoomMessageIntoView } from './collaboration/room-message-view'
import { roomMessageTime } from './collaboration/room-message-time'

export type ThreadSubagent = FunctionReturnType<typeof api.harness.threadSubagents.forConversation>[number]
type Subagent = ThreadSubagent

const NO_SUBAGENTS: Subagent[] = []

const STATUS_TONE: Record<ThreadActivityStatus, string> = {
  idle: 'text-(--muted)',
  working: 'text-(--foreground)',
  needs_input: 'text-(--warning)',
  ready: 'text-(--warning)',
  completed: 'text-(--success)',
  failed: 'text-(--danger)',
  cancelled: 'text-(--muted)',
}

const SUBAGENT_STATUS: Record<Subagent['status'], ThreadActivityStatus> = {
  running: 'working', completed: 'completed', failed: 'failed', cancelled: 'cancelled',
}

/** The subagents the open thread's agent started, newest first. A private thread has none. */
function useThreadSubagents(): Subagent[] {
  const { room, privateThread } = useRoomTranscript()
  const workspaceId = room?.workspaceId
  const conversationId = room?.conversationId
  const rows = useQuery(api.harness.threadSubagents.forConversation,
    workspaceId && conversationId && !privateThread ? { workspaceId, conversationId } : 'skip')
  return rows ?? NO_SUBAGENTS
}

/** How long a finished subagent took, or when a running one started. */
function subagentTime(subagent: Subagent) {
  if (subagent.status === 'running') return roomMessageTime(subagent.startedAt)
  return formatWorkDuration(Math.max(1_000, subagent.updatedAt - subagent.startedAt))
}

function showInConversation(messageId: string) {
  const element = document.getElementById(roomMessageDomId(messageId))
  if (element) scrollRoomMessageIntoView(element)
}

function HandoffRow({ avatar, title, who, status, detail, href, onOpen, action }: {
  avatar: ReactNode
  title: string
  who: string
  status: ThreadActivityStatus
  detail?: string
  href?: string
  onOpen?: () => void
  /** A small button beside the row, such as Keep as agent. */
  action?: ReactNode
}) {
  const body = (
    <>
      <span className="flex w-6 shrink-0 justify-center">{avatar}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-(--foreground)" title={title}>{title}</span>
        <span className="mt-0.5 block truncate text-xs text-(--muted)">
          {who} · <span className={STATUS_TONE[status]}>{THREAD_ACTIVITY_LABELS[status]}</span>{detail ? ` · ${detail}` : ''}
        </span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-(--muted-light)" aria-hidden />
    </>
  )
  const className = 'h-auto min-h-14 w-full min-w-0 flex-1 justify-start gap-3 rounded-none px-4 py-2.5 text-left font-normal hover:bg-(--settings-press)'
  return (
    <li className="settings-row flex items-center gap-1">
      {href ? <Button asChild variant="ghost" className={className}><Link href={href}>{body}</Link></Button>
        : <Button variant="ghost" type="button" className={className} onClick={onOpen}>{body}</Button>}
      {action}
    </li>
  )
}

/** How much work the open thread handed off, for its settings row. */
export function HandoffCount() {
  const assignments = useConversationAssignments()?.assignments.length ?? 0
  return <>{assignments + useThreadSubagents().length || 'None'}</>
}

/**
 * The work a thread handed off: assignments to other agents (newest first, each opening that agent's thread) and the
 * subagents its agent started (each showing the reply that started it). `emptyState` shows when there is none.
 */
export function ThreadHandoffs({ emptyState, onKeep }: {
  emptyState: ReactNode
  /** Saves a named temporary agent as a durable agent. */
  onKeep?: (subagent: ThreadSubagent) => void
}) {
  const assignments = useConversationAssignments()?.assignments ?? []
  const subagents = useThreadSubagents()
  if (assignments.length + subagents.length === 0) return emptyState
  return (
    <ul className="overflow-hidden rounded-[18px] bg-(--settings-group) [--settings-inset:52px]">
      {[...assignments].reverse().map(item => (
        <HandoffRow key={item.assignmentId} href={item.href} title={item.title} who={item.agentName}
          status={assignmentActivityStatus(item.status)}
          detail={item.createdAt ? roomMessageTime(item.createdAt) : undefined}
          avatar={<AgentCreature isDefault={item.agent?.isDefault}
            agent={{ name: item.agentName, avatarColor: item.agent?.avatarColor, avatarShape: item.agent?.avatarShape }} size={22} />} />
      ))}
      {subagents.map(subagent => (
        <HandoffRow key={subagent.id} title={subagent.task} who={subagent.name ? `${subagent.name} · Temporary` : 'Subagent'}
          status={SUBAGENT_STATUS[subagent.status]}
          detail={subagentTime(subagent)} onOpen={() => showInConversation(subagent.messageId)}
          action={subagent.name && onKeep ? (
            <Button variant="ghost" size="sm" className="mr-2 h-7 shrink-0 px-2 text-xs" onClick={() => onKeep(subagent)}>Keep as agent</Button>
          ) : undefined}
          avatar={<span className="flex size-[22px] items-center justify-center rounded-md bg-(--surface-subtle) text-(--muted)">
            <Bot className="size-3.5" strokeWidth={1.75} aria-hidden />
          </span>} />
      ))}
    </ul>
  )
}
