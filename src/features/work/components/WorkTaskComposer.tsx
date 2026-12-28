'use client'

import { forwardRef, useCallback, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import { useConvex } from 'convex/react'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { CalendarDays, GitFork, Plus, Settings, User, X } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger, Textarea } from '@overlay/ui/primitives'
import { unstyledTextarea } from '@overlay/ui/control-reset'
import { useAutosizeTextarea } from '@overlay/ui/hooks'
import { PromptInput, PromptInputBody, PromptInputButton, PromptInputSubmit } from '@overlay/chat-react'
import type { CreateWorkItemRequest, WorkContextRef, WorkItem, WorkPerson } from '@overlay/app-core'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { WORK_LIMITS, WORK_PRIORITIES, WORK_PRIORITY_LABELS } from '@/shared/work/status'
import { composerRequest, emptyComposerDraft, type ComposerDraft } from '../lib/composer-draft'
import { useWorkRoute } from '../lib/use-work-route'
import { useWorkData } from './WorkDataProvider'
import { ComposerAssignee, ComposerDependencies, ComposerPickerButton, ComposerSchedule } from './WorkComposerPickers'
import { WorkComposerContext } from './WorkComposerContext'
import { searchContext } from './WorkPeekSections'

const FIELD = unstyledTextarea('block min-h-8 max-h-40 w-full resize-none overflow-y-auto bg-transparent px-0.5 py-1 text-sm leading-6 text-(--foreground) outline-none placeholder:text-(--muted-light)')

/** The message box of chat and agent threads: + and send in the bottom corners with the text between them, and everything else in the row under it. */
function ComposerFrame({ above, add, field, submit, below, hidden, testId }: {
  above?: ReactNode; add: ReactNode; field: ReactNode; submit: ReactNode; below: ReactNode; hidden?: boolean; testId?: string
}) {
  return <div className="composer-fade shrink-0 px-3 pb-3 sm:px-4 sm:pb-4" aria-hidden={hidden || undefined} data-testid={testId}>
    <div className="composer-dock @container/work-composer mx-auto w-full min-w-0 max-w-4xl">
      {above}
      <PromptInput><PromptInputBody className="flex items-end gap-1 p-1.5!">
        {add}<div className="min-w-0 flex-1 pl-0.5">{field}</div>{submit}
      </PromptInputBody></PromptInput>
      <div data-composer-below className="mt-1.5 flex min-h-6 min-w-0 items-center gap-0.5 px-1">{below}</div>
    </div>
  </div>
}

export interface WorkTaskComposerHandle { focus(): void }

export function WorkTaskSettings({ draft, disabled, onChange }: {
  draft: ComposerDraft
  disabled?: boolean
  onChange(value: Partial<ComposerDraft>): void
}) {
  return <div className="grid gap-3">
    <h3 className="text-sm font-medium">Task settings</h3>
    <div role="group" aria-label="Status" className="grid gap-1.5"><span className="text-xs text-(--muted)">Status</span><div className="flex flex-wrap gap-1">{(['backlog', 'todo'] as const).map(status => <Button key={status} type="button" size="sm" className="h-7 px-2 text-xs" variant={draft.status === status ? 'secondary' : 'ghost'} aria-pressed={draft.status === status} disabled={disabled} onClick={() => onChange({ status })}>{status === 'todo' ? 'Todo' : 'Backlog'}</Button>)}</div></div>
    <div role="group" aria-label="Priority" className="grid gap-1.5"><span className="text-xs text-(--muted)">Priority</span><div className="flex flex-wrap gap-1">{WORK_PRIORITIES.map(priority => <Button key={priority} type="button" size="sm" className="h-7 px-2 text-xs" variant={draft.priority === priority ? 'secondary' : 'ghost'} aria-pressed={draft.priority === priority} disabled={disabled} onClick={() => onChange({ priority })}>{WORK_PRIORITY_LABELS[priority]}</Button>)}</div></div>
  </div>
}

type ComposerProps = {
  disabled?: boolean
  people: readonly WorkPerson[]
  tasks: readonly WorkItem[]
  scope: PanelScope
  principalId: string | null
  search(query: string): Promise<WorkContextRef[]>
  createTask(input: Omit<CreateWorkItemRequest, 'scope'>): Promise<WorkItem | null>
}

