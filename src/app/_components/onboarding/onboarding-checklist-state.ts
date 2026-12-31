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
/** What is left after a workspace's own setup: for its owner, and for someone invited to it. */
const OWNER_ITEMS = [
  { id: 'ws-ai', label: 'Connect the workspace’s AI', href: '/app/settings?section=providers' },
  { id: 'ws-agents', label: 'Add your first agents', href: '/app/agents' },
  { id: 'ws-apps', label: 'Connect the team’s apps', href: '/app/integrations' },
  { id: 'ws-task', label: 'Give the first task', href: '/app/work' },
  { id: 'ws-plan', label: 'Choose a plan', href: '/app/settings?section=workspace&workspace_tab=billing&upgrade=1' },
  { id: 'ws-invite', label: 'Invite your team', href: '/app/settings?section=workspace' },
] as const
const MEMBER_ITEMS = [
  { id: 'my-apps', label: 'Connect your apps', href: '/app/integrations' },
  { id: 'ws-task', label: 'Give an agent your first task', href: '/app/work' },
] as const
export type ChecklistList = 'account' | 'owner' | 'member'
export type ChecklistItem = { id: ChecklistItemId; label: string; href: string }
const LISTS: Record<ChecklistList, readonly ChecklistItem[]> = { account: CHECKLIST_ITEMS, owner: OWNER_ITEMS, member: MEMBER_ITEMS }
/** The steps of a list. Inviting people needs Teams, so other plans leave it out. */
export function checklistItems(list: ChecklistList, canInvite = true): readonly ChecklistItem[] {
  return canInvite ? LISTS[list] : LISTS[list].filter((item) => item.id !== 'ws-invite')
}
export type ChecklistItemId = typeof CHECKLIST_ITEMS[number]['id'] | typeof OWNER_ITEMS[number]['id'] | typeof MEMBER_ITEMS[number]['id']
/** `done` holds only steps the member was seen to finish (never ones they only clicked), so a step stays done once seen. */
export type ChecklistState = { enabled: boolean; dismissed: boolean; tooltipSeen: boolean; done: ChecklistItemId[]; list: ChecklistList }

const key = (workspaceId: string) => `overlay:onboarding-checklist:${workspaceId}`
const EMPTY: ChecklistState = { enabled: false, dismissed: false, tooltipSeen: false, done: [], list: 'account' }

export function parseChecklistState(raw: string | null): ChecklistState {
  try {
    const value = JSON.parse(raw ?? 'null') as (Partial<ChecklistState> & { verified?: boolean }) | null
    if (!value || typeof value !== 'object') return EMPTY
    const ids = new Set<string>(Object.values(LISTS).flat().map((item) => item.id))
    // Before `verified`, a click marked a step done; of those only the first task (set when setup started one) is real.
    const kept = value.verified === true ? ids : new Set<string>(['first-task'])
    return {
      list: value.list === 'owner' || value.list === 'member' ? value.list : 'account',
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
export function enableChecklist(workspaceId: string, firstTaskStarted: boolean, list: ChecklistList = 'account') {
  const current = readChecklist(workspaceId)
  const task: ChecklistItemId = list === 'account' ? 'first-task' : 'ws-task'
  if (current.enabled && (list === 'account' || current.list === list) && (!firstTaskStarted || current.done.includes(task))) return
  writeChecklist(workspaceId, { ...current, enabled: true, list: list === 'account' ? current.list : list,
    done: firstTaskStarted ? [...new Set<ChecklistItemId>([...current.done, task])] : current.done })
}

/** The steps done: those seen before plus those the member's data shows now. */
export function checklistDone(state: ChecklistState, seen: Iterable<ChecklistItemId>): Set<ChecklistItemId> {
  return new Set<ChecklistItemId>([...state.done, ...seen])
}

export function checklistVisible(state: ChecklistState, done: ReadonlySet<ChecklistItemId> = new Set(state.done), canInvite = true): boolean {
  return state.enabled && !state.dismissed && checklistItems(state.list, canInvite).some((item) => !done.has(item.id))
}
