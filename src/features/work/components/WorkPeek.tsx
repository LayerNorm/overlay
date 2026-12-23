'use client'
import { unstyledInput, unstyledTextarea } from '@overlay/ui/control-reset'

import { useState, type ReactNode } from 'react'
import { CalendarCheck2, CalendarDays, Check, Clock, CornerDownRight, LoaderCircle, Mail, MessageSquare, SignalHigh, TriangleAlert, Undo2, User, UserCheck } from 'lucide-react'
import { Button, Input, Textarea, toast } from '@overlay/ui/primitives'
import { type UpdateWorkItemRequest, type WorkItem, type WorkPerson } from '@overlay/app-core'
import { GroupedPanel, PANEL_TITLE, PANEL_TITLE_LEAVES_AT, PANEL_TITLE_PAGE } from '@/components/layout/GroupedPanel'
import { ScopeItemActions } from '@/components/layout/ScopeItemActions'
import { SettingsChoice, SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'
import { agentThreadHref } from '@/components/layout/sidebar-nav'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useScopeItemActions } from '@/hooks/use-scope-item-actions'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { formatAgo } from '@/shared/work/activity'
import { describeWorkEmailStart, formatWorkStartAt } from '@/shared/work/dates'
import { validateWorkDates, validateWorkTitle, WORK_PRIORITIES, WORK_PRIORITY_LABELS, WORK_STATUSES, WORK_STATUS_LABELS } from '@/shared/work/status'
import { useLiveWorkThread, useWorkCommands } from '../lib/use-live-work'
import { useEscapeToClose, useScopeFollowsTask, useWorkTask } from '../lib/use-work-task'
import { isAgentInWorkScope } from '../lib/work-scope'
import { eligibleParents } from '../lib/work-state'
import { useWorkData } from './WorkDataProvider'
import { ActivitySection, ContextSection, DoneWhenSection, ObjectiveSection, Section, WaitingOnSection } from './WorkPeekSections'
import { PanelRowsSkeleton } from './WorkSkeletons'
import { Avatar, PriorityBars, StatusIcon } from './work-ui'
import { WorkMarkdown } from './WorkMarkdown'

function DateField({ label, value, disabled, onChange }: { label: string; value: string | null; disabled: boolean; onChange: (value: string | null) => void }) {
  return (
    <Input
      type="date"
      aria-label={label}
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value || null)}
      className={unstyledInput(`h-7 rounded-lg bg-transparent px-1.5 text-[13px] text-(--muted) outline-none transition-colors [color-scheme:light] hover:text-(--foreground) focus:text-(--foreground) disabled:cursor-default dark:[color-scheme:dark]`)}
    />
  )
}

/** The reviewer's two choices when a task is waiting on them. */
function ReviewCard({ item, disabled, onApprove, onRequestChanges }: { item: WorkItem; disabled: boolean; onApprove: () => void; onRequestChanges: () => void }) {
  return (
    <div className="rounded-[18px] bg-(--settings-group) p-4" data-testid="work-review-card">
      <div className="mb-1 flex items-center gap-2 text-[13px] font-medium text-(--foreground)">
        <StatusIcon status="review" />
        Waiting for your review
      </div>
      <p className="mb-3 text-[13.5px] leading-relaxed text-(--muted)">
        “{item.title}” is ready. Approve it to mark it done, or send it back to keep working.
      </p>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" className="rounded-full" disabled={disabled} onClick={onApprove}>Approve</Button>
        <Button variant="secondary" size="sm" className="rounded-full" disabled={disabled} onClick={onRequestChanges}>Request changes</Button>
      </div>
    </div>
  )
}

/**
 * An agent's proposal, waiting on a person. Approve moves it to Todo and starts the agent; Dismiss archives it, and an
 * optional reason is left as a comment the agent reads next time.
 */
