import { APP_ORIGIN } from '../config'
import { hasConsent } from '../consent'
import { browserToolRequestSchema, chromeBrowserErrorText, chromeBrowserText } from '../protocol'
import { runBrowserCall, stopActive } from './control'
import { readLocal } from './store'

const panels = new Map<chrome.runtime.Port, string>()
let native: chrome.runtime.Port | undefined
let hello: { info: unknown; userId: string; workspaceId: string } | undefined
let retryAt = 0
let checking = false
let checked = 0
const notify = () => {
  for (const panel of panels.keys()) panel.postMessage(hello ?? { offline: true })
}

export function watchDesktop() {
  chrome.runtime.onConnect.addListener((panel) => {
    if (
      panel.name !== 'local-threads' ||
      panel.sender?.id !== chrome.runtime.id ||
      panel.sender.url?.split('?')[0] !== chrome.runtime.getURL('sidepanel.html')
    )
      return
    const prefix = crypto.randomUUID() + ':'
    panels.set(panel, prefix)
    panel.onDisconnect.addListener(() => panels.delete(panel))
    panel.onMessage.addListener((message) => {
      if (!hello || message?.probe) return panel.postMessage(hello ?? { offline: true })
      if (
        typeof message.id === 'string' &&
        (message.method?.startsWith('localThreads.') || message.method === 'localComputer.chooseFolder')
      ) {
        native?.postMessage({ id: prefix + message.id, method: message.method, input: message.input })
      }
    })
    panel.postMessage(hello ?? { offline: true })
  })
}

export function disconnectDesktop() {
  native?.disconnect()
  native = undefined
  hello = undefined
  notify()
}

export async function connectDesktop(
  environmentId: string,
  workspaceId: string,
  signal: AbortSignal,
  enqueue: (run: () => Promise<void>) => void,
) {
  if (checking || Date.now() < retryAt || (native && Date.now() - checked < 30000)) return
  checking = true
  try {
    if ((await chrome.runtime.getPlatformInfo()).os !== 'mac') return
    const response = await fetch(APP_ORIGIN + '/api/auth/session', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    const auth = response.ok && (await response.json())
    if (signal.aborted) return
    checked = Date.now()
    const consent = await hasConsent()
    if (signal.aborted) return
    if (!auth?.authenticated || !auth.user?.id || !consent) return disconnectDesktop()
    if (native && hello?.userId === auth.user.id) return
    disconnectDesktop()
    const port = chrome.runtime.connectNative('works.overlay.desktop')
    native = port
    let buffer = ''
    const cancelled = new Set<string>()
    let active: string | undefined
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
      if (native === port) {
        retryAt = Date.now() + 5000
        disconnectDesktop()
        if (active) void stopActive()
      }
    })
    port.onMessage.addListener(({ part, last }) => {
      if (native !== port) return
      buffer += part
      if (!last) return
      const message = JSON.parse(buffer)
      buffer = ''
      if (message.info) {
        if (message.userId !== auth.user.id || message.workspaceId !== workspaceId) return disconnectDesktop()
        hello = message
        notify()
      } else if (message.cancel) {
        cancelled.add(message.cancel)
        setTimeout(() => cancelled.delete(message.cancel), 125000)
        if (active === message.cancel) void stopActive()
      } else if (message.browser) {
        enqueue(async () => {
          if (port !== native || signal.aborted) return
          const parsed = browserToolRequestSchema.safeParse(message.browser)
          let text = 'Invalid Chrome action or permission expired. Do not retry.'
          if (
            parsed.success &&
            !parsed.data.file &&
            parsed.data.input.action !== 'upload_file' &&
            Date.now() < message.deadlineAt &&
            (await hasConsent()) &&
            (await readLocal()).connection?.environmentId === environmentId &&
            port === native &&
            !cancelled.has(parsed.data.runId)
          ) {
            active = parsed.data.runId
            try {
              const outcome = await runBrowserCall(parsed.data, message.deadlineAt)
              text = outcome.ok
                ? chromeBrowserText(parsed.data.input, outcome.result)
                : chromeBrowserErrorText(outcome.error.code, outcome.error.message)
            } finally {
              active = undefined
            }
          }
          if (port === native) port.postMessage({ answer: message.id, text })
        })
      } else {
        for (const [panel, prefix] of panels) {
          if (message.event) panel.postMessage(message)
          else if (message.id?.startsWith(prefix))
            panel.postMessage({ ...message, id: message.id.slice(prefix.length) })
        }
      }
    })
    port.postMessage({ origin: APP_ORIGIN, userId: auth.user.id, environmentId, workspaceId })
  } catch {
    if (!signal.aborted) disconnectDesktop()
  } finally {
    checking = false
  }
}
