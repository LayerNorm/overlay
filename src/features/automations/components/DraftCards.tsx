'use client'

import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronsUpDown } from 'lucide-react'
import type { AutomationSchedule, AutomationSummary } from '@overlay/app-core'
import { automationHref } from '@overlay/app-core/automations'
import type { DraftModalState } from '@overlay/chat-core'
import { Fold, type DraftCardProps } from '@overlay/chat-react'
import { FileText, Workflow } from '@overlay/ui/icons'
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Swap, Switch, Textarea, toast } from '@overlay/ui/primitives'
import { useLiveAutomations } from '@/hooks/use-live-automations'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { computeNextRunAt } from '@/shared/automations/schedule'
import { newItemScope } from '@/shared/workspaces/panel-scope'
import { browserTimeZone, formatRunTime, otherClockLabel, scheduleDraftFromSchedule, scheduleFromDraft, scheduleLabel, type ScheduleDraft } from '@/shared/automations/schedule-draft'
import { patchAutomation } from '../lib/patch-automation'
import { rememberCreated, rememberedCreated } from '../lib/created-drafts'
import { AgentOptions, AutomationAvatar, ScheduleFields, useAutomationAgents } from './AutomationComposerPickers'
import { useThreadAgentId } from '@/components/providers/ThreadAgentProvider'

/** How long "Created" shows before the card turns into the live automation. */
const CREATED_MS = 900

type AutomationForm = { name: string; instructions: string; schedule: ScheduleDraft; agentId: string | null }

function Card({ icon, title, detail, aside, children, actions }: {
  icon: ReactNode
  title: string
  detail: ReactNode
  aside?: ReactNode
  children: ReactNode
  actions: ReactNode
}) {
  return (
    <section aria-label={title} className="draft-card">
      <header className="draft-card-part flex items-center gap-3">
        <span className="grid size-[38px] shrink-0 place-items-center rounded-full bg-(--soft-press)">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] leading-[21px] font-semibold">{title}</h3>
          <div className="relative text-[13px] leading-[18px] text-(--muted)">{detail}</div>
        </div>
        {aside}
      </header>
      <div className="draft-card-part">{children}</div>
      <div className="draft-card-part draft-card-actions">{actions}</div>
    </section>
  )
}

function Field({ label, top = false, children }: { label: string; top?: boolean; children: ReactNode }) {
  return (
    <div className={`draft-card-field ${top ? 'items-start' : 'items-center'}`}>
      <span className={`w-[78px] shrink-0 text-(--muted) ${top ? 'pt-[11px]' : ''}`}>{label}</span>
      {children}
    </div>
  )
}

function FieldPicker({ label, value, width, children }: { label: string; value: ReactNode; width: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" type="button" aria-label={label} className="-ml-[9px] h-[30px] min-w-0 gap-1.5 rounded-full px-[9px] text-sm font-normal text-(--foreground) hover:bg-(--soft-press)">
          {value}<ChevronsUpDown size={13} aria-hidden className="shrink-0 text-(--muted-light)" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className={`max-w-[calc(100vw-2rem)] p-1 ${width}`}>{children(() => setOpen(false))}</PopoverContent>
    </Popover>
  )
}

const FIELD_INPUT = 'h-11 min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent'

function sameForm(left: AutomationForm, right: AutomationForm): boolean {
  return left.name === right.name && left.instructions === right.instructions && JSON.stringify(left.schedule) === JSON.stringify(right.schedule)
}

type AutomationDraft = Extract<DraftModalState, { kind: 'automation' }>['draft']

const saysWhy = (error: unknown, otherwise: string) => (error instanceof Error && error.message ? error.message : otherwise)

/** The automation made from this draft: by this card, on another device, or by the agent once told to. */
function useCreatedAutomation(toolKey: string, draft: AutomationDraft) {
  const rows = useLiveAutomations(undefined)
  const [createdId, setCreatedId] = useState(() => rememberedCreated(toolKey))
  const automation: AutomationSummary | null = rows?.find((row) => row._id === createdId)
    ?? rows?.find((row) => row.name === draft.name && row.instructions === draft.instructions) ?? null
  const remember = (id: string) => { rememberCreated(toolKey, id); setCreatedId(id) }
  return { automation, loading: rows === undefined, remember }
}

