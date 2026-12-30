'use client'

import { useState, useCallback } from 'react'
import { toCanonicalNoteMarkdown } from '@overlay/app-core/note-markdown'
import {
  exportFileName, exportFormat, exportMarkdown, exportText, type ExportContent, type ExportDetails, type ExportFormat, type ExportMessage,
} from '@/shared/export/text'

interface UseExportOptions {
  type: 'chat' | 'note'
  title: string
  /** What to export. A long chat is only partly loaded, so it is read when the export starts. */
  content: string | ExportMessage[] | (() => Promise<ExportMessage[]>)
  metadata?: ExportDetails
}

function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function useExport({ title, content: source, metadata }: UseExportOptions) {
  const [isExporting, setIsExporting] = useState(false)

  const readContent = useCallback(async (): Promise<ExportContent> =>
    typeof source === 'function' ? await source() : typeof source === 'string' ? toCanonicalNoteMarkdown(source) : source, [source])

  const copyToClipboard = useCallback(
    async (): Promise<void> => {
      const text = async () => exportMarkdown(await readContent())
      if (typeof source !== 'function' || typeof ClipboardItem === 'undefined') {
        await navigator.clipboard.writeText(await text())
        return
      }
      // Safari only lets a copy start during the click, so it is given the text before that text has loaded.
      const blob = text().then(value => new Blob([value], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    },
    [readContent, source],
  )

  const exportAs = useCallback(
    async (format: ExportFormat): Promise<void> => {
      setIsExporting(true)
      try {
        const content = await readContent()
        const blob = format === 'markdown' || format === 'json'
          ? new Blob([exportText(format, title, content, metadata)], { type: exportFormat(format).mimeType })
          : await (await import('@/shared/export/document')).exportDocument(format, title, content)
        downloadFile(blob, exportFileName(title, format))
      } finally {
        setIsExporting(false)
      }
    },
    [title, readContent, metadata],
  )

  return {
    copyToClipboard,
    exportAs,
    isExporting,
  }
}
