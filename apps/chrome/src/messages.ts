import type { SiteAccess, SiteDecision } from './background/sites'

/** An approval the person is being asked for. `inPage` is set when the site asking is the one the tab is showing. */
export type PendingAsk = { id: string; site: string; agentName: string; tabId: number; inPage: boolean }

/** What an agent is doing now; null when nothing is. */
export type ActiveControl = { runId: string; agentName: string; tabId: number | null }

export type BrowserState =
  | { state: 'off'; error?: string; autoConnect?: true }
  | { state: 'connecting'; phrase: string; environmentId: string }
  | { state: 'on'; workspaceId: string; environmentId: string; online: boolean; idle?: true }

/** Only the extension's own pages may send these. */
export type ExtensionPageMessage =
  | { type: 'consent.set'; agreed: boolean }
  | { type: 'browser.status' }
  | { type: 'browser.enable'; code: string }
  | { type: 'browser.disable'; byPerson?: true }
  | { type: 'browser.remove-site'; site: string }
  | { type: 'ask.answer'; id: string; decision: SiteDecision }
  | { type: 'control.stop' }

/** The bar and pill drawn in a page. They can only answer for the page's own site, and stop the agent using that tab. */
export type InPageMessage =
  | { type: 'page.ask.answer'; id: string; decision: SiteDecision }
  | { type: 'page.control.stop' }
  | { type: 'page.panel.open' }

export type BrowserStatus = { browser: BrowserState; sites: Record<string, SiteAccess> }
