'use client'

/**
 * Global search (Cmd+K): everything the person can open, by its name and by the text inside it. Search and navigation
 * are wired here, ranking is in `global-search.ts`, and the window itself is @overlay/ui's CommandPalette. The sidebar
 * alone owns Cmd/Ctrl+K; cmdk must not filter these ranked rows.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useConvexAuth, useQuery } from 'convex/react'
import { FileText, ListChecks, MessageSquare, MessagesSquare, Plug, Server, Sparkles, Zap, type LucideIcon } from 'lucide-react'
import type { WorkItem } from '@overlay/app-core'
import { cn } from '@overlay/ui'
import { unstyledButton } from '@overlay/ui/control-reset'
import { CommandPalette, type CommandPaletteRow } from '@overlay/ui/overlays'
import { Button } from '@overlay/ui/primitives'
import { AgentCreature } from '@/components/orb/Creature'
import { useAuthorization } from '@/components/providers/AuthorizationProvider'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { ScopeTag } from '@/components/layout/ScopeTag'
import { SearchScopeFilter, type SearchScope } from '@/components/layout/SearchScopeFilter'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { useMentionSearch } from '@/hooks/use-mention-search'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { findRequest } from '@/shared/chat/find-request'
import { searchSpots } from '@/shared/chat/search-text'
import type { MentionCategory, MentionType } from '@/shared/knowledge/mention-types'
import { hrefForTask } from '@/shared/work/context-links'
import { WORK_STATUS_LABELS } from '@/shared/work/status'
import { api } from '../../../convex/_generated/api'
import {
  answers, bestPassage, mergeResults, rankResults, SEARCH_KINDS, shortAge, snippetText, type SearchKind, type SearchResult,
} from './global-search'
import { agentThreadHref } from './sidebar-nav'
import { useTextSearch } from './useTextSearch'

const ICONS: Record<Exclude<SearchKind, 'agent'>, LucideIcon> = {
  thread: MessagesSquare, chat: MessageSquare, file: FileText, work: ListChecks, automation: Zap, skill: Sparkles, mcp: Server, connector: Plug,
}
const RECENT = 8
const SHOWN = 60
const NO_CATEGORIES: MentionCategory[] = []

function hrefFor(result: SearchResult, messageId: string | undefined): string {
  const id = encodeURIComponent(result.id)
  switch (result.kind) {
    case 'thread': {
      const href = agentThreadHref('/app/agents', result.agentId ?? '', result.id, result.scope)
      return messageId ? `${href}&message=${encodeURIComponent(messageId)}` : href
    }
    case 'chat': return `/app/chat?id=${id}${result.room && messageId ? `&message=${encodeURIComponent(messageId)}` : ''}`
    case 'agent': return `/app/agents?agentId=${id}`
    case 'work': return hrefForTask(result.id)
    case 'file': return result.note ? `/app/notes?id=${id}` : `/app/files?file=${id}`
    case 'automation': return `/app/automations?automationId=${id}`
    case 'skill': return `/app/tools?view=skills&id=${id}`
    case 'mcp': return `/app/tools?view=mcps&id=${id}`
    case 'connector': return `/app/tools?view=apps&slug=${id}`
  }
}

/** Text with the words that were searched for marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const parts: ReactNode[] = []
  let from = 0
  for (const [start, end] of searchSpots(text, query)) {
    if (start < from) continue
    parts.push(text.slice(from, start), <mark key={start} className="search-mark">{text.slice(start, end)}</mark>)
    from = end
  }
  return <>{parts}{text.slice(from)}</>
}

function fromMentions(categories: MentionCategory[]): SearchResult[] {
  return categories.flatMap(({ items }) => items.map((item): SearchResult => {
    const scope = item.meta?.scope
    return {
      kind: item.type as SearchKind, id: item.id, title: item.name, logoUrl: item.logoUrl,
      scope: scope === 'personal' || scope === 'workspace' ? scope : undefined,
      ...(item.type === 'file' ? { note: item.description === 'note' } : { description: item.description }),
    }
  }))
}

interface GlobalSearchDialogProps {
  open: boolean
  onClose: () => void
  initialCategory?: MentionType | null
  initialQuery?: string
  /** Scopes results to the workspace the user is viewing. */
  workspaceId?: string | null
}

