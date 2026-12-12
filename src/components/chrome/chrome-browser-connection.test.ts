import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChromeBrowserState, ChromeBrowserStatus } from '@overlay/chrome-bridge'
import { connectChromeBrowser, disconnectChromeBrowser, keepChromeBrowserConnected, type ChromeBrowserDeps } from './chrome-browser-connection'

const status = (browser: ChromeBrowserState): ChromeBrowserStatus => ({ browser, sites: [] })
const pending = { id: 'env-1', kind: 'browser', status: 'pending', verificationPhrase: 'amber-birch-cedar' }

function setup(environment: Record<string, unknown>) {
  const log: string[] = []
  const deps = {
    workspaceId: 'ws-1', wait: async () => undefined,
    api: {
      createEnrollment: async (_workspace: string, _init: unknown, kind: string) => { log.push(`code:${kind}`); return { code: 'code' } },
      list: async () => ({ environments: [environment] }),
      approve: async (_workspace: string, id: string, grant: { mode: string }) => { log.push(`approve:${id}:${grant.mode}`) },
      revoke: async (workspace: string, id: string) => { log.push(`revoke:${workspace}:${id}`) },
    },
    bridge: {
      status: async () => status({ state: 'on', workspaceId: 'ws-1', environmentId: 'env-1', online: true }),
      enable: async () => status({ state: 'connecting', phrase: 'amber-birch-cedar', environmentId: 'env-1' }),
      disable: async () => { log.push('disable'); return status({ state: 'off' }) },
    },
  } as unknown as ChromeBrowserDeps
  return { deps, log }
}

test('connecting approves the browser this extension reported, with no folders', async () => {
  const { deps, log } = setup(pending)
  assert.equal((await connectChromeBrowser(deps)).browser.state, 'on')
  assert.deepEqual(log, ['code:browser', 'approve:env-1:none'])
})

test('connecting waits until the browser has checked in', async () => {
  const { deps } = setup(pending)
  let asked = 0
  deps.bridge.status = async () => status({ state: 'on', workspaceId: 'ws-1', environmentId: 'env-1', online: ++asked > 2 })
  const connected = (await connectChromeBrowser(deps)).browser
  assert.equal(connected.state === 'on' && connected.online, true)
  assert.equal(asked, 3)
})

test('anything that does not match exactly is never approved, and the extension is turned off again', async () => {
  for (const change of [{ id: 'env-2' }, { verificationPhrase: 'other-words-here' }, { kind: 'local' }, { status: 'online' }]) {
    const { deps, log } = setup({ ...pending, ...change })
    await assert.rejects(connectChromeBrowser(deps), /Could not confirm/)
    // Never removes something that is not this browser, such as a Mac.
    assert.deepEqual(log, ['code:browser', 'disable', ...('kind' in change ? [] : ['revoke:ws-1:env-1'])])
  }
})

test('any failure after the code is used turns the extension off, removes the browser and keeps the real error', async () => {
  const failures: Array<[string, (deps: ChromeBrowserDeps) => void]> = [
    ['list failed', (deps) => { deps.api.list = async () => { throw new Error('list failed') } }],
    ['approve failed', (deps) => { deps.api.approve = async () => { throw new Error('approve failed') } }],
    ['not approved', (deps) => { deps.bridge.status = async () => status({ state: 'off', error: 'not approved' }) }],
    ['did not finish connecting', (deps) => {
      deps.bridge.status = async () => status({ state: 'connecting', phrase: 'amber-birch-cedar', environmentId: 'env-1' })
    }],
  ]
  for (const [message, breakIt] of failures) {
    const { deps, log } = setup(pending)
    breakIt(deps)
    await assert.rejects(connectChromeBrowser(deps), new RegExp(message))
    assert.deepEqual(log.slice(-2), ['disable', 'revoke:ws-1:env-1'], message)
  }
})

test('a lost answer still removes what the extension registered, and a failed cleanup never hides the error', async () => {
  const { deps, log } = setup(pending)
  deps.bridge.enable = async () => { throw new Error('no answer') }
  deps.bridge.status = async () => status({ state: 'connecting', phrase: 'amber-birch-cedar', environmentId: 'env-1' })
  await assert.rejects(connectChromeBrowser(deps), /no answer/)
  assert.deepEqual(log, ['code:browser', 'disable', 'revoke:ws-1:env-1'])
  deps.bridge.disable = async () => { throw new Error('cleanup') }
  deps.api.revoke = async () => { throw new Error('cleanup') }
  await assert.rejects(connectChromeBrowser(deps), /no answer/)
})

test('turning it off stops the browser before removing it from the workspace it is connected to', async () => {
  const { deps, log } = setup(pending)
  await disconnectChromeBrowser(deps, { workspaceId: 'ws-other', environmentId: 'env-1' })
  assert.deepEqual(log, ['disable', 'revoke:ws-other:env-1'])
})

test('the side panel connects the browser by itself only when the extension says the person agreed to that', async () => {
  const run = async (first: ChromeBrowserState, inUse = true) => {
    const { deps, log } = setup(pending)
    const later = deps.bridge.status
    let asked = 0
    deps.bridge.status = async () => asked++ ? later() : status(first)
    await keepChromeBrowserConnected(deps, inUse)
    return log
  }
  const connects = ['code:browser', 'approve:env-1:none']
  assert.deepEqual(await run({ state: 'off', autoConnect: true }), connects)
  assert.deepEqual(await run({ state: 'off' }), [])
  assert.deepEqual(await run({ state: 'connecting', phrase: 'x', environmentId: 'env-1' }), [])
  // It follows the person to another workspace, but never while an agent is using it.
  const elsewhere = { state: 'on', workspaceId: 'ws-2', environmentId: 'env-2', online: true } as const
  assert.deepEqual(await run({ ...elsewhere, idle: true }), ['disable', 'revoke:ws-2:env-2', ...connects])
  assert.deepEqual(await run(elsewhere), [])
  // A panel in another window, on another workspace, never takes it back by itself.
  assert.deepEqual(await run({ ...elsewhere, idle: true }, false), [])
  assert.deepEqual(await run({ state: 'off', autoConnect: true }, false), connects)
  assert.deepEqual(await run({ ...elsewhere, workspaceId: 'ws-1', idle: true }), [])
})

test('only the person turning it off keeps it off', async () => {
  const { deps } = setup(pending)
  const kept: unknown[] = []
  deps.bridge.disable = async (byPerson) => { kept.push(byPerson); return status({ state: 'off' }) }
  await disconnectChromeBrowser(deps, { workspaceId: 'ws-1', environmentId: 'env-1' })
  await disconnectChromeBrowser(deps, { workspaceId: 'ws-1', environmentId: 'env-1' }, false)
  assert.deepEqual(kept, [true, false])
})