function ProposalCard({ item, agent, onApprove, onDismiss }: {
  item: WorkItem
  agent: WorkPerson | null
  onApprove: () => Promise<unknown>
  onDismiss: (reason: string) => Promise<unknown>
}) {
  const [dismissing, setDismissing] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  const name = agent?.displayName ?? 'An agent'
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try { await action() } catch (caught) { toast.error(caught instanceof Error ? caught.message : 'That did not work.') } finally { setBusy(false) }
  }
  return (
    <div className="rounded-[18px] bg-(--settings-group) p-4" data-testid="work-proposal-card">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-(--foreground)">
        <Avatar person={agent} size={18} />
        {name} proposed this
        <span className="font-normal text-(--muted-light)">· {formatAgo(item.createdAt, now)}</span>
      </div>
      {item.proposal?.reason ? <WorkMarkdown text={item.proposal.reason} className="mb-3" /> : null}
      {dismissing ? (
        <>
          <Textarea
            rows={2}
            autoFocus
            aria-label="Why not"
            maxLength={500}
            placeholder={`Why not? Optional. ${name} will see it.`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mb-2 min-h-14 w-full text-[13px]"
          />
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" className="rounded-full" disabled={busy} onClick={() => void run(() => onDismiss(reason.trim()))}>Dismiss</Button>
            <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={() => { setDismissing(false); setReason('') }}>Cancel</Button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" className="rounded-full" disabled={busy} onClick={() => void run(onApprove)}>Approve</Button>
          <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={() => setDismissing(true)}>Dismiss</Button>
          <span className="flex-1" />
          <span className="hidden text-xs text-(--muted-light) sm:inline">Edit anything above before approving</span>
        </div>
      )}
    </div>
  )
}

/** The task's name, edited in place; it saves when the field is left. */
function PeekTitle({ item, editable, onSave }: { item: WorkItem; editable: boolean; onSave: (title: string) => void }) {
  // The title being typed; null means "show the saved one".
  const [draft, setDraft] = useState<string | null>(null)
  const title = draft ?? item.title
  return (
    <Textarea
      rows={1}
      value={title}
      aria-label="Title"
      disabled={!editable}
      maxLength={200}
      onChange={(event) => setDraft(event.target.value.replace(/\n/g, ' '))}
      onBlur={() => {
        const next = title.trim()
        setDraft(null)
        if (!validateWorkTitle(next) && next !== item.title) onSave(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); event.currentTarget.blur() }
      }}
      className={unstyledTextarea(`block w-full shrink-0 resize-none bg-transparent outline-none [field-sizing:content] disabled:opacity-100 ${PANEL_TITLE}`)}
    />
  )
}

/** The agent thread doing the task: its title, whether its turn is still going, and a link into it. */
function LinkedThreadRow({ item, assignee }: { item: WorkItem; assignee: WorkPerson | null }) {
  const linked = useLiveWorkThread(item.id, assignee?.type === 'agent' || Boolean(item.assignmentExecution))
  const { activeWorkspaceId } = useWorkspace()
  const buildWorkspaceHref = useWorkspaceHref()
  // "Finished · 3m" is read when the panel opens, like the activity times below it.
  const [now] = useState(() => Date.now())
  if (assignee?.type !== 'agent' && !linked) return null
  if (linked === undefined) return <SettingsRow icon={MessageSquare} label="Thread" value={<span className="ui-skeleton-line h-3 w-24 rounded-md" aria-label="Loading thread" />} />
  if (!linked) {
    return <SettingsRow icon={MessageSquare} label="Thread" hint={item.threadId ? 'Continues in the thread it came from'
      : item.blockedBy.length ? 'Starts when dependencies finish' : 'Starts when the agent picks it up'} />
  }
  if (!linked.visible) return <SettingsRow icon={MessageSquare} label="Thread" hint="In the assigner’s thread" />
  const view = assignee?.agentVisibility === 'creator' ? 'personal' : 'workspace'
  const href = agentThreadHref(activeWorkspaceId ? buildWorkspaceHref(activeWorkspaceId, '/app/agents', view) : '/app/agents', linked.agentId, linked.conversationId, view)
  return (
    <SettingsRow
      icon={MessageSquare}
      label={<span data-testid="work-linked-thread">{linked.title}</span>}
      hint={(
        <span className="flex items-center gap-1">
          {linked.state === 'working' ? <><LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden />Working</> : null}
          {linked.state === 'finished' ? <><Check size={12} aria-hidden />Finished · {formatAgo(linked.updatedAt, now)}</> : null}
          {linked.state === 'stopped' ? 'Stopped' : null}
        </span>
      )}
      chevron
      href={href}
    />
  )
}

/** A setting of the task with a page of its own. */
type PeekPage = 'status' | 'owner' | 'reviewer' | 'priority' | 'inside'
const PAGE_TITLES: Record<PeekPage, string> = { status: 'Status', owner: 'Owner', reviewer: 'Reviewer', priority: 'Priority', inside: 'Inside' }

