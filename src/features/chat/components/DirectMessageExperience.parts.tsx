'use client'


import { ThreadAgentNameContext } from './chat-interface/ComposerChipLayer'
import { Fragment, memo, useCallback, useEffect, useMemo, useState, type ComponentProps, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useSearchParams, type useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import {
  Archive,
  Bell,
  BellOff,
  Hash,
  LogOut,
  MoreHorizontal,
  Search,
  PanelRight,
  Pin,
  Share2,
  Slack,
  UserRound,
  UsersRound,
} from 'lucide-react'
import { Button, FloatingMenu, MenuItem, toast } from '@overlay/ui/primitives'
import { agentThreadHref } from '@/components/layout/sidebar-nav'
import { PrincipalAvatar } from '@/components/identity/PrincipalAvatar'
import { FLOATING_BAR_INSET, FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { AgentCreature } from '@/components/orb/Creature'
import { AttachmentPreviewDialog } from '@overlay/chat-react'
import type { AttachmentPreview } from '@overlay/chat-react'
import type { ConversationParticipant } from '@overlay/workspace-contracts'
import type { ChatToolRequestId } from '@/shared/chat/tool-requests'
import type { MentionCategory, MentionItem } from '@/shared/knowledge/mention-types'
import type { CapabilityCheck } from '@overlay/app-core'
import { ChatComposer } from './ChatComposer'
import { ConversationEmptyHero } from './ConversationEmptyHero'
import { RoomMessageRowsSkeleton } from './ChatSkeletons'
import { ConversationScopeActionDialog } from './collaboration/ConversationScopeActionDialog'
import { useConvex, useMutation, useQuery } from 'convex/react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import type { TimelinePaging } from '@/components/providers/timeline-paging'
import type { ThreadSearch } from '@/components/providers/thread-search'
import { ThreadSearchDialog } from './timeline/ThreadSearchDialog'
import { NearbyRow, NearbyRows, ROW_LABEL_CHARS } from './timeline/NearbyRow'
import { TimelineLoader } from './collaboration/TimelineLoader'
import { ConvexRoomMessageSubscription, type RoomPaging, type RoomSummary } from './collaboration/ConvexRoomMessageSubscription'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { NewDirectMessageDialog } from './NewDirectMessageDialog'
import { AddChannelAgentsDialog } from './ChannelAgentPicker'
import { ShareDialog } from '@/components/share/ShareDialog'
import { RoomMessageItem } from './collaboration/RoomMessageItem'
import { useLeaveSharedThread } from './collaboration/SharedAgentThread'
import { RoomViewTabs, isRoomView, type RoomViewKind } from './collaboration/RoomViewTabs'
import { AssignmentsPanel, useAssignmentCount } from './AssignmentsPanel'
import { AppScreenSidePanel } from '@overlay/modules-react/shell'
import { placeFolderChanges, type TimedFolderChange } from '@/shared/agents/folder-changes'
import { FolderChangeLine } from './private-threads/MovedThreadParts'
import { recordRender } from '@overlay/chat-react/lib/perf-debug'
import { silentlyWaiting } from './collaboration/asked-in-thread'
import { sameRoomMessageRowProps, type RoomMessageRowProps } from './collaboration/room-message-row'
import {
  roomMessageDomId,
  roomMessageRowKey,
  toRoomMessageView,
  type RoomMessageRecord,
} from './collaboration/room-message-view'
import {
  RoomPeoplePanel,
  RoomPinnedPanel,
  RoomThreadPanel,
  type RoomPanelKind,
} from './collaboration/RoomSidePanels'
import type {
  OptimisticMessage,
  RoomMessageContext,
  useMessageActions,
  useMessageNavigation,
  useReadMarkers,
  useRoomActions,
  useRoomCollaboration,
  useRoomComposer,
  useRoomComposerQueue,
  useRoomPanels,
  useRoomRoster,
  useRoomTranscript,
  useRoomViewModels,
  useThreadPanel,
} from './DirectMessageExperience.hooks'

const FileViewerPanel = dynamic(
  () => import('@overlay/modules-react/knowledge').then((mod) => ({ default: mod.FileViewerPanel })),
  { loading: () => null },
)

function roomDayKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function roomDayLabel(timestamp: number): string {
  // Locale pinned to 'en-US' — SSR and client output are identical.
  // react-doctor-disable-next-line react-doctor/no-locale-format-in-render
  return new Date(timestamp).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function AttachmentViewer({
  preview,
  headerRight,
}: {
  preview: AttachmentPreview
  headerRight: React.ReactNode
}) {
  return (
    <FileViewerPanel
      fileId={preview.fileId}
      name={preview.name}
      content={preview.content}
      url={preview.url}
      headerRight={headerRight}
    />
  )
}

export function RoomRealtimeSubscriptions({
  conversationId,
  threadRootId,
  workspaceId,
  onMessages,
  onRoom,
  onPaging,
  onLinkedMessage,
}: {
  conversationId: string
  threadRootId: string | null
  workspaceId: string | null | undefined
  onMessages: (messages: RoomMessageRecord[]) => void
  onRoom: (room: RoomSummary | null | undefined) => void
  onPaging: (paging: RoomPaging) => void
  onLinkedMessage: (messageId: string | null) => void
}) {
  const linkedMessageId = useSearchParams()?.get('message')?.trim() || null
  // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent
  useEffect(() => { onLinkedMessage(linkedMessageId) }, [linkedMessageId, onLinkedMessage])
  if (!workspaceId) return null
  return (
    <>
      <ConvexRoomMessageSubscription
        conversationId={conversationId}
        threadRootMessageId={threadRootId}
        workspaceId={workspaceId}
        onMessages={onMessages}
        onRoom={onRoom}
        onPaging={onPaging}
      />
    </>
  )
}

export function RoomHeaderIcon({
  conversationType,
  otherCount,
  size,
  surfacePlatform,
}: {
  conversationType: 'dm' | 'channel'
  otherCount: number
  size: number
  surfacePlatform?: string | null
}) {
  if (surfacePlatform === 'slack') return <Slack size={size} />
  if (conversationType === 'channel') return <Hash size={size} />
  if (otherCount <= 1) return <UserRound size={size} />
  return <UsersRound size={size} />
}

export function RoomHeaderLeading({
  soloAgentParticipant,
  headerAgent,
  conversationType,
  otherCount,
  surfacePlatform,
}: {
  soloAgentParticipant: ConversationParticipant | null
  headerAgent: { isDefault?: boolean; name: string; avatarColor?: string; avatarShape?: string } | null
  conversationType: 'dm' | 'channel'
  otherCount: number
  surfacePlatform?: string | null
}) {
  if (soloAgentParticipant) {
    return <AgentCreature isDefault={headerAgent?.isDefault} agent={headerAgent ?? { name: soloAgentParticipant.displayName }} size={32} />
  }
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-(--surface-muted) text-(--muted)">
      <RoomHeaderIcon conversationType={conversationType} otherCount={otherCount} size={15} surfacePlatform={surfacePlatform} />
    </span>
  )
}

export function RoomHeaderActions({
  vm,
  roomSidebar,
  floating = false,
  collab,
  roomActions,

  headerActions,
  roomPanel,
  setRoomPanel,
  menuOpen,
  setMenuOpen,
  menuTriggerRef,
  onShare,
  onSearch,
}: {
  vm: ReturnType<typeof useRoomViewModels>
  /** False when the host brings its own right sidebar, as agent threads do. */
  roomSidebar: boolean
  /** The header floats over the transcript, so its buttons are glass. */
  floating?: boolean
  collab: ReturnType<typeof useRoomCollaboration>
  roomActions: ReturnType<typeof useRoomActions>

  headerActions: ReactNode
  roomPanel: RoomPanelKind | null
  setRoomPanel: Dispatch<SetStateAction<RoomPanelKind | null>>
  menuOpen: boolean
  setMenuOpen: Dispatch<SetStateAction<boolean>>
  menuTriggerRef: React.RefObject<HTMLButtonElement | null>
  onShare: () => void
  onSearch: () => void
}) {
  const { currentParticipant } = vm
  const { updateState: onUpdateState, archiveMenuAction: onArchive } = roomActions
  const leaveSharedThread = useLeaveSharedThread(currentParticipant)
  const canLeave = collab.audience?.kind === 'workspace' && Boolean(currentParticipant)
  return (
    <div className="relative flex items-center gap-1">
      <FloatingMenu
        kind="menu"
        trigger={
          <Button
            ref={menuTriggerRef}
            variant="ghost"
            size="icon"
            type="button"
            aria-label="Conversation options"
            className={floating ? FLOATING_BUTTON : 'h-8 w-8 rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground)'}
          >
            <MoreHorizontal size={floating ? 16 : 15} />
          </Button>
        }
        anchorRef={menuTriggerRef}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        align="end"
        className="w-48 p-1"
      >
        <MenuButton
          icon={Search}
          label="Search in thread"
          onClick={() => {
            setMenuOpen(false)
            onSearch()
          }}
        />
        {/* A personal channel is for its creator only, so it offers no share link. */}
        {currentParticipant?.role === 'moderator' && collab.channel?.scope !== 'personal' ? (
          <MenuButton
            icon={Share2}
            label="Share"
            onClick={() => {
              setMenuOpen(false)
              onShare()
            }}
          />
        ) : null}
        {/* Agent threads have their own panel and no sidebar button, so People stays reachable from here. */}
        {!roomSidebar ? (
          <MenuButton
            icon={UsersRound}
            label="People"
            onClick={() => {
              setMenuOpen(false)
              setRoomPanel((current) => (current === 'people' ? null : 'people'))
            }}
          />
        ) : null}
        {collab.pins.length > 0 ? (
          <MenuButton
            icon={Pin}
            label="Pinned messages"
            onClick={() => {
              setMenuOpen(false)
              setRoomPanel((current) => (current === 'pinned' ? null : 'pinned'))
            }}
          />
        ) : null}
        <MenuButton
          icon={currentParticipant?.notificationLevel === 'muted' ? Bell : BellOff}
          label={currentParticipant?.notificationLevel === 'muted' ? 'Unmute' : 'Mute'}
          onClick={() => {
            setMenuOpen(false)
            void onUpdateState(
              {
                notificationLevel:
                  currentParticipant?.notificationLevel === 'muted' ? 'all' : 'muted',
              },
              currentParticipant?.notificationLevel === 'muted'
                ? 'Notifications on'
                : 'Conversation muted',
            )
          }}
        />
        <MenuButton
          icon={Bell}
          label="Mark unread"
          onClick={() => {
            setMenuOpen(false)
            void onUpdateState({ markUnread: true }, 'Marked unread')
          }}
        />
        <MenuButton
          icon={Archive}
          label={currentParticipant?.archivedAt ? 'Restore' : 'Archive'}
          onClick={onArchive}
        />
        {/* A shared agent thread stays readable after leaving it; replying joins it again. */}
        {canLeave ? (
          <MenuButton
            icon={LogOut}
            label="Leave thread"
            onClick={() => {
              setMenuOpen(false)
              leaveSharedThread()
            }}
          />
        ) : null}
      </FloatingMenu>
      {roomSidebar ? <Button
        variant="ghost"
        type="button"
        size="icon"
        onClick={() => setRoomPanel((current) => (isRoomView(current) ? null : 'assignments'))}
        aria-pressed={isRoomView(roomPanel)}
        aria-label="Toggle sidebar"
        title="Assignments, people and pinned messages"
        className={`size-8 rounded-md transition-colors hover:bg-(--surface-subtle) hover:text-(--foreground) ${
          isRoomView(roomPanel) ? 'bg-(--surface-subtle) text-(--foreground)' : 'text-(--muted)'
        }`}
      >
        <PanelRight size={15} strokeWidth={1.75} />
      </Button> : null}
      {headerActions}
    </div>
  )
}

function MenuButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Bell
  label: string
  onClick(): void
}) {
  return (
    <MenuItem
      type="button"
      onClick={onClick}
      className="h-8 rounded-md px-2"
    >
      <Icon size={13} />
      {label}
    </MenuItem>
  )
}

