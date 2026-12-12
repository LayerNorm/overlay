import {
  appLocation,
  CHROME_EXTENSION_ORIGIN,
  envelope,
  parseExtensionReply,
  type ChromeAppRequest,
  type ChromeExtensionReply,
  type ChromePage,
  type ChromePageContext,
} from '@overlay/chrome-bridge'

/** Where the Chrome side panel shows a signed-out person, instead of the guest app. */
export const CHROME_HOME_PATH = '/auth/chrome'

/** True when this page is the web app inside the Overlay Chrome extension's side panel. */
export function isChromeExtensionFrame(): boolean {
  if (typeof window === 'undefined' || window.parent === window) return false
  return window.location.ancestorOrigins?.[0] === CHROME_EXTENSION_ORIGIN
}

const REPLY_TIMEOUT_MS = 8_000
/** The person may take a while to read what they are agreeing to. */
const CONSENT_TIMEOUT_MS = 10 * 60_000

type AppRequestBody = ChromeAppRequest extends infer R ? R extends ChromeAppRequest ? Omit<R, 'id'> : never : never

function ask<T extends ChromeExtensionReply['type']>(
  type: T, body: AppRequestBody, timeoutMs = REPLY_TIMEOUT_MS,
): Promise<Extract<ChromeExtensionReply, { type: T }>> {
  if (!isChromeExtensionFrame()) return Promise.reject(new Error('Not in the Chrome side panel.'))
  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const done = () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
    const timer = window.setTimeout(() => {
      done()
      reject(new Error('The Chrome extension did not answer.'))
    }, timeoutMs)
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== CHROME_EXTENSION_ORIGIN || event.source !== window.parent) return
      const reply = parseExtensionReply(event.data)
      if (reply?.type !== type || reply.id !== id) return
      done()
      resolve(reply as Extract<ChromeExtensionReply, { type: T }>)
    }
    window.addEventListener('message', onMessage)
    const request = { ...body, id } as ChromeAppRequest
    window.parent.postMessage(envelope(request), CHROME_EXTENSION_ORIGIN)
  })
}

/** The tab next to the side panel: null on pages the extension cannot read (Chrome's own) and without consent. */
export async function readCurrentChromePage(): Promise<{ page: ChromePage | null; needsConsent: boolean }> {
  const { page, needsConsent } = await ask('page.current', { type: 'page.current' })
  return { page, needsConsent }
}

/** Whether the person lets Overlay read tabs. The extension asks, saves and enforces this; the app cannot answer it. */
export const chromeConsent = {
  status: async () => (await ask('consent', { type: 'consent.status' })).agreed,
  request: async () => (await ask('consent', { type: 'consent.request' }, CONSENT_TIMEOUT_MS)).agreed,
  /** Also turns off browser control in the extension. */
  revoke: async () => (await ask('consent', { type: 'consent.revoke' })).agreed,
}

/** The current tab's address, title, selection and visible text. */
export async function readChromePageContext(): Promise<ChromePageContext> {
  const reply = await ask('page.context', { type: 'page.context' })
  if (!reply.context) throw new Error(reply.error ?? 'Could not read this page.')
  return reply.context
}

const browserRequest = async (body: AppRequestBody) => (await ask('browser.status', body)).status

/** Tells the side panel which page it shows, so the panel beside a tab an agent opens shows the same conversation. */
export function tellChromePanelLocation(path: string): void {
  if (isChromeExtensionFrame()) window.parent.postMessage(appLocation(path), CHROME_EXTENSION_ORIGIN)
}

/** Whether agents may use this browser. Sites can only be removed here: allowing one takes the extension's own UI. */
export const chromeBrowser = {
  status: () => browserRequest({ type: 'browser.status' }),
  enable: (code: string) => browserRequest({ type: 'browser.enable', code }),
  disable: (byPerson = false) => browserRequest({ type: 'browser.disable', ...(byPerson ? { byPerson: true as const } : {}) }),
  removeSite: (site: string) => browserRequest({ type: 'browser.remove-site', site }),
}

/**
 * Starts a flow that leaves Overlay (checkout, billing portal, GitHub or Slack install). Those sites refuse to be
 * framed, so inside the Chrome side panel the flow opens in a new tab and returns there; elsewhere this page goes.
 * The extension opens that tab, because Chrome blocks `window.open` once a slow server request outlasts the click.
 */
export function navigateToExternalFlow(url: string): void {
  if (isChromeExtensionFrame()) {
    const target = new URL(url, window.location.href).href
    const fallback = () => { window.open(target, '_blank', 'noopener') }
    void ask('tab.open', { type: 'tab.open', url: target }).then((reply) => { if (!reply.opened) fallback() }, fallback)
    return
  }
  window.location.assign(url)
}
