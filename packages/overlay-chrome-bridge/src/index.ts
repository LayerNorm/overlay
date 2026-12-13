/**
 * The contract between the Overlay Chrome extension's side panel and the web app it frames.
 *
 * The side panel is an extension page that frames the web app full-bleed (the way the desktop app loads it) and
 * answers a few requests over `postMessage`. Both sides check the other's origin and drop anything that does not
 * parse. The app only asks; the extension never pushes browsing data on its own.
 */

/**
 * The Chrome Web Store's id for Overlay. The manifest `key` is the Store's public key, so unpacked builds get the same
 * id and the web app can allow exactly this origin to frame it.
 */
export const CHROME_EXTENSION_ID = 'ifocbjfegpmkblekhpldamegcplaklln'
export const CHROME_EXTENSION_ORIGIN = `chrome-extension://${CHROME_EXTENSION_ID}`

/** Origins allowed to frame the web app, for the `frame-ancestors` directive. */
export const CHROME_EXTENSION_FRAME_ANCESTORS = [CHROME_EXTENSION_ORIGIN] as const

const CHANNEL = 'overlay-chrome'
const VERSION = 1

/** The longest page text the extension returns, in characters. */
export const PAGE_TEXT_LIMIT = 60_000

/** The tab the side panel sits next to. */
export type ChromePage = { url: string; title: string }

/** What "Add this page" attaches: the page, the person's selection, and its visible text. */
export type ChromePageContext = ChromePage & { selection: string; text: string; truncated: boolean }

/** Whether agents may use this browser. `phrase` is what the app matches to the pending enrollment before approving it. */
export type ChromeBrowserState =
  /** `autoConnect`: the person agreed to agents using this browser and never turned it off, so the app may connect it. */
  | { state: 'off'; error?: string; autoConnect?: true }
  | { state: 'connecting'; phrase: string; environmentId: string }
  /** `idle`: no agent is using it, so the app may connect it to another workspace instead. */
  | { state: 'on'; workspaceId: string; environmentId: string; online: boolean; idle?: true }

/** A site the person always allows or blocked. "Allow once" is never listed. */
export type ChromeSite = { site: string; access: 'allow' | 'block' }

export type ChromeBrowserStatus = { browser: ChromeBrowserState; sites: ChromeSite[] }

export type ChromeAppRequest =
  /** Whether the person agreed to let Overlay read tabs. `request` asks them if not; `revoke` takes it back. */
  | { type: 'consent.status'; id: string }
  | { type: 'consent.request'; id: string }
  | { type: 'consent.revoke'; id: string }
  | { type: 'page.current'; id: string }
  | { type: 'page.context'; id: string }
  | { type: 'tab.open'; id: string; url: string }
  | { type: 'browser.status'; id: string }
  | { type: 'browser.enable'; id: string; code: string }
  /** `byPerson`: they turned it off, so it stays off until they turn it on. */
  | { type: 'browser.disable'; id: string; byPerson?: true }
  | { type: 'browser.remove-site'; id: string; site: string }

export type ChromeExtensionReply =
  | { type: 'consent'; id: string; agreed: boolean }
  /** Without the person's consent there is never a page, and `needsConsent` says why. */
  | { type: 'page.current'; id: string; page: ChromePage | null; needsConsent: boolean }
  | { type: 'page.context'; id: string; context: ChromePageContext | null; error?: string }
  | { type: 'tab.open'; id: string; opened: boolean }
  /** Answers every `browser.*` request with the state after it. The app can never allow a site, only remove one. */
  | { type: 'browser.status'; id: string; status: ChromeBrowserStatus }

type Envelope<T> = T & { channel: typeof CHANNEL; v: typeof VERSION }

