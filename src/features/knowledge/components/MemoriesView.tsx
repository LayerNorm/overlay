'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation } from 'convex/react'
import { Check, ChevronDown, Laptop, Search, Trash2, UserRound, UsersRound, X } from 'lucide-react'
import { cn } from '@overlay/ui'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AgentCreature } from '@/components/orb/Creature'
import { useSettingsNavigate, useSettingsParams } from '@/components/settings/settings-location-context'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { ImportRow } from '@/features/chat-import/components/ExportFiles'
import { ImportedAppLogo } from '@/features/chat-import/components/ImportedAppLogo'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { useLiveWorkspaceManagement } from '@/hooks/use-workspace-members'
import type { MemoryTopic } from '@/shared/knowledge/memory-import'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { useMemoryImports, type MemoryImport } from '../hooks/useMemoryImports'
import {
  MEMORY_PAGE, useDefaultMemoryOwner, useLinkedMemory, useMemoryCounts, useMemoryPage, type MemoryItem, type MemoryOwner,
} from '../hooks/useMemoryPage'
import { MEMORY_TOPIC_IDS, MEMORY_TOPICS, memoryCount, memoryDay } from '../lib/memory-topics'
import { MemoriesLoadingState } from './MemoriesLoadingState'
import { MEMORY_APPS, MemoryComposer, useMemoryDraft, type MemoryApp } from './MemoryComposer'
import { MemoryImportCard } from './MemoryImportCard'
import { MemoryRow, type MemoryAgent } from './MemoryRow'

/** What one delete or restore call takes (convex/knowledge/memoryEdits.ts). */
const AT_ONCE = 200
const batches = <T,>(ids: T[]) => Array.from({ length: Math.ceil(ids.length / AT_ONCE) }, (_, index) => ids.slice(index * AT_ONCE, (index + 1) * AT_ONCE))
const GROUP = 'divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)'

/** The words the person typed, once they pause. */
function useSettled(value: string, ms = 200): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [ms, value])
  return settled
}

function groupByDay(rows: MemoryItem[], now: number, searching: boolean) {
  const groups: { title: string | null; rows: MemoryItem[] }[] = []
  for (const memory of rows) {
    // Search shows the best matches first, so days would jump around.
    const title = searching ? null : memoryDay(memory.createdAt, now)
    const last = groups.at(-1)
    if (last && last.title === title) last.rows.push(memory)
    else groups.push({ title, rows: [memory] })
  }
  return groups
}

/** Deleting (with Undo) and sharing the memories a person picked. `onDone` runs once they are gone or shared. */
function useMemoryActions(workspaceId: string | null | undefined, workspaceName: string, onDone: () => void) {
  const [sharing, setSharing] = useState<MemoryItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const removeMany = useMutation(api.knowledge.memoryEdits.removeMany)
  const restoreMany = useMutation(api.knowledge.memoryEdits.restoreMany)
  const share = useMutation(api.knowledge.memories.moveToWorkspace)
  const remove = async (items: MemoryItem[]) => {
    const ids = items.filter(item => item.canDelete).map(item => item.memoryId as Id<'memories'>)
    if (!workspaceId) return
    if (!ids.length) { toast('Only the person who saved it can delete it.'); return }
    setBusy(true)
    const gone: Id<'memories'>[] = []
    try {
      for (const memoryIds of batches(ids)) gone.push(...await removeMany({ workspaceId: workspaceId, memoryIds }))
    } catch { toast.error('Couldn’t delete everything. Try again.') }
    setBusy(false)
    onDone()
    if (!gone.length) return
    toast(`${memoryCount(gone.length)} deleted.`, { action: { label: 'Undo', onClick: () => {
      void Promise.all(batches(gone).map(memoryIds => restoreMany({ workspaceId: workspaceId, memoryIds })))
        .then(back => { if (back.reduce((sum, count) => sum + count, 0) < gone.length) toast.error('Free holds 500 memories, so not all of them came back.') },
          () => { toast.error('Couldn’t bring them back. Try again.') })
    } } })
  }
  const confirmShare = async () => {
    if (!sharing || !workspaceId) return
    setBusy(true)
    const done = await Promise.allSettled(sharing.map(item => share({ workspaceId: workspaceId, memoryId: item.memoryId as Id<'memories'> })))
    setBusy(false)
    setSharing(null)
    onDone()
    if (done.some(result => result.status === 'rejected')) toast.error('Couldn’t share everything. Try again.')
    else toast(`Shared with ${workspaceName}.`)
  }
  return { sharing, setSharing, busy, remove, confirmShare }
}

