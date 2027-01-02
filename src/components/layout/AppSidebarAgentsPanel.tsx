'use client'

import { useLocalThreadsOnly, useNewAgentThread } from '@/components/desktop/useNewAgentThread'
import { useIsSoloWorkspace } from '@/hooks/use-solo-workspace'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { readWorkspacePathScope } from '@/shared/workspaces/routing'
import { DEFAULT_PANEL_SCOPE } from '@/shared/workspaces/panel-scope'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  ChevronRight,
  Loader2,
  Pin,
} from 'lucide-react'
import { Plus } from '@overlay/ui/icons'
import { isLocalAgentThreadId, isPrivateThreadId } from '@/shared/agents/private-threads'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'
import type { WorkspaceAgentBundle, WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem, Button, ItemContextMenu, type MenuGroups, TooltipProvider, toast } from '@overlay/ui/primitives'
import { announceArchived } from '@/shared/app/archive-toast'
import { beginNavigationIntent } from '@/shared/app/navigation-intent'
import { AgentCreature } from '@/components/orb/Creature'
import { automationHref } from '@overlay/app-core/automations'
import {
  AGENT_DRAFT_PREVIEW_EVENT,
  type AgentDraftPreviewEventDetail,
  type AgentDraftPreviewPatch,
} from '@/shared/workspace/sidebar-events'
import {
  agentModeForViewer,
  agentsForMode,
  getAgentOpenedAt,
  getLastOpenedAgentId,
  rememberAgentOpened,
  sortAgentsByRecency,
} from '@/shared/agents/last-agent-by-workspace'
import {
  CHAT_TITLE_UPDATED_EVENT,
  dispatchChatCreated,
  isPlaceholderChatTitle,
  mergeChatTitle,
  type ChatTitleUpdatedDetail,
} from '@/shared/chat/chat-title'
import {
  agentHref,
  agentThreadHref,
  type AgentsPanelView,
} from './sidebar-nav'
import { AgentThreadRows, type ThreadMenu } from './AppSidebarAgentThreads'
import { useAgentMenus } from './sidebar/useAgentMenus'
import { isPinnedChief, pinChiefs } from '@/shared/agents/chief-identity'
import { useAgentExpansion } from './sidebar/useAgentExpansion'
import { useFlipReorder } from './sidebar/useFlipReorder'
import { AgentThreadActivityProvider, useAgentActivityMap, useAgentThreadActivity } from './sidebar/AgentThreadActivityProvider'
import { AgentStatusBadge, agentStatusText } from './sidebar/ThreadActivityIndicator'
import { Fold } from './Fold'
import { hasThreadActivity } from '@/shared/agents/thread-activity'
import { useAgentDirectory, useEnsurePersonalChief } from '@/hooks/use-agent-directory'
import { useAgentNeedsModel } from '@/hooks/use-agent-needs-model'
import { useMutation, useQueries } from 'convex/react'
import { useLocalThreadArchive, useLocalThreadDirectory } from '@/components/desktop/useLocalThreadArchive'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * Thread switches on the same page only change `?agent=`/`?id=`. Next's native
 * history integration updates `useSearchParams` synchronously, so the thread
 * swaps in without an RSC round trip or a route loading state. Other pages
 * still use the router.
 */
function softNavigate(router: ReturnType<typeof useRouter>, href: string) {
  if (typeof window !== 'undefined') {
    const target = new URL(href, window.location.href)
    if (target.origin === window.location.origin && target.pathname === window.location.pathname) {
      window.history.pushState(null, '', `${target.pathname}${target.search}${target.hash}`)
      return
    }
  }
  router.push(href)
}

type AgentBundleMap = Record<string, WorkspaceAgentBundle | 'loading' | 'error'>

function bundleThreadTitle(bundle: AgentBundleMap[string] | undefined, conversationId: string): string {
  if (!bundle || bundle === 'loading' || bundle === 'error') return 'Thread'
  return bundle.threads.find((thread) => thread.conversationId === conversationId)?.title || 'Thread'
}