/** Status, owner, reviewer, priority, dates, parent, and the blocked flag. */
function PeekProperties({ item, editable, save, onOpenPage }: { item: WorkItem; editable: boolean; save: (patch: UpdateWorkItemRequest) => void; onOpenPage: (page: PeekPage) => void }) {
  const { byId, people, personByPrincipal } = useWorkData()
  const [dateError, setDateError] = useState<string | null>(null)
  const [now] = useState(() => Date.now())
  const parent = item.parentId ? byId.get(item.parentId) ?? null : null
  const assignee: WorkPerson | null = item.assigneePrincipalId ? personByPrincipal.get(item.assigneePrincipalId) ?? null : null
  const reviewer = item.reviewerUserId ? people.find((person) => person.userId === item.reviewerUserId) ?? null : null
  const opens = (page: PeekPage) => (editable ? { chevron: true, onClick: () => onOpenPage(page) } : {})
  const saveDates = (startDate: string | null, dueDate: string | null) => {
    const problem = validateWorkDates(startDate, dueDate)
    setDateError(problem)
    if (!problem) save({ startDate, dueDate })
  }
  const canStartNow = editable && item.startAt !== null && item.startAt > now && item.status !== 'proposed' && item.status !== 'done' && item.assignmentExecution?.status === 'pending'
  return (
    <>
      <SettingsGroup data-testid="work-properties">
        <SettingsRow leading={<StatusIcon status={item.status} />} label="Status" value={WORK_STATUS_LABELS[item.status]} {...opens('status')} />
        <SettingsRow icon={User} label="Owner" value={assignee ? <><Avatar person={assignee} size={20} /><span className="truncate">{assignee.displayName}</span></> : 'Nobody'} {...opens('owner')} />
        <LinkedThreadRow item={item} assignee={assignee} />
        <SettingsRow icon={UserCheck} label="Reviewer" value={reviewer ? <><Avatar person={reviewer} size={20} /><span className="truncate">{reviewer.displayName}</span></> : 'None'} {...opens('reviewer')} />
        <SettingsRow icon={SignalHigh} label="Priority" value={WORK_PRIORITY_LABELS[item.priority]} {...opens('priority')} />
        <SettingsRow icon={CornerDownRight} label="Inside" value={<span className="truncate">{parent?.title ?? 'Nothing'}</span>} {...opens('inside')} />
      </SettingsGroup>
      <SettingsGroup note={dateError ? <span role="alert" className="text-red-600 dark:text-red-400">{dateError}</span> : undefined}>
        <SettingsRow icon={CalendarDays} label="Start" value={<DateField label="Start date" value={item.startDate} disabled={!editable} onChange={(value) => saveDates(value, item.dueDate)} />} />
        <SettingsRow icon={CalendarCheck2} label="Due" value={<DateField label="Due date" value={item.dueDate} disabled={!editable} onChange={(value) => saveDates(item.startDate, value)} />} />
        {item.startAt !== null ? (
          <SettingsRow
            icon={Clock}
            label="Agent starts"
            hint={<span data-testid="work-starts-at">{formatWorkStartAt(item.startAt, { long: true })}</span>}
            trailing={canStartNow ? <Button variant="ghost" size="sm" className="rounded-full" onClick={() => save({ startAt: null })}>Start now</Button> : undefined}
          />
        ) : null}
        {item.startOnEmail ? (
          <SettingsRow
            icon={Mail}
            label="Starts on email"
            hint={(
              <span data-testid="work-starts-on-email">
                {item.startOnEmail.arrived ? `Arrived from ${item.startOnEmail.arrived.sender || 'Gmail'}, starting now` : describeWorkEmailStart(item.startOnEmail)}
              </span>
            )}
          />
        ) : null}
        <SettingsSwitch icon={TriangleAlert} label="Blocked" name="Blocked" checked={item.blocked} disabled={!editable} onCheckedChange={(blocked) => save({ blocked })} />
      </SettingsGroup>
    </>
  )
}

