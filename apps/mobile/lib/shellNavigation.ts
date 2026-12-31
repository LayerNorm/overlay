export type ShellPanel = 'agents' | 'chat'

export function shellPanelForPathname(pathname: string): ShellPanel | null {
  const section = pathname.split('/').filter(Boolean)[0]
  if (section === 'chat' || section === 'channel' || section === 'thread') return 'chat'
  if (section === 'agents' || section === 'agent' || section === 'dm') return 'agents'
  return null
}

export function transitionShellPanelSelection(
  selection: { pathname: string; panel: ShellPanel },
  pathname: string,
): { pathname: string; panel: ShellPanel } {
  if (selection.pathname === pathname) return selection
  return { pathname, panel: shellPanelForPathname(pathname) ?? selection.panel }
}

export function showShellExtensions(
  registry: ReadonlyArray<{ id: string; enabled: boolean }> | null | undefined,
  permitted: boolean,
): boolean {
  return permitted && registry?.some((flag) => flag.id === 'extensions' && flag.enabled) === true
}

const TABS = ['work', 'agents', 'chats', 'files', 'mode'] as const

export type SidebarTab = Exclude<(typeof TABS)[number], 'mode'>

const LIST_FOR: Record<string, SidebarTab> = {
  work: 'work', automations: 'work', 'automation-edit': 'work', tools: 'work', activity: 'work',
  agents: 'agents', agent: 'agents',
  chats: 'chats', chat: 'chats', channel: 'chats',
  files: 'files',
}

/** The pages inside the Work tab; anything else under `/work/` is a task, which opens over the tabs. */
const WORK_PAGES = new Set(['new', 'schedule', 'run', 'organization'])

/**
 * What the iPad sidebar does with a page: which list belongs beside it, and whether the page is a tab itself or was
 * opened over the tabs. A direct message can be with a person or an agent, a file opens from anywhere, and settings
 * belong to no list, so those leave the sidebar on the list it already shows.
 */
export function sidebarSection(pathname: string): { list: SidebarTab | null; inTabs: boolean } {
  const [, first = '', page] = pathname.split('/')
  const task = first === 'work' && page !== undefined && !WORK_PAGES.has(page)
  return { list: LIST_FOR[first] ?? null, inTabs: !task && TABS.some((name) => name === first) }
}
