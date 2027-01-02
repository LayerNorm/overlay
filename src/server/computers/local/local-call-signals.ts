import 'server-only'

import { ConvexClient } from 'convex/browser'
import { makeFunctionReference } from 'convex/server'
import { resolveConvexUrl } from '@/server/database/convex-url'
import { deploymentEnv } from '@/server/env/deployment-env'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import type { LocalCallSignals, LocalCallState } from './LocalComputerService'

const IDLE_CLOSE_MS = 30_000
const callState = makeFunctionReference<'query', Record<string, unknown>, LocalCallState | null>('agents/localToolCalls:getByServer')
const nextPending = makeFunctionReference<'query', Record<string, unknown>, string | null>('agents/localToolCalls:nextPendingByServer')

/**
 * Convex tells this server the moment a call for someone's computer is added or answered, over one connection that
 * closes when nothing waits. Without it a wait checks by itself every moment, as it did before.
 */
export class ConvexLocalCallSignals implements LocalCallSignals {
  private client: ConvexClient | null = null
  private watching = 0
  private closing: NodeJS.Timeout | null = null

  watchCall(input: { workspaceId: string; callId: string }, heard: (state: LocalCallState | null) => void, lost: () => void) {
    return this.watch(callState, input, heard, lost)
  }

  watchPending(input: { workspaceId: string; environmentId: string }, heard: () => void, lost: () => void) {
    return this.watch(nextPending, input, (callId) => { if (callId) heard() }, lost)
  }

  private watch<T>(query: ReturnType<typeof makeFunctionReference<'query', Record<string, unknown>, T>>, args: Record<string, unknown>, heard: (value: T) => void, lost: () => void): () => void {
    const { url } = resolveConvexUrl(deploymentEnv())
    if (!url || typeof WebSocket === 'undefined') { lost(); return () => {} }
    if (this.closing) clearTimeout(this.closing)
    this.client ??= new ConvexClient(url, { unsavedChangesWarning: false, logger: false })
    this.watching++
    const stop = this.client.onUpdate(query, { ...args, serverSecret: getInternalApiSecret() }, heard as never, lost)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      stop()
      if (--this.watching > 0) return
      this.closing = setTimeout(() => { void this.client?.close(); this.client = null }, IDLE_CLOSE_MS)
      this.closing.unref?.()
    }
  }
}
