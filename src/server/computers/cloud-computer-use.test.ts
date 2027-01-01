import assert from 'node:assert/strict'
import test from 'node:test'
import type { ComputerUseAction } from '@layernorm/overlay-agent-bridge-protocol'
import { cloudDriverActions, cloudKeys, runCloudComputerUse } from './cloud-computer-use'

test('keys use the names Linux knows', () => {
  assert.deepEqual(cloudKeys('cmd+a backspace'), ['ctrl+a', 'BackSpace'])
  assert.deepEqual(cloudKeys('shift+page_down f5 cmd++ x'), ['shift+Next', 'F5', 'ctrl+plus', 'x'])
})

test('one action can take several driver commands', () => {
  assert.deepEqual(cloudDriverActions({ do: 'type', x: 4.6, y: 2, text: 'hi' }), [{ command: 'click', x: 5, y: 2 }, { command: 'type', text: 'hi' }])
  assert.ok('problem' in cloudDriverActions({ do: 'click', ref: 'e1' }))
  assert.ok('problem' in cloudDriverActions({ do: 'menu', menu: ['File'] }))
})

test('a list goes to the computer once, and the answer says where it stopped', async () => {
  const sent: Array<Record<string, unknown>> = []
  const screen = { image: new Uint8Array([1]), width: 1280, height: 800 }
  const run = (reply: Record<string, unknown>) => async (command: string, args: Record<string, unknown>) => { sent.push({ command, ...args }); return { ...screen, ...reply } }
  const actions: ComputerUseAction[] = [{ do: 'type', x: 1, y: 2, text: 'hi' }, { do: 'click', x: 9, y: 9 }, { do: 'key', keys: 'return' }]

  const all = await runCloudComputerUse({ actions }, { ask: false, run: run({ done: 4, failure: null }) })
  assert.equal(all.success, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.confirm, true, 'Auto never holds a click')
  assert.match(all.text, /1\. type: done\.\n2\. click: done\.\n3\. key: done\./)

  const held = await runCloudComputerUse({ actions }, { ask: true, run: run({ done: 2, failure: { code: 'approval_required', message: 'Ask first.' } }) })
  assert.equal(held.error, 'approval_required')
  assert.match(held.text, /1\. type: done\.\n2\. click: not done\. Ask first\. The 1 after it was not done either\./)
  assert.equal(held.image, screen.image)

  const named = await runCloudComputerUse({ actions: [actions[1]!, { do: 'click', name: 'Save' }] }, { ask: false, run: run({ done: 1, failure: null }) })
  assert.equal(named.success, false)
  assert.match(named.text, /1\. click: done\.\n2\. click: not done\. A cloud Computer has no list of controls/)
})
