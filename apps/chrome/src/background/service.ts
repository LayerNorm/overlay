import { connectDesktop, disconnectDesktop } from './desktop'
import { APP_ORIGIN } from '../config'
import { CONSENT_VERSION, hasConsent } from '../consent'
import type { BrowserState } from '../messages'
import { MAX_LOCAL_TOOL_RESULT_BYTES, type BrowserCapabilities, type LocalToolCall, type LocalToolOutcome } from '../protocol'
import { endAll, runBrowserCall } from './control'
import { DeviceClient, DeviceRequestError, createDeviceKey, enroll } from './device'
import { deleteKey, readKey, readLocal, readSession, writeKey, writeLocal } from './store'

const POLL_WAIT_MS = 20_000
const HEARTBEAT_MS = 15_000
const APPROVAL_WAIT_MS = 3 * 60_000
const APPROVAL_POLL_MS = 1_000
/** The server renews a credential for this long after it ran out. */
const RENEWABLE_MS = 30 * 24 * 60 * 60_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const http = (url: string, init: RequestInit) => fetch(url, { ...init, cache: 'no-store', redirect: 'error' })

let loop: AbortController | null = null
let connecting: { phrase: string; environmentId: string } | null = null
let attempt = 0
let lastError: string | undefined
let online = false

async function describeBrowser(): Promise<{ name: string; capabilities: BrowserCapabilities }> {
  const { os } = await chrome.runtime.getPlatformInfo()
  const label = ({ mac: 'macOS', win: 'Windows', linux: 'Linux', cros: 'ChromeOS' } as Record<string, string>)[os] ?? os
  return {
    name: `Chrome on ${label}`,
    capabilities: {
      protocolVersion: 1, browserTools: { version: 1, browser: 'chrome', os },
      hostVersion: chrome.runtime.getManifest().version, platform: label,
    },
  }
}

export async function browserState(): Promise<BrowserState> {
  if (connecting) return { state: 'connecting', ...connecting }
  const { connection, turnedOff } = await readLocal()
  if (connection?.origin === APP_ORIGIN) {
    const idle = (await readSession()).active === null
    return { state: 'on', workspaceId: connection.workspaceId, environmentId: connection.environmentId, online, ...(idle ? { idle: true } : {}) }
  }
  return { state: 'off', ...(lastError ? { error: lastError } : {}), ...(!turnedOff && await hasConsent() ? { autoConnect: true } : {}) }
}

/** Starts connecting with a single-use code and returns once there is a phrase for the app to match and approve. */
export async function enableBrowser(code: string): Promise<BrowserState> {
  await disableBrowser()
  await writeLocal({ turnedOff: false })
  const mine = ++attempt
  // Checked after taking `attempt`: taking consent back changes it, which ends this.
  if (!(await hasConsent())) {
    lastError = 'Agree to let Overlay read your tabs first.'
    return await browserState()
  }
  try {
    const { key, publicKey } = await createDeviceKey()
    const { name, capabilities } = await describeBrowser()
    const pending = await enroll({ origin: APP_ORIGIN, code, name, capabilities, key, publicKey, fetch: http })
    if (mine !== attempt) return await browserState()
    connecting = { phrase: pending.phrase, environmentId: pending.environmentId }
    void (async () => {
      const until = Date.now() + APPROVAL_WAIT_MS
      while (mine === attempt && Date.now() < until) {
        const connection = await pending.issue()
        if (connection && mine === attempt) {
          await writeKey(key)
          await writeLocal({ connection })
          connecting = null
          startLoop()
          return
        }
        await sleep(APPROVAL_POLL_MS)
      }
      throw new Error('approval timed out')
    })().catch(() => {
      if (mine !== attempt) return
      connecting = null
      lastError = 'This browser was not approved. Try again.'
    })
  } catch {
    if (mine === attempt) lastError = 'Could not connect this browser. Try again.'
  }
  return await browserState()
}

/**
 * Stops everything at once and forgets the credential and key. The app also removes the browser on the server.
 * `byPerson` also keeps it off until they turn it on themselves.
 */
