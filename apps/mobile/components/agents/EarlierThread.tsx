import React, { Fragment, useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { usePaginatedQuery } from 'convex/react'
import { Image } from 'expo-image'
import type { FunctionReturnType } from 'convex/server'
import { IMPORTED_CHAT_SOURCE_NAMES, type ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
import { folderChangeText, placeFolderChanges, savedFolderChange, type TimedFolderChange } from '../../../../src/shared/agents/folder-changes'
import { localPathName } from '../../../../src/shared/agents/local-paths'
import { movedToCloudText, movedToComputerText } from '../../../../src/shared/agents/thread-move-text'
import { joinedReply, replyGroups } from '../../../../src/shared/agents/synced-thread-messages'
import type { Theme } from '../../constants/theme'
import { useLiveResource } from '../../hooks/useLiveResource'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { hapticSelect } from '../../lib/haptics'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { syncedMessages, syncedRoomMessage } from '../../lib/syncedThread'
import { api, type Id } from '../../services/convexClient'
import { Bubble, PlainText, ReplyText, SystemLine } from '../chat/bubbles'
import { UserMessageBody } from '../chat/UserMessageBody'
import { T } from '../shell/primitives'
import { AgentReply, type AgentActions, type AgentIdentity } from './AgentThreadViews'

/** What a thread said before it moved here (internal/develop/private-threads.md, "Moving a thread"): folded, and only to read. */

const PAGE = 50
const NO_ACTIONS: AgentActions = { approval: async () => undefined, answer: async () => undefined }

type Look = { workspaceId: string; agent: AgentIdentity; userId: string; theme: Theme; dark: boolean }
type Part = NonNullable<FunctionReturnType<typeof api.agents.threadMoves.history>>[number]

/** One message from an earlier part or a computer, with nothing to press. */
export function ReadOnlyMessage({ message, workspaceId, agent, userId, theme, dark }: Look & { message: RoomMessageRecord }) {
  const mine = agentBubbleColors(agent, dark)
  if (message.authorKind === 'system') return <SystemLine text={message.content} theme={theme} />
  if (message.authorKind === 'human') {
    return <UserMessageBody message={message} mine workspaceId={workspaceId} background={mine.background} color={mine.text} theme={theme} dark={dark} />
  }
  return <AgentReply message={message} agent={agent} theme={theme} dark={dark} userId={userId} actions={NO_ACTIONS} readOnly workspaceId={workspaceId} />
}

export function EarlierThread({ last, after, ...look }: Look & {
  last: { kind: 'cloud' | 'computer' | 'import'; id: string }
  /** The line for the move that brought the thread here. */
  after?: string
}) {
  const history = useLiveResource(api.agents.threadMoves.history, { workspaceId: look.workspaceId, kind: last.kind, id: last.id })
  const parts = history.data ?? []
  if (!parts.length) return null
  return (
    <View style={{ paddingTop: 12 }}>
      {parts.map((part, index) => {
        const line = part.kind === 'import' ? `Continued from ${IMPORTED_CHAT_SOURCE_NAMES[part.source as ImportedChatSource]}`
          : index === parts.length - 1 ? after
            : part.kind === 'cloud' ? movedToComputerText({ computerName: part.computerName, folderName: part.folderName }) : movedToCloudText(part.folderName)
        return (
          <Fragment key={`${part.kind}:${part.id}`}>
            <EarlierPart part={part} {...look} />
            {line ? <SystemLine text={line} theme={look.theme} /> : null}
          </Fragment>
        )
      })}
    </View>
  )
}

function partTitle(part: Part): string {
  if (part.kind === 'cloud') return 'Earlier, in the cloud'
  if (part.kind === 'import') return `Earlier, in ${IMPORTED_CHAT_SOURCE_NAMES[part.source as ImportedChatSource]}`
  return `Earlier, on ${part.computerName ?? 'your computer'}`
}

function EarlierPart({ part, ...look }: Look & { part: Part }) {
  const { theme } = look
  const [open, setOpen] = useState(false)
  const title = partTitle(part)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        hitSlop={6}
        onPress={() => { hapticSelect(); setOpen(!open) }}
        style={({ pressed }) => ({ alignSelf: 'center', height: 36, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 7, opacity: pressed ? 0.6 : 1 })}
      >
        <T style={{ color: theme.muted, fontSize: 14, fontFamily: 'GeistMedium' }}>{title}</T>
        <Image alt="" source={open ? 'sf:chevron.up' : 'sf:chevron.down'} style={{ width: 10, height: 8 }} contentFit="contain" tintColor={theme.mutedLight as string} />
      </Pressable>
      {open ? (
        part.kind === 'cloud' ? <CloudPart id={part.id} changes={part.folderChanges ?? []} {...look} />
          : part.kind === 'computer' ? <ComputerPart id={part.id} {...look} />
            : <ImportedPart id={part.id} {...look} />
      ) : null}
    </View>
  )
}

function More({ status, onLoad, theme }: { status: string; onLoad: () => void; theme: Theme }) {
  if (status === 'LoadingFirstPage' || status === 'LoadingMore') return <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.muted as string} />
  if (status !== 'CanLoadMore') return null
  return (
    <Pressable accessibilityRole="button" onPress={onLoad} hitSlop={6} style={{ alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 14 }}>
      <T style={{ color: theme.foreground, fontSize: 14, fontFamily: 'GeistMedium' }}>Show more</T>
    </Pressable>
  )
}

