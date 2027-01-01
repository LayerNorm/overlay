'use client'

import { Hash, Mail } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import ChatExperience from './ChatExperience'
import { useNewWorkPlace } from '@/components/desktop/useNewAgentThread'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { runsLocalThreads } from '@/components/desktop/useLocalAgentEntry'
import { isLocalChatId, isPrivateThreadId } from '@/shared/agents/private-threads'
import { ChatSurfaceEmptyState } from './ChatSurfaceEmptyState'
import { ChatRouteSkeleton, ConversationRouteSkeleton } from './ChatSkeletons'
import { useConvex } from 'convex/react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { isConvexIdShape } from '@/components/providers/usePersonalChatTranscript'
import { resolveSoftChatRoute, type SoftChatRoute } from '@/shared/chat/chat-view-navigation'
import {
  legacyWorkspaceScopeForRoute,
  normalizeChatViewForScope,
  readWorkspacePathScope,
} from '@/shared/workspaces/routing'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { usePersonalChatDirectory } from '@/components/providers/PersonalChatProvider'
import {
  ConversationDetailScopeGate,
  conversationDetailRouteKey,
  isConversationScopeVerified,
  isKnownNativePersonalChat,
  markConversationScopeVerified,
  startConversationDetailScopeProbe,
  type ConversationDetailScopeStatus,
  type ConversationScopeDetail,
} from './conversationScopeVerification'

const DirectMessageExperience = dynamic(
  () => import('./DirectMessageExperience').then((module) => ({ default: module.DirectMessageExperience })),
  { loading: () => <ConversationRouteSkeleton /> },
)

// Chats on this computer run only in the desktop app; their code loads on first use.
const LocalChat = dynamic(
  () => import('./private-threads/LocalChat').then((module) => ({ default: module.LocalChat })),
  { loading: () => <ChatRouteSkeleton /> },
)

const ImportedPages = dynamic(
  () => import('@/features/chat-import/components/ImportedPages').then((module) => ({ default: module.ImportedPages })),
  { loading: () => <ConversationRouteSkeleton /> },
)

/**
 * Soft chat switches use `history.pushState` (see ChatInlinePanel) so the app
 * shell does not remount. Next's `useSearchParams` does not observe that, so
 * DMs/channels subscribe to `window.location.search` directly. A store
 * subscription also re-checks the URL after each commit, which catches
 * `router.push`: Next writes history only after the render that receives the
 * new search params, so that render can still see the previous URL.
 */
function subscribeBrowserChatRoute(onChange: () => void) {
  window.addEventListener('overlay:chat-route-selected', onChange)
  window.addEventListener('popstate', onChange)
  return () => {
    window.removeEventListener('overlay:chat-route-selected', onChange)
    window.removeEventListener('popstate', onChange)
  }
}

function readBrowserSearch(): string {
  return window.location.search
}

function readServerSearch(): string | null {
  return null
}

function parseBrowserChatRoute(search: string | null): (SoftChatRoute & { draft: boolean; title?: string }) | null {
  if (search === null) return null
  const params = new URLSearchParams(search)
  return {
    conversationId: params.get('id'),
    view: params.get('view'),
    draft: params.get('draft') === '1',
    title: params.get('title') ?? undefined,
  }
}

/** The page for a chat route: imported chats, a direct message, a channel, or the person's own chat. */
function ConversationContent({ view, conversationId, draft, draftTitle, workspaceId, chat }: {
  view: string | null
  conversationId: string | null
  draft: boolean
  draftTitle: string | undefined
  workspaceId: string | null | undefined
  chat: ComponentProps<typeof ChatExperience>
}) {
  if (view === 'imported') return <ImportedPages workspaceId={workspaceId} />
  const channel = isChannelView(view)
  if (view !== 'dms' && !channel) {
    return <PersonalChat conversationId={conversationId} workspaceId={workspaceId} chat={chat} />
  }
  if (!conversationId) return <CollaborationViewEmptyState view={channel ? 'channels' : 'dms'} />
  return (
    <DirectMessageExperience
      key={`${channel ? 'channel' : 'dm'}:${conversationId}`}
      conversationId={conversationId}
      {...(channel ? { conversationType: 'channel' as const } : {})}
      draft={draft}
      draftTitle={draftTitle}
    />
  )
}

/** The person's own chat. On Free in the desktop app a new one runs on this computer, with the AI they connected. */
function PersonalChat({ conversationId, workspaceId, chat }: {
  conversationId: string | null
  workspaceId: string | null | undefined
  chat: ComponentProps<typeof ChatExperience>
}) {
  const router = useRouter()
  const buildWorkspaceHref = useWorkspaceHref()
  const desktop = useDesktopBridge()
  const defaultPlace = useNewWorkPlace(workspaceId)
  const [chosen, setChosen] = useState<'computer' | 'cloud' | null>(null)
  const place = defaultPlace === 'cloud' ? chosen ?? defaultPlace : defaultPlace
  const local = isLocalChatId(conversationId) || (!conversationId && place === 'computer')
  if (local && workspaceId) return <LocalChat conversationId={conversationId} workspaceId={workspaceId} firstName={chat.firstName}
    onCloud={() => { setChosen('cloud'); router.push(buildWorkspaceHref(workspaceId, '/app/chat')) }} />
  if (local || (!conversationId && place === null)) return <ChatRouteSkeleton hideHeader={chat.hideHeader} />
  return <ChatExperience {...chat} onThisComputer={runsLocalThreads(desktop?.info) ? () => setChosen('computer') : undefined} />
}

