import { parseCurrentTab, type CurrentTab } from '@/shared/chat/current-tab'

/**
 * Which tab goes with the next message. A message can only take the tab whose chip is on screen for its own
 * conversation, so nothing is shared that the person cannot see. `scope` is that conversation.
 */
const PREFERENCE_KEY = 'overlay:share-current-tab'
let shown: { scope: string; tab: CurrentTab } | null = null
const removed = new Set<string>()
const listeners = new Set<() => void>()
/** The choice for this session when the browser blocks storage. */
let sessionPreference: boolean | null = null

const changed = () => listeners.forEach((listener) => listener())

export function subscribeCurrentTab(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => { if (event.key === PREFERENCE_KEY) listener() }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

export function isCurrentTabSharingOn(): boolean {
  if (sessionPreference !== null) return sessionPreference
  try { return window.localStorage.getItem(PREFERENCE_KEY) !== 'off' } catch { return true }
}

export function setCurrentTabSharing(on: boolean): void {
  try {
    window.localStorage.setItem(PREFERENCE_KEY, on ? 'on' : 'off')
    sessionPreference = null
  } catch {
    sessionPreference = on
  }
  if (!on) shown = null
  changed()
}

const chatTabScope = (chatId: string | null | undefined) => `chat:${chatId ?? 'new'}`

/** Chats share a tab only with a saved text message sent right away, never a queued one or a picture or video. */
export function chatTabScopeFor(chat: {
  chatId: string | null | undefined; temporary: boolean; generating: boolean; blocked: boolean
}): string | undefined {
  return chat.temporary || chat.generating || chat.blocked ? undefined : chatTabScope(chat.chatId)
}

export const roomTabScope = (conversationId: string) => `room:${conversationId}`

/**
 * A thread shares a tab only when its one other member is an agent Overlay runs. An outside agent never receives the
 * tab, and until the directory has loaded nothing says which kind this one is, so both show no chip.
 */
export function roomTabScopeFor(room: {
  conversationId: string; agent: { name: string; harness?: string } | null
}): string | undefined {
  const harness = room.agent?.harness
  return harness && harness !== 'mcp' ? roomTabScope(room.conversationId) : undefined
}

/** Makes sure the person lets Overlay read tabs, asking if not. Agreeing then also turns on tab sharing, as it says. */
export async function ensureTabConsent(consent: { status(): Promise<boolean>; request(): Promise<boolean> }): Promise<boolean> {
  if (await consent.status()) return true
  const agreed = await consent.request()
  if (agreed) setCurrentTabSharing(true)
  return agreed
}

/** Called by the chip with what it is showing, and with null when it goes away. */
export function setShownTab(scope: string, tab: CurrentTab | null): void {
  if (tab) shown = { scope, tab }
  else if (shown?.scope === scope) shown = null
}

/** The tab a message in this conversation takes with it, exactly as its chip shows it. */
export function shownTab(scope: string | undefined): CurrentTab | null {
  return scope !== undefined && shown?.scope === scope && !removed.has(scope) && isCurrentTabSharingOn() ? shown.tab : null
}

export const isTabRemoved = (scope: string) => removed.has(scope)

/** Leaves the tab out until the next message is sent, even if the person switches tabs. */
export function removeTab(scope: string): void {
  removed.add(scope)
  if (shown?.scope === scope) shown = null
  changed()
}

/** The message was accepted, so the chip returns. A message that failed keeps the person's choice. */
export function tabMessageSent(scope: string | undefined): void {
  if (scope !== undefined && removed.delete(scope)) changed()
}

/** The tab to offer, or null for pages that are never shared: Chrome's own, and Overlay's. */
export function shareableTab(value: unknown, appOrigin: string): CurrentTab | null {
  const tab = parseCurrentTab(value)
  return tab && new URL(tab.url).origin !== appOrigin ? tab : null
}
