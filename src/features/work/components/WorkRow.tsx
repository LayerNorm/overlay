'use client'
import { unstyledButton, unstyledInput } from '@overlay/ui/control-reset'
import { Button, Input, ItemContextMenu } from '@overlay/ui/primitives'

import { useEffect, useRef, useState } from 'react'
import type { WorkItem } from '@overlay/app-core'
import { Clock } from 'lucide-react'
import { validateWorkTitle } from '@/shared/work/status'
import { formatWorkStartAt } from '@/shared/work/dates'
import { useTaskMenu } from './useTaskMenu'
import { useWorkData } from './WorkDataProvider'
import { OwnerPicker, StatusPicker } from './WorkPickers'
import { Avatar, DueLabel, Tag } from './work-ui'

function InlineTitle({ title, done, onCommit, onCancel }: { title: string; done: boolean; onCommit: (title: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(title)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  return (
    <Input
      ref={input}
      value={value}
      maxLength={200}
      aria-label="Task title"
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => (validateWorkTitle(value) || value.trim() === title ? onCancel() : onCommit(value.trim()))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (validateWorkTitle(value) || value.trim() === title) onCancel()
          else onCommit(value.trim())
        } else if (event.key === 'Escape') {
          event.stopPropagation()
          onCancel()
        }
      }}
      className={unstyledInput(`min-w-0 flex-1 rounded-lg bg-(--background) px-2 py-1 text-sm outline-none ${done ? 'text-(--muted)' : 'text-(--foreground)'}`)}
    />
  )
}

/** One task in the list: status, title, flags, where it sits, when it is due, and who has it. */
export function WorkRow({
  item,
  parentTitle,
  today,
  selected,
  onOpen,
}: {
  item: WorkItem
  parentTitle: string | null
  today: string
  selected: boolean
  onOpen: (id: string) => void
}) {
  const { updateTask, canWork, personByPrincipal, people, viewer } = useWorkData()
  const taskMenu = useTaskMenu()
  const [renaming, setRenaming] = useState(false)
  // Read once when the row mounts, like the due labels' "today".
  const [now] = useState(() => Date.now())
  const editable = canWork(item)
  const done = item.status === 'done'
  const assignee = item.assigneePrincipalId ? personByPrincipal.get(item.assigneePrincipalId) ?? null : null

  return (
    <ItemContextMenu label="Task" disabled={renaming} groups={() => taskMenu(item, () => setRenaming(true))}>
    <div
      role="row"
      data-testid="work-row"
      data-task-id={item.id}
      data-status={item.status}
      data-travel={item.id}
      data-travel-title={item.title}
      aria-selected={selected}
      onClick={() => onOpen(item.id)}
      className="soft-row"
    >
      <StatusPicker status={item.status} disabled={!editable} onChange={(status) => void updateTask(item.id, { status })} />
      {renaming ? (
        <InlineTitle
          title={item.title}
          done={done}
          onCancel={() => setRenaming(false)}
          onCommit={(title) => {
            setRenaming(false)
            void updateTask(item.id, { title })
          }}
        />
      ) : (
        <Button variant="ghost"
          type="button"
          onDoubleClick={(event) => {
            if (!editable) return
            event.stopPropagation()
            setRenaming(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'F2' && editable) {
              event.preventDefault()
              setRenaming(true)
            }
          }}
          title={editable ? 'Double-click to rename' : undefined}
          className={unstyledButton('block min-w-0 flex-1 truncate text-left text-sm leading-5 text-(--foreground)')}
        >
          <span className="work-title">{item.title}</span>
        </Button>
      )}
      <div className="flex shrink-0 items-center gap-3 text-[12.5px] text-(--muted)">
        {item.blocked ? <Tag tone="danger">Blocked</Tag> : null}
        {item.startAt !== null && item.startAt > now && item.status !== 'done' ? (
          <span className="hidden items-center gap-1 whitespace-nowrap sm:inline-flex" title={`Starts ${formatWorkStartAt(item.startAt, { long: true })}`}>
            <Clock size={12} aria-hidden />Starts {formatWorkStartAt(item.startAt)}
          </span>
        ) : null}
        {item.status === 'review' && viewer && (item.reviewerUserId ?? item.createdBy) === viewer.userId ? <Tag tone="attention">Ready for review</Tag> : null}
        {parentTitle ? <span className="hidden max-w-36 truncate md:inline" title={parentTitle}>{parentTitle}</span> : null}
        <DueLabel dueDate={item.dueDate} done={done} today={today} className="hidden min-w-14 text-right sm:inline" />
        <OwnerPicker
          assignee={assignee}
          people={people}
          myPrincipalId={viewer?.principalId ?? null}
          scope={item.scope}
          disabled={!editable}
          onChange={(assigneePrincipalId) => void updateTask(item.id, { assigneePrincipalId })}
          className="flex items-center justify-center p-0.5"
        >
          <Avatar person={assignee} />
        </OwnerPicker>
      </div>
    </div>
    </ItemContextMenu>
  )
}