function resolveMessageAuthorName(message: OptimisticMessage, ctx: RoomMessageContext): string {
  return message.importedAuthorName?.trim()
    ?? (message.authorPrincipalId ? ctx.directoryAgentsByPrincipal.get(message.authorPrincipalId)?.name : undefined)
    ?? ctx.participants.find((participant) => participant.principalId === message.authorPrincipalId)?.displayName
    ?? (message.authorKind === 'agent' || message.authorKind === 'model' ? 'Agent' : 'Someone')
}

function buildRoomMessageItemProps({
  view,
  message,
  ctx,
  inThread,
  grouped,
  teaserMessage,
  teaserAuthor,
}: {
  view: ReturnType<typeof toRoomMessageView>
  message: OptimisticMessage
  ctx: RoomMessageContext
  inThread?: boolean
  grouped?: boolean
  teaserMessage: OptimisticMessage | null
  teaserAuthor: string | null
}) {
  return {
    message: view,
    readOnly: ctx.isReadOnlyMessage?.(message.id),
    reactions: ctx.reactions
      .filter((reaction) => reaction.messageId === message.id && reaction.count > 0)
      .map((reaction) => ({
        emoji: reaction.emoji,
        count: reaction.count,
        reactedByCurrentPrincipal: reaction.reactedByCurrentPrincipal,
      })),
    replyCount: inThread ? 0 : ctx.replyCounts.get(message.id) ?? 0,
    threadTeaser: teaserMessage && teaserAuthor ? {
      authorName: teaserAuthor,
      text: teaserMessage.content.trim().slice(0, 120),
      createdAt: teaserMessage.createdAt,
    } : null,
    pinned: ctx.pins.some((pin) => pin.messageId === message.id),
    saved: ctx.savedMessages.some((row) => (
      row.conversationId === ctx.conversationId && row.messageId === message.id
    )),
    editing: ctx.editingId === message.id,
    editingContent: ctx.editingContent,
    onEditingContentChange: ctx.setEditingContent,
    onSaveEdit: () => void ctx.saveEdit(message.id),
    onCancelEdit: () => ctx.setEditingId(null),
    onStartEdit: () => {
      ctx.setEditingId(message.id)
      ctx.setEditingContent(message.content)
    },
    onDelete: () => void ctx.deleteMessage(message.id),
    onReport: () => void ctx.reportMessage(message.id),
    onToggleReaction: (emoji: string) => void ctx.toggleReaction(message.id, emoji),
    onTogglePinned: () => void ctx.togglePinned(message.id),
    onToggleSaved: () => void ctx.toggleSaved(message.id),
    onOpenThread: () => ctx.openThread(inThread ? ctx.threadRootId ?? message.id : message.id),
    onQuoteReply: () => ctx.beginQuoteReply(message),
    onRetrySend: () => void ctx.sendMessage(message.content, { existing: message, threadRootMessageId: message.threadRootMessageId }),
    onOpenAttachmentPreview: ctx.onOpenAttachmentPreview,
    onCopyPermalink: () => void ctx.copyMessagePermalink(message.id),
    onStopResponse:
      message.status === 'generating' && !message.id.startsWith('optimistic_')
        ? () => void ctx.stopAgentResponse(message.id)
        : undefined,
    highlighted: ctx.highlightedMessageId === message.id,
    grouped,
    personalChatStyle: ctx.conversationType !== 'channel',
    chatActions: ctx.agentThreadTurns?.actionsFor(message, () => ctx.beginQuoteReply(message)),
  }
}

