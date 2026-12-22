const STORAGE_KEY = 'overlay:agent-panel'

/** What an agent thread's right panel shows about the thread; each is a page opened from the agent's settings. */
export type ThreadPanelKind = 'computer' | 'files' | 'changes' | 'progress' | 'assignments'

export const THREAD_PANEL_KINDS: readonly ThreadPanelKind[] = ['computer', 'files', 'changes', 'progress', 'assignments']

export const THREAD_PANEL_DEFAULT_WIDTH = 392
export const THREAD_PANEL_MIN_WIDTH = 340

export type AgentRightSidebarPreferences = {
  open: boolean
  /** The page left open, or null for the agent's settings. Settings pages, files and web pages are not remembered. */
  page: ThreadPanelKind | null
  /** The width the person dragged the panel to. */
  width: number
  /** Whether the computer and web pages are widened over most of the thread. */
  expanded: boolean
}

export const DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES: AgentRightSidebarPreferences = {
  open: false,
  page: null,
  width: THREAD_PANEL_DEFAULT_WIDTH,
  expanded: false,
}

/** Reads a stored value, keeping only what is valid and falling back to the defaults for the rest. */
export function parseAgentRightSidebarPreferences(value: unknown): AgentRightSidebarPreferences {
  const fallback = DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES
  if (!value || typeof value !== 'object') return fallback
  const stored = value as { open?: unknown; page?: unknown; width?: unknown; expanded?: unknown }
  return {
    open: stored.open === true,
    page: THREAD_PANEL_KINDS.find((kind) => kind === stored.page) ?? null,
    width: typeof stored.width === 'number' && Number.isFinite(stored.width)
      ? Math.max(THREAD_PANEL_MIN_WIDTH, Math.round(stored.width))
      : fallback.width,
    expanded: stored.expanded === true,
  }
}

export function getAgentRightSidebarPreferences(): AgentRightSidebarPreferences {
  if (typeof window === 'undefined') return DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return parseAgentRightSidebarPreferences(value ? JSON.parse(value) : null)
  } catch {
    return DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES
  }
}

export function setAgentRightSidebarPreferences(preferences: AgentRightSidebarPreferences): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Blocked storage should not affect sidebar controls.
  }
}
