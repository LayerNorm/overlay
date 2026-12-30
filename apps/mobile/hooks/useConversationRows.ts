import { useCallback, useMemo, useState } from 'react'
import type { AppMode } from '../contexts/ModeContext'
import type { SidebarChat } from '../components/shell/SidebarView'
import { orderRows, previewLine } from '../lib/conversationOrder'
import type { AgentRecord } from '../services/agentThreadService'
import { useAgentThreads, type AgentSummary } from './useAgentThreads'
import { useLiveSteps } from './useLiveSteps'
import { usePinnedRows } from './usePinnedRows'
import { setPersonalChatPinned } from '../services/chatStorage'
import { updateRoomParticipantState } from '../services/collaborationService'
import { usePreviews } from './usePreviews'
import { useShellChats } from './useShellData'

const STATUS_LINE: Record<Exclude<AgentSummary['status'], null>, string> = {
  needs: 'Needs your answer',
  failed: 'Could not finish',
  working: 'Working',
  ready: 'Finished',
}
const NONE: readonly string[] = []
const NO_CHATS: readonly SidebarChat[] = []

/** Every agent as a conversation, pinned ones first and then the most recent. The Agents tab and the iPad sidebar share it. */
export function useAgentRows(workspaceId: string | null, agents: readonly AgentRecord[]) {
  const summaries = useAgentThreads(workspaceId, agents.map((agent) => agent.id))
  const previews = usePreviews(workspaceId, agents.flatMap((agent) => summaries.get(agent.id)?.latest?.conversationId ?? []))
  const { pinned, toggle } = usePinnedRows(workspaceId)
  const steps = useLiveSteps(workspaceId, agents.flatMap((agent) => {
    const id = summaries.get(agent.id)?.latest?.conversationId
    return id && previews.get(id)?.working ? id : []
  }))
  const rows = useMemo(() => orderRows(agents.map((agent) => {
    const summary = summaries.get(agent.id)
    const conversationId = summary?.latest?.conversationId
    const preview = conversationId ? previews.get(conversationId) : undefined
    const live = summary?.status === 'working' || Boolean(preview?.working)
    const unread = Math.max(preview?.unread ?? 0, summary?.waiting ?? 0)
    return {
      id: agent.id,
      agent,
      conversationId,
      at: preview?.at ?? summary?.latest?.at ?? 0,
      live,
      unread,
      status: summary?.status ?? null,
      title: summary?.latest?.title,
      line: live ? (conversationId && steps.get(conversationId)) || 'Working' : (preview && previewLine(preview, false)) ||
        (summary?.status ? STATUS_LINE[summary.status] : preview || !summary?.latest ? 'Hand me a task to get started' : summary.latest.title),
    }
  }), pinned), [agents, pinned, previews, steps, summaries])
  return { rows, pinned, toggle }
}

/** The chats pinned in your account, the same ones as on the web. A pin shows at once and goes back if it can't be saved. */
function usePinnedChats(chats: readonly SidebarChat[]) {
  const [changing, setChanging] = useState<ReadonlyMap<string, boolean>>(new Map())
  const pinned = useMemo(() => new Set(chats.filter((chat) => changing.get(chat.id) ?? chat.pinned).map((chat) => chat.id)), [changing, chats])
  const toggle = useCallback(async (id: string) => {
    const chat = chats.find((item) => item.id === id)
    if (!chat) return
    const next = !pinned.has(id)
    setChanging((current) => new Map(current).set(id, next))
    try {
      await (chat.kind === 'personal' ? setPersonalChatPinned(id, next) : updateRoomParticipantState(id, { pinned: next }))
    } finally {
      setChanging((current) => {
        const rest = new Map(current)
        rest.delete(id)
        return rest
      })
    }
  }, [chats, pinned])
  return { pinned, toggle }
}

/**
 * People, channels and your own chats in one list, pinned ones first and then the most recent. `hidden` leaves rows
 * out, and `returning` are ones just brought back that the server doesn't list yet.
 */
export function useChatRows(workspaceId: string | null, mode: AppMode, hidden: readonly string[] = NONE, returning: readonly SidebarChat[] = NO_CHATS) {
  const { chats: listed, loading, error } = useShellChats(workspaceId, mode)
  const { pinned, toggle } = usePinnedChats(listed)
  const chats = useMemo(() => {
    const byId = new Map([...returning, ...listed].filter((chat) => !hidden.includes(chat.id)).map((chat) => [chat.id, chat]))
    return [...byId.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  }, [listed, hidden, returning])
  const previews = usePreviews(workspaceId, chats.map((chat) => chat.id))
  const rows = useMemo(() => orderRows(chats.map((chat) => {
    const preview = previews.get(chat.id)
    return {
      id: chat.id,
      chat,
      preview,
      title: chat.title || (chat.kind === 'channel' ? 'Untitled channel' : preview?.others.map((person) => person.name).join(', ') || 'New chat'),
      at: preview?.at ?? chat.at ?? 0,
      unread: preview?.unread || chat.unreadCount || (chat.unread ? 1 : 0),
    }
  }), pinned), [chats, pinned, previews])
  return { rows, listed, loading, error, pinned, toggle }
}