export const RoomMessage = memo(function RoomMessage({
  message,
  ctx,
  inThread,
  grouped,
  hideToolbar,
}: RoomMessageRowProps) {
  const author = ctx.participants.find((participant) => participant.principalId === message.authorPrincipalId)
  const authorAgent = message.authorPrincipalId
    ? ctx.directoryAgentsByPrincipal.get(message.authorPrincipalId)
    : undefined
  // The directory entry is the live name; participant displayName snapshots
  // go stale when an agent is renamed.
  const authorName = authorAgent?.name ?? author?.displayName
    ?? message.importedAuthorName?.trim()
    ?? (message.authorKind === 'agent' || message.authorKind === 'model' ? 'Agent' : 'Someone')
  const view = toRoomMessageView({
    message,
    currentPrincipalId: ctx.currentPrincipalId,
    authorName,
    authorPhotoUrl: author?.principalType === 'human' ? author.photoUrl : undefined,
    authorColor: authorAgent?.avatarColor,
    authorShape: authorAgent?.avatarShape,
    authorIsDefault: authorAgent?.isDefault,
    mentions: ctx.participantMentions,
    askedHere: ctx.askedAgents.get(message.id),
    streaming: message.status === 'generating',
  })
  const teaserMessage = inThread ? null : ctx.threadTeasers.get(message.id) ?? null
  const teaserAuthor = teaserMessage ? resolveMessageAuthorName(teaserMessage, ctx) : null
  const itemProps = buildRoomMessageItemProps({
    view,
    message,
    ctx,
    inThread,
    grouped,
    teaserMessage,
    teaserAuthor,
  })
  return <RoomMessageItem {...itemProps} hideToolbar={hideToolbar} />
}, sameRoomMessageRowProps)