/** The choices for one setting. Picking one saves it and goes back. */
function PeekPageBody({ page, item, onPick }: { page: PeekPage; item: WorkItem; onPick: (patch: UpdateWorkItemRequest | null) => void }) {
  const { items, people, viewer } = useWorkData()
  if (page === 'status') {
    return (
      <SettingsGroup>
        {/* Only agents propose; a person sees Proposed only on a task that is already a proposal. */}
        {WORK_STATUSES.filter((status) => status !== 'proposed' || item.status === 'proposed').map((status) => (
          <SettingsChoice key={status} leading={<StatusIcon status={status} />} label={WORK_STATUS_LABELS[status]} selected={status === item.status}
            onClick={() => onPick(status === item.status ? null : { status })} />
        ))}
      </SettingsGroup>
    )
  }
  if (page === 'priority') {
    return (
      <SettingsGroup>
        {[...WORK_PRIORITIES].reverse().map((priority) => (
          <SettingsChoice key={priority} leading={<PriorityBars priority={priority} />} label={WORK_PRIORITY_LABELS[priority]} selected={priority === item.priority}
            onClick={() => onPick(priority === item.priority ? null : { priority })} />
        ))}
      </SettingsGroup>
    )
  }
  if (page === 'inside') {
    const options = eligibleParents(item, items)
    return (
      <SettingsGroup note={options.length === 0 ? 'No other tasks here.' : undefined}>
        <SettingsChoice label="Nothing" selected={!item.parentId} onClick={() => onPick(item.parentId ? { parentId: null } : null)} />
        {options.map((option) => (
          <SettingsChoice key={option.id} label={option.title} selected={option.id === item.parentId} onClick={() => onPick(option.id === item.parentId ? null : { parentId: option.id })} />
        ))}
      </SettingsGroup>
    )
  }
  const mine = viewer?.principalId ?? null
  const nameOf = (person: WorkPerson) => `${person.displayName}${person.principalId === mine ? ' (you)' : ''}`
  const humans = people.filter((person) => person.type === 'human' && (item.scope !== 'personal' || person.principalId === mine))
  if (page === 'reviewer') {
    return (
      <SettingsGroup note="Without a reviewer, whoever created the task reviews it.">
        <SettingsChoice leading={<Avatar person={null} size={20} />} label="None" selected={!item.reviewerUserId} onClick={() => onPick(item.reviewerUserId ? { reviewerUserId: null } : null)} />
        {humans.filter((person) => person.userId).map((person) => (
          <SettingsChoice key={person.principalId} leading={<Avatar person={person} size={20} />} label={nameOf(person)} selected={person.userId === item.reviewerUserId}
            onClick={() => onPick(person.userId === item.reviewerUserId ? null : { reviewerUserId: person.userId })} />
        ))}
      </SettingsGroup>
    )
  }
  const choose = (principalId: string | null) => () => onPick(principalId === item.assigneePrincipalId ? null : { assigneePrincipalId: principalId })
  const agents = people.filter((person) => person.type === 'agent' && isAgentInWorkScope(person, item.scope))
  return (
    <>
      <SettingsGroup>
        <SettingsChoice leading={<Avatar person={null} size={20} />} label="Nobody" selected={!item.assigneePrincipalId} onClick={choose(null)} />
      </SettingsGroup>
      {([['People', humans], ['Agents', agents]] as const).map(([title, group]) => group.length > 0 ? (
        <SettingsGroup key={title} title={title}>
          {group.map((person) => (
            <SettingsChoice key={person.principalId} leading={<Avatar person={person} size={20} />} label={nameOf(person)} selected={person.principalId === item.assigneePrincipalId} onClick={choose(person.principalId)} />
          ))}
        </SettingsGroup>
      ) : null)}
    </>
  )
}

/** What the task is waiting for from this person: an answer to an agent's proposal, or their review. */
function PendingAnswer({ item, editable, onClose }: { item: WorkItem; editable: boolean; onClose: () => void }) {
  const { viewer, updateTask, moveTask, personByPrincipal } = useWorkData()
  const { addComment } = useWorkCommands()
  const scopeActions = useScopeItemActions('content', 'work')
  if (item.archivedAt !== null) return null
  if (item.status === 'proposed' && editable) {
    return (
      <ProposalCard
        item={item}
        agent={item.proposal ? personByPrincipal.get(item.proposal.agentPrincipalId) ?? null : null}
        onApprove={() => updateTask(item.id, { status: 'todo' })}
        onDismiss={async (reason) => {
          if (reason) await addComment(item.id, `Dismissed: ${reason}`)
          await scopeActions.archive(item.id)
          onClose()
        }}
      />
    )
  }
  // A named reviewer can answer a review even where they cannot edit the task.
  const mine = viewer !== null && (item.reviewerUserId ?? item.createdBy) === viewer.userId && (editable || item.reviewerUserId === viewer.userId)
  if (item.status !== 'review' || !mine) return null
  return <ReviewCard item={item} disabled={false} onApprove={() => void updateTask(item.id, { status: 'done' })} onRequestChanges={() => void moveTask(item.id, { status: 'progress' })} />
}