type FailedSubmission = { id: number; draft: ComposerDraft; retrying: boolean }

export const WorkTaskComposerForm = forwardRef<WorkTaskComposerHandle, ComposerProps>(function WorkTaskComposerForm({ disabled, people, tasks, scope, principalId, createTask, search }, ref) {
  const [draft, setDraft] = useState(emptyComposerDraft)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [error, setError] = useState('')
  const [failedSubmissions, setFailedSubmissions] = useState<FailedSubmission[]>([])
  const input = useRef<HTMLTextAreaElement>(null)
  const pendingDrafts = useRef(new WeakSet<ComposerDraft>())
  const retryingSubmissions = useRef(new Set<number>())
  const nextFailedSubmissionId = useRef(0)
  const locked = Boolean(disabled)
  useAutosizeTextarea(input, draft.text)
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), [])
  const patch = (value: Partial<ComposerDraft>) => { setDraft(current => ({ ...current, ...value })); setError('') }
  const assignee = people.find(person => person.principalId === draft.assigneePrincipalId)

  // Keep the composer available while each request completes; failed submissions remain independent of the current draft.
  async function submit() {
    if (locked || pendingDrafts.current.has(draft)) return
    const request = composerRequest(draft)
    if (!request.input) { setError(request.error); return }
    const submitted = {
      ...draft,
      blockedBy: [...draft.blockedBy],
      context: draft.context.map(context => ({ ...context })),
    }
    pendingDrafts.current.add(draft)
    setDraft(emptyComposerDraft())
    setSettingsOpen(false)
    setError('')
    input.current?.focus()
    let created: WorkItem | null
    try {
      created = await createTask(request.input)
    } catch {
      created = null
    }
    pendingDrafts.current.delete(draft)
    if (created) return
    const failed = { id: nextFailedSubmissionId.current++, draft: submitted, retrying: false }
    setFailedSubmissions(current => [...current, failed].sort((a, b) => a.id - b.id))
  }

  async function retryFailedSubmission(submission: FailedSubmission) {
    if (locked || submission.retrying || retryingSubmissions.current.has(submission.id)) return
    const request = composerRequest(submission.draft)
    if (!request.input) return
    retryingSubmissions.current.add(submission.id)
    setFailedSubmissions(current => current.map(item => item.id === submission.id ? { ...item, retrying: true } : item))
    let created: WorkItem | null
    try {
      created = await createTask(request.input)
    } catch {
      created = null
    }
    retryingSubmissions.current.delete(submission.id)
    if (created) {
      setFailedSubmissions(current => current.filter(item => item.id !== submission.id))
      return
    }
    setFailedSubmissions(current => current.map(item => item.id === submission.id ? { ...item, retrying: false } : item))
  }

  return <ComposerFrame testId="work-task-composer"
    above={error || failedSubmissions.length ? <div className="mb-2 grid gap-2">
      {failedSubmissions.map(submission => {
        const title = submission.draft.text.split(/\r?\n/, 1)[0]?.trim() || 'Untitled task'
        return <div key={submission.id} className="flex items-center justify-between gap-3 rounded-[14px] bg-(--soft-group) px-3 py-2">
          <p role="alert" className="min-w-0 text-xs text-red-600 dark:text-red-400">Couldn’t add “{title}”. Retry with your saved draft and settings.</p>
          <Button type="button" variant="secondary" size="sm" disabled={locked || submission.retrying} aria-label={`${submission.retrying ? 'Retrying' : 'Retry'} ${title}`} onClick={() => void retryFailedSubmission(submission)}>{submission.retrying ? 'Retrying…' : 'Retry'}</Button>
        </div>
      })}
      {error ? <p role="alert" className="px-3 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </div> : null}
    add={<WorkComposerContext search={search} disabled={locked || draft.context.length >= WORK_LIMITS.contextItems} onAdd={context => patch({ context: [...draft.context.filter(item => item.type !== context.type || item.id !== context.id), context] })} />}
    field={<>
      {draft.context.length ? <div className="flex flex-wrap gap-1.5 pt-0.5 pb-1">{draft.context.map((context, index) => <Button key={`${context.type}:${context.id}`} type="button" variant="secondary" size="sm" className="h-7 max-w-full rounded-full px-2.5 text-xs" disabled={locked} aria-label={`Remove ${context.label}`} onClick={() => patch({ context: draft.context.filter((_, i) => i !== index) })}><span className="truncate">{context.label}</span><X size={12} /></Button>)}</div> : null}
      <Textarea ref={input} rows={1} aria-label="Describe a task" placeholder="Describe a task" value={draft.text} disabled={locked} onChange={event => patch({ text: event.target.value })}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }}
        className={FIELD} />
    </>}
    submit={<PromptInputSubmit className="size-8" aria-label="Add task" status="ready" disabled={locked || !draft.text.trim()} onClick={() => void submit()} />}
    below={<>
      <ComposerAssignee people={people} scope={scope} principalId={principalId} value={draft.assigneePrincipalId} onChange={assigneePrincipalId => patch({ assigneePrincipalId })} disabled={locked} />
      <ComposerSchedule draft={draft} onChange={patch} disabled={locked} />
      <ComposerDependencies tasks={tasks} value={draft.blockedBy} onChange={blockedBy => patch({ blockedBy })} disabled={locked} />
      <Popover open={settingsOpen && !locked} onOpenChange={setSettingsOpen}>
        <PopoverTrigger asChild><Button variant="ghost" size="icon-xs" aria-label="Task settings" title="Task settings" disabled={locked}><Settings size={12} strokeWidth={1.75} className="size-3" /></Button></PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-72 max-w-[calc(100vw-2rem)] p-3" aria-label="Task settings">
          <WorkTaskSettings draft={draft} disabled={locked} onChange={patch} />
        </PopoverContent>
      </Popover>
      {assignee?.type === 'agent' && draft.blockedBy.length ? <span className="ml-auto truncate pl-2 text-[11px] text-(--muted-light) @max-[520px]/work-composer:hidden">Starts when dependencies finish</span> : null}
    </>} />
})

