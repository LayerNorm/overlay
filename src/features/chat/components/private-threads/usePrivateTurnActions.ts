'use client'

import { useRef } from 'react'
import type { useRouter } from 'next/navigation'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { newPrivateThreadId } from '@/shared/agents/private-threads'
import type { RoomChatActions } from '../collaboration/AgentReplyActions'
import type { LoadedThread } from './usePrivateThreadWindow'

function turnErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.includes('Wait for the reply') ? 'Wait for the reply to finish first.' : fallback
}

/**
 * The turn actions of a thread on this computer, the same as a cloud thread's (`useAgentThreadTurnActions`): delete
 * removes the whole exchange, retry deletes the reply and sends its request again, and branch copies the thread up to
 * a reply into a new thread here. Null on a desktop app that can't change a turn, which offers only Copy and Reply.
 */
export function usePrivateTurnActions({ bridge, owner, threadId, enabled, running, canSend, remove, refresh, resend, onRemoved, router }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  threadId: string
  enabled: boolean
  running: boolean
  /** The agent's model can run here. */
  canSend: boolean
  /** Takes deleted messages off the page. */
  remove(messageIds: readonly string[]): void
  refresh(): Promise<LoadedThread>
  /** Sends the thread's last message, which has no reply, again. */
  resend(): Promise<void>
  /** Tells Sync which messages are gone. */
  onRemoved(messageIds: string[]): void
  router: ReturnType<typeof useRouter>
}) {
  const busyRef = useRef(false)

  async function exclusive(task: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    try {
      await task()
    } finally {
      busyRef.current = false
    }
  }

  const removeTurn = async (messageId: string, keepRequest: boolean) => {
    const { deletedMessageIds } = await bridge.call('localThreads.deleteTurn', {
      owner, threadId, messageId, ...(keepRequest ? { keepRequest: true as const } : {}),
    })
    remove(deletedMessageIds)
    onRemoved(deletedMessageIds)
    return await refresh()
  }

  const deleteTurn = (messageId: string) => exclusive(async () => {
    try {
      await removeTurn(messageId, false)
    } catch (error) {
      toast.error(turnErrorMessage(error, 'Could not delete this turn.'))
    }
  })

  const retryTurn = (messageId: string) => exclusive(async () => {
    try {
      const saved = await removeTurn(messageId, true)
      if (saved.messages.at(-1)?.role !== 'user') throw new Error('The request is gone.')
    } catch (error) {
      toast.error(turnErrorMessage(error, 'Could not retry this response.'))
      return
    }
    await resend()
  })

  const branchFrom = (messageId: string) => exclusive(async () => {
    try {
      const { thread } = await bridge.call('localThreads.branch', { owner, threadId, messageId, branchId: newPrivateThreadId() })
      const target = new URL(window.location.href)
      target.searchParams.set('id', thread.id)
      for (const key of ['message', 'draft', 'handoff']) target.searchParams.delete(key)
      router.push(`${target.pathname}?${target.searchParams.toString()}`)
      toast.success('Branch created.')
    } catch (error) {
      toast.error(turnErrorMessage(error, 'Could not create branch.'))
    }
  })

  /** `ids` are every message the reply was saved as, oldest first. `answers`: the person's message is right before it. */
  return (reply: { ids: readonly string[]; latest: boolean; answers: boolean }, onReply: (words?: string) => void): RoomChatActions => {
    const actions = { retryDisabled: running || !canSend || !reply.latest || !reply.answers, actionsLocked: running, onReply }
    if (!enabled) return actions
    return {
      ...actions,
      onRegenerate: () => void retryTurn(reply.ids[0]!),
      onDeleteTurn: () => void deleteTurn(reply.ids[0]!),
      // Up to and including the reply's last part.
      onBranch: () => void branchFrom(reply.ids.at(-1)!),
    }
  }
}
