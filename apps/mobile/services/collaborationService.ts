import { sendAgain } from '../lib/sendAgain'
import type { OutgoingMessage } from '../lib/outgoingMessage'
import type {
  ChannelCreateInput, ChannelSummary, ConversationParticipantStateInput,
  DirectMessageSummary, WorkspaceNotification, WorkspaceNotificationFilter,
  WorkspaceNotificationPreferences, WorkspaceManagementResponse,
} from '@overlay/workspace-contracts'
import type { FunctionReturnType } from 'convex/server'
import { mobileOverlayAppClient } from './overlayClient'
import { api, convexWorkspaceId, mutateConvex, queryConvex, subscribeConvex, type Id } from './convexClient'
import type { RoomMessageRecord } from '../lib/roomMessages'
import { filterNotifications } from '../lib/activity'
import { transcriptPaging, type TranscriptPaging } from '../lib/transcriptPaging'
import { openRoomMessage, type OpenedMessage } from './openRoomMessage'
import { watchMessageWindow, type MessageWindowHandle, type MessageWindowView } from './messageWindow'
import { projectActivePublicStreams } from '../../../src/shared/chat/public-stream-projection'
import { transcriptPageMessages } from '../../../src/shared/chat/transcript-limits'

export const COLLABORATION_NATIVE_READY = true
export type NativeRoomState = NonNullable<FunctionReturnType<typeof api.collaboration.rooms.state>>
/** A message in the Pinned or Saved list. */
export type ListedRoomMessage = FunctionReturnType<typeof api.collaboration.rooms.pinnedMessages>[number]

function roomArgs(conversationId: string) {
  return { workspaceId: convexWorkspaceId(), conversationId: conversationId as Id<'conversations'> }
}
function messageArgs(conversationId: string, messageId: string) {
  return { ...roomArgs(conversationId), messageId: messageId as Id<'conversationMessages'> }
}

/** What is loaded of a room's timeline or one reply thread. */
export interface RoomTranscript {
  title: string
  conversationType: 'dm' | 'channel'
  /** Oldest first. */
  messages: RoomMessageRecord[]
  /** The message a reply thread started from, which may be far from the loaded part of the timeline. */
  root: RoomMessageRecord | null
  paging: TranscriptPaging
}

export function subscribeRoomState(conversationId: string, onValue: (state: NativeRoomState | null) => void) {
  return subscribeConvex(api.collaboration.rooms.state, roomArgs(conversationId), onValue)
}

export type RoomTranscriptHandle = Omit<MessageWindowHandle, 'openAround'> & { openMessage: (messageId: string) => Promise<OpenedMessage> }

/** A room's timeline, or one reply thread. Reports null when this person can't read the room. */
export function subscribeRoomMessages(conversationId: string, { threadRootMessageId }: { threadRootMessageId?: string },
  onValue: (transcript: RoomTranscript | null) => void): RoomTranscriptHandle {
  const roomArgsAtStart = roomArgs(conversationId)
  const args = { ...roomArgsAtStart, ...(threadRootMessageId ? { threadRootMessageId: threadRootMessageId as Id<'conversationMessages'> } : {}) }
  const stops: Array<() => void> = []
  let room: FunctionReturnType<typeof api.collaboration.rooms.access> | undefined
  let messages: MessageWindowHandle | undefined
  let view: MessageWindowView<RoomMessageRecord> | undefined
  let root: RoomMessageRecord | null = null
  let stopped = false
  const emit = () => {
    if (stopped || !room || !view || (view.loadingFirst && !view.failed)) return
    const rows = view.rows.map(row => row.message)
    const projected = projectActivePublicStreams(rows, view.streams)
    onValue({ title: room.title, conversationType: room.conversationType, messages: projected.reverse(),
      root: view.failed ? null : root, paging: transcriptPaging(view, message => message.id) })
  }
  const clear = () => {
    if (stopped) return
    room = null
    messages?.stop()
    messages = undefined
    view = undefined
    onValue(null)
  }
  stops.push(subscribeConvex(api.collaboration.rooms.access, roomArgs(conversationId), value => {
    if (stopped) return
    if (!value) { clear(); return }
    room = value
    messages ??= watchMessageWindow({
      query: api.collaboration.rooms.messagePage, args,
      pageSize: transcriptPageMessages(value.isAgentThread && !threadRootMessageId ? 'ai' : 'channel'),
      replies: {
        query: api.collaboration.rooms.activePublicStreams,
        // Live text is read by room, also in a reply thread.
        args: roomArgsAtStart,
        generatingId: message => message.status === 'generating' ? message.id : null,
      },
      onChange: next => { view = next; emit() },
    })
    emit()
  }, clear))
  if (threadRootMessageId) stops.push(subscribeConvex(api.collaboration.rooms.message, messageArgs(conversationId, threadRootMessageId), value => { root = value; emit() }, () => { root = null; emit() }))
  return {
    loadOlder: () => messages?.loadOlder(),
    loadNewer: () => messages?.loadNewer(),
    showLatest: () => messages?.showLatest(),
    keepPages: near => messages?.keepPages(near),
    openMessage: messageId => openRoomMessage(() => stopped ? undefined : messages, roomArgsAtStart, threadRootMessageId ?? null, messageId),
    stop: () => { stopped = true; stops.forEach(stop => stop()); messages?.stop() },
  }
}