function RoomEmptyState({
  conversationType,
  title,
  channelTopic,
  vm,
}: {
  conversationType: 'dm' | 'channel'
  title: string
  channelTopic: string | undefined
  vm: ReturnType<typeof useRoomViewModels>
}) {
  if (conversationType === 'channel') {
    return (
      <ConversationEmptyHero
        avatar={<Hash size={40} strokeWidth={1.5} className="text-(--muted)" aria-hidden />}
        title={title}
        description={channelTopic ?? 'This is the beginning of this channel.'}
      />
    )
  }
  const { headerAgent, otherParticipants } = vm
  if (headerAgent) {
    return (
      <ConversationEmptyHero
        avatar={<AgentCreature agent={headerAgent} isDefault={headerAgent.isDefault} size={64} animated />}
        title={headerAgent.name}
        description={headerAgent.description}
      />
    )
  }
  // Who is here is still loading; a placeholder would flash before the real avatar.
  if (otherParticipants.length === 0) return null
  const [person] = otherParticipants
  return (
    <ConversationEmptyHero
      avatar={otherParticipants.length === 1 && person
        ? <PrincipalAvatar principal={{ name: person.displayName, principalType: person.principalType, photoUrl: person.photoUrl }} size={64} />
        : <UsersRound size={40} strokeWidth={1.5} className="text-(--muted)" aria-hidden />}
      title={title}
      description="Only its participants can see this conversation."
    />
  )
}

/** Renders a message only near the screen. The live reply and the newest message always stay. */
function RoomRow({ message, latest, children }: { message: RoomMessageRecord; latest: boolean; children: ReactNode }) {
  return (
    <NearbyRow
      rowProps={{ id: roomMessageDomId(message.id), 'data-room-message': message.id }}
      label={message.content.slice(0, ROW_LABEL_CHARS) || 'Message'}
      keep={latest || message.status === 'generating' || Boolean(message.delivery)}
      className="min-w-0"
    >
      {children}
    </NearbyRow>
  )
}

const NO_FOLDER_CHANGES: readonly TimedFolderChange[] = []