function CloudPart({ id, changes, ...look }: Look & { id: string; changes: readonly TimedFolderChange[] }) {
  const { results, status, loadMore } = usePaginatedQuery(api.agents.threadMoves.earlierMessages,
    { workspaceId: look.workspaceId, conversationId: id as Id<'conversations'> }, { initialNumItems: PAGE })
  const placed = placeFolderChanges(results, changes, false)
  return (
    <View style={{ gap: 12 }}>
      {results.map((row) => {
        const change = placed.before.get(row.id)
        return (
          <Fragment key={row.id}>
            {change ? <SystemLine text={folderChangeText(change)} theme={look.theme} /> : null}
            <ReadOnlyMessage message={row.message as unknown as RoomMessageRecord} {...look} />
          </Fragment>
        )
      })}
      {/* What follows the last loaded message isn't known until all of them are. */}
      {status === 'Exhausted' && placed.end ? <SystemLine text={folderChangeText(placed.end)} theme={look.theme} /> : null}
      <More status={status} onLoad={() => loadMore(PAGE)} theme={look.theme} />
    </View>
  )
}

function ComputerPart({ id, ...look }: Look & { id: string }) {
  const { results, status, loadMore } = usePaginatedQuery(api.agents.localThreadCopies.messages,
    { workspaceId: look.workspaceId, copyId: id as Id<'localThreadCopies'> }, { initialNumItems: PAGE })
  return (
    <View style={{ gap: 12 }}>
      {replyGroups(syncedMessages(results)).map((group, index) => {
        const message = joinedReply(group)
        const change = savedFolderChange(group.at(-1)!, localPathName)
        return (
          <Fragment key={`${message.id}:${index}`}>
            <ReadOnlyMessage message={syncedRoomMessage(message)} {...look} />
            {change ? <SystemLine text={folderChangeText(change)} theme={look.theme} /> : null}
          </Fragment>
        )
      })}
      <More status={status} onLoad={() => loadMore(PAGE)} theme={look.theme} />
    </View>
  )
}

function ImportedPart({ id, ...look }: Look & { id: string }) {
  const { theme, dark, agent } = look
  const mine = agentBubbleColors(agent, dark)
  const { results, status, loadMore } = usePaginatedQuery(api.chat.importedChats.messages, { workspaceId: look.workspaceId, chatId: id }, { initialNumItems: PAGE })
  return (
    <View style={{ gap: 12 }}>
      {results.map((message) => (
        <View key={message.id} style={{ gap: 4, alignItems: message.role === 'user' ? 'flex-end' : 'flex-start' }}>
          {message.files?.length ? <T style={{ color: theme.muted, fontSize: 13, paddingHorizontal: 15 }}>{message.files.join(', ')}</T> : null}
          {!message.text ? null : message.role === 'user'
            ? <Bubble mine background={mine.background}><PlainText text={message.text} color={mine.text} /></Bubble>
            : <ReplyText text={message.text} theme={theme} dark={dark} />}
        </View>
      ))}
      <More status={status} onLoad={() => loadMore(PAGE)} theme={theme} />
    </View>
  )
}
