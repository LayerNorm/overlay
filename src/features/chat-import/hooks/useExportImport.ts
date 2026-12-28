'use client'

import { useCallback, useState } from 'react'
import { useConvex, useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import type { ExportFileSource } from '@overlay/desktop-bridge/imported-chats'
import { IMPORTED_CHAT_SOURCE_NAMES } from '@overlay/desktop-bridge/imported-chats'
import { api } from '../../../../convex/_generated/api'
import { readChosenChats, scanExportFile } from '../lib/export-client'
import { pieceSender } from '../lib/upload'
import { plural } from '../lib/apps'
import type { PickableChat } from '../components/ChatPickerDialog'
import { useImportOverview } from './useImports'

type Slot = ExportFileSource | 'any'
type Picking = { source: ExportFileSource; file: File; chats: PickableChat[]; groupedByDay: boolean }

function saveErrorText(error: unknown): string {
  const text = error instanceof Error ? `${error.message} ${String((error as { data?: unknown }).data ?? '')}` : String(error)
  if (text.includes('storage_limit_exceeded')) return 'There isn’t enough storage left. Choose fewer chats, or free up some space.'
  if (error instanceof Error && !/ConvexError|Server Error|\[CONVEX/.test(error.message) && error.message) return error.message
  return 'Couldn’t import those chats. Try again.'
}

export const importedToast = (count: number) => toast(`${plural(count, 'chat')} imported. Find them in Chats, under Imported.`)

/** Adding an export file: read here on the device, choose the chats, then copy only those. */
export function useExportImport(workspaceId: string | null | undefined) {
  const convex = useConvex()
  const overview = useImportOverview(workspaceId)
  const save = useMutation(api.chat.importedChats.save)
  const markRequested = useMutation(api.chat.importedChats.requestExport)
  const dismissExports = useMutation(api.chat.importedChats.dismissExports)
  const removeAll = useMutation(api.chat.importedChats.removeAll)
  const [reading, setReading] = useState<{ slot: Slot; share: number } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [picking, setPicking] = useState<Picking | null>(null)
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)

  const addFile = useCallback(async (file: File, slot: Slot) => {
    if (!workspaceId) return
    setProblem(null)
    setReading({ slot, share: 0 })
    try {
      const scan = await scanExportFile(file, share => setReading({ slot, share }))
      const known = new Map((await convex.query(api.chat.importedChats.known, { workspaceId, source: scan.source }))
        .map(chat => [chat.sourceId, chat]))
      const fresh = scan.chats.filter(chat => {
        const saved = known.get(chat.sourceId)
        return !saved || chat.updatedAt > saved.updatedAt || (chat.updatedAt === saved.updatedAt && chat.messageCount !== saved.messageCount)
      })
      if (!fresh.length) {
        toast('Those chats are already imported. Nothing was added twice.')
        return
      }
      setPicking({
        source: scan.source, file, groupedByDay: scan.groupedByDay,
        chats: fresh.map(chat => ({ id: chat.sourceId, title: chat.title, updatedAt: chat.updatedAt, folder: null })),
      })
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Couldn’t read this file. Try again.')
    } finally {
      setReading(null)
    }
  }, [convex, workspaceId])

  const importChosen = useCallback(async (ids: readonly string[]) => {
    if (!workspaceId || !picking) return
    let read = 0, landed = 0
    setSaving({ done: 0, total: ids.length })
    const sender = pieceSender(async chats => {
      const { added, updated } = await save({ workspaceId, chats })
      landed += added + updated
      setSaving({ done: read, total: ids.length })
    })
    try {
      await readChosenChats(picking.file, ids, async chat => { await sender.add(chat); read++ })
      await sender.flush()
      setPicking(null)
      importedToast(landed)
    } catch (error) {
      const text = saveErrorText(error)
      toast.error(landed ? `${plural(landed, 'chat')} imported, then it stopped. ${text}` : text)
      // What was imported isn't offered again when the person adds the file once more.
      if (landed) setPicking(null)
    } finally {
      setSaving(null)
    }
  }, [picking, save, workspaceId])

  const request = useCallback((source: ExportFileSource) => {
    // The app's page is already opening; failing to save the reminder shouldn't get in the way.
    if (workspaceId) void markRequested({ workspaceId, source }).catch(() => undefined)
  }, [markRequested, workspaceId])

  /** Stops the reminder for an export the person no longer wants. */
  const dismiss = useCallback((source: ExportFileSource) => {
    if (workspaceId) void dismissExports({ workspaceId, source }).catch(() => toast.error('Couldn’t save that. Try again.'))
  }, [dismissExports, workspaceId])

  const remove = useCallback(async (source: ExportFileSource) => {
    if (!workspaceId) return
    try {
      await removeAll({ workspaceId, source })
    } catch {
      toast.error(`Couldn’t remove your ${IMPORTED_CHAT_SOURCE_NAMES[source]} chats. Try again.`)
    }
  }, [removeAll, workspaceId])

  return { overview, reading, problem, picking, saving, addFile, importChosen, request, dismiss, remove, closePicker: () => setPicking(null) }
}

export type ExportImport = ReturnType<typeof useExportImport>