export function RoomTranscript({
  transcript,
  readMarkers,
  navigation,
  vm,
  conversationType,
  title,
  channelTopic,
  ctx,
  footer,
  hideScrollbar,
  guided,
  earlier,
  folderChanges = NO_FOLDER_CHANGES,
}: {
  transcript: ReturnType<typeof useRoomTranscript>
  readMarkers: ReturnType<typeof useReadMarkers>
  navigation: ReturnType<typeof useMessageNavigation>
  vm: ReturnType<typeof useRoomViewModels>
  conversationType: 'dm' | 'channel'
  title: string
  channelTopic: string | undefined
  ctx: RoomMessageContext
  footer?: ReactNode
  hideScrollbar?: boolean
  /** Guided onboarding: plain messages without action toolbars. */
  guided?: boolean
  /** The header floats over the list, which starts below it. */
  /** What was said before this thread moved here, shown above its first message (private-threads.md). */
  earlier?: ReactNode
  /** When the person changed an agent thread's folder, for the lines that say so (thread-folders.md). */
  folderChanges?: readonly TimedFolderChange[]
}) {
  recordRender('RoomTranscript')
  const {
    listRef,
    handleTranscriptScroll: onScroll,
    hasContentBelow,
    hasMoreMessages,
    loadingOlderMessages,
    loadOlderMessages,
    loading,
    turnSpacerRef,
  } = transcript
  const { newMessageCount } = readMarkers
  const { jumpToLatest: onJumpToLatest } = navigation
  const { mainMessages, unreadBoundaryMessageId } = vm
  const { gapAfterId, loadingGap, loadNewer } = transcript.paging.main
  const folderLines = useMemo(() => placeFolderChanges(
    mainMessages.filter((message) => !message.deletedAt)
      .map(({ id, createdAt, delivery }) => ({ id, createdAt, pending: Boolean(delivery) })),
    folderChanges, hasMoreMessages,
  ), [folderChanges, hasMoreMessages, mainMessages])
  const waiting = useMemo(() => silentlyWaiting(mainMessages, ctx.askedAgents), [ctx.askedAgents, mainMessages])
  const [waited, setWaited] = useState(loading)
  if (loading && !waited) setWaited(true)
  return (
    <div className="overlay-chat-surface relative min-h-0 flex-1">
      {hasContentBelow ? (
        <Button
          variant="ghost"
          type="button"
          onClick={onJumpToLatest}
          data-testid="jump-to-latest"
          className="absolute bottom-4 left-1/2 z-10 h-auto -translate-x-1/2 rounded-full bg-(--surface-elevated) px-3 py-1.5 text-xs font-medium text-(--foreground) shadow-lg transition-colors hover:bg-(--surface-subtle)"
        >
          {newMessageCount > 0 ? `${newMessageCount} new ${newMessageCount === 1 ? 'message' : 'messages'} ↓` : 'Jump to latest ↓'}
        </Button>
      ) : null}
      <div
        ref={listRef}
        onScroll={onScroll}
        className={`h-full min-h-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 sm:px-4 sm:py-4 ${FLOATING_BAR_INSET} ${hideScrollbar ? '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}`}
      >
        <NearbyRows scrollerRef={listRef}>
        <div data-chat-transcript data-arrived={waited && !loading ? '' : undefined} data-loaded-message-count={mainMessages.length} className={`mx-auto flex min-h-full w-full min-w-0 max-w-4xl flex-col gap-1 sm:gap-1.5 ${!loading && mainMessages.length === 0 && !earlier ? 'justify-center' : 'justify-end'}`}>
          {hasMoreMessages ? (
            <TimelineLoader label="Load older messages" loadingLabel="Loading older messages…"
              loading={loadingOlderMessages} onLoad={loadOlderMessages} />
          ) : earlier}
          {loading ? (
            <RoomMessageRowsSkeleton />
          ) : mainMessages.length === 0 ? earlier ? null : (
            <RoomEmptyState conversationType={conversationType} title={title} channelTopic={channelTopic} vm={vm} />
          ) : (
            mainMessages.map((message, index) => {
              if (waiting.has(message.id)) return null
              const previous = mainMessages[index - 1]
              const isUnreadBoundary = message.id === unreadBoundaryMessageId
              const grouped = Boolean(
                previous
                && Boolean(message.authorPrincipalId)
                && Boolean(previous.authorPrincipalId)
                && previous.authorPrincipalId === message.authorPrincipalId
                && previous.authorKind === message.authorKind
                && message.createdAt - previous.createdAt <= 5 * 60_000
                && !isUnreadBoundary
                && previous.id !== unreadBoundaryMessageId,
              )
              const showDayDivider = !previous
                || roomDayKey(previous.createdAt) !== roomDayKey(message.createdAt)
              return (
                <div key={roomMessageRowKey(message)} className="contents">
                  {showDayDivider ? (
                    <div className="py-1 text-center text-[10px] font-medium uppercase tracking-[0.12em] text-(--muted-light)">
                      <span>{roomDayLabel(message.createdAt)}</span>
                    </div>
                  ) : null}
                  {isUnreadBoundary ? (
                    <div className="flex items-center gap-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-rose-500" data-testid="unread-boundary">
                      <span className="h-px flex-1 bg-rose-200 dark:bg-rose-900" />
                      <span>New messages</span>
                      <span className="h-px flex-1 bg-rose-200 dark:bg-rose-900" />
                    </div>
                  ) : null}
                  <FolderChangeLine change={folderLines.before.get(message.id)} />
                  <RoomRow message={message} latest={index === mainMessages.length - 1}>
                    <RoomMessage
                      message={message}
                      ctx={ctx}
                      grouped={grouped}
                      hideToolbar={guided}
                    />
                  </RoomRow>
                  {message.id === gapAfterId ? (
                    <TimelineLoader gap label="Load newer messages" loadingLabel="Loading newer messages…"
                      loading={loadingGap} onLoad={loadNewer} />
                  ) : null}
                </div>
              )
            })
          )}
          {loading ? null : <FolderChangeLine change={folderLines.end} />}
          {footer}
          <div ref={turnSpacerRef} aria-hidden className="shrink-0" />
        </div>
        </NearbyRows>
      </div>
    </div>
  )
}

/** What the side panels read: the room's messages, and which room they are from. */
export function useRoomPanelTranscript<Message>(messages: Message[], workspaceId: string | null | undefined, conversationId: string) {
  return useMemo(() => ({ messages, room: workspaceId ? { workspaceId, conversationId } : null }),
    [conversationId, messages, workspaceId])
}

/** Searches a room and its replies. A result opens where it is, in its reply thread if it has one. Guided onboarding has none. */
export function RoomSearch({ guided, workspaceId, ...props }: Omit<Parameters<typeof RoomSearchDialog>[0], 'workspaceId'> & {
  guided: boolean
  workspaceId: string | null | undefined
}) {
  return workspaceId && !guided ? <RoomSearchDialog workspaceId={workspaceId} {...props} /> : null
}

function RoomSearchDialog({ open, onOpenChange, workspaceId, conversationId, ctx, onOpenMessage }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  conversationId: string
  ctx: RoomMessageContext
  onOpenMessage: (messageId: string) => void
}) {
  const client = useConvex()
  const { currentPrincipalId, participants, directoryAgentsByPrincipal } = ctx
  const search = useCallback<ThreadSearch>(async (query, cursor) => {
    const page = await client.query(api.collaboration.rooms.search, {
      workspaceId, conversationId: conversationId as Id<'conversations'>, query, cursor,
    })
    const authorOf = (principalId: string | null) => principalId === currentPrincipalId ? 'You'
      : (principalId ? directoryAgentsByPrincipal.get(principalId)?.name : undefined)
        ?? participants.find((participant) => participant.principalId === principalId)?.displayName ?? 'Someone'
    return { cursor: page.cursor, matches: page.matches.map((match) => ({
      id: match.messageId, key: match.messageId, author: match.authorName ?? authorOf(match.authorPrincipalId),
      excerpt: match.excerpt, createdAt: match.createdAt,
    })) }
  }, [client, conversationId, currentPrincipalId, directoryAgentsByPrincipal, participants, workspaceId])
  return <ThreadSearchDialog open={open} onOpenChange={onOpenChange} search={search} onOpenResult={onOpenMessage} />
}

