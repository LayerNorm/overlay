'use client'

import { useSyncExternalStore } from 'react'

export type NeedsYouStatus = {
  /** How many things wait for the signed-in person's answer in the active workspace. */
  count: number
  /** None of them is on screen, so Work offers them instead. */
  away: boolean
  /** Brings the card back. */
  reopen(): void
}

// Published by NeedsYouHost, which already watches what waits on the person, so the sidebar and Work need no second query.
const NONE: NeedsYouStatus = { count: 0, away: false, reopen: () => {} }
let status = NONE
const listeners = new Set<() => void>()

export function publishNeedsYou(next: NeedsYouStatus | null): void {
  status = next ?? NONE
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNeedsYouStatus(): NeedsYouStatus {
  return useSyncExternalStore(subscribe, () => status, () => NONE)
}