/** The panel before there is a task to show, or when there is none. */
function PanelMessage({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <GroupedPanel label="Task" pageKey="message" depth={0} title="" onBack={onClose} onClose={onClose} closeLabel="Close task" className={PANEL_TITLE_PAGE} data-testid="work-peek">
      {children}
    </GroupedPanel>
  )
}

/**
 * The task panel: everything about one task. A person edits it in place; each change saves at once. A task that is
 * archived is read-only, with Restore.
 */
export function WorkPeek({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { item, missing } = useWorkTask(taskId)
  const scopeMatches = useScopeFollowsTask(item)
  const [page, setPage] = useState<PeekPage | null>(null)
  const goBack = () => setPage(null)
  useEscapeToClose(page ? goBack : onClose)

  if (missing) {
    return <PanelMessage onClose={onClose}><div className="px-6 py-10 text-center text-sm text-(--muted)">This task is not available. It may have been deleted, or it belongs to someone else.</div></PanelMessage>
  }
  if (!item || !scopeMatches) {
    return (
      <PanelMessage onClose={onClose}>
        <div className="flex h-[26px] items-center pl-1 pr-12" role="status" aria-label="Loading task"><div className="ui-skeleton-line h-4 w-2/3 rounded-md" aria-hidden /></div>
        <PanelRowsSkeleton rows={5} />
      </PanelMessage>
    )
  }
  return <TaskPanel item={item} page={page} onOpenPage={setPage} onClose={onClose} />
}

function TaskPanel({ item, page, onOpenPage, onClose }: { item: WorkItem; page: PeekPage | null; onOpenPage: (page: PeekPage | null) => void; onClose: () => void }) {
  const { canWork, updateTask } = useWorkData()
  const goBack = () => onOpenPage(null)
  const archived = item.archivedAt !== null
  const editable = !archived && canWork(item)
  const save = (patch: UpdateWorkItemRequest) => void updateTask(item.id, patch)
  const scopedItem = { _id: item.id, userId: item.createdBy, scope: item.scope, archivedAt: item.archivedAt ?? undefined, archivedFromScope: item.archivedFromScope ?? undefined }

  const actions = (
    <ScopeItemActions
      kind="content"
      resource="work"
      item={scopedItem}
      variant="rows"
      label={item.title}
      onChanged={(change) => {
        // The live lists drop an archived task and its subtasks by themselves.
        if (change.action === 'archive') onClose()
      }}
    />
  )
  const showing = editable ? page : null

  return (
    <GroupedPanel label="Task" pageKey={showing ?? 'task'} depth={showing ? 1 : 0} title={showing ? PAGE_TITLES[showing] : item.title} titleAt={PANEL_TITLE_LEAVES_AT}
      onBack={goBack} onClose={onClose} closeLabel="Close task" className={PANEL_TITLE_PAGE} data-testid="work-peek">
      {showing ? <PeekPageBody page={showing} item={item} onPick={(patch) => { if (patch) save(patch); goBack() }} /> : (
        <>
          <PeekTitle item={item} editable={editable} onSave={(title) => save({ title })} />
          {archived ? (
            <>
              <div className="flex items-center gap-2 px-4 text-[13px] text-(--muted)" data-testid="work-archived-note">
                <Undo2 size={14} aria-hidden />
                Archived. Restore it to edit.
              </div>
              {actions}
            </>
          ) : null}
          <PeekProperties item={item} editable={editable} save={save} onOpenPage={onOpenPage} />
          <PendingAnswer item={item} editable={editable} onClose={onClose} />
          <Section title="Objective" hint="The outcome, not the steps">
            <ObjectiveSection value={item.description} editable={editable} onSave={(description) => save({ description })} />
          </Section>
          <WaitingOnSection item={item} editable={editable} onChange={(blockedBy) => save({ blockedBy })} />
          <ContextSection items={item.context} editable={editable} onChange={(context) => save({ context })} />
          <DoneWhenSection items={item.doneWhen} editable={editable} onChange={(doneWhen) => save({ doneWhen })} />
          <ActivitySection taskId={item.id} canComment={!archived && canWork(item)} />
          {archived ? null : actions}
        </>
      )}
    </GroupedPanel>
  )
}