function useCreateAutomation(remember: (id: string) => void) {
  const scope = usePanelScope()
  const [phase, setPhase] = useState<'idle' | 'creating' | 'created'>('idle')
  const [settled, setSettled] = useState(false)
  const create = async (form: AutomationForm, description: string, timeZone: string, agentId: string | undefined) => {
    if (phase !== 'idle') return false
    setPhase('creating')
    try {
      const created = await overlayAppClient.automations.create({
        name: form.name.trim(),
        description,
        instructions: form.instructions.trim(),
        schedule: scheduleFromDraft(form.schedule),
        timezone: timeZone,
        enabled: true,
        scope: newItemScope(scope),
        ...(agentId ? { agentId } : {}),
      })
      if (!created.id) throw new Error(created.error || 'Could not create the automation.')
      remember(created.id)
      setPhase('created')
      window.setTimeout(() => setSettled(true), CREATED_MS)
      return true
    } catch (error) {
      setPhase('idle')
      toast.error(saysWhy(error, 'Could not create the automation.'))
      return false
    }
  }
  return { phase, create, showsLive: phase === 'idle' || (phase === 'created' && settled) }
}

function AutomationFields({ form, agents, agentFixed, timeZone, onChange }: {
  form: AutomationForm
  agents: ReturnType<typeof useAutomationAgents>
  agentFixed: boolean
  timeZone: string
  onChange: (patch: Partial<AutomationForm>) => void
}) {
  const agent = agents.find((entry) => entry.id === form.agentId) ?? null
  const agentName = <><AutomationAvatar agent={agent} size={18} /><span className="truncate">{agent?.name ?? 'Overlay'}</span></>
  return (
    <div className="pt-3.5">
      <Field label="Name"><Input aria-label="Name" value={form.name} maxLength={200} onChange={(event) => onChange({ name: event.target.value })} className={FIELD_INPUT} /></Field>
      <Field label="Repeats">
        <FieldPicker label="Repeats" value={<span className="truncate">{scheduleLabel(form.schedule)}{otherClockLabel(form.schedule, timeZone)}</span>} width="w-64">
          {() => <ScheduleFields value={form.schedule} timeZone={timeZone} onChange={(schedule) => onChange({ schedule })} />}
        </FieldPicker>
      </Field>
      <Field label="Agent">
        {/* An automation keeps the agent it was made for. */}
        {agentFixed ? <span className="flex min-w-0 items-center gap-1.5 text-sm">{agentName}</span> : (
          <FieldPicker label="Agent" value={agentName} width="w-56">
            {(close) => <AgentOptions agents={agents} value={form.agentId} onChange={(agentId) => { onChange({ agentId }); close() }} />}
          </FieldPicker>
        )}
      </Field>
      <Field label="What to do" top>
        <Textarea aria-label="What to do" value={form.instructions} onChange={(event) => onChange({ instructions: event.target.value })}
          className="field-sizing-content max-h-80 min-h-16 flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-[11px] text-sm leading-[21px] shadow-none focus-visible:ring-0 dark:bg-transparent" />
      </Field>
    </div>
  )
}

function DraftActions({ phase, editing, disabled, onCreate, onEdit }: {
  phase: 'idle' | 'creating' | 'created'
  editing: boolean
  disabled: boolean
  onCreate: () => void
  onEdit: () => void
}) {
  return (
    <>
      <Button key="create" variant="ghost" type="button" data-phase={phase} className="draft-card-primary" disabled={disabled || phase !== 'idle'} onClick={onCreate}>
        {phase === 'created' ? <><Check size={15} aria-hidden />Created</> : phase === 'creating' ? 'Creating…' : 'Create automation'}
      </Button>
      {phase === 'idle' ? (
        <Button key="edit" variant="ghost" type="button" className={editing ? 'draft-card-quiet' : 'draft-card-button'} onClick={onEdit}>
          {editing ? 'Close editing' : 'Edit'}
        </Button>
      ) : null}
    </>
  )
}

