import type { ImportedChat } from '@overlay/desktop-bridge/imported-chats'
import type { ExportWorkerReply, ExportWorkerRequest } from './export.worker'
import { withPlainReplies } from './gemini-replies'
import type { ExportScan } from './read-export'

/** Shown when the reader itself fails, which the person can't fix by choosing another file. */
export const READ_FAILED = 'Couldn’t read this file. Try again.'

/** A reader that fails to load doesn't always raise an error, so it is given this long to say it is ready. */
const START_MS = 30_000

function ask<T>(request: ExportWorkerRequest, reply: (message: ExportWorkerReply, worker: Worker, resolve: (value: T) => void, reject: (error: unknown) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
    const finish = <A>(settle: (value: A) => void) => (value: A) => { clearTimeout(slow); worker.terminate(); settle(value) }
    const done = finish(resolve), failed = finish(reject)
    const slow = setTimeout(() => failed(new Error(READ_FAILED)), START_MS)
    worker.onerror = () => failed(new Error(READ_FAILED))
    worker.onmessage = ({ data }: MessageEvent<ExportWorkerReply>) => {
      clearTimeout(slow)
      if (data.kind === 'failed') failed(new Error(data.forPerson ? data.message : READ_FAILED))
      else reply(data, worker, done, failed)
    }
    worker.postMessage(request)
  })
}

/** Lists the chats in an export file without leaving the device. */
export function scanExportFile(file: File, onProgress: (share: number) => void): Promise<ExportScan> {
  return ask<ExportScan>({ kind: 'scan', file }, (message, _worker, resolve) => {
    if (message.kind === 'progress') onProgress(message.share)
    if (message.kind === 'scanned') resolve(message.scan)
  })
}

/** Hands over the chosen chats one at a time; the next is read once `take` finishes. */
export function readChosenChats(file: File, ids: readonly string[], take: (chat: ImportedChat) => Promise<void>): Promise<void> {
  return ask<void>({ kind: 'read', file, ids: [...ids] }, (message, worker, resolve, reject) => {
    if (message.kind === 'chat') Promise.resolve().then(() => take(withPlainReplies(message.chat))).then(() => worker.postMessage({ kind: 'more' } satisfies ExportWorkerRequest), reject)
    if (message.kind === 'done') resolve()
  })
}
