'use client'

import { useCallback, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation } from 'convex/react'
import { Archive, Link2, Settings } from 'lucide-react'
import { Plus } from '@overlay/ui/icons'
import { toast, type MenuGroups } from '@overlay/ui/primitives'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import type { LocalThread } from '@overlay/desktop-bridge'
import { useLocalThreadActions } from '@/components/desktop/useLocalThreadActions'
import { shareItem } from '@/components/dialogs/item-dialogs'
import { conversationMenu } from '@/components/menus/conversation-menu'
import { announceArchived } from '@/shared/app/archive-toast'
import { copyLink } from '@/shared/app/copy-link'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { agentSettingsRequest, moveToCloudRequest } from '@/shared/app/one-shot-request'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import { dispatchChatTitleUpdated } from '@/shared/chat/chat-title'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import type { ThreadMenu } from '../AppSidebarAgentThreads'
import { agentHref, agentThreadHref, type AgentsPanelView } from '../sidebar-nav'

type Agent = WorkspaceAgentDirectoryItem

/** What right-clicking an agent or one of its threads in the sidebar offers. */
export function useAgentMenus({
  workspaceId, baseHref, view, localThreads, setPinned, setUnread, activeAgentId, activeConversationId,
  openThread, openAgent, createThread, archiveThread,
}: {
  workspaceId: string | null
  baseHref: string
  view: AgentsPanelView
  /** The threads on this computer; others that ran on a computer are only copies here. */
  localThreads: { threads: readonly LocalThread[] | null }
  setPinned(threadId: string, pinned: boolean): void
  setUnread(threadId: string, unread: boolean): void
  activeAgentId: string | null
  activeConversationId: string | null
  openThread(agent: Agent, conversationId: string): void
  openAgent(agent: Agent): Promise<void>
  createThread(agent: Agent): void
  archiveThread(agent: Agent, conversationId: string, archived: boolean): Promise<void>
}): { threadMenu: ThreadMenu; agentMenu(agent: Agent): MenuGroups } {
  const router = useRouter()
  const updateState = useMutation(api.collaboration.rooms.updateMyState)
  const renameThread = useMutation(api.agents.threads.rename)
  const local = useLocalThreadActions(workspaceId)

  // Opening a local thread reads it.
  useEffect(() => {
    if (!activeConversationId || !isPrivateThreadId(activeConversationId)) return
    // Without an owner or storage nothing was marked, so there is nothing to clear.
    try { setUnread(activeConversationId, false) } catch {}
  }, [activeConversationId, setUnread])

  const setState = useCallback((conversationId: string, state: { pinned?: boolean; markRead?: boolean; markUnread?: boolean; notificationLevel?: 'all' | 'muted' }) => {
    if (!workspaceId) return
    void updateState({ workspaceId, conversationId: conversationId as Id<'conversations'>, ...state })
      .catch(() => toast.error('Could not update this thread.'))
  }, [updateState, workspaceId])

  const threadMenu = useMemo<ThreadMenu>(() => ({
    rename(agent, thread, title) {
      if (isPrivateThreadId(thread.conversationId)) {
        void local?.rename(thread.conversationId, title)
        return
      }
      if (!workspaceId) return
      const shown = (name: string) => dispatchChatTitleUpdated({ chatId: thread.conversationId, title: name })
      shown(title)
      void renameThread({ workspaceId, agentId: agent.id, conversationId: thread.conversationId as Id<'conversations'>, title }).catch(() => {
        shown(thread.title)
        toast.error('Could not rename this thread.')
      })
    },
    groups(agent, thread, status, startRename) {
      const id = thread.conversationId
      const link = () => void copyLink(agentThreadHref(baseHref, agent.id, id, view))
      const archive = () => void archiveThread(agent, id, true)
      const onDevice = (change: () => void) => {
        try { change() } catch { toast.error('Could not update this thread.') }
      }
      const unread = status === 'ready' || status === 'failed' || status === 'cancelled'
      if (isPrivateThreadId(id)) {
        const here = Boolean(local && localThreads.threads?.some((row) => row.id === id))
        return conversationMenu({
          onRename: here ? startRename : undefined,
          pinned: Boolean(thread.pinnedAt),
          onPin: (pinned) => onDevice(() => setPinned(id, pinned)),
          unread,
          onUnread: here && status !== 'working' && (unread || id !== activeConversationId) ? (next) => onDevice(() => setUnread(id, next)) : undefined,
          onMoveToCloud: here ? () => {
            moveToCloudRequest.ask(id)
            if (id !== activeConversationId) openThread(agent, id)
          } : undefined,
          onArchive: archive,
          onDelete: here ? () => void local!.remove(id).then((gone) => { if (gone && id === activeConversationId) router.replace(agentHref(baseHref, agent.id, view)) }) : undefined,
        })
      }
      const joined = thread.joined !== false
      const mine = joined && !thread.startedBy
      return conversationMenu({
        onRename: mine ? startRename : undefined,
        pinned: Boolean(thread.pinnedAt),
        onPin: joined ? (pinned) => setState(id, { pinned }) : undefined,
        unread,
        // Only a finished reply can be read or unread.
        onUnread: joined && (unread || status === 'completed') ? (next) => setState(id, next ? { markUnread: true } : { markRead: true }) : undefined,
        muted: thread.muted,
        onMute: joined ? (muted) => setState(id, { notificationLevel: muted ? 'muted' : 'all' }) : undefined,
        onCopyLink: link,
        onShare: mine && workspaceId ? () => shareItem(workspaceId, { id, type: 'chat', title: thread.title }) : undefined,
        onArchive: joined ? archive : undefined,
      })
    },
  }), [activeConversationId, archiveThread, baseHref, local, localThreads.threads, openThread, renameThread, router, setPinned, setState, setUnread, view, workspaceId])

  const agentMenu = useCallback((agent: Agent): MenuGroups => [
    [
      { id: 'new', label: 'New thread', icon: Plus, onSelect: () => createThread(agent) },
      { id: 'settings', label: 'Agent settings', icon: Settings, onSelect: () => {
        agentSettingsRequest.ask({ agentId: agent.id })
        if (activeAgentId !== agent.id) void openAgent(agent)
      } },
      { id: 'link', label: 'Copy link', icon: Link2, immediate: true, onSelect: () => void copyLink(agentHref(baseHref, agent.id, view)) },
    ],
    [
      // Chiefs always exist, and people who can't edit an agent can't archive it.
      !agent.isDefault && agent.agentRole !== 'personal_chief' && agent.canEdit !== false && {
        id: 'archive', label: 'Archive', icon: Archive, onSelect: () => {
          if (!workspaceId) return
          void overlayAppClient.agents.archive(workspaceId, agent.id).then(() => {
            announceArchived({ name: agent.name, undo: async () => { await overlayAppClient.agents.restore(workspaceId, agent.id) } })
            if (activeAgentId === agent.id) router.replace(baseHref)
          }, (error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not archive this agent.'))
        },
      },
    ],
  ], [activeAgentId, baseHref, createThread, openAgent, router, view, workspaceId])

  return { threadMenu, agentMenu }
}
