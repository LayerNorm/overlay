'use client'

import { useSyncExternalStore } from 'react'

export type AgentModelChoice = { agentId: string; /** It was moved to the workspace just now. */ moved: boolean }

/** Kept outside React: moving an agent replaces the page it was moved from, and the choice stays open over the next one. */
let choice: AgentModelChoice | null = null
const listeners = new Set<() => void>()

function setChoice(next: AgentModelChoice | null) {
  choice = next
  listeners.forEach((listener) => listener())
}

/** Asks which model a workspace agent should use, now that it can't use its owner's. */
export const openAgentModelChoice = (agentId: string, moved = false) => setChoice({ agentId, moved })
export const closeAgentModelChoice = () => setChoice(null)

export function useAgentModelChoice(): AgentModelChoice | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => choice,
    () => null,
  )
}
