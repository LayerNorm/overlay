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
    /** `byPerson`: it stays off until they turn it on. */
    disable(byPerson?: boolean): Promise<ChromeBrowserStatus>
  }
  workspaceId: string
  wait?: (ms: number) => Promise<void>
}

const ATTEMPTS = 60
/** Held while connecting. Connecting replaces the browser's last connection, so two at once would undo each other. */
export const CONNECT_LOCK = 'overlay:chrome-browser'

export async function connectChromeBrowser(deps: ChromeBrowserDeps): Promise<ChromeBrowserStatus> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const { code } = await deps.api.createEnrollment(deps.workspaceId, undefined, 'browser')
  const attempt: { environmentId?: string; notABrowser?: boolean } = {}
  try {
    return await finishConnecting(deps, code, attempt, wait)
  } catch (error) {
    await undoConnecting(deps, attempt)
    throw error
  }
}

async function finishConnecting(
  deps: ChromeBrowserDeps, code: string, attempt: { environmentId?: string; notABrowser?: boolean }, wait: (ms: number) => Promise<void>,
): Promise<ChromeBrowserStatus> {
  let status = await deps.bridge.enable(code)
  const pending = status.browser
  if (pending.state !== 'connecting') {
    throw new Error(pending.state === 'off' && pending.error ? pending.error : 'Could not connect this browser.')
  }
  attempt.environmentId = pending.environmentId
  const { environments } = await deps.api.list(deps.workspaceId)
  const listed = environments.find((environment) => environment.id === pending.environmentId)
  attempt.notABrowser = listed !== undefined && listed.kind !== 'browser'
  if (listed?.kind !== 'browser' || listed.status !== 'pending' || listed.verificationPhrase !== pending.phrase) {
    throw new Error('Could not confirm this browser. Try again.')
  }
  await deps.api.approve(deps.workspaceId, listed.id, { mode: 'none' })
  for (let check = 0; check < ATTEMPTS; check++) {
    status = await deps.bridge.status()
    if (status.browser.state === 'on' && status.browser.online) return status
    if (status.browser.state === 'off') throw new Error(status.browser.error ?? 'Could not connect this browser.')
    await wait(1_000)
  }
  // Approved but not checked in yet: the extension keeps trying, and Settings shows that.
  if (status.browser.state === 'on') return status
  throw new Error('This browser did not finish connecting. Try again.')
}

/**
 * Leaves nothing half connected: a browser that never finishes still counts toward the workspace's limit. The server
 * also drops one nobody approved, in case this cannot reach it. Never throws, so the person sees what really failed.
 */
async function undoConnecting(deps: ChromeBrowserDeps, attempt: { environmentId?: string; notABrowser?: boolean }): Promise<void> {
  const none = () => undefined
  // When the extension's answer was lost, it may still have registered.
  const environmentId = attempt.environmentId ?? await deps.bridge.status().then(({ browser }) =>
    browser.state === 'connecting' || (browser.state === 'on' && browser.workspaceId === deps.workspaceId) ? browser.environmentId : undefined, none)
  await deps.bridge.disable().catch(none)
  if (environmentId && !attempt.notABrowser) await deps.api.revoke(deps.workspaceId, environmentId).catch(none)
}

/**
 * Connects this browser to the workspace the person is in, without them turning it on: agreeing in the side panel said
 * it would. `inUse` is whether this is the panel they are working in: only that one may take the connection from another
 * workspace, or panels in two windows would keep taking it from each other. Leaves it alone when the extension does not offer that (they turned it off, did not agree, or have an older
 * version) and while an agent is using it.
 */
export async function keepChromeBrowserConnected(deps: ChromeBrowserDeps, inUse: boolean): Promise<void> {
  const { browser } = await deps.bridge.status()
  if (inUse && browser.state === 'on' && browser.idle && browser.workspaceId !== deps.workspaceId) {
    // Already off in the extension if removing it on the server fails, so connecting again still works.
    await disconnectChromeBrowser(deps, browser, false).catch(() => undefined)
  } else if (browser.state !== 'off' || !browser.autoConnect) return
  await connectChromeBrowser(deps)
}

/** Stops the browser first, so it is off even when removing it on the server fails. */
export async function disconnectChromeBrowser(
  deps: Omit<ChromeBrowserDeps, 'workspaceId' | 'wait'>,
  current: { workspaceId: string; environmentId: string },
  byPerson = true,
): Promise<ChromeBrowserStatus> {
  const status = await deps.bridge.disable(byPerson)
  await deps.api.revoke(current.workspaceId, current.environmentId)
  return status
}