/** Settings → Memories (internal/develop/memories.md). */
export default function MemoriesView() {
  const { activeWorkspaceId } = useWorkspace()
  const navigate = useSettingsNavigate()
  const base = useDefaultMemoryOwner()
  const everything = useMemoryCounts(base)
  const linked = Boolean(useSettingsParams().get('owner'))
  const [viewing, setViewing] = useState<MemoryImport['importId'] | null>(null)
  // Saving something starts the list afresh, so what was added is in sight.
  const [round, setRound] = useState(0)
  const draft = useMemoryDraft()
  const { imports, saving, save, undo, dismiss } = useMemoryImports(activeWorkspaceId)

  const submit = () => {
    if (!draft.entry || saving) return
    void save(draft.entry).then(saved => {
      if (!saved) return
      draft.clear()
      setViewing(null)
      setRound(current => current + 1)
    })
  }
  if (everything === undefined) return <MemoriesLoadingState />
  if (everything === null || !activeWorkspaceId) return <p className="py-8 text-center text-sm text-(--muted)">You don’t have access to memories here.</p>
  const empty = !everything.all && !imports.length && !linked
  return (
    <div className="flex flex-col gap-[22px]">
      <MemoryComposer draft={draft} disabled={saving} rows={empty ? 3 : 1} onSubmit={submit} placeholder="Tell me something to remember, or paste everything at once"
        action={<Button variant="primary" size="sm" disabled={!draft.entry || saving} onClick={submit}>{saving ? 'Saving' : 'Save'}</Button>} />
      {imports.length ? (
        <div className="flex flex-col gap-2">
          {imports.map(item => (
            <MemoryImportCard key={item.importId} row={item} viewing={viewing === item.importId}
              onView={() => setViewing(current => current === item.importId ? null : item.importId)}
              onUndo={() => { setViewing(null); void undo(item.importId) }}
              onDismiss={() => { setViewing(null); dismiss(item.importId) }}
              onUpgrade={() => navigate('/app/settings?section=workspace&workspace_tab=billing&upgrade=1')} />
          ))}
        </div>
      ) : null}
      {empty ? <StartRows app={draft.app} onBring={draft.bring} onImport={() => navigate('/app/settings?section=import')} />
        : <MemoryList key={`${activeWorkspaceId}:${base}:${round}:${viewing}`} workspaceId={activeWorkspaceId} base={base} importId={viewing} />}
    </div>
  )
}

/** The memories with their filters, or only what one import added. */
function MemoryList({ workspaceId, base, importId }: { workspaceId: string; base: MemoryOwner; importId: MemoryImport['importId'] | null }) {
  const { activeWorkspace } = useWorkspace()
  const params = useSettingsParams()
  const linkedMemory = params.get('memory')?.trim() || null
  const [owner, setOwner] = useState<MemoryOwner>(params.get('owner')?.trim() || base)
  const [topic, setTopic] = useState<MemoryTopic | null>(null)
  const [words, setWords] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(linkedMemory)
  const [selected, setSelected] = useState<ReadonlyMap<string, MemoryItem>>(new Map())
  const [now] = useState(() => Date.now())
  const search = useSettled(words?.trim() ?? '')
  const counts = useMemoryCounts(owner)
  const { results, status, loadMore } = useMemoryPage({ owner, topic, search, importId })
  const linked = useLinkedMemory(linkedMemory)
  const edit = useMutation(api.knowledge.memoryEdits.edit)
  const { agents } = useAgentDirectory()
  const agentOf = useMemo(() => new Map((agents ?? []).map(agent => [agent.principalId, agent as MemoryAgent])), [agents])
  const workspaceName = activeWorkspace?.name ?? 'the workspace'
  const inWorkspace = base === 'all'
  const clear = () => { setSelected(new Map()); setOpenId(null) }
  const { sharing, setSharing, busy, remove, confirmShare } = useMemoryActions(workspaceId, workspaceName, clear)

  // Filters can leave the first pages empty while later ones have matches.
  useEffect(() => { if (status === 'CanLoadMore' && !results.length) loadMore(MEMORY_PAGE) }, [loadMore, results.length, status])
  // The memory a chat's source chip links to, wherever it is in the list.
  const jumped = useRef(false)
  useEffect(() => {
    if (!linked || jumped.current) return
    jumped.current = true
    document.getElementById(`memory-${linked.memoryId}`)?.scrollIntoView({ block: 'center' })
  }, [linked])

  const apart = linked && !topic && !search && !importId && !results.some(row => row.memoryId === linked.memoryId) ? linked : null
  const row = (memory: MemoryItem) => (
    <MemoryRow key={memory.memoryId} memory={memory} agent={memory.ownerPrincipalId ? agentOf.get(memory.ownerPrincipalId) : undefined}
      workspaceName={workspaceName} now={now} canShare={inWorkspace} open={openId === memory.memoryId} selected={selected.has(memory.memoryId)}
      picking={selected.size > 0} highlighted={linkedMemory === memory.memoryId}
      onOpen={() => setOpenId(current => current === memory.memoryId ? null : memory.memoryId)}
      onSelect={() => setSelected(current => {
        const next = new Map(current)
        if (!next.delete(memory.memoryId)) next.set(memory.memoryId, memory)
        return next
      })}
      onEdit={content => edit({ workspaceId, memoryId: memory.memoryId as Id<'memories'>, content })}
      onShare={() => setSharing([memory])} onDelete={() => void remove([memory])} />
  )
  return (
    <>
      <ConfirmDialog isOpen={sharing !== null} destructive={false} busy={busy} busyLabel="Sharing…"
        title={sharing && sharing.length > 1 ? `Share ${memoryCount(sharing.length)}?` : 'Share this memory?'}
        description={`Everyone in ${workspaceName} will see ${sharing && sharing.length > 1 ? 'them, and their agents can use them' : 'it, and their agents can use it'}. This can’t be undone.`}
        confirmLabel="Share" onConfirm={() => void confirmShare()} onCancel={() => setSharing(null)} />
      <MemoryFilters counts={counts} topic={topic} words={words} onWords={setWords} onTopic={id => { clear(); setTopic(id) }}
        onSearch={() => { clear(); setWords(''); setTopic(null) }}>
        {inWorkspace || owner !== base ? <OwnerMenu workspaceId={workspaceId} owner={owner} base={base} agents={agentOf} onChoose={next => { clear(); setOwner(next) }} /> : null}
      </MemoryFilters>
      <div className="flex flex-col gap-[18px]">
        {apart ? <Section title="From your link">{row(apart)}</Section> : null}
        <Results rows={results} status={status} search={search} now={now} row={row} onMore={() => loadMore(MEMORY_PAGE)} />
      </div>
      <SelectionBar picked={[...selected.values()]} canShare={inWorkspace} busy={busy} onShare={setSharing} onDelete={() => void remove([...selected.values()])} onClear={() => setSelected(new Map())} />
    </>
  )
}

