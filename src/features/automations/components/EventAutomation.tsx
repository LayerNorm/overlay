'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, Mail, Trash2 } from 'lucide-react'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { Button, Switch, Textarea, toast } from '@overlay/ui/primitives'
import { useEventRules, type EventRule } from '@/hooks/use-live-automations'
import { agentThreadHref } from '@/components/layout/sidebar-nav'
import { changeEventRule } from '../lib/event-rule'
import { formatRunTime } from '@/shared/automations/schedule-draft'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { AutomationAvatar } from './AutomationComposerPickers'
import { InlineName } from './AutomationDetailsPanel.parts'

const listHref = '/app/automations?scope=personal'
const results: Record<string, string> = {
  queued: 'Queued', running: 'Reading email', writing: 'Saving draft', drafted: 'Draft saved',
  review: 'Needs review', ignored: 'Skipped', blocked: 'Stopped',
}

export function EventAutomation({ id }: { id: string }) {
  const rules = useEventRules()
  const rule = rules?.find(item => item._id === id)
  return (
    <AppScreenShell header={<AppScreenHeader title={rule?.name ?? 'Gmail reply drafts'}
      breadcrumbs={[{ label: 'Automations', href: listHref }]} />}>
      <AppScreenBody>
        {rule ? <EventSettings key={rule._id} rule={rule} /> : (
          <p role="status" className="text-center text-sm text-(--muted)">
            {rules === undefined ? 'Loading automation…' : rules === null ? 'Could not load automations.' : 'Automation unavailable.'}
          </p>
        )}
      </AppScreenBody>
    </AppScreenShell>
  )
}

export function EventSettings({ rule }: { rule: EventRule }) {
  const router = useRouter()
  const agent = useAgentDirectory().agents?.find(item => item.id === rule.agentId)
  const [editing, setEditing] = useState<{ text: string; updatedAt: number } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = rule.state === 'pending'
  async function change(input: Parameters<typeof changeEventRule>[1]) {
    if (busy) return
    setBusy(true)
    try {
      await changeEventRule(input.instructions && editing ? { ...rule, updatedAt: editing.updatedAt } : rule, input)
      if (input.operation === 'delete') router.push(listHref)
      if (input.instructions) setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the automation.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto max-w-xl space-y-6 px-2 py-5 text-sm text-(--foreground) sm:py-10">
      <div className="flex min-w-0 flex-col items-center gap-2">
        <AutomationAvatar agent={agent} size={56} />
        <InlineName value={rule.name} onCommit={name => void change({ operation: 'edit', name })} />
        <span className="text-xs text-(--muted)">{agent?.name ?? 'Agent'} · Gmail</span>
      </div>
      <div className="flex items-center justify-between gap-4 border-y border-(--border) py-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-medium"><Mail size={15} />New inbox email</p>
          <p className="mt-1 break-all text-xs text-(--muted)">{rule.email}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-(--muted)">
          {pending ? 'Connecting…' : rule.enabled ? 'Active' : 'Paused'}
          <Switch aria-label="Active" checked={rule.enabled} disabled={busy || pending}
            onCheckedChange={next => void change({ operation: next ? 'resume' : 'pause' })} />
        </div>
      </div>
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Reply instructions</h2>
          {!editing && <Button variant="ghost" size="xs" disabled={busy || pending}
            onClick={() => setEditing({ text: rule.instructions, updatedAt: rule.updatedAt })}>Edit</Button>}
        </div>
        {editing ? <>
          <Textarea autoFocus aria-label="Reply instructions" rows={5} maxLength={4000} value={editing.text}
            disabled={busy} onChange={event => setEditing({ ...editing, text: event.target.value })} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
            <Button size="sm" disabled={busy || !editing.text.trim()}
              onClick={() => void change({ operation: 'edit', instructions: editing.text.trim() })}>Save</Button>
          </div>
        </> : <p className="whitespace-pre-wrap break-words leading-6">{rule.instructions}</p>}
        <p className="text-xs leading-5 text-(--muted)">Replies are saved as drafts in Gmail. Nothing is sent automatically.</p>
      </section>
      <section className="border-t border-(--border) pt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Recent runs</h2>
          {rule.conversationId && <Button variant="ghost" size="xs" onClick={() => router.push(
            agentThreadHref('/app/agents', rule.agentId, rule.conversationId!, 'personal'))}>
            Open thread <ArrowUpRight size={13} />
          </Button>}
        </div>
        {rule.recent.length ? <ul>{rule.recent.map(run => (
          <li key={run.id} className="flex justify-between gap-3 py-2 text-xs">
            <span>{results[run.state] ?? run.state}</span>
            <span className="text-(--muted)">{formatRunTime(run.at)}</span>
          </li>
        ))}</ul> : <p className="text-xs text-(--muted)">No runs yet. Drafts and activity will appear in the agent thread.</p>}
      </section>
      <div className="flex flex-wrap items-center gap-2 border-t border-(--border) pt-4">
        {confirm && <>
          <p className="mr-auto text-xs">Delete this automation? Your thread and Gmail drafts will stay.</p>
          <Button variant="ghost" size="xs" onClick={() => setConfirm(false)}>Cancel</Button>
        </>}
        <Button variant="ghost" size="xs" className="text-red-600 dark:text-red-400" disabled={busy}
          onClick={() => confirm ? void change({ operation: 'delete' }) : setConfirm(true)}>
          <Trash2 size={14} />{confirm ? 'Delete' : 'Delete automation'}
        </Button>
      </div>
    </div>
  )
}