export function envelope<T extends ChromeAppRequest | ChromeExtensionReply>(message: T): Envelope<T> {
  return { channel: CHANNEL, v: VERSION, ...message }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

const str = (value: unknown, max = 4_096): value is string => typeof value === 'string' && value.length <= max

function framed(data: unknown): Record<string, unknown> | null {
  const message = record(data)
  return message && message.channel === CHANNEL && message.v === VERSION ? message : null
}

function page(value: unknown): ChromePage | null {
  const item = record(value)
  if (!item || !str(item.url) || !str(item.title) || !/^https?:\/\//.test(item.url)) return null
  return { url: item.url, title: item.title }
}

function pageContext(value: unknown): ChromePageContext | null {
  const item = record(value)
  const base = page(value)
  if (!item || !base || !str(item.selection, PAGE_TEXT_LIMIT) || !str(item.text, PAGE_TEXT_LIMIT) || typeof item.truncated !== 'boolean') return null
  return { ...base, selection: item.selection, text: item.text, truncated: item.truncated }
}

function browserState(value: unknown): ChromeBrowserState | null {
  const item = record(value)
  if (item?.state === 'off') return { state: 'off', ...(str(item.error, 500) ? { error: item.error } : {}), ...(item.autoConnect === true ? { autoConnect: true } : {}) }
  if (!item || !str(item.environmentId, 200)) return null
  if (item.state === 'connecting' && str(item.phrase, 200)) return { state: 'connecting', phrase: item.phrase, environmentId: item.environmentId }
  if (item.state === 'on' && str(item.workspaceId, 200) && typeof item.online === 'boolean') {
    return { state: 'on', workspaceId: item.workspaceId, environmentId: item.environmentId, online: item.online, ...(item.idle === true ? { idle: true } : {}) }
  }
  return null
}

function browserStatus(value: unknown): ChromeBrowserStatus | null {
  const item = record(value)
  const browser = browserState(item?.browser)
  if (!browser || !Array.isArray(item?.sites)) return null
  const sites = item.sites.flatMap((entry): ChromeSite[] => {
    const site = record(entry)
    return site && str(site.site, 300) && (site.access === 'allow' || site.access === 'block') ? [{ site: site.site, access: site.access }] : []
  })
  return { browser, sites }
}

/** Parses a request from the framed app. Run only on messages whose origin is the configured app origin. */
export function parseAppRequest(data: unknown): ChromeAppRequest | null {
  const message = framed(data)
  if (!message) return null
  if ((message.type === 'page.current' || message.type === 'page.context') && str(message.id, 64)) {
    return { type: message.type, id: message.id }
  }
  if (message.type === 'tab.open' && str(message.id, 64) && str(message.url, 8_192) && /^https?:\/\//.test(message.url)) {
    return { type: 'tab.open', id: message.id, url: message.url }
  }
  if (!str(message.id, 64)) return null
  if (message.type === 'consent.status' || message.type === 'consent.request' || message.type === 'consent.revoke') {
    return { type: message.type, id: message.id }
  }
  if (message.type === 'browser.status') return { type: message.type, id: message.id }
  if (message.type === 'browser.disable') return { type: message.type, id: message.id, ...(message.byPerson === true ? { byPerson: true } : {}) }
  if (message.type === 'browser.enable' && str(message.code, 512)) return { type: message.type, id: message.id, code: message.code }
  if (message.type === 'browser.remove-site' && str(message.site, 300)) return { type: message.type, id: message.id, site: message.site }
  return null
}

/**
 * Which page of the app the panel shows, told without an answer. It lets the panel beside a tab an agent opened show
 * the same conversation.
 */
export function appLocation(path: string) {
  return { channel: CHANNEL, v: VERSION, type: 'app.location' as const, path }
}

export function parseAppLocation(data: unknown): string | null {
  const message = framed(data)
  return message?.type === 'app.location' && str(message.path, 2_048) && /^\/(?:app(?:[/?]|$)|w\/)/.test(message.path) ? message.path : null
}

/** Parses a reply from the extension. Run only on messages whose origin is `CHROME_EXTENSION_ORIGIN`. */
export function parseExtensionReply(data: unknown): ChromeExtensionReply | null {
  const message = framed(data)
  if (!message) return null
  if (!str(message.id, 64)) return null
  if (message.type === 'page.current') {
    const needsConsent = message.needsConsent === true
    return { type: 'page.current', id: message.id, page: needsConsent || message.page === null ? null : page(message.page), needsConsent }
  }
  if (message.type === 'consent') return { type: 'consent', id: message.id, agreed: message.agreed === true }
  if (message.type === 'tab.open') return { type: 'tab.open', id: message.id, opened: message.opened === true }
  if (message.type === 'page.context') {
    const context = message.context === null ? null : pageContext(message.context)
    return { type: 'page.context', id: message.id, context, ...(str(message.error, 500) ? { error: message.error } : {}) }
  }
  if (message.type === 'browser.status') {
    const status = browserStatus(message.status)
    return status ? { type: 'browser.status', id: message.id, status } : null
  }
  return null
}

/** Trims page text to the bridge limit. The extension runs this on the page's text before replying. */
export function clipPageText(text: string): { text: string; truncated: boolean } {
  const normalized = text.replace(/\n{3,}/g, '\n\n').trim()
  return normalized.length > PAGE_TEXT_LIMIT
    ? { text: normalized.slice(0, PAGE_TEXT_LIMIT), truncated: true }
    : { text: normalized, truncated: false }
}

/** The Markdown file "Add this page" attaches: title, address, the selection if any, then the page text. */
export function pageContextFile(context: ChromePageContext): { name: string; content: string } {
  const title = context.title.trim() || new URL(context.url).hostname
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Page'
  const sections = [`# ${title}`, '', context.url]
  if (context.selection.trim()) sections.push('', '## Selected text', '', context.selection.trim())
  if (context.text) sections.push('', '## Page text', '', context.text)
  if (context.truncated) sections.push('', '_The page text was cut short._')
  return { name: `${base}.md`, content: `${sections.join('\n')}\n` }
}