/** Live thread lists for the agents whose rows are open. Each is its own Convex subscription. */
function useAgentBundles(workspaceId: string | null, agentIds: readonly string[]) {
  // Private threads come from the desktop app, never from Convex (internal/develop/private-threads.md).
  const { threads, active, copiesUnavailable, setPinned, setUnread } = useLocalThreadDirectory(workspaceId)
  // Chats and automations on this computer are listed on their own pages.
  const localThreads = useMemo(() => ({ ...active, threads: active.threads?.filter(({ id }) => isLocalAgentThreadId(id)) ?? null }), [active])
  const agentIdsKey = JSON.stringify(agentIds)
  const queries = useMemo(() => {
    const ids: string[] = JSON.parse(agentIdsKey)
    return Object.fromEntries(workspaceId
      ? ids.map((agentId) => [agentId, { query: api.agents.threads.bundle, args: { workspaceId, agentId } }])
      : [])
  }, [agentIdsKey, workspaceId])
  const results = useQueries(queries)
  // A first-message rename names the thread before the saved title arrives.
  const [titleOverrides, setTitleOverrides] = useState<Record<string, string>>({})
  useEffect(() => {
    const onTitleUpdated = (event: Event) => {
      const { chatId, title } = (event as CustomEvent<ChatTitleUpdatedDetail>).detail ?? {}
      if (!chatId || !title) return
      setTitleOverrides((current) => {
        const next = { ...current }
        if (!isPlaceholderChatTitle(title)) next[chatId] = title
        else delete next[chatId]
        return next
      })
    }
    window.addEventListener(CHAT_TITLE_UPDATED_EVENT, onTitleUpdated)
    return () => window.removeEventListener(CHAT_TITLE_UPDATED_EVENT, onTitleUpdated)
  }, [])
  const bundles = useMemo<AgentBundleMap>(() => Object.fromEntries(Object.keys(queries).map((agentId) => {
    const result = results[agentId] as WorkspaceAgentBundle | null | undefined | Error
    if (result === undefined) return [agentId, 'loading']
    if (!result || result instanceof Error) return [agentId, 'error']
    const synced = result.threads.map((thread) => ({
      ...thread,
      title: mergeChatTitle(titleOverrides[thread.conversationId] ?? thread.title, thread.title),
    }))
    const local = threads.filter(thread => thread.agentId === agentId && !thread.archivedAt && isLocalAgentThreadId(thread.conversationId))
    return [agentId, {
      ...result,
      threads: local.length ? [...synced, ...local].sort((a, b) => b.lastModified - a.lastModified) : synced,
    }]
  })), [threads, queries, results, titleOverrides])
  return { bundles, localThreads, copiesUnavailable, setPinned, setUnread }
}

function useSidebarAgentDirectory(workspaceId: string | null) {
  const live = useAgentDirectory()
  const agents = live.agents ?? []
  const viewerPrincipalId = live.viewerPrincipalId
  const loading = live.status === 'loading'
  // Unsaved editor drafts, keyed by workspace so switching workspaces drops them.
  const [drafts, setDrafts] = useState<{ workspaceId: string | null; previews: Record<string, AgentDraftPreviewPatch> }>(
    { workspaceId, previews: {} },
  )
  const draftPreviews = drafts.workspaceId === workspaceId ? drafts.previews : {}

  useEffect(() => {
    const onDraftPreview = (event: Event) => {
      const detail = (event as CustomEvent<AgentDraftPreviewEventDetail>).detail
      if (!detail || detail.workspaceId !== workspaceId) return
      setDrafts((current) => {
        const next = { ...(current.workspaceId === workspaceId ? current.previews : {}) }
        if (detail.patch) next[detail.agentId] = detail.patch
        else delete next[detail.agentId]
        return { workspaceId, previews: next }
      })
    }
    window.addEventListener(AGENT_DRAFT_PREVIEW_EVENT, onDraftPreview)
    return () => window.removeEventListener(AGENT_DRAFT_PREVIEW_EVENT, onDraftPreview)
  }, [workspaceId])

  return { agents, viewerPrincipalId, draftPreviews, loading }
}

