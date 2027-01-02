'use client'
import { unstyledButton } from '@overlay/ui/control-reset'

import { useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, Bot, CircleAlert, CornerDownRight, MessageSquare, RotateCcw } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { Fold } from '@/components/layout/Fold'
import { GroupedPanel, PANEL_TITLE, PANEL_TITLE_LEAVES_AT, PANEL_TITLE_PAGE } from '@/components/layout/GroupedPanel'
import { SettingsGroup, SettingsRow } from '@/components/layout/SettingsList'
import { assignmentThreadHref } from '@/components/layout/sidebar-nav'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import type { AssignmentExecution } from '@/shared/work/assignment-execution'
import { assignmentWorkState, type AssignmentGlyph } from '@/shared/work/assignment-state'
import { useEscapeToClose } from '../lib/use-work-task'
import { WorkGroupRows, WorkGroupTitle } from './WorkList'
import { Avatar, StatusIcon, Tag } from './work-ui'
import { WorkMarkdown } from './WorkMarkdown'
import { PanelRowsSkeleton } from './WorkSkeletons'

/** The task status glyph, or an alert for a run that failed. */
export function AssignmentGlyphIcon({ glyph, size = 18 }: { glyph: AssignmentGlyph; size?: number }) {
  if (glyph === 'failed') return <CircleAlert size={size} strokeWidth={1.6} className="shrink-0 text-red-600 dark:text-red-400" aria-hidden />
  return <StatusIcon status={glyph} size={size} />
}

function agentPerson(item: AssignmentExecution) {
  return { displayName: item.agentName, type: 'agent' as const, isDefault: item.agent.isDefault ?? false, avatarColor: item.agent.avatarColor, avatarShape: item.agent.avatarShape }
}

/** Links to the agent thread behind an assignment or its parent. */
export function useAssignmentThreadHref() {
  const workspaceHref = useWorkspaceHref()
  return (target: Parameters<typeof assignmentThreadHref>[0]) =>
    workspaceHref(null, assignmentThreadHref(target), target.scope)
}

/** One agent assignment in the list, drawn like a task row: glyph, title, tag, where it came from, and the agent. */
type ArchiveControls = { archived?: boolean; busy?: boolean; onArchive?: (id: string | null) => void }

