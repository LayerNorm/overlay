'use client'

import { useSyncExternalStore } from 'react'

// Published by NeedsYouHost, which already watches what waits on the person, so the sidebar needs no second query.
let count = 0
const listeners = new Set<() => void>()

export function publishNeedsYouCount(next: number): void {
  if (next === count) return
  count = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** How many things wait for the signed-in person's answer in the active workspace. */
export function useNeedsYouCount(): number {
  return useSyncExternalStore(subscribe, () => count, () => 0)
}
