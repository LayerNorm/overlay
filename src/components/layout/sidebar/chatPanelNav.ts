import { Archive, Hash, MessageSquare } from '@overlay/ui/icons'
import { getLastChatForView } from '@/shared/chat/last-chat-by-view'
import { selectConversationForView } from '@/shared/chat/chat-view-navigation'
import type { ChatListConversation } from '@/shared/chat/chat-list-conversation'
import { chatsInlineItems } from '@/components/layout/sidebar-nav'
import type { SecondaryPanelNav } from '@overlay/shell-react'
import { mergeHrefSearchParams } from '@/shared/workspaces/routing'
import { chatScopeForView } from './appSidebarNav'
import { chatViewScope } from '@/shared/workspaces/routing'
import { buildScopedPanelNav } from './scopedPanelNav'
import type { PanelScope } from '@/shared/workspaces/panel-scope'

export interface SidebarRouter {
  push: (href: string) => void
}

// Incremented per chats-subview select; an in-flight fetch that resolves after
// a newer selection is stale and must not steer the route.
let chatViewNavigationVersion = 0

/** Reads the viewer's live rooms of one kind (the native room list), or null when unavailable. */
export type FindRooms = (kind: 'dm' | 'channel', scope?: 'personal' | 'workspace') => Promise<readonly ChatListConversation[] | null>

async function resolveViewConversationId({
  view,
  activeWorkspaceId,
  navigationVersion,
  findRooms,
}: {
  view: 'dms' | 'channels' | 'personal-channels'
  activeWorkspaceId: string | null
  navigationVersion: number
  findRooms?: FindRooms
}): Promise<{ stale: boolean; conversationId: string | null }> {
  try {
    const rooms = await findRooms?.(view === 'dms' ? 'dm' : 'channel', view === 'personal-channels' ? 'personal' : 'workspace') ?? []
    if (navigationVersion !== chatViewNavigationVersion) {
      return { stale: true, conversationId: null }
    }
    return {
      stale: false,
      conversationId: selectConversationForView(
        [...rooms],
        getLastChatForView(activeWorkspaceId, view),
      )?._id ?? null,
    }
  } catch {
    // Stay in the selected subview with its empty state. Reusing an
    // unvalidated id here can mix a DM and channel after a failed read.
    return { stale: false, conversationId: null }
  }
}

/** The newest AI chat in the scope, so the Chats nav item reopens where the person left off. */
export async function resolveRecentChatHref(
  baseHref: string,
  scope: 'personal' | 'workspace',
  findRecent: (scope: 'personal' | 'workspace') => Promise<string | null>,
): Promise<string> {
  try {
    const recentId = await findRecent(scope)
    if (!recentId) return baseHref
    const view = scope === 'workspace' ? 'workspace-chats' : 'personal'
    return mergeHrefSearchParams(baseHref, new URLSearchParams({ view, id: recentId }))
  } catch {
    return baseHref
  }
}

const WORKSPACE_CHATS_ITEM = { id: 'workspace-chats', label: 'Chats', icon: MessageSquare }
// Personal mode lists its AI chats as Recents, then the person's own channels.
const PERSONAL_ITEMS = [
  { id: 'personal', label: 'Recents', icon: MessageSquare },
  { id: 'personal-channels', label: 'Channels', icon: Hash },
]
/** Shown once the person has imported a chat, with how many. */
const IMPORTED_ITEM = { id: 'imported', label: 'Imported', icon: Archive }
const WORKSPACE_CHAT_IDS = new Set(['dms', 'channels'])

function scopedChatPendingId(id: string | null): string | null {
  if (!id || id.includes(':')) return id
  return `${chatScopeForView(id)}:${id}`
}

export function buildChatPanelNav({

  chatsView,
  effectivePendingSecondaryNavId,
  chatUnreadBadges,
  router,
  activeWorkspaceId,
  buildWorkspaceHref,
  closeMobileDrawer,
  beginSecondaryNavigation,
  solo,
  findRooms,
  importedChats = 0,
}: {

  chatsView: string
  effectivePendingSecondaryNavId: string | null
  chatUnreadBadges: Record<string, number>
  router: SidebarRouter
  activeWorkspaceId: string | null
  buildWorkspaceHref: (workspaceId: string, href: string, scope?: PanelScope) => string
  closeMobileDrawer: () => void
  beginSecondaryNavigation: (id: string) => void
  solo: boolean
  findRooms?: FindRooms
  /** How many chats the person imported from other AI apps. */
  importedChats?: number
}): SecondaryPanelNav {
  const chatItems = (chatsInlineItems).map((item) => ({ ...item, badgeCount: chatUnreadBadges[item.id] }))
  const flat: SecondaryPanelNav = {
    items: chatItems,
    activeId: chatsView,
    pendingId: effectivePendingSecondaryNavId,
    onSelect: async (next) => {
      closeMobileDrawer()
      if (next === chatsView) return
      beginSecondaryNavigation(next)
      const nextScope: PanelScope = next === 'activity' ? 'workspace' : chatViewScope(next) ?? 'personal'
      if (next === 'activity') {
        router.push(activeWorkspaceId
          ? buildWorkspaceHref(activeWorkspaceId, '/app/activity', 'workspace')
          : '/app/activity')
        return
      }
      const baseHref = activeWorkspaceId
        ? buildWorkspaceHref(activeWorkspaceId, '/app/chat', nextScope)
        : '/app/chat'
      const navigationVersion = ++chatViewNavigationVersion
      let conversationId: string | null = null
      if (next === 'dms' || next === 'channels' || next === 'personal-channels') {
        const result = await resolveViewConversationId({
          view: next,
          activeWorkspaceId,
          navigationVersion,
          findRooms,
        })
        if (result.stale) return
        conversationId = result.conversationId
      }
      const params = new URLSearchParams()

      params.set('view', next)
      if (conversationId) params.set('id', conversationId)
      router.push(mergeHrefSearchParams(baseHref, params))
    },
  }

  const chatScope = chatScopeForView(chatsView)
  const unreadOf = (id: string) => chatItems.find((item) => item.id === id)?.badgeCount ?? 0
  const workspaceChatItems = chatItems.filter((item) => WORKSPACE_CHAT_IDS.has(item.id) && !(solo && item.id === 'dms'))
  return buildScopedPanelNav({
    scope: chatScope,
    sub: chatsView,
    // Workspace AI chats, direct messages and channels have sub-rows; so do personal chats and personal channels.
    subItems: {
      workspace: [...([WORKSPACE_CHATS_ITEM]), ...workspaceChatItems],
      personal: [
        ...PERSONAL_ITEMS.map((item) => ({ ...item, badgeCount: item.id === 'personal-channels' ? chatUnreadBadges[item.id] : undefined })),
        ...(importedChats > 0 ? [{ ...IMPORTED_ITEM, badgeCount: importedChats }] : []),
      ],
    },
    // Chat records the view being opened (`dms`); the scoped rows are named `workspace:dms`.
    pendingId: scopedChatPendingId(effectivePendingSecondaryNavId),
    badges: { workspace: unreadOf('dms') + unreadOf('channels'), personal: chatUnreadBadges['personal-channels'] ?? 0 },
    onSelect: (scope, sub) => flat.onSelect(sub ?? (scope === chatScope ? chatsView : scope === 'workspace' ? 'workspace-chats' : 'personal')),
  })
}
