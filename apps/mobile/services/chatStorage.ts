import AsyncStorage from '@react-native-async-storage/async-storage'
import { api, convexWorkspaceId, mutateConvex, queryConvex, subscribeConvex, type Id } from './convexClient'
import { appRequest } from './appApi'
import type { FunctionReturnType } from 'convex/server'
import type { MessagePosition } from '../../../src/shared/chat/message-position'
import { projectActivePublicStreams } from '../../../src/shared/chat/public-stream-projection'
import { readWholeThread } from '../../../src/shared/chat/read-whole-thread'
import { MAX_PAGE_MESSAGES, transcriptPageMessages } from '../../../src/shared/chat/transcript-limits'
import type { ExportMessage } from '../../../src/shared/export/text'
import { queryAllPages, subscribeAllPages } from './convexPagination'
import { watchMessageWindow, type MessageWindowActions, type MessageWindowHandle, type MessageWindowView } from './messageWindow'
import { mapNativePersonalMessageRows, type NativePersonalMessageRow } from '../lib/toNativeChatMessage'
import { NO_TRANSCRIPT_PAGING, transcriptPaging, type TranscriptPaging } from '../lib/transcriptPaging'
import { getCurrentMode } from './modeState'
import {
  generateChatId,
  type Chat,
  type ChatMeta,
  type Message,
} from './chatTypes'

const LAST_CHAT_ID_KEY = 'overlay-last-chat-id'
const SNAPSHOT_PREFIX = 'overlay-chat-snapshot:'
const SNAPSHOT_INDEX_KEY = 'overlay-chat-snapshot-index'
const MAX_SNAPSHOTS = 20
const MAX_SNAPSHOT_BYTES = 900 * 1024

interface ChatSnapshot {
  savedAt: number
  chat: Chat
}

/** Saves and removals happen in order, so a save already under way can't bring back a chat that was just removed. */
let snapshotWrites: Promise<void> = Promise.resolve()
function afterSnapshotWrites(write: () => Promise<void>): Promise<void> {
  snapshotWrites = snapshotWrites.then(write, write)
  return snapshotWrites
}

/**
 * Read-through snapshot cache: keeps the last N opened conversations readable
 * offline. Snapshots store the already-mapped `Chat` (render model survives a
 * round trip) and are evicted LRU-style beyond `MAX_SNAPSHOTS`; oversized
 * transcripts are skipped so AsyncStorage stays bounded.
 */
export function saveChatSnapshot(chat: Chat): Promise<void> {
  return afterSnapshotWrites(() => writeChatSnapshot(chat))
}
async function writeChatSnapshot(chat: Chat): Promise<void> {
  try {
    const payload = JSON.stringify({ savedAt: Date.now(), chat } satisfies ChatSnapshot)
    if (payload.length > MAX_SNAPSHOT_BYTES) return
    await AsyncStorage.setItem(`${SNAPSHOT_PREFIX}${chat.id}`, payload)
    const rawIndex = await AsyncStorage.getItem(SNAPSHOT_INDEX_KEY)
    const index: string[] = rawIndex ? (JSON.parse(rawIndex) as string[]) : []
    const next = [chat.id, ...index.filter((entry) => entry !== chat.id)]
    const evicted = next.slice(MAX_SNAPSHOTS)
    await AsyncStorage.setItem(SNAPSHOT_INDEX_KEY, JSON.stringify(next.slice(0, MAX_SNAPSHOTS)))
    for (const evictedId of evicted) {
      await AsyncStorage.removeItem(`${SNAPSHOT_PREFIX}${evictedId}`)
    }
  } catch {
    // Snapshot writes are best-effort — never break a chat load.
  }
}

export async function loadChatSnapshot(id: string): Promise<Chat | null> {
  try {
    const raw = await AsyncStorage.getItem(`${SNAPSHOT_PREFIX}${id}`)
    if (!raw) return null
    const snapshot = JSON.parse(raw) as ChatSnapshot
    if (!snapshot.chat || snapshot.chat.id !== id || !Array.isArray(snapshot.chat.messages)) {
      return null
    }
    return { ...snapshot.chat, restoredFromCache: true }
  } catch {
    return null
  }
}

