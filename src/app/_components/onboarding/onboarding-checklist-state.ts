export const CHECKLIST_ITEMS = [
  { id: 'first-task', label: 'Start your first task', href: '/app/agents' },
  { id: 'invite', label: 'Invite a teammate', href: '/app/settings?section=workspace' },
  { id: 'memories', label: 'Import memories from ChatGPT or Claude', href: '/app/settings?section=memories' },
  { id: 'chats', label: 'Import your chats', href: '/app/settings?section=import' },
  { id: 'subscription', label: 'Connect your AI subscription', href: '/app/settings?section=providers' },
  { id: 'tools', label: 'Connect tools (Gmail, Calendar…)', href: '/app/integrations' },
  { id: 'slack', label: 'Connect Slack', href: '/app/settings?section=connected-apps&app=slack' },
  { id: 'desktop', label: 'Get the desktop app', href: '/download' },
] as const
export type ChecklistItemId = typeof CHECKLIST_ITEMS[number]['id']
/** `done` holds only steps the member was seen to finish (never ones they only clicked), so a step stays done once seen. */
export type ChecklistState = { enabled: boolean; dismissed: boolean; tooltipSeen: boolean; done: ChecklistItemId[] }

const key = (workspaceId: string) => `overlay:onboarding-checklist:${workspaceId}`
const EMPTY: ChecklistState = { enabled: false, dismissed: false, tooltipSeen: false, done: [] }

export function parseChecklistState(raw: string | null): ChecklistState {
  try {
    const value = JSON.parse(raw ?? 'null') as (Partial<ChecklistState> & { verified?: boolean }) | null
    if (!value || typeof value !== 'object') return EMPTY
    const ids = new Set<string>(CHECKLIST_ITEMS.map((item) => item.id))
    // Before `verified`, a click marked a step done; of those only the first task (set when setup started one) is real.
    const kept = value.verified === true ? ids : new Set<string>(['first-task'])
    return {
      enabled: value.enabled === true, dismissed: value.dismissed === true, tooltipSeen: value.tooltipSeen === true,
      done: Array.isArray(value.done) ? [...new Set(value.done.filter((id): id is ChecklistItemId => typeof id === 'string' && ids.has(id) && kept.has(id)))] : [],
    }
  } catch { return EMPTY }
}

export function readChecklist(workspaceId: string): ChecklistState {
  try { return parseChecklistState(window.localStorage.getItem(key(workspaceId))) } catch { return EMPTY }
}

export function writeChecklist(workspaceId: string, state: ChecklistState) {
  try { window.localStorage.setItem(key(workspaceId), JSON.stringify({ ...state, verified: true })) } catch { /* private mode */ }
  window.dispatchEvent(new Event('overlay:onboarding-checklist'))
}

/** Called when setup finishes or is skipped: shows the checklist, with the first task done once it has started. */
export function enableChecklist(workspaceId: string, firstTaskStarted: boolean) {
  const current = readChecklist(workspaceId)
  if (current.enabled && (!firstTaskStarted || current.done.includes('first-task'))) return
  writeChecklist(workspaceId, { ...current, enabled: true,
    done: firstTaskStarted ? [...new Set<ChecklistItemId>([...current.done, 'first-task'])] : current.done })
}

/** The steps done: those seen before plus those the member's data shows now. */
export function checklistDone(state: ChecklistState, seen: Iterable<ChecklistItemId>): Set<ChecklistItemId> {
  return new Set<ChecklistItemId>([...state.done, ...seen])
}

export function checklistVisible(state: ChecklistState, done: ReadonlySet<ChecklistItemId> = new Set(state.done)): boolean {
  return state.enabled && !state.dismissed && done.size < CHECKLIST_ITEMS.length
}
