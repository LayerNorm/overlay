'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useConvex, useMutation, useQuery, type ConvexReactClient } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { toast } from '@overlay/ui/primitives'
import { LOCAL_IMPORT_PREFIX, type DesktopBridge } from '@overlay/desktop-bridge'
import { EXPORT_FILE_SOURCES } from '@overlay/desktop-bridge/imported-chats'
import { api } from '../../../../convex/_generated/api'
import { useLocalThreadOwner, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useEnsurePersonalChief } from '@/hooks/use-agent-directory'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { newPrivateThreadId } from '@/shared/agents/private-threads'
import { threadWorkErrorText } from '@/shared/agents/thread-work'
import { mergeHrefSearchParams } from '@/shared/workspaces/routing'
import { isComputerChatId } from '@/shared/chat-import/apps'
import { useLocalChatsBridge } from './useImports'

/**
 * Keeps an export chat on this computer for the thread that will continue it, so removing the import, or importing a
 * newer copy, never takes the thread's start. Returns what the thread continues.
 */
async function keepOnComputer(convex: ConvexReactClient, bridge: DesktopBridge, owner: LocalThreadOwner, chatId: string): Promise<string> {
  const { workspaceId } = owner
  const chat = await convex.query(api.chat.importedChats.get, { workspaceId, chatId })
  const source = EXPORT_FILE_SOURCES.find(name => name === chat?.source)
  if (!chat || !source) throw new Error('This chat is no longer in Imported.')
  const id = `${source}:${chatId}`
  let cursor: string | null = null, from = 0
  for (;;) {
    const page: FunctionReturnType<typeof api.chat.importedChats.messages> = await convex.query(api.chat.importedChats.messages, { workspaceId, chatId, paginationOpts: { numItems: 200, cursor } })
    const messages = page.page.map(({ role, text, at, actions, files }) => ({ role, text, at, ...(actions ? { actions } : {}), ...(files ? { files } : {}) }))
    await bridge.call('localChats.keep', { owner, id, source, title: chat.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt, messageCount: chat.messageCount, from, messages })
    from += messages.length
    if (page.isDone) break
    cursor = page.continueCursor
  }
  if (from < chat.messageCount) throw new Error('This chat changed while it was opening. Try again.')
  return LOCAL_IMPORT_PREFIX + id
}

/**
 * Continue on an imported chat: a new thread with the person's own agent, which reads the chat first. A coding chat
 * continues on this computer, in its folder. One from an export file continues in the cloud, or on this computer on
 * Free; Free on the web has neither, so it is shown the plans.
 */
export function useContinueImport(workspaceId: string) {
  const router = useRouter()
  const convex = useConvex()
  const buildWorkspaceHref = useWorkspaceHref()
  const bridge = useLocalChatsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  // Their agent is created on the first visit to Agents, which may not have happened yet.
  useEnsurePersonalChief(true)
  const chief = useQuery(api.chat.importedChats.chief, { workspaceId })
  const cloudAllowed = useQuery(api.agents.threadMoves.cloudAllowed, { workspaceId })
  const continueInCloud = useMutation(api.chat.importedChats.continueInCloud)
  const [starting, setStarting] = useState(false)
  const [needsPlan, setNeedsPlan] = useState(false)

  const open = useCallback((agentId: string, id: string) => router.push(mergeHrefSearchParams(
    buildWorkspaceHref(workspaceId, '/app/agents', 'personal'), new URLSearchParams({ agent: agentId, id }))), [buildWorkspaceHref, router, workspaceId])

  const start = useCallback(async (chatId: string) => {
    const onComputer = isComputerChatId(chatId)
    if (!onComputer && cloudAllowed === false && !bridge) {
      setNeedsPlan(true)
      return
    }
    setStarting(true)
    try {
      if (!onComputer && cloudAllowed !== false) {
        const thread = await continueInCloud({ workspaceId, chatId })
        open(thread.agentId, thread.conversationId)
        return
      }
      if (!bridge || !owner) throw new Error('Open this chat in the Overlay desktop app to continue it.')
      if (!chief) throw new Error('Your agent isn’t ready yet. Try again in a moment.')
      let folder: string | null = null
      if (onComputer) {
        const chosen = await bridge.call('localChats.useFolder', { owner, id: chatId })
        if (!chosen) return
        folder = chosen.path
      }
      const continues = onComputer ? LOCAL_IMPORT_PREFIX + chatId : await keepOnComputer(convex, bridge, owner, chatId)
      const threadId = newPrivateThreadId()
      await bridge.call('localThreads.create', { owner, threadId, agentId: chief, folder, continues })
      open(chief, threadId)
    } catch (error) {
      const message = error instanceof Error && !/ConvexError|Server Error|\[CONVEX/.test(error.message) ? error.message : null
      toast.error(message ?? threadWorkErrorText(error, 'Couldn’t continue this chat. Try again.'))
    } finally {
      setStarting(false)
    }
  }, [bridge, chief, cloudAllowed, continueInCloud, convex, open, owner, workspaceId])

  return { start, starting, ready: Boolean(chief) && cloudAllowed !== undefined, needsPlan, closePlan: () => setNeedsPlan(false) }
}