function useAgentActions({
  workspaceId,
  baseHref,
  buildWorkspaceHref,
  view,
  onNavigate,
  bundles,
  activeAgentId,
  activeConversationId,
  sortedAgents,
  onAgentUsed,
}: {
  workspaceId: string | null
  baseHref: string
  buildWorkspaceHref: ReturnType<typeof useWorkspaceHref>
  view: AgentsPanelView
  onNavigate?: () => void
  bundles: AgentBundleMap
  activeAgentId: string | null
  activeConversationId: string | null
  sortedAgents: WorkspaceAgentDirectoryItem[]
  /** Re-sorts the list so the agent just used moves up right away. */
  onAgentUsed: () => void
}) {
  const router = useRouter()
  const createAgentThread = useNewAgentThread(workspaceId)
  const localOnly = useLocalThreadsOnly(workspaceId)
  const { setArchived: setLocalArchived } = useLocalThreadArchive(workspaceId)
  const setAgentThreadArchived = useMutation(api.agents.threads.setArchived)
  const [openError, setOpenError] = useState<string | null>(null)
  const [creatingThreadFor, setCreatingThreadFor] = useState<string | null>(null)

  useEffect(() => {
    setOpenError(null)
  }, [workspaceId])

  const openAgent = useCallback((
    agent: WorkspaceAgentDirectoryItem,
    navigation: 'push' | 'replace' = 'push',
    /** A thread just archived: the live list may not reflect it yet, so never open it. */
    skipConversationId?: string,
  ) => {
      if (!workspaceId) return
      // The destination already resolves its main thread and owns cancellation/retry.
      // On Free an agent opens on this computer, and its page finds or starts the thread here.
      const live = localOnly && agentAllowsLocalComputer(agent) ? undefined : bundles[agent.id]
      const thread = (live && typeof live === 'object'
        ? live.threads.find((row) => !row.archivedAt && row.conversationId !== skipConversationId)
        : undefined)
      rememberAgentOpened(workspaceId, agent.id)
      setOpenError(null)
      if (thread && !isPrivateThreadId(thread.conversationId)) dispatchChatCreated({
        chat: {
          _id: thread.conversationId,
          title: thread.title,
          lastModified: Date.now(),
          conversationType: 'dm',
        },
      })
      const href = thread
        ? agentThreadHref(baseHref, agent.id, thread.conversationId, view)
        : agentHref(baseHref, agent.id, view)
      beginNavigationIntent(href)
      if (navigation === 'replace') router.replace(href)
      else router.push(href)
      if (navigation === 'push') onNavigate?.()
  }, [baseHref, bundles, localOnly, onNavigate, router, view, workspaceId])

  const openThread = useCallback((
    agent: WorkspaceAgentDirectoryItem,
    conversationId: string,
  ) => {
    const href = agentThreadHref(baseHref, agent.id, conversationId, view)
    beginNavigationIntent(href)
    rememberAgentOpened(workspaceId, agent.id)
    // Move the agent up in the same frame as the click, before the route commits.
    onAgentUsed()
    softNavigate(router, href)
    onNavigate?.()
  }, [baseHref, onAgentUsed, onNavigate, router, view, workspaceId])

  const openAutomation = useCallback((automationId: string) => {
    const href = automationHref({ _id: automationId })
    beginNavigationIntent(buildWorkspaceHref(workspaceId, href, view))
    router.push(buildWorkspaceHref(workspaceId, href, view))
    onNavigate?.()
  }, [buildWorkspaceHref, onNavigate, router, view, workspaceId])

  const createThread = useCallback(async (agent: WorkspaceAgentDirectoryItem) => {
    if (!workspaceId || creatingThreadFor) return
    setCreatingThreadFor(agent.id)
    try {
      const thread = await createAgentThread(agent)
      rememberAgentOpened(workspaceId, agent.id)
      onAgentUsed()
      softNavigate(router, agentThreadHref(baseHref, agent.id, thread.conversationId, view))
      onNavigate?.()
    } catch {
      toast.error('Could not start a thread. Please try again.')
    } finally {
      setCreatingThreadFor(null)
    }
  }, [baseHref, createAgentThread, creatingThreadFor, onAgentUsed, onNavigate, router, view, workspaceId])

  const archiveThread = useCallback(async (
    agent: WorkspaceAgentDirectoryItem,
    conversationId: string,
    archived: boolean,
  ) => {
    if (!workspaceId) return
    try {
      // Only this thread is archived: the agent stays where it is, and the thread lands in Settings → Archived.
      const archivedTitle = bundleThreadTitle(bundles[agent.id], conversationId)
      const update = async (value: boolean) => {
        if (isPrivateThreadId(conversationId)) return setLocalArchived(conversationId, value)
        await setAgentThreadArchived({ workspaceId, agentId: agent.id, conversationId: conversationId as Id<'conversations'>, archived: value })
      }
      await update(archived)
      if (archived) {
        announceArchived({ name: archivedTitle, undo: () => update(false) })
        // Archiving the thread being viewed moves on to the agent's next active thread (a fresh one if none is left).
        if (activeConversationId === conversationId) {
          try {
            await openAgent(agent, 'replace', conversationId)
          } catch {
            setOpenError(`Could not open ${agent.name}. Check your connection and retry.`)
          }
        }
      }
    } catch {
      toast.error('Could not update this thread.')
    }
  }, [activeConversationId, bundles, openAgent, setAgentThreadArchived, setLocalArchived, workspaceId])

  const openAgentById = useCallback(async (
    agent: WorkspaceAgentDirectoryItem,
    navigation: 'push' | 'replace' = 'push',
  ) => {
    try {
      await openAgent(agent, navigation)
    } catch {
      setOpenError(`Could not open ${agent.name}. Check your connection and retry.`)
    }
  }, [openAgent])

  const retryOpen = useCallback(() => {
    const lastOpenedId = getLastOpenedAgentId(workspaceId)
    const targetAgent = (activeAgentId ? sortedAgents.find((agent) => agent.id === activeAgentId) : undefined)
      ?? (lastOpenedId ? sortedAgents.find((agent) => agent.id === lastOpenedId) : undefined)
      ?? sortedAgents[0]
    if (!targetAgent) return
    setOpenError(null)
    void openAgentById(targetAgent, 'replace')
  }, [activeAgentId, openAgentById, sortedAgents, workspaceId])

  return {
    openingAgentId: null,
    openError,
    creatingThreadFor,
    openAgentById,
    openThread,
    openAutomation,
    createThread,
    archiveThread,
    retryOpen,
  }
}

