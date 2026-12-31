import { THREAD_PANEL_KINDS, type ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'

/** The agent's own settings that open as a page. */
export type AgentSettingsPageKind = 'appearance' | 'model' | 'all-models' | 'instructions' | 'tools' | 'memories' | 'check-in' | 'access'

/** A page in an agent thread's right panel. */
export type ThreadPanelPage =
  | { kind: ThreadPanelKind | AgentSettingsPageKind }
  | { kind: 'file'; fileId: string }
  | { kind: 'link'; url: string; title?: string }

/** The pages open on top of the agent's settings, the last one showing. Empty is the settings themselves. */
export type ThreadPanelPages = readonly ThreadPanelPage[]

const isPreview = (page: ThreadPanelPage) => page.kind === 'file' || page.kind === 'link'
const isPanel = (page: ThreadPanelPage): page is { kind: ThreadPanelKind } =>
  (THREAD_PANEL_KINDS as readonly string[]).includes(page.kind)

export function pageKey(page: ThreadPanelPage | null): string {
  if (!page) return 'home'
  return page.kind === 'file' ? `file:${page.fileId}` : page.kind === 'link' ? `link:${page.url}` : page.kind
}

export const pagesFrom = (kind: ThreadPanelKind | null): ThreadPanelPages => kind ? [{ kind }] : []

/** Opens a page on top. A file or web page replaces the one showing, so Back returns to what was open before both. */
export function openPage(pages: ThreadPanelPages, page: ThreadPanelPage): ThreadPanelPages {
  if (pageKey(pages.at(-1) ?? null) === pageKey(page)) return pages
  return [...(isPreview(page) ? pages.filter((open) => !isPreview(open)) : pages), page]
}

export const goBack = (pages: ThreadPanelPages): ThreadPanelPages => pages.slice(0, -1)

/** The page worth remembering: settings pages are visited, and files and web pages belong to one thread. */
export const rememberedPage = (pages: ThreadPanelPages): ThreadPanelKind | null => pages.find(isPanel)?.kind ?? null

/** Files and web pages are per thread, so switching threads closes them. */
export const withoutPreviews = (pages: ThreadPanelPages): ThreadPanelPages =>
  pages.some(isPreview) ? pages.filter((page) => !isPreview(page)) : pages

/** The pages a thread can show. One it doesn't have stays in the state, so it returns in a thread that has it. */
export const pagesShowing = (pages: ThreadPanelPages, panels: readonly ThreadPanelKind[]): ThreadPanelPages =>
  pages.filter((page) => !isPanel(page) || panels.includes(page.kind))

/** The computer and web pages can be widened over the thread; lists and settings stay narrow. */
export const canExpand = (page: ThreadPanelPage | null) => page?.kind === 'computer' || page?.kind === 'link'
