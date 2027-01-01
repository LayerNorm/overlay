'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { ListChecks } from 'lucide-react'
import type { WorkItem } from '@overlay/app-core'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { Button, HeaderSearch, toast } from '@overlay/ui/primitives'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { requireShortcutHotkey } from '@/shared/shortcuts/shortcut-registry'
import { toWorkDate } from '@/shared/work/dates'
import { countOpen, filterWork } from '@/shared/work/query'
import { WORK_LIMITS } from '@/shared/work/status'
import { WORK_VIEW_LABELS, type WorkView } from '@/shared/work/views'
import { useNeedsYouStatus } from '@/hooks/use-needs-you-count'
import { useWorkRoute } from '../lib/use-work-route'
import { useWorkUrlState } from '../lib/use-work-url-state'
import { useWorkData, WorkDataProvider, type WorkData } from './WorkDataProvider'
import { WorkBoard } from './WorkBoard'
import { WorkList } from './WorkList'
import { WorkPeek } from './WorkPeek'
import { WorkTaskComposer, type WorkTaskComposerHandle } from './WorkTaskComposer'
import { WorkTimeline } from './WorkTimeline'
import { WORK_LIST_COLUMN, WorkBodySkeleton } from './WorkSkeletons'
import { Travel } from '@/components/motion/Travel'
import { WorkAssignmentGroup, WorkAssignmentPeek } from './WorkAssignments'
import { useAssignmentArchive, useLiveAssignments } from '../lib/use-live-work'
import { matchesAssignmentQuery } from '@/shared/work/assignment-state'
import type { AssignmentExecution } from '@/shared/work/assignment-execution'

function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16" data-testid="work-empty">
      <div className="max-w-sm text-center">
        <ListChecks className="mx-auto mb-3 text-(--muted-light)" size={22} strokeWidth={1.5} aria-hidden />
        <h2 className="text-sm font-medium text-(--foreground)">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-(--muted)">{description}</p>
        {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
      </div>
    </div>
  )
}

type AssignmentsSlot = {
  archived?: boolean
  busy?: boolean
  onArchive?: (id: string | null) => void
  items: AssignmentExecution[]
  selectedId: string | null
  onOpen: (id: string) => void
  canLoadMore: boolean
  onLoadMore: () => void
}

/** What fills the page under the toolbar: a loading state, a message, or the List, Board, or Timeline. */
export function WorkBody({
  data,
  view,
  scope,
  solo,
  visible,
  filtering,
  today,
  selectedId,
  onOpen,
  assignments,
}: {
  data: Pick<WorkData, 'state' | 'items' | 'byId'>
  view: WorkView
  scope: PanelScope
  solo: boolean
  visible: WorkItem[]
  filtering: boolean
  today: string
  selectedId: string | null
  onOpen: (id: string) => void
  assignments: AssignmentsSlot
}) {
  const { state, items, byId } = data
  if (state === 'loading') return <WorkBodySkeleton view={view} />
  if (state === 'signed_out') return <EmptyState title="Sign in to see your tasks" description="Tasks you and your agents create appear here." />
  if (state === 'error') {
    return (
      <EmptyState
        title="Could not load tasks"
        description="You do not have access to Work in this workspace."
      />
    )
  }
  const assignmentGroup = view === 'list' ? (
    <WorkAssignmentGroup {...assignments} />
  ) : null
  if (view === 'list' && assignments.archived && !filtering && !assignments.items.length) return <EmptyState title="No archived assignments" description="Assignments you archive in this scope appear here." />
  if (!filtering && items.length === 0 && assignments.items.length === 0) {
    return (
      <EmptyState
        title="No tasks yet"
        description={scope === 'workspace' && !solo ? 'Tasks added to the workspace are shared with its members.' : 'Describe a task below. It lands in Todo.'}
      />
    )
  }
  if (visible.length === 0 && assignments.items.length === 0) return filtering ? <EmptyState title="Nothing matches" description="Try another search." /> : null
  if (view === 'board') {
    return (
      <div className="min-h-0 w-full flex-1 overflow-x-auto overflow-y-hidden pt-(--bar-inset)">
        <WorkBoard items={visible} today={today} selectedId={selectedId} onOpen={onOpen} />
      </div>
    )
  }
  if (view === 'timeline') {
    return (
      <div className="mx-auto min-h-0 w-full max-w-6xl flex-1 px-3 pb-10 pt-(--bar-inset) sm:px-4">
        <WorkTimeline items={visible} today={today} selectedId={selectedId} onOpen={onOpen} />
      </div>
    )
  }
  return (
    <div className={WORK_LIST_COLUMN}>
      <WorkList items={visible} byId={byId} today={today} selectedId={selectedId} onOpen={onOpen} />
      {assignmentGroup}
    </div>
  )
}