export function WorkAssignmentRow({ item, selected, onOpen, archived, busy, onArchive }: ArchiveControls & { item: AssignmentExecution; selected: boolean; onOpen: (id: string) => void }) {
  const state = assignmentWorkState(item)
  return (
    <div
      role="row"
      data-testid="work-assignment-row"
      data-assignment-id={item.assignmentId}
      aria-selected={selected}
      onClick={() => onOpen(item.assignmentId)}
      className="soft-row"
    >
      <span className="grid size-7 shrink-0 place-items-center"><AssignmentGlyphIcon glyph={state.glyph} /></span>
      <Button variant="ghost" type="button" className={unstyledButton(`min-w-0 flex-1 truncate text-left text-sm leading-5 ${item.status === 'completed' ? 'text-(--muted)' : 'text-(--foreground)'}`)} title={item.title}>{item.title}</Button>
      <div className="flex shrink-0 items-center gap-3 text-[12.5px] text-(--muted)">
        {state.tag ? <Tag tone={state.tag.tone}>{state.tag.text}</Tag> : null}
        <span className="hidden max-w-36 truncate md:inline" title={item.parent.title}>{item.parent.title}</span>
        <Avatar person={agentPerson(item)} title={`${item.agentName} (agent)`} />
        {onArchive ? (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`${archived ? 'Restore' : 'Archive'} ${item.title}`}
            title={archived ? 'Restore assignment' : 'Archive assignment'} onClick={event => { event.stopPropagation(); onArchive(item.assignmentId) }}>
            {archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Archiving changes visibility only, never the underlying run. */
export function WorkAssignmentGroup({ items, selectedId, onOpen, canLoadMore, onLoadMore, ...controls }: ArchiveControls & {
  items: AssignmentExecution[]
  selectedId: string | null
  onOpen: (id: string) => void
  canLoadMore: boolean
  onLoadMore: () => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  if (items.length === 0) return null
  return (
    <section role="rowgroup" aria-label="Agent assignments" className="mt-3.5" data-testid="work-group-assignments">
      <WorkGroupTitle open={!collapsed} travelKey="head:assignments" onToggle={() => setCollapsed((current) => !current)}>
        <Bot size={17} strokeWidth={1.7} className="text-(--muted)" aria-hidden />
        <span>{controls.archived ? 'Archived assignments' : 'Agent assignments'}</span>
        <span className="font-normal text-(--muted) tabular-nums">{items.length}</span>
      </WorkGroupTitle>
      <Fold open={!collapsed}>
        <WorkGroupRows travelKey="assignments">
          {items.map((item) => (
            <WorkAssignmentRow {...controls} key={item.assignmentId} item={item} selected={item.assignmentId === selectedId} onOpen={onOpen} />
          ))}
        </WorkGroupRows>
        {canLoadMore ? (
          <div className="px-3.5 py-3">
            <Button variant="secondary" size="sm" className="rounded-full" onClick={onLoadMore}>Show more</Button>
          </div>
        ) : null}
      </Fold>
    </section>
  )
}

/** A part of the record, formatted, on the gray surface. */
function RecordText({ title, children }: { title: string; children: string }) {
  return (
    <SettingsGroup title={title}>
      <WorkMarkdown text={children} className="px-4 py-3" />
    </SettingsGroup>
  )
}

function RecordPanel({ title = '', onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  return (
    <GroupedPanel label="Agent assignment" pageKey="assignment" depth={0} title={title} titleAt={PANEL_TITLE_LEAVES_AT} onBack={onClose} onClose={onClose} closeLabel="Close assignment" className={PANEL_TITLE_PAGE} data-testid="work-assignment-peek">
      {children}
    </GroupedPanel>
  )
}

/**
 * The assignment panel: a read-only record of one agent run. Status, result and reasons come from the agent threads;
 * the links open them.
 */
export function WorkAssignmentPeek({ assignmentId, items, loading, onClose }: {
  assignmentId: string
  items: readonly AssignmentExecution[]
  loading: boolean
  onClose: () => void
}) {
  const threadHref = useAssignmentThreadHref()
  useEscapeToClose(onClose)
  const item = items.find((candidate) => candidate.assignmentId === assignmentId)

  if (!item && loading) {
    return (
      <RecordPanel onClose={onClose}>
        <div className="flex h-[26px] items-center pl-1 pr-12" role="status" aria-label="Loading assignment"><div className="ui-skeleton-line h-4 w-2/3 rounded-md" aria-hidden /></div>
        <PanelRowsSkeleton rows={4} />
      </RecordPanel>
    )
  }
  if (!item) {
    return <RecordPanel onClose={onClose}><div className="px-6 py-10 text-center text-sm text-(--muted)">This assignment is not available. It may belong to a thread you cannot see, or it is further down the list.</div></RecordPanel>
  }

  const state = assignmentWorkState(item)
  const attempt = item.attemptOrdinal ?? 1
  return (
    <RecordPanel title={item.title} onClose={onClose}>
      <h2 className={PANEL_TITLE}>{item.title}</h2>
      {state.group === 'review' ? (
        <div className="rounded-[18px] bg-(--settings-group) p-4" data-testid="work-assignment-waiting">
          <div className="mb-1 flex items-center gap-2 text-[13px] font-medium text-(--foreground)">
            <StatusIcon status="review" />
            Waiting on you
          </div>
          <p className="text-[13.5px] leading-relaxed text-(--muted)">The agent asked a question or needs an approval. Answer in the assignment thread; the Chief resumes once it replies.</p>
        </div>
      ) : null}
      <SettingsGroup data-testid="work-assignment-properties">
        <SettingsRow leading={<AssignmentGlyphIcon glyph={state.glyph} />} label="Status" hint={item.disposition === 'accepted' ? 'Accepted by the Chief' : undefined} value={state.label} />
        <SettingsRow icon={Bot} label="Agent" value={<><Avatar person={agentPerson(item)} size={20} /><span className="truncate">{item.agentName}</span></>} />
        <SettingsRow icon={RotateCcw} label="Attempt" hint={attempt > 1 ? 'Revised in the same thread' : undefined} value={attempt} />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow icon={MessageSquare} label="Open thread" chevron href={threadHref(item)} />
        <SettingsRow icon={CornerDownRight} label="Open Chief thread" hint={item.parent.title} chevron href={threadHref(item.parent)} />
      </SettingsGroup>
      <RecordText title="Brief">{item.brief}</RecordText>
      {item.result?.summary && item.status === 'completed' ? <RecordText title="Result">{item.result.summary}</RecordText> : null}
      {item.result?.failureReason ? <RecordText title="Failure">{item.result.failureReason}</RecordText> : null}
      {item.disposition === 'excluded' && item.dispositionReason ? <RecordText title="Excluded by the Chief">{item.dispositionReason}</RecordText> : null}
      <p className="px-4 text-xs leading-[1.45] text-(--muted)">A record of an agent run. Status, owner and result come from the agent threads, so there is nothing to edit here.</p>
    </RecordPanel>
  )
}
