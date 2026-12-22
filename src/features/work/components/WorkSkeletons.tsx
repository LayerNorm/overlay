'use client'

import type { CSSProperties } from 'react'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { HeaderSearch } from '@overlay/ui/primitives'
import type { WorkView } from '@/shared/work/views'
import { WorkComposerPlaceholder } from './WorkTaskComposer'

/*
 * Work's loading states. Each mirrors the loaded view's own classes (column, gutters, row and card geometry), so data
 * fills in without anything moving. Change one alongside the component it mirrors.
 */

const TITLE_WIDTHS = ['w-2/5', 'w-1/2', 'w-1/3', 'w-[45%]', 'w-[38%]']

function Bar({ className }: { className: string }) {
  return <div className={`ui-skeleton-line rounded-md ${className}`} aria-hidden />
}

/** The List's column: the composer's width, clear of the floating header above and the composer below. */
export const WORK_LIST_COLUMN = 'mx-auto w-full max-w-4xl px-3 pb-20 pt-(--bar-inset) sm:px-4'

/** `WorkList`'s group title (status glyph, label, count) over its rows on their gray surface. */
function ListSkeleton() {
  return (
    <div aria-hidden>
      {[3, 2].map((rows, group) => (
        <div key={group} className="mt-3.5">
          <div className="soft-title">
            <Bar className="size-[18px] shrink-0 rounded-full" />
            <Bar className={`h-3 ${group === 0 ? 'w-20' : 'w-12'}`} />
          </div>
          <div className="soft-group">
            <span className="soft-group-fill" />
            {Array.from({ length: rows }).map((_, index) => (
              <div key={index} className="soft-row pointer-events-none">
                <div className="grid size-7 shrink-0 place-items-center"><Bar className="size-[18px] rounded-full" /></div>
                <div className="min-w-0 flex-1"><Bar className={`h-3 ${TITLE_WIDTHS[(group * 3 + index) % TITLE_WIDTHS.length]}`} /></div>
                <div className="flex shrink-0 items-center gap-3">
                  <div className="hidden w-14 justify-end sm:flex"><Bar className="h-2.5 w-9" /></div>
                  <div className="p-0.5"><Bar className="size-[22px] rounded-full" /></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** `WorkBoard`'s five columns: title (glyph, label, count) and cards. */
function BoardSkeleton() {
  return (
    <div className="flex h-full min-w-min gap-2.5 px-3 sm:px-5" aria-hidden>
      {[1, 2, 2, 1, 1].map((cards, column) => (
        <div key={column} className="flex min-h-0 shrink-0 basis-[82vw] flex-col px-1.5 sm:min-w-42 sm:flex-1 sm:shrink sm:basis-0">
          <div className="soft-title !px-2">
            <Bar className="size-[18px] shrink-0 rounded-full" />
            <Bar className="h-3 w-16" />
          </div>
          <div className="flex flex-col gap-2 pt-1">
            {Array.from({ length: cards }).map((_, card) => (
              <div key={card} className="work-card pointer-events-none">
                <div className="flex h-[18px] items-center"><Bar className="h-3 w-[85%]" /></div>
                {(column + card) % 2 === 0 ? <div className="flex h-[18px] items-center"><Bar className="h-3 w-1/2" /></div> : null}
                <div className="mt-1.5 flex h-7 items-center">
                  <Bar className="size-[18px] rounded-full" />
                  <span className="flex-1" />
                  <Bar className="size-5 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** `WorkTimeline`: the 52px week header, then 40px rows of label and bar. */
function TimelineSkeleton() {
  return (
    <div className="h-full overflow-hidden" aria-hidden>
      <div className="flex h-[52px]">
        <div className="w-[132px] shrink-0 sm:w-[300px]" />
        <div className="flex flex-1 gap-6 pt-[9px]">
          {[0, 1, 2, 3].map((week) => <Bar key={week} className="h-3 w-12" />)}
        </div>
      </div>
      {[[8, 30], [22, 26], [4, 40], [30, 22], [14, 34]].map(([left, width], row) => (
        <div key={row} className="flex h-10">
          <div className="flex w-[132px] shrink-0 items-center gap-2.5 pl-2 pr-4 sm:w-[300px]">
            <Bar className="size-[18px] shrink-0 rounded-full" />
            <div className="min-w-0 flex-1"><Bar className={`h-3 ${['w-3/5', 'w-4/5', 'w-1/2', 'w-2/3', 'w-[70%]'][row]}`} /></div>
            <Bar className="size-5 rounded-full" />
          </div>
          <div className="relative flex-1">
            <div className="ui-skeleton-line absolute top-1.5 h-7 rounded-[10px]" style={{ left: `${left}%`, width: `${width}%` }} aria-hidden />
          </div>
        </div>
      ))}
    </div>
  )
}

/** The body of the Work page while tasks load, in the same place as the loaded view. */
export function WorkBodySkeleton({ view }: { view: WorkView }) {
  if (view === 'board') {
    return (
      <div className="min-h-0 w-full flex-1 overflow-hidden pt-(--bar-inset)" role="status" aria-label="Loading tasks">
        <BoardSkeleton />
      </div>
    )
  }
  if (view === 'timeline') {
    return (
      <div className="mx-auto min-h-0 w-full max-w-6xl flex-1 px-3 pt-(--bar-inset) sm:px-4" role="status" aria-label="Loading tasks">
        <TimelineSkeleton />
      </div>
    )
  }
  return (
    <div className={WORK_LIST_COLUMN} role="status" aria-label="Loading tasks">
      <ListSkeleton />
    </div>
  )
}

/**
 * The Work route before its code and data load: the real header (view pill, search), the List skeleton
 * and the composer. The route cannot read the view without suspending, so it shows the List, the default view.
 */
export function WorkRouteSkeleton() {
  return (
    <AppScreenShell
      header={(
        <AppScreenHeader
          title="List"
          views
          float
          search={<HeaderSearch value="" onChange={() => undefined} label="Search tasks" placeholder="Search tasks" />}
        />
      )}
    >
      <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex h-full min-h-0 flex-col">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <WorkBodySkeleton view="list" />
        </div>
        <WorkComposerPlaceholder />
      </AppScreenBody>
    </AppScreenShell>
  )
}

/** One `AgentNode` on the Organization chart: a 44px creature over a name and a line about it. */
function AgentNodeSkeleton() {
  return (
    <div className="org-node pointer-events-none" aria-hidden>
      <Bar className="size-11 rounded-full" />
      <div className="mt-2 flex h-5 items-center"><Bar className="h-3 w-20" /></div>
      <div className="flex h-4 items-center"><Bar className="h-2.5 w-24" /></div>
    </div>
  )
}

/** The Organization chart while agents load: the chief, the connector and a row of agents. */
export function OrganizationChartSkeleton() {
  return (
    <div className="flex w-full flex-col items-center" role="status" aria-label="Loading organization">
      <AgentNodeSkeleton />
      <div aria-hidden className="h-[34px] w-px bg-(--soft-line)" />
      <div className="flex flex-wrap justify-center gap-3.5 border-t border-(--soft-line) pt-[18px]">
        <AgentNodeSkeleton />
        <div className="hidden sm:block"><AgentNodeSkeleton /></div>
        <div className="hidden md:block"><AgentNodeSkeleton /></div>
      </div>
    </div>
  )
}

/** The Organization route before it loads: the real header, then the chart. */
export function OrganizationSkeleton() {
  return (
    <AppScreenShell header={<AppScreenHeader title="Organization" views float />}>
      <AppScreenBody padding="none" maxWidth="none" className="min-w-0 overflow-auto">
        <div className={ORGANIZATION_COLUMN}><OrganizationChartSkeleton /></div>
      </AppScreenBody>
    </AppScreenShell>
  )
}

export const ORGANIZATION_COLUMN = 'mx-auto flex min-h-full w-full max-w-5xl flex-col items-center px-3 pb-10 pt-[calc(var(--bar-inset)+24px)] sm:px-4'

/** A task or assignment panel while it loads: the title, then rows on their gray surface. */
export function PanelRowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-[18px] bg-(--settings-group)" aria-hidden>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="settings-row flex h-[46px] items-center gap-3 px-4" style={{ '--settings-inset': '45px' } as CSSProperties}>
          <Bar className="size-[17px] rounded-md" />
          <Bar className="h-3 w-16" />
          <span className="flex-1" />
          <Bar className={`h-3 ${['w-20', 'w-24', 'w-16', 'w-14', 'w-28'][index % 5]}`} />
        </div>
      ))}
    </div>
  )
}
