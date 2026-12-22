'use client'
import { unstyledButton } from '@overlay/ui/control-reset'

import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'
import { ChevronDown } from 'lucide-react'
import { Fold } from '@/components/layout/Fold'
import { WORK_STATUS_LABELS } from '@/shared/work/status'
import { groupByStatus, parentTitle as parentTitleOf } from '@/shared/work/query'
import type { WorkItem, WorkStatus } from '@overlay/app-core'
import { WorkRow } from './WorkRow'
import { StatusIcon } from './work-ui'

/** How many rows a group draws before offering the rest (a workspace can hold thousands). */
const GROUP_PAGE = 100

/** A group's title, which opens and closes it. */
export function WorkGroupTitle({ open, onToggle, travelKey, children }: { open: boolean; onToggle: () => void; travelKey: string; children: ReactNode }) {
  return (
    <Button variant="ghost" type="button" aria-expanded={open} data-travel={travelKey} onClick={onToggle} className={unstyledButton('soft-title')}>
      {children}
      <ChevronDown size={14} className="soft-title-arrow" aria-hidden />
    </Button>
  )
}

/** The rounded gray surface a group's rows sit on. */
export function WorkGroupRows({ travelKey, children }: { travelKey: string; children: ReactNode }) {
  return (
    <div className="soft-group" data-travel-box={travelKey}>
      <span className="soft-group-fill" data-travel-fill aria-hidden />
      {children}
    </div>
  )
}

/** Tasks grouped by status, what needs attention first. Finished work starts collapsed. */
export function WorkList({
  items,
  byId,
  today,
  selectedId,
  onOpen,
}: {
  items: WorkItem[]
  byId: ReadonlyMap<string, WorkItem>
  today: string
  selectedId: string | null
  onOpen: (id: string) => void
}) {
  const groups = useMemo(() => groupByStatus(items), [items])
  const [closed, setClosed] = useState<Partial<Record<WorkStatus, boolean>>>({ done: true })
  const [shown, setShown] = useState<Partial<Record<WorkStatus, number>>>({})

  return (
    <div role="table" aria-label="Tasks" data-testid="work-list">
      {groups.map((group) => {
        const collapsed = closed[group.status] === true
        const count = shown[group.status] ?? GROUP_PAGE
        return (
          <section key={group.status} role="rowgroup" className="mt-3.5" data-testid={`work-group-${group.status}`}>
            <WorkGroupTitle open={!collapsed} travelKey={`head:${group.status}`} onToggle={() => setClosed((current) => ({ ...current, [group.status]: !collapsed }))}>
              <StatusIcon status={group.status} />
              <span>{WORK_STATUS_LABELS[group.status]}</span>
              <span className="font-normal text-(--muted) tabular-nums">{group.items.length}</span>
              {group.status === 'proposed' ? <span className="hidden truncate font-normal text-(--muted) sm:inline">Agents want to do these. Approve to start them.</span> : null}
            </WorkGroupTitle>
            <Fold open={!collapsed}>
              <WorkGroupRows travelKey={group.status}>
                {group.items.slice(0, count).map((item) => (
                  <WorkRow
                    key={item.id}
                    item={item}
                    parentTitle={parentTitleOf(item, byId)}
                    today={today}
                    selected={item.id === selectedId}
                    onOpen={onOpen}
                  />
                ))}
              </WorkGroupRows>
              {group.items.length > count ? (
                <div className="px-3.5 py-3">
                  <Button variant="secondary" size="sm" className="rounded-full" onClick={() => setShown((current) => ({ ...current, [group.status]: count + GROUP_PAGE }))}>
                    Show {Math.min(GROUP_PAGE, group.items.length - count)} more
                  </Button>
                </div>
              ) : null}
            </Fold>
          </section>
        )
      })}
    </div>
  )
}