function LiveActions({ automation, editing, disabled, busy, setBusy, onEdit, onSave }: {
  automation: AutomationSummary
  editing: boolean
  disabled: boolean
  busy: boolean
  setBusy: (busy: boolean) => void
  onEdit: (editing: boolean) => void
  onSave: () => void
}) {
  const router = useRouter()
  const buildHref = useWorkspaceHref()
  const open = (conversationId = automation.conversationId) => router.push(buildHref(null, automationHref({ ...automation, conversationId })))
  const runNow = async () => {
    setBusy(true)
    try {
      open((await overlayAppClient.automations.runDurable(automation._id)).conversationId)
    } catch (error) {
      toast.error(saysWhy(error, 'Could not start a run.'))
    } finally {
      setBusy(false)
    }
  }
  if (editing) return (
    <>
      <Button key="save" variant="ghost" type="button" className="draft-card-button" disabled={disabled} onClick={onSave}>Save</Button>
      <Button key="cancel" variant="ghost" type="button" className="draft-card-quiet" onClick={() => onEdit(false)}>Cancel</Button>
    </>
  )
  return (
    <>
      <Button key="run" variant="ghost" type="button" className="draft-card-button" disabled={busy} onClick={() => void runNow()}>Run now</Button>
      <Button key="open" variant="ghost" type="button" className="draft-card-button" onClick={() => open()}>Open</Button>
      <Button key="change" variant="ghost" type="button" className="draft-card-quiet" onClick={() => onEdit(true)}>Edit</Button>
    </>
  )
}

const inSentence = (when: string) => when.replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase())

function runLabel(live: AutomationSummary | null, form: AutomationForm, timeZone: string, now: number): string {
  if (!live) return `First run ${inSentence(formatRunTime(computeNextRunAt(scheduleFromDraft(form.schedule), now, timeZone), now))}`
  if (live.enabled === false) return 'Paused'
  return live.nextRunAt ? `Next run ${inSentence(formatRunTime(live.nextRunAt, now))}` : ''
}

function formOf(live: AutomationSummary, draft: AutomationDraft, timeZone: string): AutomationForm {
  return {
    name: live.name ?? draft.name,
    instructions: live.instructions ?? draft.instructions,
    schedule: scheduleDraftFromSchedule(live.schedule, timeZone),
    agentId: live.agentId ?? null,
  }
}

function LiveSwitch({ automation, name, busy, setBusy }: { automation: AutomationSummary; name: string; busy: boolean; setBusy: (busy: boolean) => void }) {
  const toggle = async (enabled: boolean) => {
    setBusy(true)
    await patchAutomation({ automationId: automation._id, action: enabled ? 'resume' : 'pause' }, enabled ? 'Could not turn the automation on.' : 'Could not pause the automation.')
    setBusy(false)
  }
  return <Switch className="draft-card-in" checked={automation.enabled !== false} disabled={busy} aria-label={`${name} is on`} onCheckedChange={(next) => void toggle(next)} />
}