/** Reads the pins when the panel opens, so they show wherever they are in the room's history. */
function RoomPinnedMessages({ workspaceId, conversationId, ctx, ...panel }: {
  workspaceId: string | null | undefined
  conversationId: string
  ctx: RoomMessageContext
} & Omit<ComponentProps<typeof RoomPinnedPanel>, 'pinned'>) {
  const pins = useQuery(api.collaboration.rooms.pinnedMessages, workspaceId
    ? { workspaceId, conversationId: conversationId as Id<'conversations'> } : 'skip')
  const pinned = useMemo(() => pins?.map(({ authorPrincipalId, ...pin }) => ({
    ...pin,
    authorName: authorPrincipalId === ctx.currentPrincipalId ? 'You'
      : ctx.participants.find((participant) => participant.principalId === authorPrincipalId)?.displayName ?? 'Someone',
    preview: pin.preview.trim() || 'Attachment',
  })), [ctx.currentPrincipalId, ctx.participants, pins])
  return <RoomPinnedPanel pinned={pinned} {...panel} />
}

export function RoomSidePanel({
  readOnlyFooter,
  roomPanel,
  conversationType,
  title,

  roster,
  vm,
  thread,
  navigation,
  actions,
  sendMessage,
  onAddPeople,
  personalChannel = false,
  onClosePanel,
  onSelectView,
  ctx,
  readOnlyNotice,
  paging,
  workspaceId,
  conversationId,
}: {
  readOnlyFooter?: ReactNode
  roomPanel: RoomPanelKind | null
  conversationType: 'dm' | 'channel'
  title: string

  roster: ReturnType<typeof useRoomRoster>
  vm: ReturnType<typeof useRoomViewModels>
  thread: ReturnType<typeof useThreadPanel>
  navigation: ReturnType<typeof useMessageNavigation>
  actions: ReturnType<typeof useMessageActions>
  sendMessage: RoomMessageContext['sendMessage']
  onAddPeople: () => void
  /** A channel in its creator's Personal mode: agents only, and they can be removed here. */
  personalChannel?: boolean
  onClosePanel: () => void
  onSelectView(view: RoomViewKind): void
  ctx: RoomMessageContext
  /** Replaces the thread composer for surface-mirrored rooms. */
  readOnlyNotice?: string
  /** The open reply thread's paging. */
  paging: TimelinePaging
  workspaceId: string | null | undefined
  conversationId: string
}) {
  const { threadRoot, threadReplies } = vm
  const {
    threadFollowing,
    toggleThreadFollow,
    threadInput,
    setThreadInput,
    setThreadRootId,
  } = thread
  const { jumpToMessage } = navigation
  const { togglePinned } = actions
  const assignmentCount = useAssignmentCount()
  const removeParticipant = useMutation(api.collaboration.rooms.removeParticipant)
  const header = isRoomView(roomPanel) ? (
    <RoomViewTabs active={roomPanel} onSelect={onSelectView} onClose={onClosePanel}
      counts={{ assignments: assignmentCount, people: roster.participants.length, pinned: ctx.pins.length }} />
  ) : null
  if (roomPanel === 'assignments') {
    return <AppScreenSidePanel header={header} bodyClassName="flex flex-col"><AssignmentsPanel /></AppScreenSidePanel>
  }
  if (roomPanel === 'people') {
    return (
      <RoomPeoplePanel
        participants={roster.participants}
        agentsByPrincipal={ctx.directoryAgentsByPrincipal}
        presence={roster.presence}
        currentPrincipalId={roster.currentPrincipalId}
        onAddPeople={onAddPeople}
        personal={personalChannel}
        onRemoveAgent={personalChannel && workspaceId ? (principalId) => {
          void removeParticipant({ workspaceId, conversationId: conversationId as Id<'conversations'>, principalId })
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not remove the agent.'))
        } : undefined}
        onClose={onClosePanel}
        header={header}
      />
    )
  }
  if (roomPanel === 'pinned') {
    return (
      <RoomPinnedMessages
        workspaceId={workspaceId}
        conversationId={conversationId}
        ctx={ctx}
        onJump={jumpToMessage}
        onUnpin={(messageId) => void togglePinned(messageId)}
        onClose={onClosePanel}
        header={header}
      />
    )
  }
  if (roomPanel === 'thread' && threadRoot) {
    return (
      <RoomThreadPanel
        roomLabel={conversationType === 'channel' ? `#${title}` : title}
        key={threadRoot.id}
        replies={`${threadReplies.length}${paging.hasOlder || paging.gapAfterId ? '+' : ''} ${threadReplies.length === 1 ? 'reply' : 'replies'}`}
        paging={paging}
        following={threadFollowing}
        onToggleFollow={toggleThreadFollow}
        input={threadInput}
        onInputChange={setThreadInput}
        onSubmit={() => {
          if (readOnlyFooter || readOnlyNotice) return
          void thread.submitThreadMessage({ sendMessage, threadRootMessageId: threadRoot.id })
        }}
        readOnlyNotice={readOnlyNotice}
        readOnlyFooter={readOnlyFooter}
        onClose={() => {
          onClosePanel()
          setThreadRootId(null)
        }}
        root={<RoomMessage message={threadRoot} ctx={ctx} inThread />}
        messages={threadReplies.map((message) => (
          <Fragment key={roomMessageRowKey(message)}>
            <RoomRow message={message} latest={message === threadReplies.at(-1)}>
              <RoomMessage message={message} ctx={ctx} inThread />
            </RoomRow>
            {message.id === paging.gapAfterId ? (
              <TimelineLoader gap label="Load newer replies" loadingLabel="Loading newer replies…"
                loading={paging.loadingGap} onLoad={paging.loadNewer} />
            ) : null}
          </Fragment>
        ))}
      />
    )
  }
  return null
}

