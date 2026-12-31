'use client'

import { useState, type CSSProperties } from 'react'
import {
  ChevronDown, ChevronRight, ExternalLink, FileText, GitCompare, GitMerge, GitPullRequest, GitPullRequestClosed,
  GitPullRequestDraft, ListChecks, type LucideIcon,
} from 'lucide-react'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { Button } from '@overlay/ui/primitives'
import { RunPlan } from '@overlay/chat-react/exchange'
import { useThreadActivity, type PagedThreadActivity } from '../lib/useThreadActivity'
import type { ReplyPlan } from '@/shared/agents/thread-steps'
import { SettingsEmpty, SettingsGroup } from '@/components/layout/SettingsList'

function ShowMore({ pager, label }: { pager: PagedThreadActivity['olderCalls']; label: string }) {
  const { hasMore, loading, load: onLoad } = pager
  if (!hasMore) return null
  return (
    <Button variant="ghost" size="xs" className="self-start text-xs text-(--muted)" disabled={loading} onClick={onLoad}>
      {loading ? 'Loading…' : label}
    </Button>
  )
}

function ActivityError({ error }: { error: string | null }) {
  return error ? <p role="alert" className="px-1 text-[12px] text-destructive">{error}</p> : null
}

export function LineCounts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 text-[13px] tabular-nums">
      <span className="text-green-700 dark:text-green-400">+{added}</span>{' '}
      <span className="text-red-600 dark:text-red-400">−{removed}</span>
    </span>
  )
}

function settled(plan: ReplyPlan) {
  return plan.steps.filter(step => step.status === 'done' || step.status === 'skipped').length
}

/** Where a plan stands, for its settings row. */
export function planState(plan: ReplyPlan) {
  const done = settled(plan)
  return done === plan.steps.length ? 'Done' : `${done} of ${plan.steps.length} done`
}

/** An earlier reply's plan, folded to its time and how much of it was done. */
function EarlierPlan({ plan }: { plan: ReplyPlan }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="settings-row">
      <Button variant="ghost" type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="h-[46px] w-full justify-start gap-2 rounded-none px-4 text-sm font-normal text-(--muted) hover:bg-(--settings-press)">
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <span className="truncate">{replyLabel(plan)}</span>
        <span className="ml-auto shrink-0 text-xs text-(--muted)">{`${settled(plan)} of ${plan.steps.length} done`}</span>
      </Button>
      {open ? <div className="px-4 pb-3"><RunPlan steps={plan.steps} phase={plan.phase} /></div> : null}
    </div>
  )
}

const replyTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const replyLabel = (plan: ReplyPlan) => plan.createdAt === undefined ? 'Earlier plan' : `${replyTime.format(plan.createdAt)} reply`

/** Each plan in the thread, newest first. */
export function ProgressPanel({ agentName }: { agentName: string }) {
  const { plans, error, olderCalls } = useThreadActivity()
  const [latest, ...earlier] = plans
  if (!latest && !olderCalls.hasMore && !error) {
    return <SettingsEmpty icon={ListChecks} title="No plans yet" body={`The plans ${agentName} makes in this thread show up here.`} />
  }
  return (
    <>
      <ActivityError error={error} />
      {latest ? (
        <SettingsGroup title={latest.createdAt === undefined ? undefined : replyLabel(latest)}>
          <div className="px-4 py-2"><RunPlan steps={latest.steps} phase={latest.phase} /></div>
        </SettingsGroup>
      ) : null}
      {earlier.length ? (
        <SettingsGroup title="Earlier">
          {earlier.map(plan => <EarlierPlan key={plan.messageId ?? plan.steps.map(step => step.id).join()} plan={plan} />)}
        </SettingsGroup>
      ) : null}
      <ShowMore pager={olderCalls} label="Show earlier plans" />
    </>
  )
}

const ROW_INSET = { '--settings-inset': '45px' } as CSSProperties

const PR_STATE: Record<WorkspaceThreadPullRequest['state'], { label: string; color: string; icon: LucideIcon }> = {
  draft: { label: 'Draft', color: 'text-(--muted)', icon: GitPullRequestDraft },
  open: { label: 'Open', color: 'text-green-700 dark:text-green-400', icon: GitPullRequest },
  merged: { label: 'Merged', color: 'text-purple-600 dark:text-purple-400', icon: GitMerge },
  closed: { label: 'Closed', color: 'text-orange-700 dark:text-orange-400', icon: GitPullRequestClosed },
}

/** The thread's pull requests and the files it changed on its computer, with line counts. */
export function ChangesPanel({ pullRequests }: { pullRequests: readonly WorkspaceThreadPullRequest[] }) {
  const { edits, totals, error, moreEdits } = useThreadActivity()
  if (pullRequests.length === 0 && edits.length === 0 && !moreEdits.hasMore && !error) {
    return <SettingsEmpty icon={GitCompare} title="No changes yet" body="Files this thread edits and its pull requests show up here." />
  }
  const files = totals?.files ?? edits.length
  const added = totals?.added ?? edits.reduce((sum, edit) => sum + edit.added, 0)
  const removed = totals?.removed ?? edits.reduce((sum, edit) => sum + edit.removed, 0)
  return (
    <>
      {pullRequests.length ? (
        <SettingsGroup title={pullRequests.length === 1 ? 'Pull request' : 'Pull requests'}>
          {pullRequests.map((pr) => {
            const { icon: Icon, color, label } = PR_STATE[pr.state]
            return (
              <Button key={`${pr.owner}/${pr.repo}#${pr.number}`} asChild variant="ghost" style={ROW_INSET}
                className="settings-row h-auto w-full items-start justify-start gap-3 whitespace-normal rounded-none px-4 py-3 text-left font-normal hover:bg-(--settings-press)">
                <a href={`https://github.com/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/pull/${pr.number}`}
                  target="_blank" rel="noopener noreferrer" title="Open on GitHub">
                  <Icon className={`mt-0.5 size-[17px] shrink-0 ${color}`} strokeWidth={1.75} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-5 text-(--foreground)">{pr.title || `Pull request #${pr.number}`}</span>
                    <span className="mt-0.5 block truncate text-xs text-(--muted)">
                      {pr.owner}/{pr.repo} #{pr.number} · <span className={color}>{label}</span>
                    </span>
                  </span>
                  <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-(--muted)" aria-hidden />
                </a>
              </Button>
            )
          })}
        </SettingsGroup>
      ) : null}
      {edits.length ? (
        <SettingsGroup title={`${files}${!totals && moreEdits.hasMore ? '+' : ''} ${files === 1 ? 'file' : 'files'} changed`}
          meta={<LineCounts added={added} removed={removed} />}>
          <ul>
            {edits.map((edit) => (
              <li key={edit.path} title={edit.path} style={ROW_INSET} className="settings-row flex min-h-[46px] items-center gap-3 px-4 py-2 text-[13px]">
                <FileText className="size-[17px] shrink-0 text-(--muted)" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate text-left text-(--foreground) [direction:rtl]">{edit.path}</span>
                <LineCounts added={edit.added} removed={edit.removed} />
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ) : null}
      <ActivityError error={error} />
      <ShowMore pager={moreEdits} label={totals ? 'Show more files' : 'Show earlier work'} />
    </>
  )
}
