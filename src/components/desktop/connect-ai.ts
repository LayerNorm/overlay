'use client'

import { useSyncExternalStore } from 'react'

export type ConnectAiRequest = {
  /** The agent on screen, which always switches to the AI that was connected. */
  agentId?: string
  /** A chat or automation with a model of its own: what it should use now. */
  onModel?(modelId: string): void
}

/** Kept outside React, so the dialog stays open while the page under it changes with the new connection. */
let request: ConnectAiRequest | null = null
const listeners = new Set<() => void>()

function set(next: ConnectAiRequest | null) {
  request = next
  listeners.forEach((listener) => listener())
}

/** Opens "Connect your AI" over the page: a plan the person already pays for, or a key kept on this computer. */
export const openConnectAi = (next: ConnectAiRequest = {}) => set(next)
export const closeConnectAi = () => set(null)

export function useConnectAiRequest(): ConnectAiRequest | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => request,
    () => null,
  )
}