function removeChatSnapshot(id: string): Promise<void> {
  return afterSnapshotWrites(() => deleteChatSnapshot(id))
}
async function deleteChatSnapshot(id: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(`${SNAPSHOT_PREFIX}${id}`)
    const rawIndex = await AsyncStorage.getItem(SNAPSHOT_INDEX_KEY)
    if (rawIndex) {
      const index = (JSON.parse(rawIndex) as string[]).filter((entry) => entry !== id)
      await AsyncStorage.setItem(SNAPSHOT_INDEX_KEY, JSON.stringify(index))
    }
  } catch {
    // best-effort
  }
}

type NativeSummary = NonNullable<FunctionReturnType<typeof api.chat.personal.getSummary>>
function personalArgs(id: string, workspaceId?: string) { return { workspaceId: workspaceId ?? convexWorkspaceId(), conversationId: id as Id<'conversations'> } }
function mapNativeSummary(summary: NativeSummary): ChatMeta {
  return { id: summary._id, title: summary.title, createdAt: summary.createdAt, updatedAt: summary.lastModified,
    lastMode: summary.lastMode, askModelIds: summary.askModelIds, actModelId: summary.actModelId,
    conversationType: 'personal', archivedAt: summary.archivedAt }
}
export async function loadChatsMeta(workspaceId?: string): Promise<ChatMeta[]> { return loadChatsMetaByView('personal', workspaceId) }
export type ChatListView = 'personal' | 'dms' | 'channels' | 'all'

function roomListArgs(view: ChatListView, workspaceId?: string) {
  return { workspaceId: workspaceId ?? convexWorkspaceId(), kind: view === 'dms' ? 'dm' as const : view === 'channels' ? 'channel' as const : 'all' as const, limit: 500 }
}
type RoomList = NonNullable<FunctionReturnType<typeof api.collaboration.roomList.list>>
function roomMetas(result: RoomList | null): ChatMeta[] {
  return (result?.rooms ?? []).map(room => ({ id: room._id, title: room.title, createdAt: room.createdAt, updatedAt: room.updatedAt, conversationType: room.conversationType }))
}
export async function loadChatsMetaByView(view: ChatListView, workspaceId?: string): Promise<ChatMeta[]> {
  const [personal, rooms] = await Promise.all([
    view === 'personal' || view === 'all' ? queryAllPages(api.chat.personal.list, { workspaceId: workspaceId ?? convexWorkspaceId(), archived: false }).then(rows => rows.map(mapNativeSummary)) : [],
    view !== 'personal' ? queryConvex(api.collaboration.roomList.list, roomListArgs(view, workspaceId)).then(roomMetas) : [],
  ])
  return [...personal, ...rooms].sort((a, b) => b.updatedAt - a.updatedAt)
}

export function subscribeChats(view: ChatListView, onValue: (chats: ChatMeta[]) => void, workspaceId?: string) {
  let personal: ChatMeta[] = []
  let rooms: ChatMeta[] = []
  const emit = () => onValue([...personal, ...rooms].sort((a, b) => b.updatedAt - a.updatedAt))
  const stops: Array<() => void> = []
  if (view === 'personal' || view === 'all') stops.push(subscribeAllPages(api.chat.personal.list, { workspaceId: workspaceId ?? convexWorkspaceId(), archived: false }, rows => { personal = rows.map(mapNativeSummary); emit() }))
  if (view !== 'personal') stops.push(subscribeConvex(api.collaboration.roomList.list, roomListArgs(view, workspaceId), result => { rooms = roomMetas(result); emit() }))
  return () => stops.forEach(stop => stop())
}

