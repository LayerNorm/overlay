'use client'

import { useState } from 'react'
import { useMutation } from 'convex/react'
import { ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, MessageSquare, X } from 'lucide-react'
import { ToolApproval } from '@overlay/chat-react'
import { Button, Textarea, toast } from '@overlay/ui/primitives'
import { decodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { AgentCreature } from '@/components/orb/Creature'
import { assignmentThreadHref } from '@/components/layout/sidebar-nav'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { needsYouKey, type NeedsYouItem } from '@/shared/attention/needs-you'
import { hrefForTask } from '@/shared/work/context-links'
import { buildWorkspaceHref } from '@/shared/workspaces/routing'
import { RunQuestions } from '@/features/chat/components/chat/RunQuestions'
import { api } from '../../../convex/_generated/api'

type Agent = Pick<WorkspaceAgentDirectoryItem, 'name' | 'avatarColor' | 'avatarShape' | 'agentRole' | 'isDefault'>

function agentFor(item: NeedsYouItem, agents: WorkspaceAgentDirectoryItem[] | null): Agent | null {
  if (!agents) return null
  if (item.kind === 'review') return agents.find(agent => agent.principalId === item.assigneePrincipalId) ?? null
  // An AI chat has no agent of its own: the workspace's Overlay agent answers it.
  return item.thread.agentId ? agents.find(agent => agent.id === item.thread.agentId) ?? null : agents.find(agent => agent.isDefault) ?? null
}

/** Where the card's link goes: the thread that asked, or the task. */
export function needsYouRoute(item: NeedsYouItem, workspaceId: string): string {
  if (item.kind === 'review') return buildWorkspaceHref(workspaceId, hrefForTask(item.taskId))
  return buildWorkspaceHref(workspaceId, assignmentThreadHref({
    agentId: item.thread.agentId ?? undefined,
    conversationId: item.thread.conversationId,
    conversationType: item.thread.conversationType,
    scope: item.thread.scope,
  }))
}

function headline(item: NeedsYouItem, agent: Agent | null): string {
  if (item.kind === 'question') return 'needs an answer'
  if (item.kind === 'approval') return 'wants your approval'
  return agent ? 'finished a task' : 'is ready for review'
}

/** This ask, not just its run or task: a run can ask again, and a task sent back returns for review. */
const askKey = (item: NeedsYouItem) => `${needsYouKey(item)}:${item.requestedAt}`

/**
 * One thing waiting on the person, with the answer right here: an agent's questions, a tool approval, or a finished
 * task to approve or send back. Several stack as "1 of N"; closing the card keeps them all in the count for later.
 */
export function NeedsYouCard({ items, workspaceId, onClose, onOpen, floating = false }: {
  items: NeedsYouItem[]
  workspaceId: string
  onClose(): void
  onOpen(route: string): void
  /** Over other apps on desktop, rather than docked in the app. */
  floating?: boolean
}) {
  const { agents } = useAgentDirectory()
  const [index, setIndex] = useState(0)
  const [sent, setSent] = useState<Set<string>>(() => new Set())
  const visible = items.filter(item => !sent.has(askKey(item)))
  const current = visible[Math.min(index, visible.length - 1)]
  if (!current) return null
  const agent = agentFor(current, agents)
  const name = agent?.name ?? (current.kind === 'review' ? 'A task' : 'Overlay')
  const position = Math.min(index, visible.length - 1)
  const done = (item: NeedsYouItem) => setSent(previous => new Set(previous).add(askKey(item)))

  return (
    <section
      role="dialog"
      aria-label={`${name} ${headline(current, agent)}`}
      className={`w-full rounded-[14px] border border-(--border) bg-(--surface-elevated) px-3 pt-2.5 pb-2.5 text-(--foreground) shadow-[0_16px_48px_rgba(0,0,0,0.3),0_2px_8px_rgba(0,0,0,0.15)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 ${floating ? 'shadow-none' : ''}`}
    >
      <header className="flex min-h-7 items-center gap-2">
        {agent ? <AgentCreature agent={agent} isDefault={agent.isDefault} size={20} /> : <CheckCircle2 size={18} className="text-(--muted)" />}
        <span className="min-w-0 truncate text-[13px] text-(--muted)"><strong className="font-medium text-(--foreground)">{name}</strong> {headline(current, agent)}</span>
        <span className="flex-1" />
        {visible.length > 1 ? (
          <span className="inline-flex items-center text-[11px] whitespace-nowrap text-(--muted-light)">
            <Button variant="ghost" size="icon-sm" aria-label="Previous" disabled={position === 0} onClick={() => setIndex(position - 1)}><ChevronLeft size={14} /></Button>
            {position + 1} of {visible.length}
            <Button variant="ghost" size="icon-sm" aria-label="Next" disabled={position >= visible.length - 1} onClick={() => setIndex(position + 1)}><ChevronRight size={14} /></Button>
          </span>
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label="Answer later" onClick={onClose}><X size={14} /></Button>
      </header>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onOpen(needsYouRoute(current, workspaceId))}
        className="mt-0.5 mb-2 ml-7 h-auto max-w-[calc(100%-28px)] justify-start gap-1.5 px-0 py-0 text-left text-xs font-normal text-(--muted) hover:bg-transparent hover:text-(--foreground)"
      >
        {current.kind === 'review' ? <CheckCircle2 size={13} className="shrink-0" /> : <MessageSquare size={13} className="shrink-0" />}
        <span className="truncate">{current.kind === 'review' ? current.title : current.thread.title}</span>
        <ArrowUpRight size={12} className="shrink-0" />
      </Button>
      <NeedsYouBody key={needsYouKey(current)} item={current} name={name} workspaceId={workspaceId} onDone={() => done(current)}
        onOpen={() => onOpen(needsYouRoute(current, workspaceId))} />
      <p className="mt-2.5 border-t border-(--border) pt-2 text-[11px] text-(--muted-light)">
        {floating ? 'Stays here until you answer or close it' : current.kind === 'review' ? 'You stay on this page' : 'Answers go to the thread · You stay on this page'}
      </p>
    </section>
  )
}

function NeedsYouBody({ item, name, workspaceId, onDone, onOpen }: {
  item: NeedsYouItem
  name: string
  workspaceId: string
  onDone(): void
  onOpen(): void
}) {
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<unknown>, failure: string) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      onDone()
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : failure)
    } finally {
      setBusy(false)
    }
  }

  if (item.kind === 'question') {
    return (
      <div className="[&_form]:border-0 [&_form]:bg-transparent [&_form]:px-0.5 [&_form]:pt-1 [&_form]:pb-0">
        <RunQuestions questions={decodeRunQuestions(item.question)} disabled={busy} submitLabel={`Send to ${name}`}
          onAnswer={(text) => void run(async () => {
            const result = await overlayAppClient.conversations.submitRunInput({
              conversationId: item.thread.conversationId, agentRunId: item.runId, token: item.token, text,
            })
            if (!result.success) throw new Error('Could not send your answer.')
          }, 'Could not send your answer.')} />
      </div>
    )
  }
  if (item.kind === 'approval') {
    return (
      <ToolApproval
        requests={item.requests.map(request => ({ id: request.approvalId, toolName: request.toolName, input: request.input }))}
        disabled={busy}
        onDecideAll={(approved) => void run(async () => {
          const result = await overlayAppClient.conversations.submitRunApproval({
            conversationId: item.thread.conversationId, agentRunId: item.runId, token: item.token, approved,
          })
          if (!result.success) throw new Error('Could not send your decision.')
        }, 'Could not send your decision.')}
      />
    )
  }
  return <ReviewActions item={item} name={name} workspaceId={workspaceId} busy={busy} run={run} onOpen={onOpen} />
}

