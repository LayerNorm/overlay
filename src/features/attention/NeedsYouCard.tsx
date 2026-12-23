'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation } from 'convex/react'
import { Check, CheckCircle2, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { ToolApproval } from '@overlay/chat-react'
import { Button, Textarea, toast } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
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
export function NeedsYouCard({ items, workspaceId, closeLabel = 'Answer later', onClose, onOpen, onSettling, floating = false }: {
  items: NeedsYouItem[]
  workspaceId: string
  closeLabel?: string
  onClose(): void
  onOpen(route: string): void
  /** While an answer is on its way and then shown as given, the card stays, though the item may already be gone. */
  onSettling?(settling: boolean): void
  /** Over other apps on desktop, rather than docked in the app. */
  floating?: boolean
}) {
  const { agents } = useAgentDirectory()
  const [index, setIndex] = useState(0)
  const [sent, setSent] = useState<Set<string>>(() => new Set())
  const [held, setHeld] = useState<NeedsYouItem | null>(null)
  const visible = items.filter(item => !sent.has(askKey(item)))
  const current = held ?? visible[Math.min(index, visible.length - 1)]
  const hold = (item: NeedsYouItem | null) => { setHeld(item); onSettling?.(item !== null) }
  if (!current) return null
  const agent = agentFor(current, agents)
  const name = agent?.name ?? (current.kind === 'review' ? 'A task' : 'Overlay')
  const position = Math.max(0, Math.min(index, visible.length - 1))
  const done = (item: NeedsYouItem) => setSent(previous => new Set(previous).add(askKey(item)))
  const open = () => onOpen(needsYouRoute(current, workspaceId))
  const title = current.kind === 'review' ? current.title : current.thread.title
  const pager = visible.length > 1 && !held ? (
    <span className="ml-auto inline-flex shrink-0 items-center text-xs whitespace-nowrap text-(--muted) tabular-nums">
      <Button variant="ghost" size="icon-sm" aria-label="Previous" className="rounded-full" disabled={position === 0} onClick={() => setIndex(position - 1)}><ChevronLeft size={15} /></Button>
      {position + 1} of {visible.length}
      <Button variant="ghost" size="icon-sm" aria-label="Next" className="rounded-full" disabled={position >= visible.length - 1} onClick={() => setIndex(position + 1)}><ChevronRight size={15} /></Button>
    </span>
  ) : null

  return (
    <section
      role="dialog"
      aria-label={`${name} ${headline(current, agent)}`}
      className={`needs-you w-full overflow-hidden rounded-[20px] p-3.5 text-(--foreground) ${floating ? 'needs-you--window' : ''}`}
    >
      <div key={askKey(current)} className="needs-you-item">
        <header className="flex items-start gap-3">
          {agent ? <AgentCreature agent={agent} isDefault={agent.isDefault} size={34} /> : <span className="grid size-[34px] shrink-0 place-items-center text-(--muted)"><CheckCircle2 size={24} /></span>}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs leading-4 text-(--muted)">{name} {headline(current, agent)}</p>
            <Button variant="ghost" title={title} onClick={open}
              className={unstyledButton('mt-0.5 block w-full text-left text-sm leading-5 font-medium whitespace-normal text-(--foreground) hover:underline')}>
              <span className="line-clamp-2">{title}</span>
            </Button>
          </div>
          <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1 shrink-0 rounded-full" aria-label={closeLabel} title={closeLabel} onClick={onClose}><X size={15} /></Button>
        </header>
        {/* Everything asked lines up with the title, past the avatar and its gap. */}
        <div className="mt-2.5 pl-[46px]">
          <NeedsYouBody item={current} name={name} workspaceId={workspaceId} pager={pager} onHold={(on) => hold(on ? current : null)} onDone={() => done(current)} />
        </div>
      </div>
    </section>
  )
}

/** How long a given answer shows before the card moves on. */
const SETTLED_MS = 650

function NeedsYouBody({ item, name, workspaceId, pager, onHold, onDone }: {
  item: NeedsYouItem
  name: string
  workspaceId: string
  pager: ReactNode
  onHold(on: boolean): void
  onDone(): void
}) {
  const [busy, setBusy] = useState(false)
  const [settled, setSettled] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const run = async (action: () => Promise<unknown>, failure: string) => {
    if (busy) return
    setBusy(true)
    onHold(true)
    try {
      await action()
      setSettled(true)
      timer.current = window.setTimeout(() => { onDone(); onHold(false) }, SETTLED_MS)
    } catch (error) {
      onHold(false)
      setBusy(false)
      toast.error(error instanceof Error && error.message ? error.message : failure)
    }
  }

  if (item.kind === 'question') {
    return (
      <div className="[&_form]:bg-transparent [&_form]:p-0 [&_[data-slot=question-title]]:text-sm">
        <RunQuestions questions={decodeRunQuestions(item.question)} disabled={busy} submitLabel={`Send to ${name}`}
          onAnswer={(text) => void run(async () => {
            const result = await overlayAppClient.conversations.submitRunInput({
              conversationId: item.thread.conversationId, agentRunId: item.runId, token: item.token, text,
            })
            if (!result.success) throw new Error('Could not send your answer.')
          }, 'Could not send your answer.')} />
        {pager ? <div className="mt-2 flex">{pager}</div> : null}
      </div>
    )
  }
  if (item.kind === 'approval') {
    return (
      <ToolApproval
        footer={pager}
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
  return <ReviewActions item={item} name={name} workspaceId={workspaceId} busy={busy} settled={settled} run={run} pager={pager} />
}

function ReviewActions({ item, name, workspaceId, busy, settled, run, pager }: {
  item: Extract<NeedsYouItem, { kind: 'review' }>
  name: string
  workspaceId: string
  busy: boolean
  settled: boolean
  run(action: () => Promise<unknown>, failure: string): Promise<void>
  pager: ReactNode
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
      <div>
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
          <Button variant="ghost" size="sm" disabled={busy} className="rounded-full" onClick={() => { setChanging(false); setReply('') }}>Cancel</Button>
          <span className="flex-1" />
          <Button variant="primary" size="sm" className={`rounded-full px-3.5 ${settled ? 'needs-you-settled' : ''}`} disabled={busy || !reply.trim()} onClick={sendChanges}>{settled ? <><Check size={14} />Sent back</> : 'Send back'}</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-1.5">
      <Button variant="primary" size="sm" disabled={busy} className={`rounded-full px-3.5 ${settled ? 'needs-you-settled' : ''}`}
        onClick={() => void run(() => update({ workspaceId, id: item.taskId, status: 'done' }), 'Could not approve the task.')}>{settled ? <><Check size={14} />Approved</> : 'Approve'}</Button>
      {settled ? null : <Button variant="ghost" size="sm" disabled={busy} className="rounded-full px-3" onClick={() => setChanging(true)}>Request changes</Button>}
      {pager}
    </div>
  )
}
