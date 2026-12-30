'use dom'

import { useEffect, useRef } from 'react'
import type { DOMProps } from 'expo/dom'
import { exportDocument } from '../../../../src/shared/export/document'
import type { DocumentExportFormat, ExportMessage } from '../../../../src/shared/export/text'

export interface DocumentJob {
  run: number
  format: DocumentExportFormat
  title: string
  messages: ExportMessage[]
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/** Makes a PDF or Word file the way the web does. Both need a browser, so this is a web view nobody sees. */
export default function DocumentMaker({ job, onDone }: {
  job: DocumentJob
  /** The file as base64, or null if it could not be made. */
  onDone: (run: number, data: string | null) => Promise<void>
  dom?: DOMProps
}) {
  const started = useRef(0)
  useEffect(() => {
    if (started.current === job.run) return
    started.current = job.run
    void exportDocument(job.format, job.title, job.messages).then(base64).then(data => onDone(job.run, data), () => onDone(job.run, null))
  }, [job, onDone])
  return null
}
