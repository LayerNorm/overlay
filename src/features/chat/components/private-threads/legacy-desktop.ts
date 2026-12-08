import type { UIMessage } from 'ai'
import type { Input } from '@overlay/desktop-bridge'

/**
 * Overlay Desktop 0.8.0 and earlier have no `localThreadPages`: opening a thread returns every message, and each turn
 * sends them all back, up to 2,000. Delete this file, and every `paged` check in this folder and in
 * `useLocalThreads.ts`, once the minimum supported desktop app has `localThreadPages`.
 */
export function legacyTurnMessages(messages: readonly UIMessage[]) {
  return { messages: messages as unknown as Extract<Input<'localThreads.send'>, { messages: unknown }>['messages'] }
}