function AgentListRow({
  agent,
  pinned,
  pinnedAlone = false,
  isExpanded,
  activityOnly = false,
  isActive,
  anyOpening,
  isOpening,
  bundle,
  activeConversationId,
  creatingThread,
  onToggleExpanded,
  onOpenThread,
  onOpenAutomation,
  onCreateThread,
  onArchiveThread,
  threadMenu,
  agentMenu,
}: {
  agent: WorkspaceAgentDirectoryItem
  pinned: boolean
  /** The only pinned chief in this tab. */
  pinnedAlone?: boolean
  isExpanded: boolean
  activityOnly?: boolean
  isActive: boolean
  anyOpening: boolean
  isOpening: boolean
  bundle: WorkspaceAgentBundle | 'loading' | 'error'
  activeConversationId: string | null
  creatingThread: boolean
  onToggleExpanded: (agentId: string) => void
  onOpenThread: (agent: WorkspaceAgentDirectoryItem, conversationId: string) => void
  onOpenAutomation: (automationId: string) => void
  onCreateThread: (agent: WorkspaceAgentDirectoryItem) => void
  onArchiveThread: (agent: WorkspaceAgentDirectoryItem, conversationId: string, archived: boolean) => void
  threadMenu: ThreadMenu
  agentMenu: (agent: WorkspaceAgentDirectoryItem) => MenuGroups
}) {
  const activity = useAgentThreadActivity(agent.id)
  const needsModel = useAgentNeedsModel(agent)
  const statusText = [needsModel && 'needs a model', agentStatusText(activity)].filter(Boolean).join(', ')
  const statusLabel = statusText ? <span className="sr-only">, {statusText}</span> : null
  const threads = (
    <Fold open={isExpanded}>
      <AgentThreadRows
        agent={agent}
        bundle={bundle}
        activity={activity}
        activityOnly={activityOnly}
        activeConversationId={activeConversationId}
        onOpenThread={onOpenThread}
        onOpenAutomation={onOpenAutomation}
        onArchiveThread={onArchiveThread}
        threadMenu={threadMenu}
      />
    </Fold>
  )
  // A pinned chief is a tile (avatar and name) in the row of pinned chiefs above the list, like pinned conversations
  // in iMessage. Its threads span the row below the tiles.
  if (pinned && !activityOnly) {
    return (
      <>
        <div data-agent-row={agent.id} data-pinned-chief={agent.id} className={`row-start-1 min-w-0 ${pinnedAlone ? 'mx-auto w-fit min-w-1/2 max-w-full' : ''}`}>
          <ItemContextMenu label={agent.name} groups={() => agentMenu(agent)}>
          <div className="group/tile relative">
            <Button variant="ghost" type="button" disabled={anyOpening} aria-expanded={isExpanded}
              data-active={isActive} aria-current={isActive ? 'page' : undefined} onClick={() => onToggleExpanded(agent.id)}
              className="flex h-auto w-full flex-col items-center gap-[9px] rounded-[18px] px-[30px] pb-[11px] pt-3.5 text-[14.5px] font-medium text-(--foreground) hover:bg-(--surface-subtle) in-data-menu-open:bg-(--surface-subtle) data-[active=true]:bg-(--shell-selected)">
              <span className="relative flex size-[46px] items-center justify-center">
                {isOpening
                  ? <Loader2 size={18} className="animate-spin" />
                  : <AgentCreature isDefault={agent.isDefault} agent={agent} size={46} />}
                <AgentStatusBadge activity={activity} waiting={needsModel} shape={agent.avatarShape} />
              </span>
              <span className="max-w-full truncate leading-5">{agent.name}{statusLabel}</span>
            </Button>
            <Button variant="ghost" size="icon-xs" type="button" aria-label={`New thread with ${agent.name}`} title="New thread"
              disabled={creatingThread}
              onClick={() => {
                if (!isExpanded) onToggleExpanded(agent.id)
                onCreateThread(agent)
              }}
              className="absolute right-1.5 top-1.5 text-(--muted) focus-visible:opacity-100 md:opacity-0 md:group-hover/tile:opacity-100">
              {creatingThread ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
            </Button>
          </div>
          </ItemContextMenu>
        </div>
        <div className="col-span-full row-start-2">{threads}</div>
      </>
    )
  }
  return (
    <SidebarMenuItem data-agent-row={agent.id}>
      <ItemContextMenu label={agent.name} groups={() => agentMenu(agent)}>
      <div className="group/agent-row relative">
        <SidebarMenuButton
          isActive={isActive}
          disabled={anyOpening}
          className="h-12 gap-3 rounded-[10px] text-[14.5px] font-medium group-has-data-[sidebar=menu-action]/menu-item:pr-9 md:group-has-data-[sidebar=menu-action]/menu-item:pr-2.5 md:group-hover/agent-row:pr-14! md:group-has-focus-visible/agent-row:pr-14!"
          // The row only expands or collapses its threads; opening happens from a thread.
          aria-expanded={isExpanded}
          onClick={() => onToggleExpanded(agent.id)}
        >
          <span className="relative flex size-8 shrink-0 items-center justify-center">
            {isOpening
              ? <Loader2 size={18} className="animate-spin" />
              : <AgentCreature isDefault={agent.isDefault} agent={agent} size={32} />}
            <AgentStatusBadge activity={activity} waiting={needsModel} shape={agent.avatarShape} />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5"><span className="truncate">{agent.name}</span>{pinned ? <Pin size={11} className="shrink-0 text-(--muted)" aria-label="Pinned chief of staff" /> : null}{statusLabel}</span>
        </SidebarMenuButton>
        <SidebarMenuAction
          aria-label={`New thread with ${agent.name}`}
          title="New thread"
          disabled={creatingThread}
          className="right-2 top-[14px] md:right-8 [&>svg]:size-4 md:opacity-0 md:group-hover/agent-row:opacity-100 md:group-has-focus-visible/agent-row:opacity-100"
          onClick={(event) => {
            event.stopPropagation()
            if (!isExpanded) onToggleExpanded(agent.id)
            onCreateThread(agent)
          }}
        >
          {creatingThread ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
        </SidebarMenuAction>
        <SidebarMenuAction
          className="right-2 top-[14px] hidden md:flex [&>svg]:size-[15px] md:opacity-0 md:group-hover/agent-row:opacity-100 md:group-has-focus-visible/agent-row:opacity-100"
          aria-label={isExpanded ? `Collapse ${agent.name}` : `Expand ${agent.name}`}
          aria-expanded={isExpanded}
          onClick={(event) => {
            event.stopPropagation()
            onToggleExpanded(agent.id)
          }}
        >
          <ChevronRight className={`transition-transform duration-(--motion-move) ease-(--motion-ease) ${isExpanded ? 'rotate-90' : ''}`} aria-hidden />
        </SidebarMenuAction>
      </div>
      </ItemContextMenu>
      {threads}
    </SidebarMenuItem>
  )
}

const AGENT_NAME_WIDTHS = ['58%', '44%', '66%']

/**
 * The Agents panel while the directory loads: the pinned chief tile (the `AgentListRow` tile: 46px avatar over its
 * name) above `h-12` agent rows (32px avatar, name). Activity mode lists chiefs as rows, so it has no tile.
 */
export function AgentsPanelSkeleton({ activityOnly = false }: { activityOnly?: boolean }) {
  return (
    <SidebarMenu role="status" aria-label="Loading agents">
      {activityOnly ? null : (
        <SidebarMenuItem aria-hidden className="pb-2 pt-1">
          <div className="mx-auto flex w-1/2 flex-col items-center gap-[9px] px-3 pb-[11px] pt-3.5">
            <div className="ui-skeleton-line size-[46px] shrink-0 rounded-full" />
            <div className="flex h-5 w-full items-center justify-center">
              <div className="ui-skeleton-line h-2.5 w-3/5 rounded-sm" />
            </div>
          </div>
        </SidebarMenuItem>
      )}
      {AGENT_NAME_WIDTHS.map((width) => (
        <SidebarMenuItem key={width} aria-hidden>
          <div className="flex h-12 items-center gap-3 px-2">
            <div className="ui-skeleton-line size-8 shrink-0 rounded-full" />
            <div className="ui-skeleton-line h-2.5 flex-1 rounded-sm" style={{ maxWidth: width }} />
          </div>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

function ActivityAgentRow({ agentId, activityOnly, children }: { agentId: string; activityOnly: boolean; children: React.ReactNode }) {
  const activity = useAgentThreadActivity(agentId)
  if (activityOnly && !activity?.some((item) => hasThreadActivity(item.status))) return null
  return <>{children}</>
}

function AgentActivityEmptyState({ agentIds }: { agentIds: string[] }) {
  const activity = useAgentActivityMap()
  if (agentIds.some((id) => activity[id] === undefined)) return null
  if (agentIds.some((id) => activity[id].some((item) => hasThreadActivity(item.status)))) return null
  return <SidebarMenuItem><p className="px-2.5 py-2 text-xs text-(--muted-light)">No activity yet</p></SidebarMenuItem>
}

export function AgentsInlinePanel({
  workspaceId,
  baseHref = '/app/agents',
  view = DEFAULT_PANEL_SCOPE,
  onNavigate,
  activityOnly = false,
}: {
  workspaceId: string | null
  baseHref?: string
  view?: AgentsPanelView
  onNavigate?: () => void
  activityOnly?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const activeAgentId = searchParams?.get('agent') ?? searchParams?.get('agentId') ?? null
  const activeConversationId = searchParams?.get('id') ?? null
  // Member count is independent of the Personal/Workspace modes.
  const solo = useIsSoloWorkspace()
  const buildWorkspaceHref = useWorkspaceHref()
  const scopedBaseHref = buildWorkspaceHref(workspaceId, baseHref, view)
  useEnsurePersonalChief(view === 'personal')

  const [activityCollapsed, setActivityCollapsed] = useState<Set<string>>(new Set())
  const {
    agents,
    viewerPrincipalId,
    draftPreviews,
    loading,
  } = useSidebarAgentDirectory(workspaceId)

  // Unsaved editor drafts overlay the fetched directory so the row renames and
  // re-skins while the user types; the override clears on save/cancel/close.
  const previewedAgents = useMemo(
    () => agents.map((agent) => {
      const patch = draftPreviews[agent.id]
      return patch ? { ...agent, ...patch } : agent
    }),
    [agents, draftPreviews],
  )

  // Live agents split by mode: Personal (my Personal Chief and my creator-only agents) and Workspace (Overlay and
  // workspace-visible agents). Archived agents and threads live in
  // Settings → Archived, not here.
  const tabAgents = useMemo(
    () => agentsForMode(
      previewedAgents.filter((agent) => !agent.archivedAt),
      viewerPrincipalId,
      view,
    ),
    [previewedAgents, view, viewerPrincipalId],
  )

  // Most recently used first; agents with no recorded use stay alphabetical.
  // Chiefs stay pinned on top, so a just-used agent lands right below them.
  const [recencyVersion, setRecencyVersion] = useState(0)
  const bumpRecency = useCallback(() => setRecencyVersion((version) => version + 1), [])
  const sortedAgents = useMemo(
    // recencyVersion re-reads the stored open times after a thread click.
    () => (void recencyVersion, pinChiefs(sortAgentsByRecency(tabAgents, getAgentOpenedAt(workspaceId)), viewerPrincipalId)),
    [tabAgents, workspaceId, viewerPrincipalId, recencyVersion],
  )
  // The pinned chiefs (workspace and the viewer's own) sit side by side as tiles above the list, one open at a time.
  const pinnedAgents = useMemo(
    () => activityOnly ? [] : sortedAgents.filter((agent) => isPinnedChief(agent, viewerPrincipalId)),
    [activityOnly, sortedAgents, viewerPrincipalId],
  )
  const listedAgents = useMemo(() => sortedAgents.filter((agent) => !pinnedAgents.includes(agent)), [sortedAgents, pinnedAgents])
  const pinnedIds = useMemo(() => pinnedAgents.map((agent) => agent.id), [pinnedAgents])
  const { expanded, toggle: toggleExpanded } = useAgentExpansion(activeAgentId, pinnedIds)
  const listRef = useRef<HTMLUListElement>(null)
  useFlipReorder(listRef, sortedAgents.map((agent) => agent.id).join('|'))
  const activityAgentIds = useMemo(() => sortedAgents.map(agent => agent.id), [sortedAgents])
  const expandedIds = useMemo(
    () => activityOnly ? activityAgentIds.filter((id) => !activityCollapsed.has(id)) : [...expanded],
    [activityOnly, activityAgentIds, activityCollapsed, expanded],
  )
  const { bundles, localThreads, copiesUnavailable, setPinned, setUnread } = useAgentBundles(workspaceId, expandedIds)
  function toggleAgent(agentId: string) {
    if (!activityOnly) { toggleExpanded(agentId, pinnedIds); return }
    setActivityCollapsed((current) => {
      const next = new Set(current)
      if (next.has(agentId)) next.delete(agentId)
      else next.add(agentId)
      return next
    })
  }

  const {
    openingAgentId,
    openError,
    creatingThreadFor,
    openAgentById,
    openThread,
    openAutomation,
    createThread,
    archiveThread,
    retryOpen,
  } = useAgentActions({
    workspaceId,
    baseHref: scopedBaseHref,
    buildWorkspaceHref,
    view,
    onNavigate,
    bundles,
    activeAgentId,
    activeConversationId,
    sortedAgents,
    onAgentUsed: bumpRecency,
  })

  const { threadMenu, agentMenu } = useAgentMenus({
    workspaceId,
    baseHref: scopedBaseHref,
    view,
    localThreads,
    setPinned,
    setUnread,
    activeAgentId,
    activeConversationId,
    openThread,
    openAgent: openAgentById,
    createThread: (agent) => {
      if (!activityOnly && !expanded.has(agent.id)) toggleExpanded(agent.id, pinnedIds)
      void createThread(agent)
    },
    archiveThread,
  })

  // Remember agents opened through direct links or refreshes so recency
  // ordering covers every entry path. Initial conversation selection lives
  // in AgentConversationWorkspace (single owner); the sidebar only opens on
  // explicit clicks.
  useEffect(() => {
    if (activeAgentId && sortedAgents.some((agent) => agent.id === activeAgentId)) {
      rememberAgentOpened(workspaceId, activeAgentId)
    }
  }, [activeAgentId, sortedAgents, workspaceId])

  // Thread links arrive with a missing or foreign scope (bare `?agent=`
  // deep links, legacy `?view=dms` URLs). The Personal/Workspace bucket is
  // viewer-relative anyway — the same link can belong under different tabs
  // for the creator vs a teammate — so rewrite the URL to the tab that
  // actually contains the open agent. An explicit agents view is a
  // deliberate tab choice and stays untouched.
  useEffect(() => {
    if (loading || !activeAgentId || !searchParams || viewerPrincipalId == null) return
    // `?view=` is how the tab was spelled before scopes.
    const viewParam = searchParams.get('scope') ?? searchParams.get('view')
    const active = agents.find((agent) => agent.id === activeAgentId)
    if (!active || active.archivedAt) return
    const correctView: AgentsPanelView | null = agentModeForViewer(active, viewerPrincipalId)
    if (!correctView) return
    const pathScope = readWorkspacePathScope(pathname)
    if (pathScope === correctView || (!pathScope && viewParam === correctView)) return
    const params = new URLSearchParams(searchParams.toString())
    params.delete('view')
    params.delete('scope')
    const query = params.toString()
    // The href builder merges the link's own query with the scope it adds; appending it afterwards produced
    // `?scope=workspace?agent=…`, which lost the agent.
    router.replace(buildWorkspaceHref(workspaceId, `${pathname}${query ? `?${query}` : ''}`, correctView))
  }, [loading, activeAgentId, agents, viewerPrincipalId, searchParams, router, pathname, buildWorkspaceHref, workspaceId])

  function renderAgent(agent: WorkspaceAgentDirectoryItem) {
    const isExpanded = activityOnly ? !activityCollapsed.has(agent.id) : expanded.has(agent.id)
    return (
      <ActivityAgentRow key={agent.id} agentId={agent.id} activityOnly={activityOnly}>
        <AgentListRow
          key={agent.id}
          agent={agent}
          activityOnly={activityOnly}
          pinned={isPinnedChief(agent, viewerPrincipalId)}
          pinnedAlone={pinnedAgents.length === 1}
          isExpanded={isExpanded}
          // A closed agent stands in for the thread open inside it.
          isActive={activeAgentId === agent.id && (!activeConversationId || !isExpanded)}
          anyOpening={Boolean(openingAgentId)}
          isOpening={openingAgentId === agent.id}
          bundle={bundles[agent.id] ?? 'loading'}
          activeConversationId={activeConversationId}
          creatingThread={creatingThreadFor === agent.id}
          onToggleExpanded={toggleAgent}
          onOpenThread={openThread}
          onOpenAutomation={openAutomation}
          onCreateThread={(target) => void createThread(target)}
          onArchiveThread={(target, conversationId, archived) => {
            void archiveThread(target, conversationId, archived)
          }}
          threadMenu={threadMenu}
          agentMenu={agentMenu}
        />
      </ActivityAgentRow>
    )
  }

  if (loading) return <AgentsPanelSkeleton activityOnly={activityOnly} />

  return (
    <AgentThreadActivityProvider workspaceId={workspaceId} agentIds={activityAgentIds} localThreads={localThreads}>
    <TooltipProvider delayDuration={260} skipDelayDuration={300}>
    <SidebarMenu ref={listRef}>
      {sortedAgents.length ? (
        [
          pinnedAgents.length ? (
            <SidebarMenuItem key="pinned-chiefs" data-pinned-chiefs className="grid gap-x-1.5 pb-2 pt-1"
              style={{ gridTemplateColumns: `repeat(${pinnedAgents.length}, minmax(0, 1fr))` }}>
              {pinnedAgents.map(renderAgent)}
            </SidebarMenuItem>
          ) : null,
          ...listedAgents.map(renderAgent),
        ]
      ) : (
        <SidebarMenuItem>
          <p className="px-2.5 py-2 text-xs text-(--muted-light)">
            {activityOnly ? 'No activity yet' : solo ? 'No agents yet' : view === 'personal' ? 'No personal agents yet' : 'No workspace agents yet'}
          </p>
        </SidebarMenuItem>
      )}
      {activityOnly && sortedAgents.length ? <AgentActivityEmptyState agentIds={activityAgentIds} /> : null}
      {copiesUnavailable ? (
        <SidebarMenuItem>
          <p role="status" className="px-2.5 py-2 text-xs text-(--muted)">Synced threads are temporarily unavailable.</p>
        </SidebarMenuItem>
      ) : null}
      {openError ? (
        <SidebarMenuItem>
          <div className="px-2.5 py-2">
            <p role="alert" className="text-xs leading-4 text-red-500">{openError}</p>
            <Button variant="outline" size="sm" className="mt-1.5"
              type="button"
              onClick={retryOpen}
            >
              Retry
            </Button>
          </div>
        </SidebarMenuItem>
      ) : null}
    </SidebarMenu>
    </TooltipProvider>
    </AgentThreadActivityProvider>
  )
}
