import type { ImportedChat } from '@overlay/desktop-bridge/imported-chats'
import { ExportReadError, readExportChats, scanExport, type ExportScan } from '@/shared/chat-import/read-export'

/** Reads an export file off the page's main thread, so a large one never freezes the app. */
export type ExportWorkerRequest =
  | { kind: 'scan'; file: File }
  | { kind: 'read'; file: File; ids: string[] }
  /** The page saved the last chat and is ready for the next. */
  | { kind: 'more' }
export type ExportWorkerReply =
  /** The reader has loaded. */
  | { kind: 'ready' }
  | { kind: 'progress'; share: number }
  | { kind: 'scanned'; scan: ExportScan }
  | { kind: 'chat'; chat: ImportedChat }
  | { kind: 'done' }
  /** `forPerson` is false when the message is a programming error and shouldn't be shown. */
  | { kind: 'failed'; message: string; forPerson: boolean }

type Scope = { postMessage(reply: ExportWorkerReply): void; onmessage: ((event: MessageEvent<ExportWorkerRequest>) => void) | null }
const scope = globalThis as unknown as Scope
let more: (() => void) | null = null

async function run(request: Exclude<ExportWorkerRequest, { kind: 'more' }>) {
  if (request.kind === 'scan') {
    let shown = 0
    const scan = await scanExport(request.file, share => {
      if (share - shown < 0.01 && share < 1) return
      shown = share
      scope.postMessage({ kind: 'progress', share })
    })
    scope.postMessage({ kind: 'scanned', scan })
    return
  }
  await readExportChats(request.file, new Set(request.ids), chat => new Promise<void>(resolve => {
    more = resolve
    scope.postMessage({ kind: 'chat', chat })
  }))
  scope.postMessage({ kind: 'done' })
}

scope.onmessage = ({ data }) => {
  if (data.kind === 'more') {
    more?.()
    return
  }
  run(data).catch((error: unknown) => scope.postMessage({
    kind: 'failed', message: error instanceof Error ? error.message : String(error), forPerson: error instanceof ExportReadError,
  }))
}
scope.postMessage({ kind: 'ready' })
