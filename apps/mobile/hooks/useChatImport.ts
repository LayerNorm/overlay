import { useCallback, useRef, useState } from 'react'
import { Alert } from 'react-native'
import type { ExportFileSource } from '@overlay/desktop-bridge/imported-chats'
import { chatsToOffer, importErrorText, NOTHING_NEW, plural } from '../../../src/shared/chat-import/apps'
import type { ExportScan } from '../../../src/shared/chat-import/read-export'
import type { ChatPiece } from '../../../src/shared/chat-import/upload'
import { showToast } from '../components/motion/Toast'
import { hapticNotify } from '../lib/haptics'
import { api, mutateConvex, queryConvex } from '../services/convexClient'

export type ImportPicking = { source: ExportFileSource; groupedByDay: boolean; chats: ExportScan['chats'] }

/** Adding an export file: it is read on this phone, the chats are chosen, and only those are copied. */
export function useChatImport(workspaceId: string | null) {
  /** How much of the file is read, 0 to 1. */
  const [reading, setReading] = useState<number | null>(null)
  const [picking, setPicking] = useState<ImportPicking | null>(null)
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [chosen, setChosen] = useState<{ run: number; ids: string[] } | null>(null)
  const landed = useRef(0)
  const adding = useRef(false)

  const onProgress = useCallback(async (share: number) => {
    setProblem(null)
    setReading(share)
  }, [])

  const onScan = useCallback(async (scan: ExportScan) => {
    if (!workspaceId) return
    try {
      const chats = chatsToOffer(scan.chats, await queryConvex(api.chat.importedChats.known, { workspaceId, source: scan.source }))
      if (chats.length) setPicking({ source: scan.source, groupedByDay: scan.groupedByDay, chats })
      else showToast({ text: NOTHING_NEW })
    } catch {
      setProblem('Couldn’t check which chats you already have. Check your connection and try again.')
    } finally {
      setReading(null)
    }
  }, [workspaceId])

  const onSave = useCallback(async (chats: ChatPiece[], read: number): Promise<string | null> => {
    if (!workspaceId) return 'Couldn’t import those chats. Try again.'
    try {
      const { added, updated } = await mutateConvex(api.chat.importedChats.save, { workspaceId, chats })
      landed.current += added + updated
      setSaving(current => current && { ...current, done: read })
      return null
    } catch (error) {
      return importErrorText(error)
    }
  }, [workspaceId])

  const onEnd = useCallback(async (stopped: string | null) => {
    setReading(null)
    setSaving(null)
    const count = landed.current, wasAdding = adding.current
    landed.current = 0
    adding.current = false
    // What was added isn't offered again when the file is chosen once more.
    if (!stopped || count) setPicking(null)
    if (!stopped) {
      hapticNotify()
      showToast({ text: `${plural(count, 'chat')} added` })
    } else if (count) setProblem(`${plural(count, 'chat')} added, then it stopped. ${stopped}`)
    else {
      setProblem(stopped)
      // The page is behind the list of chats here.
      if (wasAdding) Alert.alert('Chats not added', stopped)
    }
  }, [])

  const add = useCallback((ids: string[]) => {
    landed.current = 0
    adding.current = true
    setProblem(null)
    setSaving({ done: 0, total: ids.length })
    setChosen(current => ({ run: (current?.run ?? 0) + 1, ids }))
  }, [])

  return { reading, picking, saving, problem, add, cancel: () => setPicking(null), reader: { chosen, onProgress, onScan, onSave, onEnd } }
}