/** Archived personal chats plus archived channels and DMs (archiving is per person), newest first. */
export async function loadArchivedChats(): Promise<ChatMeta[]> {
  const workspaceId = convexWorkspaceId()
  const [personal, rooms] = await Promise.all([
    queryAllPages(api.chat.personal.list, { workspaceId, archived: true }),
    queryConvex(api.collaboration.archive.rooms, { workspaceId }),
  ])
  const roomRows: ChatMeta[] = (rooms ?? []).map((room) => ({
    id: room._id,
    title: room.title,
    createdAt: room.archivedAt ?? 0,
    updatedAt: room.archivedAt ?? 0,
    conversationType: room.conversationType,
    archivedAt: room.archivedAt,
  }))
  return [...personal.map(mapNativeSummary), ...roomRows].sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
}
export async function setPersonalChatRead(id: string, unread = false, throughMessageId?: string, workspaceId?: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  await mutateConvex(api.chat.personal.setRead, { ...personalArgs(id, workspaceId), unread, throughMessageId: throughMessageId as Id<'conversationMessages'> | undefined })
}
export async function setPersonalChatPinned(id: string, pinned: boolean): Promise<void> {
  await mutateConvex(api.chat.personal.setPinned, { ...personalArgs(id), pinned })
}
export async function setPersonalChatArchived(id: string, archived: boolean): Promise<void> {
  await mutateConvex(api.chat.personal.setArchived, { ...personalArgs(id), archived })
}
export async function saveChat(chat: Chat, workspaceId?: string): Promise<void> {
  if (chat.id.startsWith('chat-') && !chat.clientId) return
  await Promise.all([
    updateChatTitle(chat.id, chat.title, workspaceId),
    mutateConvex(api.chat.personal.setPreferences, {
      ...personalArgs(chat.id, workspaceId), askModelIds: chat.askModelIds ?? [], actModelId: chat.actModelId || chat.modelId || '', lastMode: chat.lastMode ?? 'act',
    }),
  ])
}
function nativeChat(summary: NativeSummary, rows: readonly NativePersonalMessageRow[]): Chat {
  const messages = mapNativePersonalMessageRows(rows)
  return { ...mapNativeSummary(summary), modelId: summary.actModelId || summary.askModelIds[0], messages,
    lastMessage: messages.at(-1)?.content.slice(0, 100) }
}
/** A chat with its newest page. `subscribePersonalChat` loads the rest as the reader scrolls. */
export async function loadChat(id: string, workspaceId?: string): Promise<Chat | null> {
  if (id.startsWith('chat-')) return null
  const args = personalArgs(id, workspaceId)
  const [summary, page] = await Promise.all([
    queryConvex(api.chat.personal.getSummary, args),
    queryConvex(api.chat.personal.messagePage, { ...args, direction: 'older', limit: transcriptPageMessages('ai') }),
  ])
  if (!summary) return null
  const chat = nativeChat(summary, page.messages)
  void saveChatSnapshot(chat)
  return chat
}

/** Every message of a saved chat, for a copy or a file. The open chat may be only partly loaded. */
export async function readWholeChat(id: string, workspaceId?: string): Promise<ExportMessage[]> {
  const args = personalArgs(id, workspaceId)
  const rows = await readWholeThread(range => queryConvex(api.chat.personal.messagePage, { ...args, ...range, limit: MAX_PAGE_MESSAGES }))
  return mapNativePersonalMessageRows(rows).map(({ role, content }) => ({ role, content }))
}

export type PersonalChatSubscription = MessageWindowActions & {
  /** Opens the page around a turn. Resolves to false if it can't be read. */
  openTurn: (turnId: string) => Promise<boolean>
  /** Everything loaded, once it is as new as the server. Null if there is nothing to show. */
  refresh: (turnId: string) => Promise<Chat | null>
  stop: () => void
}