function CollaborationViewEmptyState({ view }: { view: 'dms' | 'channels' }) {
  const Icon = view === 'dms' ? Mail : Hash
  return (
    <ChatSurfaceEmptyState
      icon={Icon}
      title={view === 'dms' ? 'Select a direct message' : 'Select a channel'}
      description={view === 'dms'
        ? 'Choose a conversation from the sidebar or start a new message.'
        : 'Choose a channel from the sidebar or create a new one.'}
    />
  )
}

function isChannelView(view: string | null | undefined): boolean {
  return view === 'channels' || view === 'personal-channels'
}

export function ConversationExperienceRouter(props: ComponentProps<typeof ChatExperience>) {
  const pathname = usePathname() ?? ''
  const router = useRouter()
  const buildWorkspaceHref = useWorkspaceHref()
  const pathScope = readWorkspacePathScope(pathname)
  const searchParams = useSearchParams()
  const searchConversationId = searchParams?.get('id') ?? null
  const searchView = searchParams?.get('view') ?? null
  const browserSearch = useSyncExternalStore(subscribeBrowserChatRoute, readBrowserSearch, readServerSearch)
  const browserRoute = parseBrowserChatRoute(browserSearch)
  const searchRoute = {
    conversationId: searchConversationId,
    view: searchView,
  }
  const browserView = browserRoute?.view ?? null
  const useBrowserRoute = browserView === searchView
  const route = useBrowserRoute
    ? resolveSoftChatRoute(browserRoute, searchRoute)
    : searchRoute
  const conversationId = route.conversationId
  // Draft flags travel with the route that picked the conversation.
  const draft = useBrowserRoute && browserRoute ? browserRoute.draft : searchParams?.get('draft') === '1'
  const draftTitle = useBrowserRoute && browserRoute ? browserRoute.title : searchParams?.get('title') ?? undefined
  const [scopeRouteStatus, setScopeRouteStatus] = useState<ConversationDetailScopeStatus | null>(null)

  const resourceRouteKey = conversationDetailRouteKey({
    pathScope,
    // A chat on this computer isn't in Convex, so there is nothing to check there.
    conversationId: isPrivateThreadId(conversationId) ? null : conversationId,
  })
  const personalChat = usePersonalChatDirectory()
  const convex = useConvex()
  const knownNativeChat = isKnownNativePersonalChat(personalChat, pathScope, conversationId)
  if (knownNativeChat && pathScope && conversationId) markConversationScopeVerified(pathScope, conversationId)
  useEffect(() => {
    if (!resourceRouteKey || !conversationId || !pathScope || isConversationScopeVerified(resourceRouteKey)) return
    return startConversationDetailScopeProbe({
      routeKey: resourceRouteKey,
      conversationId,
      pathScope,
      pathname,
      getConversation: (id) => readConversationScope(convex, personalChat.workspaceId, id),
      getLocation: () => ({
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }),
      buildWorkspaceHref,
      replace: (destination) => router.replace(destination),
      setStatus: setScopeRouteStatus,
    })
  }, [browserSearch, conversationId, convex, knownNativeChat, personalChat.workspaceId, searchView, pathScope, resourceRouteKey, buildWorkspaceHref, pathname, router])

  const selectedScope = pathScope ?? legacyWorkspaceScopeForRoute(
    'chat',
    new URLSearchParams(searchParams?.toString() ?? ''),
  )
  const view = selectedScope ? normalizeChatViewForScope(selectedScope, route.view) : route.view
  const channelView = isChannelView(view)
  const roomView = view === 'dms' || channelView

  return (
    <ConversationDetailScopeGate
      routeKey={resourceRouteKey}
      status={scopeRouteStatus}
      pending={roomView ? <ConversationRouteSkeleton /> : <ChatRouteSkeleton hideHeader={props.hideHeader} />}
      fallback={(
        <ChatSurfaceEmptyState
          icon={Mail}
          title="Conversation unavailable"
          description="This conversation could not be opened."
        />
      )}
    >
      <ConversationContent view={view} conversationId={conversationId} draft={draft} draftTitle={draftTitle}
        workspaceId={personalChat.workspaceId} chat={props} />
    </ConversationDetailScopeGate>
  )
}

/** A chat link's type and scope from Convex: an AI chat the person owns, or a room they belong to. Throws when neither. */
async function readConversationScope(
  convex: ReturnType<typeof useConvex>,
  workspaceId: string | null,
  id: string,
): Promise<ConversationScopeDetail> {
  if (!workspaceId || !isConvexIdShape(id)) throw new Error('Conversation not found')
  const conversationId = id as Id<'conversations'>
  const chat = await convex.query(api.chat.personal.getSummary, { workspaceId, conversationId })
  if (chat) return { conversationType: 'personal', scope: chat.scope }
  const room = await convex.query(api.collaboration.rooms.scope, { workspaceId, conversationId })
  if (room) return room
  throw new Error('Conversation not found')
}