export const WorkTaskComposer = forwardRef<WorkTaskComposerHandle, { disabled?: boolean }>(function WorkTaskComposer({ disabled }, ref) {
  const { people, items, viewer, createTask } = useWorkData()
  const { scope } = useWorkRoute()
  const convex = useConvex()
  const { activeWorkspaceId } = useWorkspace()
  const search = useCallback((query: string) => activeWorkspaceId ? searchContext(convex, activeWorkspaceId, query) : Promise.resolve([]), [activeWorkspaceId, convex])
  return <WorkTaskComposerForm key={`${activeWorkspaceId}:${scope}`} ref={ref} disabled={disabled} people={people} tasks={items} scope={scope} principalId={viewer?.principalId ?? null} createTask={createTask} search={search} />
})

/** The composer as it looks before Work's data loads: the same box and row, disabled. Used by loading skeletons. */
export function WorkComposerPlaceholder() {
  return <ComposerFrame hidden
    add={<PromptInputButton aria-label="Add context" className="size-8!" disabled tabIndex={-1}><Plus size={18} strokeWidth={1.75} /></PromptInputButton>}
    field={<Textarea rows={1} tabIndex={-1} aria-label="Describe a task" placeholder="Describe a task" disabled readOnly className={FIELD} />}
    submit={<PromptInputSubmit className="size-8" aria-label="Add task" status="ready" disabled tabIndex={-1} />}
    below={<>
      <ComposerPickerButton label="Assignee" icon={<User size={12} strokeWidth={1.75} />} disabled tabIndex={-1} />
      <ComposerPickerButton label="Schedule" icon={<CalendarDays size={12} strokeWidth={1.75} />} disabled tabIndex={-1} />
      <ComposerPickerButton label="Depends on" icon={<GitFork size={12} strokeWidth={1.75} />} disabled tabIndex={-1} />
      <Button variant="ghost" size="icon-xs" aria-label="Task settings" disabled tabIndex={-1}><Settings size={12} strokeWidth={1.75} className="size-3" /></Button>
    </>} />
}