/** Brings back the card of what waits for an answer, once it was closed. */
function WaitingButton() {
  const { count, away, reopen } = useNeedsYouStatus()
  if (!away || count === 0) return null
  return (
    <Button variant="ghost" type="button" aria-label={`Show ${count} waiting`} onClick={reopen} className="floating-glass h-[38px] gap-2 rounded-full px-3.5 text-[13px] font-medium">
      <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />{count}<span className="-ml-1 max-md:hidden">waiting</span>
    </Button>
  )
}

function WorkScreen() {
  const { scope, view, solo, listView } = useWorkRoute()
  const { taskId, assignmentId, openTask, closeTask, openAssignment, closeAssignment } = useWorkUrlState()
  const { state, items, byId, viewer, truncated } = useWorkData()
  const [showArchive, setShowArchive] = useState(false)
  const archived = view === 'list' && showArchive
  const assignments = useLiveAssignments(listView, archived)
  const changeArchive = useAssignmentArchive(listView)
  const [busy, setBusy] = useState(false)
  async function archive(id: string | null) {
    if (busy || (id === null && !window.confirm(`Archive all ${scope} assignments for you? Runs and chats will not change.`))) return
    setBusy(true)
    try {
      const count = await changeArchive(id, !archived)
      if (assignmentId && (!id || assignmentId === id)) closeAssignment()
      toast.success(`${archived ? 'Restored' : 'Archived'} ${count} assignment${count === 1 ? '' : 's'}`)
    } catch {
      toast.error('Could not finish updating assignments. Check the list and try again.')
    } finally { setBusy(false) }
  }
  const [query, setQuery] = useState('')
  const quickAdd = useRef<WorkTaskComposerHandle>(null)
  const today = useMemo(() => toWorkDate(new Date()), [])

  // C starts a new task from anywhere on the page (typing in a field is left alone).
  useHotkeys(requireShortcutHotkey('work.new'), () => quickAdd.current?.focus(), { preventDefault: true })

  const visible = useMemo(() => filterWork(items, { filter: 'all', query, viewer }), [items, query, viewer])
  const assignmentItems = useMemo(() => assignments.results.filter((item) => matchesAssignmentQuery(item, query)), [assignments.results, query])
  useEffect(() => {
    if (view === 'list' && query.trim() && assignments.results.length && !assignmentItems.length && assignments.status === 'CanLoadMore') assignments.loadMore(25)
  }, [assignmentItems.length, assignments, query, view])
  const title = archived ? 'Archived assignments' : WORK_VIEW_LABELS[view]
  // Read from every task, not the ones a search leaves, so searching never sends rows flying.
  const order = useMemo(() => items.map((item) => `${item.id}:${item.status}:${item.rank}`).join(), [items])
  const homes = useMemo(() => new Map(items.map((item) => [item.id, item.status])), [items])
  const loaded = state === 'ready'
  // The List scrolls the page; the Board and Timeline scroll inside their own area.
  const pageScrolls = view === 'list' || !loaded || (visible.length === 0 && assignmentItems.length === 0)

  return (
    <AppScreenShell
      rightPanel={taskId
        ? <WorkPeek key={taskId} taskId={taskId} onClose={closeTask} />
        : assignmentId
          ? <WorkAssignmentPeek key={assignmentId} assignmentId={assignmentId} items={assignments.results} loading={assignments.status === 'LoadingFirstPage' || assignments.status === 'LoadingMore'} onClose={closeAssignment} />
          : null}
      rightPanelOpen={Boolean(taskId || assignmentId)}
      rightPanelWidth={440}
      onRightPanelClose={taskId ? closeTask : closeAssignment}
      rightPanelOverlayLabel={taskId ? 'Close task' : 'Close assignment'}
      header={(
        <AppScreenHeader
          title={title}
          views
          float
          metadata={loaded ? `${countOpen(items)} open` : undefined}
          actions={<>
            {loaded && view === 'list' ? <>
              {!archived && !query.trim() && assignmentItems.length > 0 ? (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void archive(null)}>Archive all assignments</Button>
              ) : null}
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => { closeAssignment(); setQuery(''); setShowArchive(!archived) }}>
                {archived ? 'Back to list' : 'Archived assignments'}
              </Button>
            </> : null}
            <WaitingButton />
          </>}
          search={<HeaderSearch value={query} onChange={setQuery} label="Search tasks" placeholder="Search tasks" />}
        />
      )}
    >
      <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex h-full min-h-0 flex-col" data-testid="work-page">
        {truncated ? <p className="shrink-0 px-6 pt-(--bar-inset) text-center text-xs text-(--muted)" role="note">Showing the first {WORK_LIMITS.listCap.toLocaleString('en-US')} tasks. Archive finished work to see the rest.</p> : null}
        <Travel order={order} view={view} homes={homes} className={`flex min-h-0 flex-1 flex-col ${pageScrolls ? 'overflow-auto' : 'overflow-hidden'}`}>
          <WorkBody
            data={{ state, items, byId }}
            view={view}
            scope={scope}
            solo={solo}
            visible={archived ? [] : visible}
            filtering={query.trim() !== ''}
            today={today}
            selectedId={taskId}
            onOpen={openTask}
            assignments={{ archived, busy, onArchive: archive, items: assignmentItems, selectedId: assignmentId, onOpen: openAssignment, canLoadMore: assignments.status === 'CanLoadMore', onLoadMore: () => assignments.loadMore(25) }}
          />
        </Travel>
        {!archived ? <WorkTaskComposer ref={quickAdd} disabled={!loaded} /> : null}
      </AppScreenBody>
    </AppScreenShell>
  )
}

function WorkUnavailable() {
  return (
    <AppScreenShell>
      <AppScreenBody padding="none" maxWidth="none" className="flex h-full items-center justify-center px-6">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-semibold text-(--foreground)">Work unavailable</h1>
          <p className="mt-2 text-sm leading-6 text-(--muted)">Work is turned off for this deployment.</p>
          <Link href="/app/agents" className="mt-5 inline-flex h-9 items-center rounded-md border border-(--border) px-4 text-sm font-medium text-(--foreground) transition-colors hover:bg-(--surface-subtle)">Open Agents</Link>
        </div>
      </AppScreenBody>
    </AppScreenShell>
  )
}

/**
 * The Work page: Personal or Workspace tasks as a List, a Board, or a Timeline.
 *
 * The capability gate lives here, on the client, because the route's static shell is prerendered at
 * build time, when runtime feature flags are not yet known. `fallback` is shown until they load.
 */
export function WorkPage({ fallback }: { fallback: ReactNode }) {
  const { capabilities, isLoading } = useOverlayCapabilities()
  if (isLoading) return fallback
  if (!capabilities.work) return <WorkUnavailable />
  return (
    <WorkDataProvider>
      <WorkScreen />
    </WorkDataProvider>
  )
}
