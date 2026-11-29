import type { AgentEnvironmentsClient } from '@overlay/api-client'
import type { ChromeBrowserStatus } from '@overlay/chrome-bridge'

/**
 * Turning "Let agents use this browser" on and off (internal/develop/chrome-extension.md). Connecting needs no typed
 * code: this app creates a single-use code, hands it to the extension it is framed by, and approves only the pending
 * browser whose id and phrase that same extension reported.
 */
export type ChromeBrowserDeps = {
  api: Pick<AgentEnvironmentsClient, 'createEnrollment' | 'list' | 'approve' | 'revoke'>
  bridge: {
    status(): Promise<ChromeBrowserStatus>
    enable(code: string): Promise<ChromeBrowserStatus>
    disable(): Promise<ChromeBrowserStatus>
  }
  workspaceId: string
  wait?: (ms: number) => Promise<void>
}

const ATTEMPTS = 60

export async function connectChromeBrowser(deps: ChromeBrowserDeps): Promise<ChromeBrowserStatus> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const { code } = await deps.api.createEnrollment(deps.workspaceId, undefined, 'browser')
  let status = await deps.bridge.enable(code)
  const pending = status.browser
  if (pending.state !== 'connecting') {
    throw new Error(pending.state === 'off' && pending.error ? pending.error : 'Could not connect this browser.')
  }
  const { environments } = await deps.api.list(deps.workspaceId)
  const match = environments.find((environment) => environment.id === pending.environmentId
    && environment.kind === 'browser' && environment.status === 'pending' && environment.verificationPhrase === pending.phrase)
  if (!match) {
    await deps.bridge.disable()
    throw new Error('Could not confirm this browser. Try again.')
  }
  await deps.api.approve(deps.workspaceId, match.id, { mode: 'none' })
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    status = await deps.bridge.status()
    if (status.browser.state === 'on' && status.browser.online) return status
    if (status.browser.state === 'off') throw new Error(status.browser.error ?? 'Could not connect this browser.')
    await wait(1_000)
  }
  // Approved but not checked in yet: the extension keeps trying, and Settings shows that.
  if (status.browser.state === 'on') return status
  throw new Error('This browser did not finish connecting. Try again.')
}

/** Stops the browser first, so it is off even when removing it on the server fails. */
export async function disconnectChromeBrowser(
  deps: Omit<ChromeBrowserDeps, 'workspaceId' | 'wait'>,
  current: { workspaceId: string; environmentId: string },
): Promise<ChromeBrowserStatus> {
  const status = await deps.bridge.disable()
  await deps.api.revoke(current.workspaceId, current.environmentId)
  return status
}
