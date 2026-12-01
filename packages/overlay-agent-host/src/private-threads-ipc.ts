import { PrivateThreadService, privateThreadsDatabasePath } from './private-threads.js'
import { PrivateThreadStore } from './private-threads-store.js'
import { LOCAL_MCP_FEATURE } from './private-threads-local-mcp.js'
import {
  PRIVATE_MODEL_SOURCES,
  PRIVATE_THREADS_PROTOCOL_VERSION,
  THREAD_PAGES_FEATURE,
  type PrivateEvent,
  type PrivateIpcInbound,
  type PrivateIpcOutbound,
} from './private-threads-protocol.js'

/**
 * `overlay-agent-host private --state-dir <dir>`: serves private threads to the
 * Overlay Desktop process that started it, over Node.js IPC only. It opens no port
 * and exits when its parent goes away.
 */
export async function servePrivateThreads(stateDirectory: string): Promise<void> {
  const send = process.send?.bind(process)
  if (!send) throw new Error('overlay-agent-host private must be started by Overlay Desktop with an IPC channel.')
  const post = (message: PrivateIpcOutbound) => { if (process.connected) send(message) }
  const opened = openService(stateDirectory, event => post({ type: 'event', event }))

  process.on('message', (message: PrivateIpcInbound) => {
    if (!message || message.type !== 'request' || typeof message.id !== 'number') return
    const handled = 'error' in opened ? Promise.reject(opened.error) : opened.service.handle(message.request)
    handled.then(
      result => post({ type: 'response', id: message.id, ok: true, result }),
      (error: unknown) => post({ type: 'response', id: message.id, ok: false, error: errorMessage(error) }),
    )
  })

  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    if ('service' in opened) {
      await opened.service.shutdown()
      opened.store.close()
    }
    process.exit(0)
  }
  process.on('disconnect', () => void close())
  process.once('SIGTERM', () => void close())
  process.once('SIGINT', () => void close())
  post({ type: 'ready', protocolVersion: PRIVATE_THREADS_PROTOCOL_VERSION, modelSources: PRIVATE_MODEL_SOURCES, features: [LOCAL_MCP_FEATURE, THREAD_PAGES_FEATURE] })
  await new Promise<never>(() => undefined)
}

/** A database that can't be opened is left as it is, and every request says why instead of the host just exiting. */
function openService(stateDirectory: string, emit: (event: PrivateEvent) => void):
  { store: PrivateThreadStore; service: PrivateThreadService } | { error: unknown } {
  try {
    const store = new PrivateThreadStore(privateThreadsDatabasePath(stateDirectory))
    const log = (message: string) => { process.stderr.write(`${message}\n`) }
    return { store, service: new PrivateThreadService({ store, stateDirectory, emit, log }) }
  } catch (error) {
    return { error }
  }
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'issues' in error) return requestError(error.issues)
  return (error instanceof Error ? error.message : String(error)).slice(0, 1_000)
}

/** Our own rules explain themselves (a message that is too long). Anything else means the app and the host don't match. */
function requestError(issues: unknown): string {
  const custom = Array.isArray(issues) ? issues.find((issue: { code?: unknown }) => issue.code === 'custom') as { message?: unknown } | undefined : undefined
  return typeof custom?.message === 'string' ? custom.message : 'This version of Overlay and its Agent Host don\'t match. Update Overlay, then try again. Nothing was changed.'
}
