'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { toast } from '@overlay/ui/primitives'
import { cutText, MEMORY_IMPORT_PART_CHARS, type MemoryImportSource } from '@/shared/knowledge/memory-import'
import { api } from '../../../../convex/_generated/api'
import { memoryCount } from '../lib/memory-topics'

export type MemoryImport = NonNullable<FunctionReturnType<typeof api.knowledge.memoryImports.recent>>[number]
export type MemoryEntry = { text: string; from?: MemoryImportSource }

const PROBLEMS: Record<string, string> = {
  NOTHING_TO_ADD: 'There’s no text in that.',
  TOO_MUCH_WAITING: 'You already have a lot waiting to be added. Try again when it’s done.',
}

/** Sends text of any length to be split and sorted in the background. The same `requestId` never adds it twice. */
export function useAddMemories(workspaceId: string | null | undefined) {
  const add = useMutation(api.knowledge.memoryImports.add)
  return useCallback(async ({ text, from }: MemoryEntry, requestId: string = crypto.randomUUID()) => {
    if (!workspaceId) throw new Error('Couldn’t save that. Try again.')
    const parts = cutText(text, MEMORY_IMPORT_PART_CHARS)
    try {
      for (const [part, partText] of parts.entries()) {
        await add({ workspaceId, requestId, text: partText, from, part, last: part === parts.length - 1 })
      }
    } catch (error) {
      throw new Error(PROBLEMS[error instanceof ConvexError ? String(error.data) : ''] ?? 'Couldn’t save that. Try again.')
    }
    return requestId
  }, [add, workspaceId])
}

export function useRecentImports(workspaceId: string | null | undefined): MemoryImport[] | null | undefined {
  const { isAuthenticated } = useConvexAuth()
  return useQuery(api.knowledge.memoryImports.recent, workspaceId && isAuthenticated ? { workspaceId } : 'skip')
}

/** A sentence or two: its result is a short message, not a card. */
const isSmall = (row: MemoryImport) => row.state === 'done' && row.pieces <= 1 && row.added <= 3

/** Adding from the Memories page: the cards to show, and a message when something small is saved. */
export function useMemoryImports(workspaceId: string | null | undefined) {
  const rows = useRecentImports(workspaceId)
  const send = useAddMemories(workspaceId)
  const undoImport = useMutation(api.knowledge.memoryImports.undo)
  const dismissImport = useMutation(api.knowledge.memoryImports.dismiss)
  const [saving, setSaving] = useState(false)
  const started = useRef(new Set<string>())

  const undo = useCallback((importId: MemoryImport['importId']) =>
    undoImport({ importId }).then(() => { toast('Import undone.') }, () => { toast.error('Couldn’t undo that. Try again.') }), [undoImport])
  const dismiss = useCallback((importId: MemoryImport['importId']) => { void dismissImport({ importId }).catch(() => {}) }, [dismissImport])

  useEffect(() => {
    for (const row of rows ?? []) {
      if (row.state !== 'done' || !started.current.delete(row.requestId) || !isSmall(row)) continue
      if (!row.added) toast(row.skipped ? 'I already know that.' : 'I didn’t find anything to remember in that.')
      else toast(row.added === 1 ? 'I’ll remember that.' : `Added ${memoryCount(row.added)}.`, { action: { label: 'Undo', onClick: () => void undo(row.importId) } })
    }
  }, [rows, undo])

  /** True once everything has arrived; it is then saved even if the page closes. */
  const save = useCallback(async (entry: MemoryEntry): Promise<boolean> => {
    const requestId = crypto.randomUUID()
    started.current.add(requestId)
    setSaving(true)
    try {
      await send(entry, requestId)
      return true
    } catch (error) {
      started.current.delete(requestId)
      toast.error(error instanceof Error ? error.message : 'Couldn’t save that. Try again.')
      return false
    } finally {
      setSaving(false)
    }
  }, [send])

  return { imports: (rows ?? []).filter(row => row.state !== 'receiving' && !isSmall(row)), saving, save, undo, dismiss }
}
