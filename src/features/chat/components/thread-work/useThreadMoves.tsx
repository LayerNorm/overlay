'use client'

import { useEffect, useMemo, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useQuery } from 'convex/react'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { EarlierParts, MoveStatus, movedToCloudText } from '../private-threads/MovedThreadParts'
import type { ReplyAgent } from '../private-threads/PrivateThreadRows'
import type { usePrivateThreadSwitch } from '../private-threads/usePrivateThreadSwitch'
import type { ThreadWorkControls } from './useThreadWork'

/**
 * Where a cloud agent thread has been (internal/develop/private-threads.md, "Moving a thread"): the part said on a
 * computer before it moved here, shown above it, and whether it moved on to a computer, which opens its synced copy
 * there or replaces the message box with where it went. Also whether the workspace can run cloud threads at all.
 */
export function useThreadMoves({ enabled, workspaceId: given, conversationId, agent, messageCount }: {
  /** An agent thread. */
  enabled: boolean
  workspaceId: string | null | undefined
  conversationId: string
  agent: ReplyAgent | null
  messageCount: number
}): { started: boolean; cloudNeedsPlan: boolean; earlier: ReactNode; movedAway: ReactNode } {
  const router = useRouter()
  const pathname = usePathname()
  const workspaceId = enabled && given ? given : null
  const args = workspaceId ? { workspaceId, conversationId: conversationId as Id<'conversations'> } : 'skip'
  const moves = useQuery(api.agents.threadMoves.forConversation, args)
  const cloudAllowed = useQuery(api.agents.threadMoves.cloudAllowed, workspaceId ? { workspaceId } : 'skip')
  const movedTo = moves?.movedToComputer ?? null
  // Where the thread is now: its synced thread on a computer, or a newer cloud thread after it came back.
  const openId = movedTo?.localThreadId ?? movedTo?.conversationId ?? null
  useEffect(() => {
    if (!openId) return
    const params = new URLSearchParams(window.location.search)
    params.set('id', openId)
    router.replace(`${pathname}?${params.toString()}`)
  }, [openId, pathname, router])
  const earlier = moves?.earlier ?? null
  const importId = moves?.importId ?? null
  return useMemo(() => ({
    // A thread that moved here started on the computer, so its folder and where it runs are already set.
    started: messageCount > 0 || Boolean(earlier || importId),
    cloudNeedsPlan: cloudAllowed === false,
    earlier: importId && workspaceId && agent ? (
      <EarlierParts workspaceId={workspaceId} last={{ kind: 'import', id: importId }} agent={agent} />
    ) : earlier && workspaceId && agent ? (
      <>
        <EarlierParts workspaceId={workspaceId} last={{ kind: 'computer', id: earlier.copyId }} agent={agent} />
        <MoveStatus text={movedToCloudText(earlier.folderName)} />
      </>
    ) : undefined,
    movedAway: movedTo && !openId
      ? <MoveStatus text={`Moved to ${movedTo.computerName ?? 'your computer'}. Continue it there.`} />
      : null,
  }), [agent, cloudAllowed, earlier, importId, messageCount, movedTo, openId, workspaceId])
}

/** The message box, or where the thread went when it moved to a computer. */
export function MovedAwayOr({ note, children }: { note: ReactNode; children: ReactNode }) {
  return <>{note ?? children}</>
}

/** This computer, on a started cloud thread in the desktop app: moves it here with its Files folder. */
export function useMoveToComputer({ agentId, conversationId, title, threadWork, privateSwitch }: {
  agentId: string | undefined
  conversationId: string
  title: string
  threadWork: Pick<ThreadWorkControls, 'folder' | 'thisComputer'>
  privateSwitch: ReturnType<typeof usePrivateThreadSwitch>
}): (() => void) | undefined {
  const { available, moveStartedToComputer } = privateSwitch
  const folder = threadWork.folder?.source === 'overlay' ? threadWork.folder : null
  const folderId = folder?.fileId ?? null
  const folderName = folder?.name ?? null
  const environmentId = threadWork.thisComputer.environmentId ?? null
  const computerName = threadWork.thisComputer.name ?? null
  return useMemo(() => available && agentId
    ? () => void moveStartedToComputer({
      agentId, conversationId, title, environmentId, computerName,
      filesFolder: folderId && folderName ? { fileId: folderId, name: folderName } : null,
    })
    : undefined,
  [agentId, available, computerName, conversationId, environmentId, folderId, folderName, moveStartedToComputer, title])
}
