import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { exportFileName, exportFormat, exportMarkdown, exportText, type ExportFormat, type ExportContent } from '../../../src/shared/export/text'
import type { DocumentJob } from '../components/chat/DocumentMaker.dom'
import { errorText } from '../lib/errorText'
import { shareCachedFile } from '../lib/cachedFile'
import { hapticNotify } from '../lib/haptics'

/** A long chat takes a few seconds. Past this the hidden page is not coming back. */
const MAKING_MS = 60_000

/** Copies a whole chat or note, or saves it as a file through the share sheet. `job` is what the hidden web view should make. */
export function useChatExport(title: string, read: () => ExportContent | Promise<ExportContent>, thing: 'chat' | 'note' = 'chat') {
  const [busy, setBusy] = useState<'copy' | ExportFormat | null>(null)
  const [copied, setCopied] = useState(false)
  const [job, setJob] = useState<DocumentJob | null>(null)
  const runs = useRef(0)
  const waiting = useRef<{ run: number; finish: (data: string | null) => void } | null>(null)
  useEffect(() => () => { waiting.current?.finish(null) }, [])

  const onDone = useCallback(async (run: number, data: string | null) => {
    if (waiting.current?.run === run) waiting.current.finish(data)
  }, [])

  /** The hidden page itself did not load. */
  const onFail = useCallback(() => waiting.current?.finish(null), [])

  const make = (next: Omit<DocumentJob, 'run'>) => new Promise<string | null>((resolve) => {
    const run = ++runs.current
    const late = setTimeout(() => waiting.current?.finish(null), MAKING_MS)
    waiting.current = { run, finish: (data) => { clearTimeout(late); waiting.current = null; setJob(null); resolve(data) } }
    setJob({ ...next, run })
  })

  const attempt = async (what: 'copy' | ExportFormat, failed: string, action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(what)
    setCopied(false)
    try {
      await action()
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(null)
    }
  }

  const copy = () => attempt('copy', `Could not copy the ${thing}`, async () => {
    await Clipboard.setStringAsync(exportMarkdown(await read()))
    hapticNotify()
    setCopied(true)
  })

  const save = (format: ExportFormat) => attempt(format, `Could not save the ${thing}`, async () => {
    if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.')
    const content = await read()
    const folder = new Directory(Paths.cache, 'chat-exports')
    if (folder.exists) folder.delete()
    folder.create({ intermediates: true })
    const file = new File(folder, exportFileName(title, format))
    if (format === 'markdown' || format === 'json') file.write(exportText(format, title, content))
    else {
      const data = await make({ format, title, content })
      if (!data) throw new Error(`The ${exportFormat(format).label} file could not be made. Try another kind.`)
      file.write(data, { encoding: 'base64' })
    }
    await shareCachedFile(file.uri)
  })

  return { busy, copied, job, onDone, onFail, copy, save }
}
