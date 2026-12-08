'use client'

import { useCallback, useEffect, useState } from 'react'
import type { DesktopBridge, LocalThreadCheckpoint, LocalThreadUndo } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'

/**
 * The latest turn whose file changes can be undone, read again whenever a turn ends. Null when the desktop app
 * can't undo (`threadUndo`), or nothing is left to undo.
 */
export function usePrivateThreadUndo({ bridge, owner, threadId, running }: {
  bridge: DesktopBridge | null
  owner: LocalThreadOwner
  threadId: string
  running: boolean
}) {
  const [checkpoint, setCheckpoint] = useState<LocalThreadCheckpoint | null>(null)
  const read = useCallback(async () => {
    if (!bridge) return null
    const result = await bridge.call('localThreads.checkpoint', { owner, threadId })
    setCheckpoint(result.checkpoint)
    return result.checkpoint
  }, [bridge, owner, threadId])

  // A turn can only add a checkpoint, so reading once it stops is enough.
  useEffect(() => {
    if (running) return
    let live = true
    if (bridge) {
      bridge.call('localThreads.checkpoint', { owner, threadId })
        .then((result) => { if (live) setCheckpoint(result.checkpoint) }, () => { if (live) setCheckpoint(null) })
    }
    return () => { live = false }
  }, [bridge, owner, running, threadId])

  const run = useCallback(async (): Promise<LocalThreadUndo | null> => {
    if (!bridge || !checkpoint) return null
    try {
      const { undone } = await bridge.call('localThreads.undo', { owner, threadId, turnId: checkpoint.turnId })
      return undone
    } finally {
      await read().catch(() => setCheckpoint(null))
    }
  }, [bridge, checkpoint, owner, read, threadId])

  return { checkpoint: bridge ? checkpoint : null, run }
}

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`

export function undoConfirmText(count: number, agentName: string): string {
  return `Puts back ${files(count)} ${agentName} wrote or edited in its last turn that changed files. A file changed since then is left as it is. Changes made by commands it ran aren’t covered.`
}

export function undoResultText(result: LocalThreadUndo): string {
  const done = result.restored.length + result.removed.length
  const changed = result.skipped.filter((skip) => skip.reason === 'changed').length
  const other = result.skipped.length - changed
  return [
    done ? `Undid changes to ${files(done)}.` : 'Nothing was undone.',
    changed ? `${files(changed)} changed since and ${changed === 1 ? 'was' : 'were'} left as ${changed === 1 ? 'it is' : 'they are'}.` : '',
    other ? `${files(other)} couldn’t be put back.` : '',
  ].filter(Boolean).join(' ')
}
