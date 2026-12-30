'use client'

import { useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { CircleDot, Link2, Pencil, SignalHigh, UserRound } from 'lucide-react'
import type { MenuGroups } from '@overlay/ui/primitives'
import type { WorkItem } from '@overlay/app-core'
import { renameItem } from '@/components/dialogs/item-dialogs'
import { useScopeMenu } from '@/components/menus/scope-menu'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { copyLink } from '@/shared/app/copy-link'
import { WORK_LIMITS, WORK_PRIORITIES, WORK_PRIORITY_LABELS, WORK_STATUSES, WORK_STATUS_LABELS } from '@/shared/work/status'
import { WORK_TASK_PARAM } from '../lib/use-work-url-state'
import { assignablePeople } from '../lib/work-scope'
import { useWorkData } from './WorkDataProvider'
import { Avatar, PriorityBars, StatusIcon } from './work-ui'

/** What right-clicking a task offers, in the list, on the board and in the sidebar. */
export function useTaskMenu() {
  const { updateTask, canWork, people, viewer } = useWorkData()
  const buildWorkspaceHref = useWorkspaceHref()
  const pathname = usePathname() ?? '/app/work'
  const scopeMenu = useScopeMenu('work')

  /** `startRename` edits the title in its row; without it a dialog asks. */
  return useCallback((item: WorkItem, startRename?: () => void): MenuGroups => {
    const editable = canWork(item)
    const scoped = scopeMenu({
      _id: item.id, userId: item.createdBy, scope: item.scope,
      archivedAt: item.archivedAt ?? undefined, archivedFromScope: item.archivedFromScope ?? undefined,
    }, item.title)
    const { humans, agents } = assignablePeople(people, item.scope, viewer?.principalId ?? null)
    const assign = (assigneePrincipalId: string | null) => {
      if (assigneePrincipalId !== item.assigneePrincipalId) void updateTask(item.id, { assigneePrincipalId })
    }
    return [
      editable ? [
        { id: 'status', label: 'Status', icon: CircleDot, items: WORK_STATUSES.filter((status) => status !== 'proposed' || item.status === 'proposed').map((status) => ({
          id: status, label: WORK_STATUS_LABELS[status], leading: <StatusIcon status={status} />, checked: status === item.status,
          onSelect: () => { if (status !== item.status) void updateTask(item.id, { status }) },
        })) },
        { id: 'assignee', label: 'Assignee', icon: UserRound, items: [
          { id: 'none', label: 'No one', leading: <Avatar person={null} />, checked: !item.assigneePrincipalId, onSelect: () => assign(null) },
          ...[...humans, ...agents].map((person) => ({
            id: person.principalId, label: person.principalId === viewer?.principalId ? `${person.displayName} (you)` : person.displayName,
            leading: <Avatar person={person} />, checked: person.principalId === item.assigneePrincipalId, onSelect: () => assign(person.principalId),
          })),
        ] },
        { id: 'priority', label: 'Priority', icon: SignalHigh, items: [...WORK_PRIORITIES].reverse().map((priority) => ({
          id: String(priority), label: WORK_PRIORITY_LABELS[priority], leading: <PriorityBars priority={priority} />, checked: priority === item.priority,
          onSelect: () => { if (priority !== item.priority) void updateTask(item.id, { priority }) },
        })) },
      ] : [],
      [
        editable && { id: 'rename', label: 'Rename', icon: Pencil, onSelect: startRename ?? (() => renameItem(item.title, (title) => void updateTask(item.id, { title }), WORK_LIMITS.title)) },
        { id: 'link', label: 'Copy link', icon: Link2, immediate: true, onSelect: () => {
          void copyLink(buildWorkspaceHref(null, `${pathname}?${new URLSearchParams({ [WORK_TASK_PARAM]: item.id })}`, item.scope))
        } },
        scoped.move,
      ],
      [scoped.archive],
    ]
  }, [buildWorkspaceHref, canWork, pathname, people, scopeMenu, updateTask, viewer])
}
