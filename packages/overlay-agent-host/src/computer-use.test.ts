import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ComputerHelper, HelperEvent } from './computer-helper'
import { ComputerUse, matching } from './computer-use'
import { LocalToolFailure } from './local-tools-errors'

type Node = { depth: number; role: string; name: string; value?: string; states?: string[]; ref?: string }
const button = (name: string, ref: string, states?: string[]): Node => ({ depth: 1, role: 'button', name, ref, ...(states ? { states } : {}) })

/** A Mac with one app. Tests change what it shows and how it answers to actions. */
class FakeHelper implements ComputerHelper {
  readonly calls: Array<{ method: string; args: Record<string, unknown> }> = []
  nodes: Node[] = [button('Save', 'e1'), button('Send', 'e2'), { depth: 1, role: 'text field', name: 'Title', ref: 'e3' }, { depth: 1, role: 'text', name: 'Draft' }]
  act: (args: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>> = () => ({ method: 'control', changed: true })
  onShow: (args: Record<string, unknown>) => void = () => {}
  private listeners: Array<(event: HelperEvent) => void> = []
  onEvent(listener: (event: HelperEvent) => void) { this.listeners.push(listener) }
  send(event: HelperEvent) { for (const listener of this.listeners) listener(event) }
  stop() {}
  window(id = 7) { return { id, app: 'Notes', bundle: 'test.notes', title: id === 7 ? 'Notes' : 'Export', width: 800, height: 600, onScreen: true, others: [] } }
  async call(method: string, args: Record<string, unknown> = {}) {
    this.calls.push({ method, args })
    if (method === 'find') return this.window(args.window as number | undefined)
    if (method === 'look') return {
      ...(args.window ? { window: this.window(args.window as number) } : {}),
      ...(args.controls ? { nodes: this.nodes, hidden: 0, cut: false } : {}),
      ...(args.picture ? { picture: { width: 1280, height: 800, mediaType: 'image/jpeg', imageBase64: 'AAAA' } } : {}),
    }
    if (method === 'act') return await this.act(args)
    if (method === 'show') this.onShow(args)
    if (method === 'list') return { apps: [{ name: 'Notes', active: true, windows: [{ id: 7, title: 'Notes' }] }], displays: 1 }
    return {}
  }
  of(method: string) { return this.calls.filter(call => call.method === method).map(call => call.args) }
}

async function setup() {
  const stateDirectory = await mkdtemp(join(tmpdir(), 'overlay-computer-use-')), helper = new FakeHelper()
  const times = { find: 60, waitText: 60, ask: 60, poll: 5 }
  return { helper, stateDirectory, computer: new ComputerUse({ stateDirectory, helper, times }), again: () => new ComputerUse({ stateDirectory, helper, times }), cleanup: () => rm(stateDirectory, { recursive: true, force: true }) }
}
const failsWith = (code: string) => (error: unknown) => error instanceof LocalToolFailure && error.code === code

test('a call does its actions in order and returns only what changed after the first look', async () => {
  const f = await setup()
  try {
    const first = await f.computer.run({ app: 'notes' })
    assert.match(String(first.text), /"Notes" in Notes, window 7/)
    assert.match(String(first.text), /button "Save" e1/)
    assert.equal(first.imageBase64, undefined)

    f.helper.act = () => { f.helper.nodes = [...f.helper.nodes.filter(node => node.role !== 'text'), { depth: 1, role: 'text', name: 'Saved' }]; return { method: 'control', changed: true } }
    const second = await f.computer.run({ actions: [{ do: 'set', ref: 'e3', text: 'Plan' }, { do: 'click', name: 'save' }] })
    assert.equal(second.success, true)
    assert.match(String(second.text), /1\. set "Title": done\.\n2\. click "save": done\./)
    assert.match(String(second.text), /- text "Draft"\n\+ text "Saved"/)
    assert.doesNotMatch(String(second.text), /button "Save" e1/)
    assert.deepEqual(f.helper.of('act').map(args => (args.action as { ref: string }).ref), ['e3', 'e1'])
    assert.equal(f.helper.of('act').every(args => args.real === false), true)

    // Looking without actions always lists everything.
    assert.match(String((await f.computer.run({})).text), /button "Save" e1/)
  } finally { await f.cleanup() }
})

test('the rest of a list is left when a step fails, and the state still comes back', async () => {
  const f = await setup()
  try {
    const result = await f.computer.run({ app: 'Notes', actions: [{ do: 'click', name: 'Nothing here' }, { do: 'key', keys: 'return' }] })
    assert.equal(result.success, false)
    assert.equal(result.error, 'not_found')
    assert.match(String(result.text), /not done\. There is no control called "Nothing here" here now\. The 1 after it was not done either\./)
    assert.match(String(result.text), /button "Save" e1/)
    assert.equal(f.helper.of('act').length, 0)
  } finally { await f.cleanup() }
})

test('a control that appears a moment later is found by name', async () => {
  const f = await setup()
  try {
    f.helper.act = () => { setTimeout(() => { f.helper.nodes = [...f.helper.nodes, button('Close it', 'e9')] }, 20); return { method: 'control', changed: true } }
    const result = await f.computer.run({ app: 'Notes', actions: [{ do: 'click', ref: 'e1' }, { do: 'click', name: 'Close it' }] })
    assert.equal(result.success, true)
    const acts = f.helper.of('act')
    assert.equal((acts[1]!.action as { ref: string }).ref, 'e9')
    assert.deepEqual(acts.map(act => act.more), [true, undefined], 'only a step with another after it may finish early')
  } finally { await f.cleanup() }
})

test('a name is also found in a window that is only now opening', async () => {
  const f = await setup()
  try {
    const call = f.helper.call.bind(f.helper)
    let open = false
    f.helper.act = () => { setTimeout(() => { open = true }, 15); return { method: 'control', changed: true } }
    f.helper.call = async (method, args = {}) => {
      if (open && method === 'find' && args.app) return f.helper.window(8)
      if (method === 'look' && args.window === 8) return { window: f.helper.window(8), nodes: [button('Export', 'e20')], hidden: 0, cut: false }
      return await call(method, args)
    }
    const result = await f.computer.run({ app: 'Notes', actions: [{ do: 'key', keys: 'cmd+e' }, { do: 'click', name: 'Export' }] })
    assert.equal(result.success, true, String(result.text))
    assert.equal(f.helper.of('act')[1]!.window, 8)
  } finally { await f.cleanup() }
})

test('steps follow a window an action opens, except ones about the old window', async () => {
  const f = await setup()
  try {
    f.helper.act = args => ({ method: 'control', changed: true, ...(args.window === 7 ? { focus: 8 } : {}) })
    const followed = await f.computer.run({ app: 'Notes', actions: [{ do: 'menu', menu: ['File', 'Export…'] }, { do: 'key', keys: 'return' }] })
    assert.equal(followed.success, true)
    assert.deepEqual(f.helper.of('act').map(args => args.window), [7, 8])
    assert.match(String(followed.text), /It opened "Export"\./)
    const left = await f.computer.run({ app: 'Notes', actions: [{ do: 'click', ref: 'e1' }, { do: 'click', ref: 'e2' }] })
    assert.equal(left.error, 'new_window')
  } finally { await f.cleanup() }
})

test('an app that ignores the background gets the real pointer once the person allows it, and is remembered', async () => {
  const f = await setup()
  try {
    f.helper.act = args => ({ method: args.real ? 'pointer' : 'window', changed: args.real === true })
    f.helper.onShow = (args) => { if (args.phase === 'asking') setTimeout(() => f.helper.send('allow'), 5) }
    const steps = [{ do: 'click', x: 5, y: 5 }, { do: 'click', x: 9, y: 9 }, { do: 'click', x: 12, y: 12 }]
    const result = await f.computer.run({ app: 'Notes', actions: steps, task: 't1' })
    assert.equal(result.success, true)
    assert.deepEqual(f.helper.of('act').map(args => args.real), [false, false, true, true])
    assert.equal(f.helper.of('show').filter(args => args.phase === 'asking').length, 1)
    assert.equal(result.imageBase64, 'AAAA', 'coordinates always get a new picture')
    assert.match(await readFile(join(f.stateDirectory, 'local-tools', 'computer-use.json'), 'utf8'), /test\.notes/)

    // Another task asks again, but doesn't try the background first.
    f.helper.calls.length = 0
    await f.again().run({ app: 'Notes', actions: [{ do: 'click', x: 5, y: 5 }], task: 't2' })
    assert.deepEqual(f.helper.of('act').map(args => args.real), [true])
  } finally { await f.cleanup() }
})

test('without the person’s yes, the pointer stays theirs', async () => {
  const f = await setup()
  try {
    const click = { app: 'screen', actions: [{ do: 'click', x: 5, y: 5 }] }
    assert.equal((await f.computer.run(click)).error, 'waiting_for_person')
    f.helper.onShow = (args) => { if (args.phase === 'asking') setTimeout(() => f.helper.send('deny'), 5) }
    assert.equal((await f.computer.run(click)).error, 'full_control_denied')
    assert.equal((await f.computer.run(click)).error, 'full_control_denied')
    assert.equal(f.helper.of('show').filter(args => args.phase === 'asking').length, 2, 'a no is not asked about again')
    assert.equal(f.helper.of('act').length, 0)
    assert.equal((await f.computer.run({ app: 'screen' })).imageBase64, 'AAAA', 'looking needs no permission')
  } finally { await f.cleanup() }
})

test('Stop ends the task for good and tells the thread', async () => {
  const f = await setup()
  try {
    const stopped: string[] = []
    f.computer.onStop(task => stopped.push(task))
    f.helper.act = () => { f.helper.send('stop'); throw new LocalToolFailure('stopped_by_person', 'Stop.') }
    await assert.rejects(f.computer.run({ app: 'Notes', task: 'a', actions: [{ do: 'click', ref: 'e1' }] }), failsWith('stopped_by_person'))
    assert.deepEqual(stopped, ['a'])
    await assert.rejects(f.computer.run({ app: 'Notes', task: 'a' }), failsWith('stopped_by_person'))
    f.helper.act = () => ({ method: 'control', changed: true })
    assert.equal((await f.computer.run({ app: 'Notes', task: 'b' })).success, true)
    await f.computer.end('a')
    assert.equal((await f.computer.run({ app: 'Notes', task: 'a' })).success, true, 'a new message starts a new task')
  } finally { await f.cleanup() }
})

test('the person’s own input pauses the list until they let go', async () => {
  const f = await setup()
  try {
    f.helper.act = () => { setTimeout(() => f.helper.send('resumed'), 5); throw new LocalToolFailure('person_active', 'busy') }
    const result = await f.computer.run({ app: 'Notes', actions: [{ do: 'click', ref: 'e1' }, { do: 'click', ref: 'e2' }] })
    assert.equal(result.error, 'person_active')
    assert.match(String(result.text), /then let go/)
    assert.match(String(result.text), /button "Save" e1/)
  } finally { await f.cleanup() }
})

test('in Ask mode, sending needs confirm', async () => {
  const f = await setup()
  try {
    await f.computer.run({ app: 'Notes' })
    assert.equal((await f.computer.run({ ask: true, actions: [{ do: 'click', ref: 'e2' }] })).error, 'approval_required')
    assert.equal(f.helper.of('act').length, 0)
    assert.equal((await f.computer.run({ ask: true, confirm: true, actions: [{ do: 'click', ref: 'e2' }] })).success, true)
    assert.equal((await f.computer.run({ actions: [{ do: 'click', ref: 'e2' }] })).success, true)
  } finally { await f.cleanup() }
})

test('a window without controls comes back as a picture, and Stop from the app ends a running call', async () => {
  const f = await setup()
  try {
    f.helper.nodes = []
    assert.equal((await f.computer.run({ app: 'Notes' })).imageBase64, 'AAAA')
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 10)
    await assert.rejects(f.computer.run({ actions: [{ do: 'wait', ms: 5_000 }] }, controller.signal))
    assert.equal(f.helper.of('show').some(args => args.stop === true), true)
    assert.match(String((await f.computer.run({ task: 'new' })).text), /Notes \(in front\): "Notes" \(window 7\)/)
  } finally { await f.cleanup() }
})

test('names match the same, then the start, then anywhere, and enabled controls first', () => {
  const nodes = [button('Save As…', 'e1'), button('Save', 'e2', ['disabled']), button('Save', 'e3'), button('Don’t Save', 'e4')]
  const refs = (name: string, role?: string) => matching(nodes, name, role).map(node => node.ref)
  assert.deepEqual(refs('save'), ['e3'])
  assert.deepEqual(refs('Save As'), ['e1'])
  assert.deepEqual(refs('don’t'), ['e4'])
  assert.deepEqual(refs('save', 'checkbox'), [])
})