/** The room's pinned messages, or the ones this person saved, wherever they are in its history. */
export function subscribeListedMessages(list: 'pinned' | 'saved', conversationId: string, onValue: (messages: ListedRoomMessage[]) => void) {
  const { pinnedMessages, savedMessages } = api.collaboration.rooms
  return subscribeConvex(list === 'pinned' ? pinnedMessages : savedMessages, roomArgs(conversationId), onValue, () => onValue([]))
}

export async function sendRoomMessage(input: {
  conversationId: string
  turnId: string
  clientNonce: string
  mentionedPrincipalIds: string[]
  memoryEnabled: boolean
  threadRootMessageId?: string
} & OutgoingMessage): Promise<void> {
  await sendAgain(() => mobileOverlayAppClient.conversations.addMessage({
    conversationId: input.conversationId,
    turnId: input.turnId,
    role: 'user',
    mode: 'act',
    content: input.content,
    contentType: 'text',
    clientNonce: input.clientNonce,
    mentionedPrincipalIds: input.mentionedPrincipalIds,
    memoryEnabled: input.memoryEnabled,
    threadRootMessageId: input.threadRootMessageId,
    ...(input.parts?.length ? { parts: input.parts } : {}),
    ...(input.attachmentNames?.length ? { attachmentNames: input.attachmentNames } : {}),
    ...(input.includedItems?.length ? { includedItems: input.includedItems } : {}),
    ...(input.replyToTurnId
      ? { replyToTurnId: input.replyToTurnId, replySnippet: input.replySnippet ?? '' }
      : {}),
  }, { idempotencyKey: `room:${input.clientNonce}` }))
}


export async function editRoomMessage(conversationId: string, messageId: string, content: string): Promise<void> {
  await mutateConvex(api.collaboration.rooms.editMessage, { ...messageArgs(conversationId, messageId), content })
}
export async function deleteRoomMessage(conversationId: string, messageId: string): Promise<void> {
  await mutateConvex(api.collaboration.rooms.deleteMessage, messageArgs(conversationId, messageId))
}
async function roomState(conversationId: string) {
  return queryConvex(api.collaboration.rooms.state, roomArgs(conversationId))
}
export async function fetchRoomParticipants(conversationId: string) {
  const state = await roomState(conversationId)
  return { participants: state?.participants ?? [], currentPrincipalId: state?.currentPrincipalId ?? '' }
}
export async function addRoomParticipant(conversationId: string, principalId: string): Promise<void> {
  await mutateConvex(api.collaboration.rooms.addParticipant, { ...roomArgs(conversationId), principalId })
}
export async function removeRoomParticipant(conversationId: string, principalId: string): Promise<void> {
  await mutateConvex(api.collaboration.rooms.removeParticipant, { ...roomArgs(conversationId), principalId })
}
export async function updateRoomParticipantState(conversationId: string, state: ConversationParticipantStateInput & { pinned?: boolean }): Promise<void> {
  await mutateConvex(api.collaboration.rooms.updateMyState, {
    ...roomArgs(conversationId),
    archived: state.archived, markRead: state.markRead, markUnread: state.markUnread,
    notificationLevel: state.notificationLevel, pinned: state.pinned,
  })
}
export async function fetchRoomPresence(conversationId: string) { return (await roomState(conversationId))?.presence ?? [] }
export async function sendRoomPresence(conversationId: string, body: { status: 'online' | 'away' | 'offline'; sessionId?: string; typing?: boolean }): Promise<void> {
  await mutateConvex(api.collaboration.rooms.heartbeat, { ...roomArgs(conversationId), ...body, sessionId: body.sessionId ?? 'mobile' })
}
export async function fetchRoomReactions(conversationId: string) { return (await roomState(conversationId))?.reactions ?? [] }
export async function setRoomReaction(conversationId: string, messageId: string, emoji: string, enabled: boolean) {
  await mutateConvex(api.collaboration.rooms.setReaction, { ...messageArgs(conversationId, messageId), emoji, enabled })
  return fetchRoomReactions(conversationId)
}
export async function fetchRoomPins(conversationId: string) { return (await roomState(conversationId))?.pins ?? [] }
export async function setRoomPinned(conversationId: string, messageId: string, pinned: boolean): Promise<void> {
  await mutateConvex(api.collaboration.rooms.setPinned, { ...messageArgs(conversationId, messageId), pinned })
}
export async function fetchSavedMessages(conversationId: string) { return (await roomState(conversationId))?.saved ?? [] }
export async function setMessageSaved(conversationId: string, messageId: string, saved: boolean): Promise<void> {
  await mutateConvex(api.collaboration.rooms.setSaved, { ...messageArgs(conversationId, messageId), saved })
}
export async function reportRoomMessage(
  conversationId: string,
  body: { messageId?: string; reason: string; note?: string },
): Promise<void> {
  await mobileOverlayAppClient.conversations.reportMessage(conversationId, body)
}


