'use client'

import { useState } from 'react'
import { Copy, Pencil, Trash2, UsersRound } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button, Textarea, toast } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import { AgentCreature } from '@/components/orb/Creature'
import { Tick } from '@/components/desktop/Tick'
import type { MemoryItem } from '../hooks/useMemoryPage'
import { MEMORY_TOPICS, memoryTime } from '../lib/memory-topics'
import { MEMORY_APPS } from './MemoryComposer'

export type MemoryAgent = { name: string; avatarColor?: string; avatarShape?: string; agentRole?: string; isDefault?: boolean }

function sourceOf(memory: MemoryItem): string | null {
  const app = MEMORY_APPS.find(({ id }) => id === memory.importedFrom)
  if (app) return `From ${app.name}`
  if (memory.importedFrom === 'file') return 'From a file'
  if (memory.chatTitle) return `From “${memory.chatTitle}”`
  if (!memory.mine) return null
  return memory.source === 'chat' ? 'From a chat' : memory.source === 'note' ? 'From a note' : 'Added by you'
}

export function memoryDetails(memory: MemoryItem, workspaceName: string, now: number): string {
  return [
    MEMORY_TOPICS[memory.topic].one, sourceOf(memory), memoryTime(memory.createdAt, now),
    !memory.mine ? `Saved by ${memory.ownerName}` : memory.isPrivate ? 'Only you can see it' : `Everyone in ${workspaceName} can see it`,
  ].filter(Boolean).join(' · ')
}

/** One memory. A click opens its details; pointing at it turns the topic's icon into a checkbox. */
export function MemoryRow({ memory, agent, workspaceName, now, open, selected, picking, canShare, highlighted, onOpen, onSelect, onEdit, onShare, onDelete }: {
  memory: MemoryItem
  agent?: MemoryAgent
  workspaceName: string
  now: number
  open: boolean
  selected: boolean
  /** Something is selected, so every row shows its checkbox. */
  picking: boolean
  canShare: boolean
  highlighted: boolean
  onOpen(): void
  onSelect(): void
  onEdit(content: string): Promise<unknown>
  onShare(): void
  onDelete(): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const topic = MEMORY_TOPICS[memory.topic]
  const editing = open && draft !== null
  const save = async () => {
    const content = draft?.trim()
    if (!content || content === memory.content) { setDraft(null); return }
    setSaving(true)
    try {
      await onEdit(content)
      setDraft(null)
    } catch { toast.error('Couldn’t save the change. Try again.') }
    setSaving(false)
  }
  return (
    <div id={`memory-${memory.memoryId}`} data-open={open || selected || highlighted || undefined}
      className="group/memory flex items-start gap-1 px-2 py-[3px] transition-colors hover:bg-(--soft-press)/60 data-open:bg-(--soft-press)/60">
      {/* overlay:button-style: The topic icon doubles as the row's checkbox. */}
      <Button variant="ghost" role="checkbox" aria-checked={selected} aria-label={`Select: ${memory.content.slice(0, 80)}`} title={topic.label} onClick={onSelect}
        className="group/tick h-[38px] w-8 shrink-0 p-0 text-(--muted-light) hover:bg-transparent">
        <topic.icon size={15} strokeWidth={1.75} className={cn('group-hover/memory:hidden group-focus-visible/tick:hidden', (picking || selected) && 'hidden')} />
        <span className={cn('hidden group-hover/memory:block group-focus-visible/tick:block', (picking || selected) && 'block')}><Tick state={selected} /></span>
      </Button>
      <div className="min-w-0 flex-1">
        {editing ? null : (
          // overlay:button-style: The whole text opens the memory.
          <Button variant="ghost" aria-expanded={open} onClick={() => { setDraft(null); onOpen() }}
            className={unstyledButton('block w-full whitespace-normal py-[9px] pr-1 pl-0.5 text-left text-sm leading-5 text-(--foreground) wrap-anywhere')}>{memory.content}</Button>
        )}
        {open ? (
          <div className="pr-1 pb-2 pl-0.5">
            {editing ? (
              <>
                <Textarea aria-label="Edit memory" data-own-escape autoFocus rows={3} value={draft} disabled={saving} onChange={event => setDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save() }
                    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); setDraft(null) }
                  }} className="my-1.5 text-sm" />
                <div className="flex gap-1.5">
                  <Button variant="primary" size="sm" disabled={saving || !draft?.trim()} onClick={() => void save()}>Save</Button>
                  <Button variant="ghost" size="sm" disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-[12.5px] leading-[18px] text-(--muted)">{memoryDetails(memory, workspaceName, now)}</p>
                <div className="mt-1.5 -ml-2.5 flex flex-wrap gap-0.5">
                  {memory.mine ? <Button variant="ghost" size="sm" onClick={() => setDraft(memory.content)}><Pencil size={14} />Edit</Button> : null}
                  <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard?.writeText(memory.content).then(() => toast('Copied.'), () => toast.error('Couldn’t copy it.'))}><Copy size={14} />Copy</Button>
                  {memory.mine && memory.isPrivate && canShare ? <Button variant="ghost" size="sm" onClick={onShare}><UsersRound size={14} />Share with workspace</Button> : null}
                  {memory.canDelete ? <Button variant="ghost" size="sm" onClick={onDelete}><Trash2 size={14} />Delete</Button> : null}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
      {!memory.mine ? (
        <span className="flex h-[38px] shrink-0 items-center gap-1.5 pr-1.5 text-xs text-(--muted)" title={memory.ownerName}>
          {memory.byAgent && agent ? <AgentCreature agent={agent} isDefault={agent.isDefault} size={17} /> : null}
          <span className="max-w-24 truncate max-sm:hidden">{memory.byAgent ? memory.ownerName : memory.ownerName.split(' ')[0]}</span>
        </span>
      ) : !memory.isPrivate && canShare ? (
        <span className="flex h-[38px] shrink-0 items-center pr-1.5 text-(--muted)" title={`Shared with ${workspaceName}`}><UsersRound size={14} aria-label={`Shared with ${workspaceName}`} /></span>
      ) : null}
    </div>
  )
}