export async function disableBrowser(byPerson = false): Promise<void> {
  attempt++
  connecting = null
  lastError = undefined
  online = false
  disconnectDesktop()
  loop?.abort()
  loop = null
  await writeLocal({ connection: null, ...(byPerson ? { turnedOff: true } : {}) })
  await deleteKey()
  await endAll()
}

/** Saves the person's answer. Anything but agreeing also turns browser control off at once. */
export async function setConsent(agreed: boolean): Promise<void> {
  await writeLocal({ consent: { version: CONSENT_VERSION, agreed } })
  if (agreed) startLoop()
  else await disableBrowser()
}

/** One at a time: every call uses the same tabs and the same Stop. */
let queue: Promise<void> = Promise.resolve()

async function runCall(client: DeviceClient, call: LocalToolCall, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  let outcome: LocalToolOutcome
  if (call.request.kind !== 'browser') {
    outcome = { ok: false, error: { code: 'unsupported', message: 'This is a browser. It cannot run anything else.' } }
  } else if (!(await hasConsent())) {
    outcome = { ok: false, error: { code: 'browser_off', message: 'The person has not agreed to let Overlay read their tabs. Do not retry. Tell them.' } }
  } else if (Date.now() >= call.deadlineAt) {
    outcome = { ok: false, error: { code: 'expired', message: 'The request was too old to start.' } }
  } else {
    outcome = await runBrowserCall(call.request, call.deadlineAt)
  }
  if (new TextEncoder().encode(JSON.stringify(outcome)).byteLength > MAX_LOCAL_TOOL_RESULT_BYTES) {
    outcome = { ok: false, error: { code: 'result_too_large', message: 'The page is too large to send back.' } }
  }
  await client.answer(call.callId, outcome).catch(() => undefined)
}

/** Keeps this browser online and takes its calls. The alarm in `index.ts` restarts it if Chrome stopped the worker. */
export function startLoop(): void {
  if (loop) return
  const controller = new AbortController()
  loop = controller
  void run(controller.signal)
    .catch(() => undefined)
    .finally(() => { if (loop === controller) { loop = null; online = false } })
}

async function run(signal: AbortSignal): Promise<void> {
  const [{ connection }, key] = await Promise.all([readLocal(), readKey()])
  // A build for another server (a preview, say) never uses this one's credential.
  if (!connection || !key || connection.origin !== APP_ORIGIN || signal.aborted || !(await hasConsent())) return
  const client = new DeviceClient({
    connection, key, fetch: http,
    onRenewed: async (renewed) => { if (!signal.aborted) await writeLocal({ connection: renewed }) },
  })
  const { capabilities } = await describeBrowser()
  let registered = false
  let lastBeat = 0
  let failures = 0
  while (!signal.aborted) {
    try {
      if (!registered) {
        await client.updateCapabilities(capabilities)
        registered = true
      }
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        await client.heartbeat()
        lastBeat = Date.now()
      }
      online = true
      void connectDesktop(connection.environmentId, connection.workspaceId, signal, run => { queue = queue.then(run).catch(() => undefined) })
      failures = 0
      const calls = await client.poll(POLL_WAIT_MS, AbortSignal.any([signal, AbortSignal.timeout(POLL_WAIT_MS + 15_000)]))
      // Runs alongside the loop, which keeps this browser online while a call waits for the person.
      for (const call of calls) queue = queue.then(() => runCall(client, call, signal)).catch(() => undefined)
    } catch (error) {
      if (signal.aborted) return
      online = false
      if (error instanceof DeviceRequestError && error.revoked) {
        // Unused for so long that it ran out is not a choice. Anything else means it was removed in Settings.
        const saved = (await readLocal()).connection
        await disableBrowser(!saved || error.code === 'environment_unavailable' || saved.expiresAt > Date.now() - RENEWABLE_MS)
        lastError = 'This browser was disconnected.'
        return
      }
      await sleep(Math.min(30_000, 1_000 * 2 ** Math.min(failures++, 5)))
    }
  }
}