function Results({ rows, status, search, now, row, onMore }: {
  rows: MemoryItem[]; status: ReturnType<typeof useMemoryPage>['status']; search: string; now: number; row(memory: MemoryItem): ReactNode; onMore(): void
}) {
  if (!rows.length && status !== 'Exhausted') return <MemoriesLoadingState />
  if (!rows.length) return <p className="rounded-[18px] bg-(--soft-group) px-5 py-8 text-center text-[13px] text-(--muted)">{search ? `Nothing matches “${search}”.` : 'Nothing here yet.'}</p>
  return (
    <>
      {groupByDay(rows, now, Boolean(search)).map((group, index) => <Section key={`${group.title}-${index}`} title={group.title}>{group.rows.map(row)}</Section>)}
      {status !== 'Exhausted' ? (
        <Button variant="ghost" size="sm" className="self-center" disabled={status === 'LoadingMore'} onClick={onMore}>{status === 'LoadingMore' ? 'Loading' : 'Show more'}</Button>
      ) : null}
    </>
  )
}

function Section({ title, children }: { title: string | null; children: ReactNode }) {
  return (
    <section>
      {title ? <h3 className="px-1 pb-[7px] text-[12.5px] font-normal text-(--muted)">{title}</h3> : null}
      <div className={GROUP}>{children}</div>
    </section>
  )
}

