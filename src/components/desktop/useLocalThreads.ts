'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DesktopBridge, LocalModelKeys, LocalThread } from '@overlay/desktop-bridge'
import { useOptionalAuth } from '@/contexts/AuthContext'
import { useThreadDesktop } from './DesktopProvider'
import { mergeLocalThreads } from './local-thread-list'

/**
 * Private threads live in the desktop app (internal/develop/private-threads.md). These hooks are empty in a browser
 * and in a desktop app too old to run them.
 */
export function useLocalThreadsBridge(): DesktopBridge | null {
  const desktop = useThreadDesktop()
  return desktop?.info.capabilities.includes('localThreads') ? desktop.bridge : null
}

/** The bridge when the desktop app reads threads in pages (`localThreadPages`), or null. */
export function useLocalThreadPages(): DesktopBridge | null {
  const desktop = useThreadDesktop()
  const threads = useLocalThreadsBridge()
  return threads && desktop?.info.capabilities.includes('localThreadPages') ? threads : null
}

export type LocalThreadOwner = { userId: string; workspaceId: string }

export function useLocalThreadOwner(workspaceId: string | null | undefined): LocalThreadOwner | null {
  const userId = useOptionalAuth()?.user?.id
  return useMemo(() => (userId && workspaceId ? { userId, workspaceId } : null), [userId, workspaceId])
}

type LocalThreadList = { threads: LocalThread[] | null; running: string[] }

/**
 * This person's private threads in this workspace, newest first; null while loading or unavailable. It loads one page
 * at a time until it has them all, because the sidebar lists them under their agents. After a change it reads only the
 * first page, where every changed thread is.
 */
export function useLocalThreadList(workspaceId: string | null | undefined): LocalThreadList {
  const bridge = useLocalThreadsBridge()
  const paged = useLocalThreadPages() !== null
  const owner = useLocalThreadOwner(workspaceId)
  const [state, setState] = useState<LocalThreadList>(NO_THREADS)
  const [source, setSource] = useState<{ bridge: DesktopBridge; owner: LocalThreadOwner } | null>(null)

  useEffect(() => {
    if (!bridge || !owner) return
    let live = true
    let loadedAll = false
    let queue: Promise<unknown> = Promise.resolve()
    const read = async () => {
      if (!paged) {
        const all = await bridge.call('localThreads.list', { owner })
        if (live) {
          setSource({ bridge, owner })
          setState(all)
        }
        return
      }
      let after: string | undefined
      do {
        const page = await bridge.call('localThreads.list', { owner, page: after ? { after } : {} })
        if (!live) return
        setSource({ bridge, owner })
        const start = after === undefined && !loadedAll
        setState(current => ({ threads: mergeLocalThreads(start ? [] : current.threads ?? [], page.threads), running: page.running }))
        after = page.next ?? undefined
      } while (after && !loadedAll)
      loadedAll = true
    }
    const refresh = () => {
      queue = queue.then(read).catch(() => {
        if (live && !loadedAll) {
          setSource({ bridge, owner })
          setState({ threads: [], running: [] })
        }
      })
    }
    refresh()
    const offThreads = bridge.on('localThreads.threads', (changed) => {
      if (changed.userId !== owner.userId || changed.workspaceId !== owner.workspaceId) return
      const { deletedThreadId } = changed
      if (deletedThreadId) {
        queue = queue.then(() => setState(current => ({ ...current, threads: current.threads?.filter(({ id }) => id !== deletedThreadId) ?? null })))
      }
      refresh()
    })
    const offTurn = bridge.on('localThreads.turn', refresh)
    return () => {
      live = false
      offThreads()
      offTurn()
    }
  }, [bridge, owner, paged])

  return source?.bridge === bridge && source?.owner === owner ? state : NO_THREADS
}

const NO_THREADS: LocalThreadList = { threads: null, running: [] }

/** The models each key here can use, listed once. A replaced key is listed again. */
export const keyModelLists = new Map<keyof LocalModelKeys, Promise<{ id: string; name: string }[]>>()

const keyListeners = new Set<(keys: LocalModelKeys) => void>()

/** Which model providers have a key in this computer's keychain. A key saved anywhere in the page shows everywhere in it. */
export function useLocalModelKeys() {
  const bridge = useLocalThreadsBridge()
  const [keys, setKeys] = useState<LocalModelKeys | null>(null)
  useEffect(() => {
    if (!bridge) return
    let live = true
    keyListeners.add(setKeys)
    void bridge.call('localThreads.keys', undefined).then((value) => { if (live) setKeys(value) }).catch(() => undefined)
    return () => {
      live = false
      keyListeners.delete(setKeys)
    }
  }, [bridge])
  const setKey = useCallback(async (provider: keyof LocalModelKeys, apiKey: string | null) => {
    if (!bridge) throw new Error('Open Overlay on this computer to add keys.')
    const next = await bridge.call('localThreads.setKey', { provider, apiKey })
    keyModelLists.delete(provider)
    for (const listener of keyListeners) listener(next)
    return next
  }, [bridge])
  return { available: Boolean(bridge), keys, setKey }
}