function AutomationDraftCard({ toolKey, draft, output }: { toolKey: string; draft: AutomationDraft; output: DraftCardProps['output'] }) {
  const agents = useAutomationAgents()
  const threadAgentId = useThreadAgentId()
  const { automation, loading, remember } = useCreatedAutomation(toolKey, draft)
  const { phase, create, showsLive } = useCreateAutomation(remember)
  const [now] = useState(() => Date.now())
  const [draftTimeZone] = useState(() => (typeof output.timezone === 'string' ? output.timezone : browserTimeZone()))
  const [form, setForm] = useState<AutomationForm>(() => ({
    name: draft.name,
    instructions: draft.instructions,
    // A draft from before the card kept local time only has the UTC one.
    schedule: scheduleDraftFromSchedule((output.schedule ?? draft.schedule) as AutomationSchedule, draftTimeZone),
    agentId: threadAgentId,
  }))
  const [edited, setEdited] = useState<AutomationForm | null>(null)
  const [busy, setBusy] = useState(false)

  // "Created" shows for a moment, and until the new automation is in the live list.
  const live = showsLive ? automation : null
  const timeZone = live?.timezone || draftTimeZone
  const saved = live ? formOf(live, draft, timeZone) : form
  const shown = edited ?? saved
  const agent = agents.find((entry) => entry.id === shown.agentId) ?? null
  const editing = edited !== null
  const incomplete = !shown.name.trim() || !shown.instructions.trim()
  const change = (patch: Partial<AutomationForm>) => {
    const next = { ...shown, ...patch }
    setEdited(next)
    if (!live) setForm(next)
  }
  const save = async () => {
    if (!live || !edited) return
    setBusy(true)
    const ok = sameForm(edited, saved) || await patchAutomation({
      automationId: live._id,
      name: edited.name.trim(),
      instructions: edited.instructions.trim(),
      schedule: scheduleFromDraft(edited.schedule),
      timezone: timeZone,
    }, 'Could not save the automation.')
    setBusy(false)
    if (ok) setEdited(null)
  }
  const when = runLabel(live, shown, timeZone, now)
  const summary = `${scheduleLabel(shown.schedule)}${otherClockLabel(shown.schedule, timeZone)} · ${agent?.name ?? 'Overlay'}`
  return (
    <Card
      icon={<Workflow size={19} aria-hidden />}
      title={shown.name || draft.name}
      detail={<Swap id={summary} distance={7} whole><p className="truncate">{summary}</p></Swap>}
      aside={live ? <LiveSwitch automation={live} name={shown.name} busy={busy} setBusy={setBusy} /> : null}
      actions={(
        <>
          {live ? (
            <LiveActions automation={live} editing={editing} disabled={busy || incomplete} busy={busy} setBusy={setBusy}
              onEdit={(next) => setEdited(next ? saved : null)} onSave={() => void save()} />
          ) : (
            <DraftActions phase={phase} editing={editing} disabled={incomplete || loading} onEdit={() => setEdited(editing ? null : form)}
              onCreate={() => { void create(shown, draft.description, timeZone, agent?.id).then((ok) => { if (ok) setEdited(null) }) }} />
          )}
          {when ? <span className="draft-card-when">{when}</span> : null}
        </>
      )}
    >
      <Fold open={!editing}><p className="line-clamp-6 pt-3 text-sm leading-[22px] whitespace-pre-line">{shown.instructions}</p></Fold>
      <Fold open={editing}><AutomationFields form={shown} agents={agents} agentFixed={Boolean(live)} timeZone={timeZone} onChange={change} /></Fold>
    </Card>
  )
}

function SkillDraftCard({ toolKey, draft }: { toolKey: string; draft: Extract<DraftModalState, { kind: 'skill' }>['draft'] }) {
  const [phase, setPhase] = useState<'idle' | 'saving' | 'saved'>(() => (rememberedCreated(toolKey) ? 'saved' : 'idle'))
  const [open, setOpen] = useState(false)
  const save = async () => {
    setPhase('saving')
    try {
      const response = await overlayAppClient.skills.createResponse({ name: draft.name, description: draft.description, instructions: draft.instructions, enabled: true })
      const payload = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not save the skill.')
      rememberCreated(toolKey, 'skill')
      setPhase('saved')
    } catch (error) {
      setPhase('idle')
      toast.error(saysWhy(error, 'Could not save the skill.'))
    }
  }
  return (
    <Card
      icon={<FileText size={19} aria-hidden />}
      title={draft.name}
      detail="Skill"
      actions={(
        <>
          <Button variant="ghost" type="button" data-phase={phase === 'saved' ? 'created' : phase} className="draft-card-primary" disabled={phase !== 'idle'} onClick={() => void save()}>
            {phase === 'saved' ? <><Check size={15} aria-hidden />Saved</> : phase === 'saving' ? 'Saving…' : 'Save skill'}
          </Button>
          <Button variant="ghost" type="button" aria-expanded={open} className="draft-card-button" onClick={() => setOpen(!open)}>{open ? 'Hide instructions' : 'Show instructions'}</Button>
        </>
      )}
    >
      <p className="pt-3 text-sm leading-[22px]">{draft.description}</p>
      <Fold open={open}><p className="max-h-80 overflow-y-auto pt-3 text-[13px] leading-5 whitespace-pre-line text-(--muted)">{draft.instructions}</p></Fold>
    </Card>
  )
}

/** What a reply shows for an automation or skill an agent drafted, on every surface (`DraftCardProvider`). */
export function DraftCard({ toolKey, state, output }: DraftCardProps) {
  return state.kind === 'automation'
    ? <AutomationDraftCard toolKey={toolKey} draft={state.draft} output={output} />
    : <SkillDraftCard toolKey={toolKey} draft={state.draft} />
}