export async function fetchThreadFollow(conversationId: string, threadRootMessageId: string) {
  const follows = (await roomState(conversationId))?.follows ?? []
  return { following: follows.some(row => row.threadRootMessageId === threadRootMessageId), follows }
}
export async function setThreadFollowed(conversationId: string, threadRootMessageId: string, followed: boolean): Promise<void> {
  await mutateConvex(api.collaboration.rooms.setThreadFollow, { ...roomArgs(conversationId), threadRootMessageId: threadRootMessageId as Id<'conversationMessages'>, followed })
}
export async function listChannels() {
  const result = await queryConvex(api.collaboration.roomList.list, { workspaceId: convexWorkspaceId(), kind: 'channel', limit: 100 })
  return result?.rooms ?? []
}
export async function createChannel(
  workspaceId: string,
  body: ChannelCreateInput,
): Promise<ChannelSummary | undefined> {
  const { channel, error } = workspaceId
    ? await mobileOverlayAppClient.conversations.createWorkspaceChannel(workspaceId, body)
    : await mobileOverlayAppClient.conversations.createChannel(body)
  if (!channel) throw new Error(error || 'Could not create the channel.')
  return channel
}

export async function createDirectMessage(
  workspaceId: string,
  input: { principalIds: string[]; title?: string; sourceConversationId?: string },
): Promise<DirectMessageSummary> {
  const { directMessage, error } = workspaceId
    ? await mobileOverlayAppClient.conversations.createWorkspaceDirectMessage(workspaceId, input)
    : await mobileOverlayAppClient.conversations.createDirectMessage(input)
  if (!directMessage) throw new Error(error || 'Could not create the message.')
  return directMessage
}


export interface RoomPrincipalOption {
  principalId: string
  principalType: 'human' | 'agent'
  name: string
  description?: string
}
export async function searchWorkspacePrincipals(workspaceId: string): Promise<{ options: RoomPrincipalOption[]; currentPrincipalId: string }> {
  const [people, agents] = await Promise.all([
    queryConvex(api.collaboration.management.view, { workspaceId, view: 'people' }),
    queryConvex(api.collaboration.management.view, { workspaceId, view: 'chats-agents' }),
  ])
  const items = [...(people?.items ?? []), ...(agents?.items ?? [])]
  const options = new Map<string, RoomPrincipalOption>()
  for (const item of items) {
    if (item.kind !== 'member' || !item.principalId || item.status !== 'active' || item.principalId === people?.currentPrincipalId) continue
    options.set(item.principalId, { principalId: item.principalId, principalType: item.principalType === 'agent' ? 'agent' : 'human', name: item.name, description: item.description })
  }
  return { options: [...options.values()], currentPrincipalId: people?.currentPrincipalId ?? '' }
}

export { filterNotifications }
export async function fetchNotifications(filter: WorkspaceNotificationFilter = 'all', options: { unreadOnly?: boolean; limit?: number } = {}): Promise<WorkspaceNotification[]> {
  const items = await queryConvex(api.collaboration.activity.notifications, { workspaceId: convexWorkspaceId() })
  return filterNotifications(items ?? [], filter, options)
}
export function subscribeNotifications(onValue: (items: WorkspaceNotification[]) => void) {
  return subscribeConvex(api.collaboration.activity.notifications, { workspaceId: convexWorkspaceId() }, items => onValue(items ?? []))
}
export async function markNotificationsRead(notificationIds: string[], workspaceId = convexWorkspaceId()): Promise<void> {
  if (!notificationIds.length) return
  await mutateConvex(api.collaboration.activity.markRead, { workspaceId, notificationIds })
}
export async function markConversationNotificationsRead(conversationId: string): Promise<void> {
  await mutateConvex(api.collaboration.activity.markRead, roomArgs(conversationId))
}

// Convex has no member-facing preferences function yet; keep these controls hidden.
export async function fetchNotificationPreferences(): Promise<WorkspaceNotificationPreferences> {
  throw new Error('Notification preferences are not available on mobile yet.')
}
export async function updateNotificationPreferences(_preferences: Partial<WorkspaceNotificationPreferences>): Promise<WorkspaceNotificationPreferences> {
  throw new Error('Notification preferences are not available on mobile yet.')
}
export type { WorkspaceManagementResponse }