/** Whose memories the list shows: everyone's, the person's own, or one teammate's or agent's. */
function OwnerMenu({ workspaceId, owner, base, agents, onChoose }: {
  workspaceId: string | null | undefined
  owner: MemoryOwner
  base: MemoryOwner
  agents: ReadonlyMap<string, MemoryAgent>
  onChoose(owner: MemoryOwner): void
}) {
  const live = useLiveWorkspaceManagement(workspaceId, 'people')
  const people = (live?.items ?? []).filter(item => item.kind === 'member' && item.status === 'active' && item.principalId && item.principalId !== live?.currentPrincipalId && !agents.has(item.principalId))
  const options: { id: MemoryOwner; name: string; icon: ReactNode }[] = [
    ...(base === 'all' ? [{ id: 'all', name: 'Everyone', icon: <UsersRound size={15} strokeWidth={1.75} /> }] : []),
    { id: 'mine', name: 'You', icon: <UserRound size={15} strokeWidth={1.75} /> },
    ...people.map(person => ({ id: person.principalId!, name: person.name, icon: <UserRound size={15} strokeWidth={1.75} /> })),
    ...[...agents].map(([id, agent]) => ({ id, name: agent.name, icon: <AgentCreature agent={agent} isDefault={agent.isDefault} size={17} /> })),
  ]
  const current = options.find(option => option.id === owner || (owner === live?.currentPrincipalId && option.id === 'mine'))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Whose memories"><span className="max-w-28 truncate">{current?.name ?? 'Everyone'}</span><ChevronDown size={14} /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-72 min-w-48 overflow-y-auto">
        {options.map(option => (
          <DropdownMenuItem key={option.id} onSelect={() => onChoose(option.id)}>
            {option.icon}<span className="min-w-0 flex-1 truncate">{option.name}</span>{option === current ? <Check size={14} /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What an empty page offers. */
function StartRows({ app, onBring, onImport }: { app: MemoryApp | null; onBring(app: MemoryApp): void; onImport(): void }) {
  return (
    <section>
      <h3 className="px-1 pb-2 text-sm font-medium text-(--foreground)">Start with what others already know</h3>
      <div className={GROUP}>
        {MEMORY_APPS.map(({ id, name }) => (
          <ImportRow key={id} icon={<ImportedAppLogo source={id} />} title={name} detail="Copy a prompt, paste the reply"
            end={<Button variant="outline" size="sm" onClick={() => onBring(id)}>{app === id ? 'Cancel' : 'Bring over'}</Button>} />
        ))}
        <ImportRow icon={<Laptop size={16} strokeWidth={1.75} />} title="This computer" detail="Instructions from Claude Code, Codex, Cursor and Gemini CLI"
          end={<Button variant="outline" size="sm" onClick={onImport}>Open Import</Button>} />
      </div>
    </section>
  )
}

/** The topics with their counts, or the search field once search is open. */
function MemoryFilters({ counts, topic, words, onTopic, onWords, onSearch, children }: {
  counts: ReturnType<typeof useMemoryCounts>
  topic: MemoryTopic | null
  /** Null while search is closed. */
  words: string | null
  onTopic(topic: MemoryTopic | null): void
  onWords(words: string | null): void
  onSearch(): void
  children: ReactNode
}) {
  const count = (value: number) => `${value.toLocaleString('en-US')}${counts?.more ? '+' : ''}`
  return (
    <div className="flex min-h-8 items-center gap-1">
      {words !== null ? (
        <div className="flex h-8 flex-1 items-center gap-2 rounded-full bg-(--soft-group) pr-1 pl-3">
          <Search size={15} className="shrink-0 text-(--muted)" />
          <Input autoFocus data-own-escape aria-label="Search memories" placeholder="Search memories" value={words} onChange={event => onWords(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onWords(null) } }}
            className="h-7 flex-1 border-0 bg-transparent px-0 text-[13px] shadow-none focus-visible:ring-0" />
          <Button variant="ghost" size="icon-xs" className="rounded-full" aria-label="Close search" onClick={() => onWords(null)}><X size={14} /></Button>
        </div>
      ) : (
        <>
          <div role="group" aria-label="Topic" className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
            {[null, ...MEMORY_TOPIC_IDS].map(id => (
              <Button key={id ?? 'all'} variant="ghost" size="sm" aria-pressed={topic === id} onClick={() => onTopic(id)}
                className={cn('h-[30px] shrink-0 gap-1.5 rounded-full px-[11px] text-[13px] font-normal text-(--muted)', topic === id && 'bg-(--surface-subtle) font-medium text-(--foreground)')}>
                {id ? MEMORY_TOPICS[id].label : 'All'}
                {counts ? <span className="text-xs font-normal text-(--muted-light) tabular-nums">{count(counts[id ?? 'all'])}</span> : null}
              </Button>
            ))}
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Search memories" title="Search" onClick={onSearch}><Search size={16} strokeWidth={1.75} /></Button>
          {children}
        </>
      )}
    </div>
  )
}

function SelectionBar({ picked, canShare, busy, onShare, onDelete, onClear }: {
  picked: MemoryItem[]; canShare: boolean; busy: boolean; onShare(items: MemoryItem[]): void; onDelete(): void; onClear(): void
}) {
  const shareable = picked.filter(item => item.mine && item.isPrivate)
  if (!picked.length) return null
  return (
    <div role="toolbar" aria-label="Selected memories" className="sticky bottom-0 z-10 flex h-[42px] items-center gap-1 self-center rounded-full border border-(--border) bg-(--surface-elevated) pr-1.5 pl-4 text-[13px] shadow-lg">
      <span className="pr-2 whitespace-nowrap tabular-nums">{picked.length} selected</span>
      {canShare && shareable.length ? (
        <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={() => onShare(shareable)}><UsersRound size={14} />Share</Button>
      ) : null}
      <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={onDelete}><Trash2 size={14} />Delete</Button>
      <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label="Clear selection" onClick={onClear}><X size={15} /></Button>
    </div>
  )
}