function ReviewActions({ item, name, workspaceId, busy, run, onOpen }: {
  item: Extract<NeedsYouItem, { kind: 'review' }>
  name: string
  workspaceId: string
  busy: boolean
  run(action: () => Promise<unknown>, failure: string): Promise<void>
  onOpen(): void
}) {
  const update = useMutation(api.work.browse.update)
  const move = useMutation(api.work.browse.move)
  const addComment = useMutation(api.work.browse.addComment)
  const [changing, setChanging] = useState(false)
  const [reply, setReply] = useState('')
  const sendChanges = () => {
    const text = reply.trim()
    if (!text) return
    void run(async () => {
      // The comment is what the agent reads when it picks the task back up.
      await addComment({ workspaceId, workItemId: item.taskId, body: `Changes requested: ${text}` })
      await move({ workspaceId, id: item.taskId, status: 'progress' })
    }, 'Could not send the task back.')
  }

  if (changing) {
    return (
      <div className="px-0.5">
        <Textarea autoFocus rows={2} value={reply} placeholder={`What should ${name === 'A task' ? 'change' : `${name} change`}?`}
          aria-label="Changes to request" className="mb-2 min-h-15 w-full text-[13px]"
          onChange={(event) => setReply(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              sendChanges()
            }
          }} />
        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setChanging(false); setReply('') }}>Cancel</Button>
          <span className="flex-1" />
          <Button variant="primary" size="sm" disabled={busy || !reply.trim()} onClick={sendChanges}>Send back</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <Button variant="primary" size="sm" disabled={busy}
        onClick={() => void run(() => update({ workspaceId, id: item.taskId, status: 'done' }), 'Could not approve the task.')}>Approve</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setChanging(true)}>Request changes</Button>
      <span className="flex-1" />
      <Button variant="ghost" size="sm" onClick={onOpen}>Open</Button>
    </div>
  )
}
