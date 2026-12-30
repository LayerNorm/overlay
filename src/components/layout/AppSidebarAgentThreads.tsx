'use client'

import { useState, type ComponentProps, type ReactNode } from 'react'
import { Archive, CloudOff, Laptop, Workflow } from '@overlay/ui/icons'
import { Pin } from 'lucide-react'
import { RenameInput } from './RenameInput'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import { SlackMark } from '@/components/brand/AppMarks'
import { PrincipalAvatar } from '@/components/identity/PrincipalAvatar'
import type { WorkspaceAgentBundle, WorkspaceAgentDirectoryItem, WorkspaceAgentThread } from '@overlay/workspace-contracts'
import { ThreadActivityIndicator, ThreadTip } from './sidebar/ThreadActivityIndicator'
import { ThreadPullRequests } from './sidebar/ThreadPullRequests'
import { hasThreadActivity, THREAD_ACTIVITY_LABELS, type ThreadActivity, type ThreadActivityStatus } from '@/shared/agents/thread-activity'
import { useTranscriptPrefetchIntent } from '@/components/providers/transcript-cache-client'
import {
  Button,
  ItemContextMenu,
  type MenuGroups,
  SidebarMenu,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@overlay/ui/primitives'

/** An agent shows this many threads at first; "Load more" shows this many more each time. */
export const AGENT_THREAD_PAGE = 5

// A fixed spread of widths (by position), so server and client render the same bars.
const TITLE_WIDTHS = ['70%', '52%', '62%', '45%', '58%', '66%']

export type ThreadMenu = {
  groups(agent: WorkspaceAgentDirectoryItem, thread: WorkspaceAgentThread, status: ThreadActivityStatus | undefined, startRename: () => void): MenuGroups
  rename(agent: WorkspaceAgentDirectoryItem, thread: WorkspaceAgentThread, title: string): void
}

/** Symbols in a row are 14px, drawn a little heavier so they hold up at that size. */
const SYMBOL = { size: 14, strokeWidth: 2.1 }

/**
 * One row under an agent. The row is what highlights: it starts where the title does and holds every symbol on its
 * right. Its button covers the whole row, and only the symbols that do something sit above it.
 */
function ThreadRow({ active = false, status, tip, symbols, menu, renaming, children, ...button }: {
  active?: boolean
  status?: ThreadActivityStatus
  /** The card shown when the pointer rests on the row. */
  tip?: { title: string; details?: string }
  symbols?: ReactNode
  /** The right-click menu. */
  menu?: () => MenuGroups
  /** The title is being edited in place. */
  renaming?: ComponentProps<typeof RenameInput>
} & ComponentProps<typeof SidebarMenuSubButton>) {
  const row = (
    <SidebarMenuSubItem className="agent-thread-row" data-active={active} data-status={status}>
      {renaming ? <RenameInput {...renaming} /> : (
        <SidebarMenuSubButton aria-current={active ? 'page' : undefined} className="agent-thread-button" {...button}>
          <span className="flex-1 truncate">{children}</span>
        </SidebarMenuSubButton>
      )}
      {symbols && !renaming ? <span className="agent-thread-symbols">{symbols}</span> : null}
    </SidebarMenuSubItem>
  )
  const withMenu = menu ? <ItemContextMenu label="Thread" groups={menu} disabled={Boolean(renaming)}>{row}</ItemContextMenu> : row
  return tip && !renaming ? <ThreadTip {...tip} status={status}>{withMenu}</ThreadTip> : withMenu
}

export function AgentThreadRows({
  agent,
  bundle,
  activeConversationId,
  activity,
  activityOnly = false,
  onOpenThread,
  onOpenAutomation,
  onArchiveThread,
  threadMenu,
}: {
  agent: WorkspaceAgentDirectoryItem
  bundle: WorkspaceAgentBundle | 'loading' | 'error'
  activeConversationId: string | null
  activity?: ThreadActivity[]
  activityOnly?: boolean
  onOpenThread(agent: WorkspaceAgentDirectoryItem, conversationId: string): void
  onOpenAutomation(automationId: string): void
  onArchiveThread(agent: WorkspaceAgentDirectoryItem, conversationId: string, archived: boolean): void
  /** What right-clicking a thread offers; `rename` edits its title in the row. */
  threadMenu?: ThreadMenu
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const prefetch = useTranscriptPrefetchIntent()
  const [limit, setLimit] = useState(AGENT_THREAD_PAGE)
  if (bundle === 'loading') {
    // As many rows as the agent's live activity says it has threads (none when it has none, like the loaded list),
    // each a 30px thread row with a bar where the title starts.
    const known = activityOnly ? activity?.filter((item) => hasThreadActivity(item.status)) : activity
    const count = known?.length ?? 0
    const rows = count > AGENT_THREAD_PAGE ? AGENT_THREAD_PAGE + 1 : count
    return (
      <SidebarMenu className="agent-thread-tree mb-2.5" aria-label={`Loading ${agent.name} threads`} aria-busy>
        {Array.from({ length: rows }).map((_, index) => (
          <SidebarMenuSubItem key={index} aria-hidden>
            <div data-thread-skeleton className="agent-thread-row">
              <span className="ui-skeleton-line h-2.5 flex-1 rounded-sm" style={{ maxWidth: TITLE_WIDTHS[index % TITLE_WIDTHS.length] }} />
            </div>
          </SidebarMenuSubItem>
        ))}
      </SidebarMenu>
    )
  }
  if (bundle === 'error') {
    return (
      <SidebarMenu className="agent-thread-tree mb-2.5">
        <SidebarMenuSubItem>
          <p className="agent-thread-row text-xs text-(--muted-light)">Could not load threads</p>
        </SidebarMenuSubItem>
      </SidebarMenu>
    )
  }
  const statuses = new Map(activity?.map(item => [item.conversationId, item.status]))
  const threads = bundle.threads.filter((thread) => !thread.archivedAt && (!activityOnly || (statuses.has(thread.conversationId) && hasThreadActivity(statuses.get(thread.conversationId)!))))
  // Pinned threads come first, the last one pinned on top. The rest keep their order.
  threads.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  // An automation is listed as its thread. Only an automation whose thread
  // is not among the agent's threads yet (bound on its next run) keeps its own row.
  const threadIds = new Set(bundle.threads.map((thread) => thread.conversationId))
  const unbound = bundle.automations.filter((automation) => !automation.conversationId || !threadIds.has(automation.conversationId))
  const automations = activityOnly ? [] : unbound
  // At most `limit` rows, threads first. The open thread stays listed even when it is further down.
  const shownThreads = threads.filter((thread, index) => index < limit || thread.conversationId === activeConversationId)
  const shownAutomations = automations.slice(0, Math.max(0, limit - threads.length))
  const hasMore = threads.length + automations.length > limit
  return (
    <SidebarMenu className="agent-thread-tree mb-2.5" aria-label={`${agent.name} threads`}>
      {shownThreads.map((thread) => {
        const active = activeConversationId === thread.conversationId
        const isPrivate = isPrivateThreadId(thread.conversationId)
        const location = isPrivate ? (thread.synced === false ? 'This computer · Not synced' : thread.synced ? 'Runs on a computer · Synced' : 'Runs on a computer') : undefined
        // Idle and reviewed threads are plain rows: no icon, and no status in their label.
        const raw = statuses.get(thread.conversationId)
        const status = raw === 'idle' || raw === 'completed' ? undefined : raw
        // Someone else's shared thread shows who started it; one you only read has nothing of yours to archive.
        const starter = thread.startedBy
        const canArchive = thread.joined !== false
        return (
          <ThreadRow
            key={thread.conversationId}
            active={active}
            status={status}
            aria-label={status ? `${thread.title}, ${THREAD_ACTIVITY_LABELS[status]}` : thread.title}
            tip={{ title: thread.title, details: [location, starter && `Started by ${starter.displayName}`].filter(Boolean).join(' · ') }}
            onClick={() => onOpenThread(agent, thread.conversationId)}
            onPointerEnter={() => { if (!active && !isPrivate) prefetch.intend({ kind: 'room', conversationId: thread.conversationId }) }}
            onPointerLeave={prefetch.cancel}
            onFocus={() => { if (!active && !isPrivate) prefetch.intend({ kind: 'room', conversationId: thread.conversationId }) }}
            onBlur={prefetch.cancel}
            menu={threadMenu && (() => threadMenu.groups(agent, thread, raw, () => setRenamingId(thread.conversationId)))}
            renaming={renamingId === thread.conversationId ? {
              name: thread.title,
              onSave: (title) => threadMenu?.rename(agent, thread, title),
              onDone: () => setRenamingId(null),
            } : undefined}
            symbols={(
              <>
                {canArchive ? (
                  // Shown by hovering or focusing this thread only, not the agent that contains it.
                  <Button variant="ghost" type="button" aria-label="Archive thread" title="Archive thread" className="agent-thread-archive"
                    onClick={() => onArchiveThread(agent, thread.conversationId, true)}>
                    <Archive {...SYMBOL} aria-hidden />
                  </Button>
                ) : null}
                {thread.pinnedAt ? <Pin {...SYMBOL} size={12} aria-label="Pinned" /> : null}
                {thread.origin?.platform === 'slack' ? <SlackMark size={12} /> : null}
                {starter ? (
                  <span className="flex" title={`Started by ${starter.displayName}`}>
                    <PrincipalAvatar principal={{ name: starter.displayName, photoUrl: starter.photoUrl }} size={16} />
                  </span>
                ) : null}
                {location ? <Laptop {...SYMBOL} aria-label="Runs on a computer" /> : null}
                {location && thread.synced === false ? <CloudOff {...SYMBOL} aria-label="Not synced" /> : null}
                <ThreadPullRequests pullRequests={thread.pullRequests} />
                {status ? <ThreadActivityIndicator status={status} tooltip={false} /> : null}
              </>
            )}
          >
            {thread.title}
          </ThreadRow>
        )
      })}
      {shownAutomations.map((automation) => {
        const target = automation.conversationId
        return (
          <ThreadRow
            key={automation.automationId}
            active={target != null && activeConversationId === target}
            onClick={() => {
              if (target) onOpenThread(agent, target)
              else onOpenAutomation(automation.automationId)
            }}
            symbols={(
              <>
                {!automation.enabled ? <span className="text-[10px]">Paused</span> : null}
                <Workflow {...SYMBOL} />
              </>
            )}
          >
            {automation.name}
          </ThreadRow>
        )
      })}
      {hasMore ? <ThreadRow onClick={() => setLimit((current) => current + AGENT_THREAD_PAGE)}>Load more</ThreadRow> : null}
    </SidebarMenu>
  )
}
