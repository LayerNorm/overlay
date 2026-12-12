import {
  PAGE_TEXT_LIMIT,
  clipPageText,
  type ChromeAppRequest,
  type ChromeExtensionReply,
  type ChromePage,
} from '@overlay/chrome-bridge'
import type { BrowserStatus, ExtensionPageMessage } from '../messages'

/** What the injected script reads from a page. Runs in the page, so it must stay self-contained. */
export function readPageInTab(): { url: string; title: string; selection: string; text: string } {
  return {
    url: location.href,
    title: document.title,
    selection: String(window.getSelection() ?? ''),
    text: document.body?.innerText ?? '',
  }
}

export type BridgeHost = {
  hasConsent(): Promise<boolean>
  /** Asks the person on the extension's own screen, unless they already agreed. */
  requestConsent(): Promise<boolean>
  /** The tab this side panel was opened for. */
  activeTab(): Promise<{ id?: number; url?: string; title?: string } | undefined>
  /** Runs `readPageInTab` in the tab and returns its result. */
  readTab(tabId: number): Promise<ReturnType<typeof readPageInTab> | undefined>
  /** Opens a new tab and switches to it. */
  openTab(url: string): Promise<unknown>
  /** Asks the service worker, which owns this browser's connection. */
  browser(message: ExtensionPageMessage): Promise<BrowserStatus>
}

function tabPage(tab: { url?: string; title?: string } | undefined): ChromePage | null {
  return tab?.url && /^https?:\/\//.test(tab.url) ? { url: tab.url, title: tab.title ?? '' } : null
}

/**
 * Answers one request from the framed app. Only reads the tab the person is looking at, only when asked, and only with
 * their consent, which is checked again after reading in case they took it back meanwhile.
 */
export async function answerAppRequest(request: ChromeAppRequest, host: BridgeHost): Promise<ChromeExtensionReply> {
  if (request.type === 'tab.open') {
    const opened = await host.openTab(request.url).then(() => true, () => false)
    return { type: 'tab.open', id: request.id, opened }
  }
  if (request.type === 'consent.status' || request.type === 'consent.request' || request.type === 'consent.revoke') {
    if (request.type === 'consent.revoke') await host.browser({ type: 'consent.set', agreed: false })
    const agreed = await (request.type === 'consent.request' ? host.requestConsent() : host.hasConsent())
    return { type: 'consent', id: request.id, agreed }
  }
  if (request.type !== 'page.current' && request.type !== 'page.context') {
    const { id, ...message } = request
    const { browser, sites } = await host.browser(message)
    return {
      type: 'browser.status', id,
      status: { browser, sites: Object.entries(sites).map(([site, access]) => ({ site, access })).sort((a, b) => a.site.localeCompare(b.site)) },
    }
  }
  const refused: ChromeExtensionReply = request.type === 'page.current'
    ? { type: 'page.current', id: request.id, page: null, needsConsent: true }
    : { type: 'page.context', id: request.id, context: null, error: 'Agree to let Overlay read your tabs first.' }
  if (!(await host.hasConsent())) return refused
  const tab = await host.activeTab()
  const page = tabPage(tab)
  if (request.type === 'page.current') {
    return await host.hasConsent() ? { type: 'page.current', id: request.id, page, needsConsent: false } : refused
  }
  if (!page || tab?.id === undefined) {
    return { type: 'page.context', id: request.id, context: null, error: 'Overlay can only read web pages.' }
  }
  try {
    const read = await host.readTab(tab.id)
    if (!read) throw new Error('empty')
    if (!(await host.hasConsent())) return refused
    const { text, truncated } = clipPageText(read.text)
    return {
      type: 'page.context',
      id: request.id,
      context: {
        url: read.url,
        title: read.title,
        selection: read.selection.trim().slice(0, PAGE_TEXT_LIMIT),
        text,
        truncated,
      },
    }
  } catch {
    return { type: 'page.context', id: request.id, context: null, error: 'Could not read this page. Reload it and try again.' }
  }
}