export function surfaceReadOnlyNotice(surfacePlatform: string): string {
  return `Mirrored from ${surfacePlatform === 'slack' ? 'Slack' : surfacePlatform}. This thread is read-only.`
}

/** Stands in for the composer: rooms mirrored by the retired Slack bot are read-only history. */
export function SurfaceReadOnlyComposer({ surfacePlatform }: { surfacePlatform: string }) {
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-center justify-center gap-2 text-xs text-(--muted)">
        {surfacePlatform === 'slack' ? <Slack size={13} /> : <Hash size={13} />}
        <span>{surfaceReadOnlyNotice(surfacePlatform)}</span>
      </div>
    </div>
  )
}

export type GuidedRoomComposer = {
  value: string
  onChange(value: string): void
  onSubmit(): void
  placeholder: string
  disabled: boolean
  revision: number
  focusRevision?: number
  /** Shown but not typable, for steps answered with the controls above it. */
  locked?: boolean
}

function roomInputState(checking: boolean, guided?: GuidedRoomComposer) {
  const inert = checking || Boolean(guided?.locked)
  return {
    containerProps: {
      inert,
      'aria-disabled': inert || undefined,
      'aria-busy': checking || undefined,
      className: guided?.locked ? 'pointer-events-none opacity-50 transition-opacity' : 'transition-opacity',
    },
    isSendBlocked: checking || Boolean(guided?.disabled),
  }
}

export function RoomComposer({
  checking = false,
  followUp,
  composer,
  mentionCategories,
  capabilities,
  participantsHaveAgent,
  memoryEnabled,
  setMemoryEnabled,
  requestedToolIds,
  setRequestedToolIds,
  setMentions,
  onOpenAttachmentPreview,
  onOpenFilePreview,
  guided,
  footer,
  blocked,
  queue,
  currentTabScope,
  threadAgentName,
}: {
  followUp?: import('./chat/reply-suggestions').FollowUp
  composer: ReturnType<typeof useRoomComposer>
  mentionCategories: MentionCategory[]
  capabilities: CapabilityCheck
  participantsHaveAgent: boolean
  memoryEnabled: boolean
  setMemoryEnabled: Dispatch<SetStateAction<boolean>>
  requestedToolIds: ChatToolRequestId[]
  setRequestedToolIds: Dispatch<SetStateAction<ChatToolRequestId[]>>
  setMentions: Dispatch<SetStateAction<MentionItem[]>>
  onOpenAttachmentPreview: RoomMessageContext['onOpenAttachmentPreview']
  onOpenFilePreview: (name: string, fileIds: string[]) => void | Promise<void>
  checking?: boolean
  guided?: GuidedRoomComposer
  /** Shown under the message box instead of the disclaimer: an agent thread's computer and folder pickers. */
  footer?: ReactNode
  /** In place of the message box while the thread's agent can't work. */
  blocked?: ReactNode
  /** Rows for the + menu: an agent thread's folder on the web. */
  queue?: ReturnType<typeof useRoomComposerQueue>
  /** Set only in a thread with one person and one agent, where nobody else can read what the agent says. */
  currentTabScope?: string
  /** The agent whose thread this is, which asks other agents named in a message. */
  threadAgentName?: string
}) {
  recordRender('RoomComposer')
  const activeQueue = guided ? undefined : queue
  useEffect(() => {
    if (guided?.focusRevision) composer.composerRef.current?.focus()
  }, [guided?.focusRevision, composer.composerRef])
  const { containerProps, isSendBlocked } = roomInputState(checking, guided)
  return (
    <div {...containerProps}>
    <ThreadAgentNameContext.Provider value={threadAgentName ?? null}>
    <ChatComposer
      mode="chat"
      surface={{
        hideModeMenu: true,
        hideGenerationModes: true,
        placeholder: guided?.placeholder ?? 'What do you want to get done?',
        mentionCategories: guided ? [] : mentionCategories,
        textOnly: Boolean(guided),
        currentTabScope: guided || activeQueue?.running ? undefined : currentTabScope,
      }}
      emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
      queue={activeQueue?.controls}
      attachments={{
        attachedImages: composer.attachedImages,
        setAttachedImages: composer.setAttachedImages,
        pendingChatDocuments: composer.pendingChatDocuments,
        removePendingDocument: composer.removePendingDocument,
        attachmentError: composer.attachmentError,
        fileInputRef: composer.fileInputRef,
        docInputRef: composer.docInputRef,
        onAddImages: composer.addImages,
        onAddDocumentsFromPicker: composer.addDocumentsFromPicker,
        onOpenAttachmentPreview,
        onOpenFilePreview,
      }}
      runtime={{
        composerNotice: null,
        followUp,
        isSendBlocked: isSendBlocked || Boolean(blocked),
        isActiveLoading: activeQueue?.running ?? false,
        isTemporaryChat: false,
        blockedComposerContent: blocked ?? null,
        ...(footer && !guided ? { afterComposerContent: footer } : {}),
      }}
      inputState={{
        replyContext: composer.replyContext,
        setReplyContext: composer.setReplyContext,
        textareaRef: composer.composerRef,
        input: guided?.value ?? composer.input,
        inputRevision: guided?.revision ?? composer.inputRevision,
        onInputChange: guided?.onChange ?? composer.onComposerInput,
        onMentionsChange: setMentions,
        onPaste: guided ? () => {} : composer.handlePaste,
        hasComposerText: guided ? Boolean(guided.value.trim()) : composer.hasComposerText,
      }}
      toolState={{
        selectedToolIds: requestedToolIds,
        canRequestTools: !guided && participantsHaveAgent,
        memoryEnabled: guided ? false : memoryEnabled,
        capabilities: !guided && participantsHaveAgent
          ? capabilities
          : { ...capabilities, memory: false, vectorSearch: false },
        onToggleTool: (toolId) => setRequestedToolIds((current) => (
          current.includes(toolId) ? current.filter((id) => id !== toolId) : [...current, toolId]
        )),
        onToggleMemory: () => setMemoryEnabled((current) => !current),
        onRemoveTool: (toolId) => setRequestedToolIds((current) => current.filter((id) => id !== toolId)),
      }}
      modeState={{
        generationChip: null,
        setGenerationChip: () => {},
        showModeMenu: composer.showModeMenu,
        setShowModeMenu: composer.setShowModeMenu,
        modeMenuRef: composer.modeMenuRef,
        onNavigateMode: () => {},
      }}
      actions={{
        onStop: activeQueue?.stop ?? (() => {}),
        onSend: guided ? () => { if (!guided.disabled) guided.onSubmit() } : () => void composer.handleSend(),
      }}
    />
    </ThreadAgentNameContext.Provider>
    </div>
  )
}

