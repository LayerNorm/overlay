import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMPUTER_USE_UNTRUSTED,
  computerNameLooksRisky,
  computerToolRequiresApproval,
  computerUseAsks,
  computerUseSchema,
  computerUseText,
  localToolRequestSchema,
  localToolsCapabilitySchema,
} from './index.js'

const accepts = (input: unknown) => computerUseSchema.safeParse(input).success

test('computer_use takes a list of actions and says what one is missing', () => {
  for (const action of [
    { do: 'click', ref: 'e12' },
    { do: 'click', name: 'Send', role: 'button', count: 2, holding: 'cmd' },
    { do: 'click', x: 10, y: 1200, button: 'right' },
    { do: 'type', text: 'Hi\n' },
    { do: 'set', name: 'Title', text: '' },
    { do: 'key', keys: 'cmd+a backspace', ms: 50 },
    { do: 'select', ref: 'e3', option: 'Dark' },
    { do: 'menu', menu: ['File', 'Export…'] },
    { do: 'scroll', direction: 'down' },
    { do: 'drag', path: [{ x: 1, y: 2 }, { x: 3, y: 4 }] },
    { do: 'drag', ref: 'e3', path: [{ x: 3, y: 4 }] },
    { do: 'read', ref: 'e4' },
    { do: 'wait', text: 'Saved' },
  ]) assert.equal(accepts({ app: 'Notes', actions: [action] }), true, JSON.stringify(action))
  for (const input of [{}, { app: 'screen', display: 2, picture: true }, { window: 7, intent: 'Checking the totals' }]) assert.equal(accepts(input), true)
  for (const action of [
    { do: 'click' }, { do: 'click', x: 4 }, { do: 'click', ref: '@s1:e1' }, { do: 'type' }, { do: 'set', text: 'x' }, { do: 'select', ref: 'e1' },
    { do: 'drag', path: [{ x: 1, y: 2 }] }, { do: 'wait' }, { do: 'launch' }, { do: 'click', ref: 'e1', extra: 1 },
  ]) assert.equal(accepts({ app: 'Notes', actions: [action] }), false, JSON.stringify(action))
  assert.equal(accepts({ actions: Array.from({ length: 21 }, () => ({ do: 'wait', ms: 1 })) }), false)
  const missing = computerUseSchema.safeParse({ actions: [{ do: 'click' }] })
  assert.equal(missing.error?.issues[0]?.message, 'click needs ref, name, or x and y.')
})

test('using an app asks; looking, scrolling and waiting do not', () => {
  const asks = (input: unknown) => computerToolRequiresApproval('computer_use', input)
  assert.equal(asks({ app: 'Mail' }), false)
  assert.equal(asks({ actions: [{ do: 'scroll', direction: 'down' }, { do: 'wait', ms: 5 }, { do: 'read', ref: 'e1' }] }), false)
  assert.equal(asks({ actions: [{ do: 'wait', ms: 5 }, { do: 'key', keys: 'return' }] }), true)
  assert.equal(asks({ confirm: true }), true)
  assert.equal(computerUseAsks({ actions: [{ do: 'click', ref: 'e1' }] }, []), true)
})

test('control names that send, buy or delete count as risky', () => {
  for (const name of ['Send', 'Move to Trash', 'Delete', 'Buy Now', 'Post', 'Empty Trash', 'Erase…']) assert.equal(computerNameLooksRisky(name), true, name)
  for (const name of ['Wi-Fi', 'Rename', 'Sender', 'Settings', 'Dark', undefined, 3]) assert.equal(computerNameLooksRisky(name), false, String(name))
})

test('what is on the screen is marked as untrusted for the model', () => {
  assert.equal(computerUseText({ text: 'button "OK" e1' }), `${COMPUTER_USE_UNTRUSTED}\nbutton "OK" e1`)
  assert.equal(computerUseText({}), 'The action failed.')
})

test('a host can advertise computer use, and one from before it can still connect', () => {
  const capability = (features: string[]) => localToolsCapabilitySchema.safeParse({ version: 1, os: 'darwin', features, homeDirectory: '/Users/a' }).success
  assert.equal(capability(['computer_use']), true)
  assert.equal(capability(['screenshot', 'input', 'desktop_ui', 'desktop_ui_window']), true)
  assert.equal(localToolRequestSchema.safeParse({ kind: 'driver', command: 'use', args: { app: 'Notes' } }).success, true)
})
