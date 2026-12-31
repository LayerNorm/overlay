import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMPUTER_UI_UNTRUSTED,
  computerActionRequiresApproval,
  computerToolInputSchema,
  computerToolRequiresApproval,
  computerUiFields,
  computerUiNameLooksRisky,
  computerUiText,
  computerUiVariants,
  localToolRequestSchema,
  localToolsCapabilitySchema,
} from './index.js'

const ref = '@s8f3k2p9:e12'

test('computer_ui accepts each action with only its own fields', () => {
  for (const input of [
    { action: 'snapshot', app: 'Finder' },
    { action: 'snapshot', windowId: 'w-4521', skeleton: true },
    { action: 'snapshot', root: ref },
    { action: 'find', app: 'Mail', role: 'button', name: 'Send', exact: true },
    { action: 'click', ref },
    { action: 'type', ref, text: 'Quarterly notes' },
    { action: 'set_value', ref, value: 'Report.pdf' },
    { action: 'select', ref, option: 'Dark' },
    { action: 'toggle', ref, confirm: true },
    { action: 'expand', ref },
    { action: 'collapse', ref },
    { action: 'scroll', ref, direction: 'down', amount: 3 },
    { action: 'press', keys: 'return' },
    { action: 'apps' },
    { action: 'windows', app: 'Finder' },
    { action: 'focus', app: 'Finder' },
    { action: 'launch', app: 'System Settings' },
    { action: 'screenshot', app: 'Preview' },
    { action: 'click_at', windowId: 'w-516', x: 0, y: 1200 },
    { action: 'scroll_at', windowId: 'w-516', x: 5, y: 5, direction: 'down', amount: 3 },
    { action: 'drag_at', windowId: 'w-516', x: 5, y: 900, toX: 5, toY: 100 },
    { action: 'type_in', windowId: 'w-516', text: 'hi\n' },
    { action: 'press_in', windowId: 'w-516', keys: 'cmd+a' },
  ]) assert.equal(computerUiVariants.safeParse(input).success, true, JSON.stringify(input))

  for (const input of [
    { action: 'click', ref: '@e12' },
    { action: 'click', ref: 'e12' },
    { action: 'click', ref, x: 10 },
    { action: 'find', app: 'Mail' },
    { action: 'focus' },
    { action: 'snapshot', root: ref, surface: 'menu' },
    { action: 'type', ref, text: 'x'.repeat(10_001) },
    { action: 'press', keys: '' },
    { action: 'screenshot' },
    { action: 'click_at', windowId: 'w-516', x: 1.5, y: 2 },
    { action: 'click_at', x: 1, y: 2 },
    { action: 'scroll_at', windowId: 'w-516', x: 5, y: 5, amount: 3 },
    { action: 'drag_at', windowId: 'w-516', x: 5, y: 900 },
    { action: 'type_in', text: 'hi' },
    { action: 'type_in', windowId: 'w-516', text: 'x'.repeat(1001) },
  ]) assert.equal(computerUiVariants.safeParse(input).success, false, JSON.stringify(input))

  const schema = computerToolInputSchema(computerUiFields, computerUiVariants)
  assert.equal(schema.safeParse({ action: 'click', ref, text: 'hi' }).success, false)
})

test('typing, keys and confirmed clicks on the Mac wait for the person', () => {
  const cases: Array<[unknown, boolean]> = [
    [{ action: 'type', ref, text: 'hi' }, true],
    [{ action: 'set_value', ref, value: 'hi' }, true],
    [{ action: 'press', keys: 'cmd+s' }, true],
    [{ action: 'click', ref, confirm: true }, true],
    [{ action: 'select', ref, option: 'Delete', confirm: true }, true],
    [{ action: 'toggle', ref, confirm: true }, true],
    [{ action: 'click', ref }, false],
    [{ action: 'click_at', windowId: 'w-1', x: 1, y: 1 }, false],
    [{ action: 'click_at', windowId: 'w-1', x: 1, y: 1, confirm: true }, true],
    [{ action: 'drag_at', windowId: 'w-1', x: 1, y: 1, toX: 2, toY: 2 }, false],
    [{ action: 'drag_at', windowId: 'w-1', x: 1, y: 1, toX: 2, toY: 2, confirm: true }, true],
    [{ action: 'scroll_at', windowId: 'w-1', x: 1, y: 1, direction: 'up', amount: 1 }, false],
    [{ action: 'type_in', windowId: 'w-1', text: 'hi' }, true],
    [{ action: 'press_in', windowId: 'w-1', keys: 'return' }, true],
    [{ action: 'screenshot', app: 'Finder' }, false],
    [{ action: 'toggle', ref }, false],
    [{ action: 'snapshot', app: 'Finder' }, false],
    [{ action: 'scroll', ref, direction: 'down', amount: 2 }, false],
    [{ action: 'launch', app: 'Mail' }, false],
  ]
  for (const [input, expected] of cases) {
    assert.equal(computerActionRequiresApproval('computer_ui', input), expected, JSON.stringify(input))
    assert.equal(computerToolRequiresApproval('computer_ui', input), expected, JSON.stringify(input))
  }
})

test('control names that send, buy or delete count as risky', () => {
  for (const name of ['Send', 'Move to Trash', 'Delete', 'Buy Now', 'Post', 'Empty Trash', 'Erase…']) {
    assert.equal(computerUiNameLooksRisky(name), true, name)
  }
  for (const name of ['Wi-Fi', 'Rename', 'Sender', 'Settings', 'Dark', undefined, 3]) {
    assert.equal(computerUiNameLooksRisky(name), false, String(name))
  }
})

test('trees are marked as untrusted for the model; actions are not', () => {
  assert.equal(computerUiText('snapshot', { text: 'button "OK" @s1:e1' }).startsWith(COMPUTER_UI_UNTRUSTED), true)
  assert.equal(computerUiText('find', { text: '' }).startsWith(COMPUTER_UI_UNTRUSTED), true)
  assert.match(computerUiText('click', {}), /Take a snapshot/)
})

test('a host can advertise the desktop_ui feature and receive the ui command', () => {
  assert.equal(localToolsCapabilitySchema.safeParse({ version: 1, os: 'darwin', features: ['desktop_ui', 'desktop_ui_window'], homeDirectory: '/Users/a' }).success, true)
  assert.equal(localToolRequestSchema.safeParse({ kind: 'driver', command: 'ui', args: { action: 'apps' } }).success, true)
})
