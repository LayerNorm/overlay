import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChromeBrowserState, ChromeBrowserStatus } from '@overlay/chrome-bridge'
import { connectChromeBrowser, disconnectChromeBrowser, type ChromeBrowserDeps } from './chrome-browser-connection'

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
    assert.deepEqual(log, ['code:browser', 'disable'])
  }
})

test('turning it off stops the browser before removing it from the workspace it is connected to', async () => {
  const { deps, log } = setup(pending)
  await disconnectChromeBrowser(deps, { workspaceId: 'ws-other', environmentId: 'env-1' })
  assert.deepEqual(log, ['disable', 'revoke:ws-other:env-1'])
})