export function GlobalSearchDialog({ open, onClose, initialCategory = null, initialQuery = '', workspaceId = null }: GlobalSearchDialogProps) {
  const router = useRouter()
  const buildWorkspaceHref = useWorkspaceHref()
  const currentScope = usePanelScope()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<SearchKind | null>(null)
  const [scope, setScope] = useState<SearchScope>('all')
  const [openedAt, setOpenedAt] = useState(0)
  const words = query.trim()

  useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      setQuery(initialQuery)
      setKind(initialCategory === 'person' ? null : initialCategory)
      setOpenedAt(Date.now())
    })
  }, [open, initialCategory, initialQuery])

  const directory = useAgentDirectory({ enabled: open })
  const agents = useMemo(() => (workspaceId && directory.workspaceId === workspaceId ? directory.agents ?? [] : []).filter(agent => !agent.archivedAt),
    [directory.agents, directory.workspaceId, workspaceId])
  const agentById = useMemo(() => new Map(agents.map(agent => [agent.id, agent])), [agents])

  const { capabilities } = useOverlayCapabilities()
  const { allows } = useAuthorization()
  const workEnabled = capabilities.work && allows({ all: ['work.use'] })
  // Tasks are like agents: the person's visible tasks, live, filtered here.
  const { isAuthenticated, isLoading: convexAuthLoading } = useConvexAuth()
  const liveTasks = useQuery(
    api.work.browse.list,
    open && workEnabled && workspaceId && isAuthenticated && !convexAuthLoading ? { workspaceId } : 'skip',
  ) as WorkItem[] | null | undefined

  const here = useMemo<SearchResult[]>(() => [
    ...agents.map((agent): SearchResult => ({ kind: 'agent', id: agent.id, title: agent.name, description: agent.description || agent.instructions || '' })),
    ...(liveTasks ?? []).map((task): SearchResult => ({
      kind: 'work', id: task.id, title: task.title, detail: WORK_STATUS_LABELS[task.status], description: task.description ?? '', scope: task.scope, at: task.updatedAt,
    })),
  ], [agents, liveTasks])

  const searchMentions = useMentionSearch()
  const [named, setNamed] = useState<{ query: string; categories: MentionCategory[] } | null>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    // Each keystroke's answer replaces the previous one only while it is still the current query.
    searchMentions(words).catch(() => NO_CATEGORIES).then((categories) => { if (live) setNamed({ query: words, categories }) })
    return () => { live = false }
  }, [open, searchMentions, words])

  const text = useTextSearch({ open, workspaceId, query })
  const loading = named?.query !== words || text.searching

  // Until the new words are answered, the last answer that still fits them stays, so the list never blinks empty.
  const mentioned = useMemo(() => fromMentions(named?.categories ?? NO_CATEGORIES), [named])
  const all = useMemo(() => {
    const inScope = (result: SearchResult) => scope === 'all' || result.scope === scope
    if (!words) {
      const recent = text.recent.toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0))
      const listed = kind ? mergeResults([recent, mentioned, here]).filter(result => result.kind === kind) : recent.length ? recent.slice(0, RECENT) : mentioned
      return listed.filter(inScope)
    }
    const byName = named?.query === words ? mentioned : mentioned.filter(result => answers(result, words))
    return rankResults(mergeResults([byName, here.filter(result => answers(result, words)), text.results]).filter(inScope), words)
  }, [here, kind, mentioned, named?.query, scope, text.recent, text.results, words])
  const counts = useMemo(() => {
    const count = new Map<SearchKind, number>()
    for (const result of all) count.set(result.kind, (count.get(result.kind) ?? 0) + 1)
    return count
  }, [all])
  const results = useMemo(() => (kind ? all.filter(result => result.kind === kind) : all).slice(0, SHOWN), [all, kind])

  const rows = useMemo(() => results.map((result): CommandPaletteRow => {
    const agent = result.kind === 'agent' ? agentById.get(result.id) : undefined
    const Icon = result.kind === 'agent' ? null : ICONS[result.kind]
    const passage = words ? bestPassage(result, words) : undefined
    const more = result.passages?.length ?? 0
    // Only an item from the other mode is tagged, and only under All: a filtered list already says what it holds.
    const tagged = scope === 'all' && result.scope && result.scope !== currentScope
    return {
      kind: 'item', id: `${result.kind}-${result.id}`, label: result.title, logoUrl: result.logoUrl,
      title: words ? <Marked text={result.title} query={words} /> : result.title,
      description: result.detail ?? (result.agentId ? agentById.get(result.agentId)?.name : undefined),
      icon: agent ? <AgentCreature agent={agent} isDefault={agent.isDefault} size={18} /> : Icon ? <Icon size={15} strokeWidth={1.75} /> : undefined,
      trailing: tagged ? <ScopeTag scope={result.scope!} /> : undefined,
      time: result.at ? shortAge(result.at, openedAt) : undefined,
      snippet: passage ? <>{passage.author ? `${passage.author}: ` : ''}<Marked text={snippetText(passage.text, words)} query={words} /></> : undefined,
      note: more > 1 ? `${more} matches` : undefined,
    }
  }), [agentById, currentScope, openedAt, results, scope, words])

  const activate = useCallback((row: CommandPaletteRow) => {
    const result = results.find(candidate => `${candidate.kind}-${candidate.id}` === row.id)
    if (!result) return
    const passage = words ? bestPassage(result, words) : undefined
    // Opens where the words are, with the find bar on them.
    if (passage?.id && (result.kind === 'thread' || result.kind === 'chat')) {
      findRequest.ask({ conversationId: result.id, query: words, id: passage.id, linked: result.kind === 'thread' || result.room })
    }
    router.push(buildWorkspaceHref(workspaceId, hrefFor(result, passage?.id), result.scope ?? currentScope))
    onClose()
  }, [buildWorkspaceHref, currentScope, onClose, results, router, words, workspaceId])

  const kinds = SEARCH_KINDS.filter(option => counts.has(option.kind) || option.kind === kind)
  return (
    <CommandPalette
      open={open}
      onClose={onClose}
      query={query}
      onQueryChange={setQuery}
      placeholder="Search messages, files, chats and tasks"
      rows={rows}
      resetKey={`${words}:${kind}:${scope}`}
      loading={loading}
      heading={!words && !kind && rows.length ? 'Recent' : undefined}
      emptyState={loading || rows.length ? undefined : words ? <>Nothing found for “{words}”</> : <>Nothing here yet</>}
      onActivateRow={activate}
      filter={<SearchScopeFilter value={scope} onChange={setScope} />}
      filters={(words || kind) && kinds.length ? (
        <div role="group" aria-label="Kinds of results" className="flex shrink-0 gap-0.5 overflow-x-auto px-2.5 pb-1.5 [scrollbar-width:none]">
          <KindButton label="Everything" count={words ? all.length : undefined} active={!kind} onSelect={() => setKind(null)} />
          {kinds.map(option => (
            <KindButton key={option.kind} label={option.label} count={words ? counts.get(option.kind) ?? 0 : undefined}
              active={kind === option.kind} onSelect={() => setKind(option.kind)} />
          ))}
        </div>
      ) : null}
    />
  )
}

function KindButton({ label, count, active, onSelect }: { label: string; count?: number; active: boolean; onSelect(): void }) {
  return (
    <Button
      variant="ghost" type="button" aria-pressed={active}
      // Keep focus in the search input so typing and arrow keys keep working.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={unstyledButton(cn('h-7 shrink-0 rounded-lg px-[9px] text-xs hover:text-(--foreground)',
        active ? 'bg-(--foreground)/9 text-(--foreground)' : 'text-(--muted)'))}
    >
      {label}{count === undefined ? null : <span className="ml-[5px] text-(--muted-light) tabular-nums">{count}</span>}
    </Button>
  )
}