/** Null means the chat can't be read, so nothing from it may stay on screen. */
export function subscribePersonalChat(id: string, onValue: (chat: Chat | null, paging: TranscriptPaging) => void, workspaceId?: string): PersonalChatSubscription {
  let messages: MessageWindowHandle | undefined
  let closed = false
  const handle = (shown: () => Chat | null, place: (turnId: string) => Promise<MessagePosition | null>,
    stopSummary: () => void = () => {}): PersonalChatSubscription => ({
    loadOlder: () => messages?.loadOlder(),
    loadNewer: () => messages?.loadNewer(),
    showLatest: () => messages?.showLatest(),
    keepPages: near => messages?.keepPages(near),
    openTurn: async (turnId) => {
      const opened = messages
      const position = opened ? await place(turnId) : null
      if (!position || closed || messages !== opened) return false
      opened!.openAround(position)
      return true
    },
    // This read isn't subscribed, so it goes to the server. Its answer comes with every page's latest result.
    refresh: async (turnId) => {
      await place(turnId)
      return closed ? null : shown()
    },
    stop: () => { closed = true; stopSummary(); messages?.stop() },
  })
  if (id.startsWith('chat-')) return handle(() => null, async () => null)

  const args = personalArgs(id, workspaceId)
  let summary: NativeSummary | null | undefined
  let view: MessageWindowView<NativePersonalMessageRow> | undefined
  const shownChat = (count?: number) => {
    if (!summary || !view || (view.loadingFirst && !view.failed)) return null
    const rows = view.rows.slice(0, count).map(row => row.message)
    const projected = projectActivePublicStreams(rows.map(row => row.message), view.streams)
    return nativeChat(summary, rows.map((row, index) => ({ ...row, message: projected[index]! })))
  }
  const emit = () => {
    if (closed) return
    const chat = shownChat()
    if (!chat || !view) return
    // Only the newest run: a page open elsewhere isn't where a chat opens.
    if (view.failed) void removeChatSnapshot(id)
    else void saveChatSnapshot(view.gap ? shownChat(view.liveCount)! : chat)
    onValue(chat, transcriptPaging(view, row => row.message.turnId))
  }
  const watchMessages = () => watchMessageWindow({
    query: api.chat.personal.messagePage, args, pageSize: transcriptPageMessages('ai'),
    replies: {
      query: api.chat.personal.activePublicStreams,
      args,
      generatingId: ({ message }) => message.status === 'generating' ? message._id : null,
    },
    onChange: (value) => { view = value; emit() },
  })
  const clearChat = () => {
    if (closed) return
    summary = null
    messages?.stop()
    messages = undefined
    view = undefined
    void removeChatSnapshot(id)
    onValue(null, NO_TRANSCRIPT_PAGING)
  }
  // Reads alongside the summary: a chat this person can't open returns no messages.
  messages = watchMessages()
  const stopSummary = subscribeConvex(api.chat.personal.getSummary, args, (value) => {
    if (closed) return
    if (!value) { clearChat(); return }
    summary = value
    messages ??= watchMessages()
    emit()
  }, clearChat)
  return handle(shownChat, turnId => queryConvex(api.chat.personal.messagePlace, { ...args, turnId }), stopSummary)
}
export async function deleteChat(id: string): Promise<void> {
  await appRequest('/api/v1/conversations', { method: 'DELETE', query: { conversationId: id } })
  if (await getLastOpenedChatId() === id) await AsyncStorage.removeItem(LAST_CHAT_ID_KEY)
  void removeChatSnapshot(id)
}

function lastChatIdKey(workspaceId?: string): string {
  return workspaceId ? `${LAST_CHAT_ID_KEY}:${workspaceId}` : LAST_CHAT_ID_KEY
}

export async function getLastOpenedChatId(workspaceId?: string): Promise<string | null> {
  return AsyncStorage.getItem(lastChatIdKey(workspaceId))
}

export async function setLastOpenedChatId(id: string, workspaceId?: string): Promise<void> {
  if (id.startsWith('chat-')) return
  await AsyncStorage.setItem(lastChatIdKey(workspaceId), id)
}

export async function updateChatTitle(id: string, title: string, workspaceId?: string): Promise<void> {
  await mutateConvex(api.chat.personal.rename, { ...personalArgs(id, workspaceId), title })
}

export async function updateChatMessages(_id: string, _messages: Message[]): Promise<void> {
  void _id
  void _messages
}

export async function createNewChat(
  modelId?: string,
  options: { title?: string; clientId?: string; workspaceId?: string; signal?: AbortSignal } = {},
): Promise<Chat> {
  if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
  const clientId = options.clientId ?? generateChatId()
  const id = await mutateConvex(api.chat.personal.create, {
    workspaceId: options.workspaceId ?? convexWorkspaceId(), clientId, title: options.title || 'New Chat',
    askModelIds: modelId ? [modelId] : [], actModelId: modelId ?? '', lastMode: 'act', scope: getCurrentMode(),
  })
  if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
  const chat = await loadChat(id, options.workspaceId)
  if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
  if (!chat) throw new Error('Could not open the new chat.')
  return { ...chat, clientId }
}
