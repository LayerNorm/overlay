'use dom'

import React, { useEffect, useRef } from 'react'
import type { DOMProps } from 'expo/dom'
import { withPlainReplies } from '../../../../src/shared/chat-import/gemini-replies'
import { ExportReadError, READ_FAILED, readExportChats, scanExport, type ExportScan } from '../../../../src/shared/chat-import/read-export'
import { pieceSender, type ChatPiece } from '../../../../src/shared/chat-import/upload'

interface Props {
  label: string
  disabled: boolean
  /** The chats to add from the file that was read. A new `run` starts it. */
  chosen: { run: number; ids: string[] } | null
  onProgress: (share: number) => Promise<void>
  onScan: (scan: ExportScan) => Promise<void>
  /** Saves some chats; `read` is how many were read so far. Answers with a problem to stop at. */
  onSave: (pieces: ChatPiece[], read: number) => Promise<string | null>
  /** Reading or adding ended, with what went wrong. */
  onEnd: (problem: string | null) => Promise<void>
  dom?: DOMProps
}

/** Its message came from the app, which already says it plainly. */
class Stopped extends Error {}

const problemOf = (error: unknown) => error instanceof ExportReadError || error instanceof Stopped ? error.message : READ_FAILED

/**
 * Reads an export file with the browser's own decompressor, which React Native doesn't have (internal/develop/chat-import.md).
 * It is an invisible file button over a native one, and it holds the file so nothing but the chosen chats leaves it.
 */
export default function ChatExportReader({ label, disabled, chosen, onProgress, onScan, onSave, onEnd }: Props) {
  const file = useRef<File | null>(null)
  const started = useRef(0)

  const scan = async (next: File) => {
    file.current = next
    let shown = 0
    try {
      await onProgress(0)
      if (typeof DecompressionStream === 'undefined') throw new Stopped('Update iOS to read this file, or add it on your computer.')
      await onScan(await scanExport(next, share => {
        if (share - shown < 0.02 && share < 1) return
        shown = share
        void onProgress(share)
      }))
    } catch (error) {
      await onEnd(problemOf(error))
    }
  }

  useEffect(() => {
    const source = file.current
    if (!chosen || !source || chosen.run === started.current) return
    started.current = chosen.run
    let read = 0
    const sender = pieceSender(async pieces => {
      const problem = await onSave(pieces, read)
      if (problem) throw new Stopped(problem)
    })
    void readExportChats(source, new Set(chosen.ids), async chat => { await sender.add(withPlainReplies(chat)); read++ })
      .then(() => sender.flush())
      .then(() => onEnd(null), (error: unknown) => onEnd(problemOf(error)))
  }, [chosen, onEnd, onSave])

  return (
    <input
      type="file"
      accept=".zip,.json,.html,application/zip"
      aria-label={label}
      disabled={disabled}
      onChange={event => {
        const next = event.target.files?.[0]
        event.target.value = ''
        if (next) void scan(next)
      }}
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', opacity: 0 }}
    />
  )
}