export function RoomDialogs({
  panels,
  roomActions,
  activeWorkspaceId,
  isWorkspaceOwner,
  shareOpen,
  onShareClose,
  addPeopleOpen,
  onAddPeopleOpenChange,
  conversationId,
  conversationType,
  personalChannel = false,
  title,
  currentParticipant,
  participants,
  router,
  onParticipantsAdded,
}: {
  panels: ReturnType<typeof useRoomPanels>
  roomActions: ReturnType<typeof useRoomActions>
  activeWorkspaceId: string | null | undefined
  isWorkspaceOwner: boolean
  shareOpen: boolean
  onShareClose: () => void
  addPeopleOpen: boolean
  onAddPeopleOpenChange: (open: boolean) => void
  conversationId: string
  conversationType: 'dm' | 'channel'
  /** A channel in its creator's Personal mode: Add opens the agent picker, never people. */
  personalChannel?: boolean
  title: string
  currentParticipant: ConversationParticipant | undefined
  participants: ConversationParticipant[]
  router: ReturnType<typeof useRouter>
  onParticipantsAdded: () => void
}) {
  const buildWorkspaceHref = useWorkspaceHref()
  const {
    attachmentPreview,
    attachmentPreviewMode,
    closeAttachmentPreview,
    setAttachmentPreviewMode,
  } = panels
  const {
    pendingArchiveScope,
    pendingDeleteScope,
    scopeDialogBusy,
    scopeDialogError,
    setPendingArchiveScope,
    setPendingDeleteScope,
    archiveConversation,
    deleteConversation,
  } = roomActions
  return (
    <>
      <AttachmentPreviewDialog
        open={Boolean(attachmentPreview && attachmentPreviewMode === 'dialog')}
        preview={attachmentPreview}
        onClose={closeAttachmentPreview}
        onModeChange={setAttachmentPreviewMode}
        renderViewer={AttachmentViewer}
      />

      <ShareDialog
        workspaceId={activeWorkspaceId}
        isOpen={shareOpen}
        onClose={onShareClose}
        resource={{
          id: conversationId,
          type: 'chat',
          title,
        }}
      />

      {addPeopleOpen && personalChannel ? (
        <AddChannelAgentsDialog
          open
          workspaceId={activeWorkspaceId ?? ''}
          conversationId={conversationId}
          channelName={title}
          memberPrincipalIds={participants.map((participant) => participant.principalId)}
          onOpenChange={onAddPeopleOpenChange}
          onAdded={onParticipantsAdded}
        />
      ) : addPeopleOpen ? (
        <NewDirectMessageDialog
          open
          workspaceId={currentParticipant?.workspaceId ?? ''}
          addToConversationId={conversationId}
          addToConversationType={conversationType}
          excludedPrincipalIds={participants.map((participant) => participant.principalId)}
          onOpenChange={onAddPeopleOpenChange}
          onCreated={({ id, title: createdTitle, agentId }) => {
            if (agentId) {
              router.push(agentThreadHref(buildWorkspaceHref(activeWorkspaceId ?? null, '/app/agents'), agentId, id))
              return
            }
            const view = conversationType === 'channel' ? 'channels' : 'dms'
            router.push(buildWorkspaceHref(
              activeWorkspaceId ?? null,
              `/app/chat?${new URLSearchParams({ view, id, ...(conversationType === 'dm' ? { draft: '1' } : {}), title: createdTitle }).toString()}`,
              'workspace',
            ))
          }}
          onParticipantsAdded={onParticipantsAdded}
        />
      ) : null}
      <ConversationScopeActionDialog
        open={pendingArchiveScope}
        action="archive"
        conversationTitle={title}
        canApplyToEveryone={isWorkspaceOwner}
        busy={scopeDialogBusy}
        error={scopeDialogError}
        onOpenChange={(open) => {
          if (!open && !scopeDialogBusy) setPendingArchiveScope(false)
        }}
        onSelect={(scope) => void archiveConversation(scope)}
      />
      <ConversationScopeActionDialog
        open={pendingDeleteScope}
        action="delete"
        conversationTitle={title}
        canApplyToEveryone={isWorkspaceOwner}
        busy={scopeDialogBusy}
        error={scopeDialogError}
        onOpenChange={(open) => {
          if (!open && !scopeDialogBusy) setPendingDeleteScope(false)
        }}
        onSelect={deleteConversation}
      />
    </>
  )
}
