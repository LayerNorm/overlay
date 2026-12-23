import { useSyncExternalStore } from 'react'

type Tab = 'agents' | 'chats'
const counts: Record<Tab, number> = { agents: 0, chats: 0 }
const listeners = new Set<() => void>()

/** Each list says how many of its rows are unread; the tab bar shows it. */
export function setTabUnread(tab: Tab, count: number): void {
  if (counts[tab] === count) return
  counts[tab] = count
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useTabUnread(tab: Tab): number {
  return useSyncExternalStore(subscribe, () => counts[tab])
}
