import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { OVERLAY_AGENT_PROTOCOL_VERSION, localToolCallSchema, type LocalToolRequest } from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolExecutor } from './local-tools'
import { SharedDesktopUi } from './local-tools-desktop-ui'
import type { MacWindowInput } from './local-tools-macos'

const posixOnly = process.platform === 'win32' ? 'the fake agent-desktop is a POSIX shell script' : false

/**
 * A fake agent-desktop: it records each call's arguments, stdin and environment, and answers with the JSON saved for
 * that command (and its exit code), so the tests never touch the real accessibility API.
 */
async function fakeAgentDesktop() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-desktop-ui-')))
  const replies = join(base, 'replies')
  await mkdir(replies)
  const binary = join(base, 'agent-desktop')
  await writeFile(binary, [
    '#!/bin/sh',
    `log="${base}/calls.log"`,
    'printf "%s\\n" "$@" >> "$log"; printf -- "---\\n" >> "$log"',
    `cat > "${base}/stdin-$1.txt"`,
    `env > "${base}/env.txt"`,
    `cat "${replies}/$1.json"`,
    `if [ -f "${replies}/$1.exit" ]; then exit "$(cat "${replies}/$1.exit")"; fi`,
  ].join('\n'))
  await chmod(binary, 0o755)
  const reply = async (command: string, envelope: unknown, exitCode = 0) => {
    await writeFile(join(replies, `${command}.json`), JSON.stringify(envelope))
    if (exitCode) await writeFile(join(replies, `${command}.exit`), String(exitCode))
  }
  // Every command runs in the host's cursor session; tests read the actions without that suffix.
  await reply('session', ok('session', { session_id: 'run-test-1', trace: 'off' }))
  await reply('cursor-overlay', ok('cursor-overlay', { rendered: true }))
  const allCalls = async () => (await readFile(join(base, 'calls.log'), 'utf8').catch(() => '')).split('---\n').filter(Boolean).map((block) => block.trimEnd().split('\n'))
  const calls = async () => (await allCalls())
    .filter((call) => call[0] !== 'session' && call[0] !== 'cursor-overlay')
    .map((call) => call.at(-2) === '--session' && call.at(-1) === 'run-test-1' ? call.slice(0, -2) : call)
  const stateDirectory = join(base, 'state')
  const sentInput: MacWindowInput[] = []
  const executor = new LocalToolExecutor({
    stateDirectory, grant: () => ({ mode: 'selected_roots', roots: [base] }), platform: 'darwin',
    agentDesktop: { binary, helper: join(base, 'helper') },
    macWindows: {
      capture: async () => ({ width: 756, height: 1660, imageBase64: 'cGljdHVyZQ==', mediaType: 'image/jpeg' }),
      input: async (input) => { sentInput.push(input) },
    },
  })
  const run = async (args: Record<string, unknown>) => await executor.execute(localToolCallSchema.parse({
    protocolVersion: OVERLAY_AGENT_PROTOCOL_VERSION, callId: `call-${Math.random().toString(16).slice(2)}`, environmentId: 'env',
    workspaceId: 'ws', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000,
    request: { kind: 'driver', command: 'ui', args } satisfies LocalToolRequest,
  }))
  return { sentInput, base, stateDirectory, executor, reply, calls, allCalls, run, cleanup: () => rm(base, { recursive: true, force: true }) }
}

const ok = (command: string, data: unknown) => ({ version: '2.6', ok: true, command, data })
const failed = (command: string, code: string, delivery = 'not_delivered') => ({
  version: '2.6', ok: false, command, error: { code, message: `${code} happened`, disposition: { delivery, retry: delivery === 'not_delivered' ? 'safe' : 'unsafe' } },
})

test('a Mac with agent-desktop advertises desktop_ui; other hosts do not', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    assert.ok((await f.executor.capability()).features.includes('desktop_ui'))
    const none = new LocalToolExecutor({ stateDirectory: f.stateDirectory, grant: () => ({ mode: 'all_user_files' }), platform: 'darwin', agentDesktop: null })
    assert.equal((await none.capability()).features.includes('desktop_ui'), false)
    const linux = new LocalToolExecutor({ stateDirectory: f.stateDirectory, grant: () => ({ mode: 'all_user_files' }), platform: 'linux', agentDesktop: { binary: '/bin/true' } })
    assert.equal((await linux.capability()).features.includes('desktop_ui'), false)
    const refused = await linux.execute(localToolCallSchema.parse({
      protocolVersion: 1, callId: 'c', environmentId: 'e', workspaceId: 'w', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000,
      request: { kind: 'driver', command: 'ui', args: { action: 'apps' } },
    }))
    assert.equal(refused.ok, false)
    assert.equal(!refused.ok && refused.error.code, 'desktop_unsupported')
  } finally { await f.cleanup() }
})

test('a snapshot reads one app\'s interactive controls and renders them with their refs', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('snapshot', ok('snapshot', {
      app: 'Finder', window: { id: 'w-12', title: 'Downloads' }, snapshot_id: 's1', ref_count: 2, complete: true,
      tree: { role: 'window', name: 'Downloads', children: [
        { role: 'button', name: 'Back', ref_id: '@s1:e1', states: ['enabled'] },
        { role: 'textfield', name: 'Name', value: 'Report "draft".pdf', ref_id: '@s1:e2' },
        { role: 'group', name: 'Sidebar', children_count: 14 },
      ] },
    }))
    const result = await f.run({ action: 'snapshot', app: 'Finder' })
    assert.equal(result.ok, true)
    const text = String(result.ok && result.result.text)
    assert.match(text, /App: "Finder", window "Downloads" \(windowId w-12\)/)
    assert.match(text, /button "Back" \[enabled\] @s1:e1/)
    assert.match(text, /textfield "Name" value="Report \\"draft\\".pdf" @s1:e2/)
    assert.match(text, /group "Sidebar" \(14 inside: snapshot with this root\)/)
    assert.deepEqual((await f.calls())[0], ['snapshot', '-i', '--compact', '--app', 'Finder', '--timeout-ms', '8000'])
  } finally { await f.cleanup() }
})

test('an empty tree tells the agent to fall back to screenshots', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('snapshot', ok('snapshot', { app: 'Game', snapshot_id: 's2', ref_count: 0, complete: true, tree: { role: 'window', name: 'Game' } }))
    const result = await f.run({ action: 'snapshot', app: 'Game' })
    assert.match(String(result.ok && result.result.text), /use screenshot and click_at/)
  } finally { await f.cleanup() }
})

test('typed text and values go on stdin, never in the arguments, and the binary gets none of the host\'s environment', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  process.env.OVERLAY_TEST_HOST_SECRET = 'do-not-pass'
  try {
    await f.reply('type', ok('type', { disposition: { delivery: 'delivered_verified', retry: 'unsafe' } }))
    await f.reply('set-value', ok('set-value', { disposition: { delivery: 'delivered_unverified', retry: 'unsafe' } }))
    const typed = await f.run({ action: 'type', ref: '@s1:e2', text: 'secret plan' })
    assert.equal(typed.ok, true)
    const set = await f.run({ action: 'set_value', ref: '@s1:e2', value: 'Renamed.pdf' })
    assert.match(String(set.ok && set.result.text), /showed no change yet/)
    const calls = await f.calls()
    assert.deepEqual(calls[0], ['type', '@s1:e2', '--stdin'])
    assert.deepEqual(calls[1], ['set-value', '@s1:e2', '--stdin'])
    assert.equal(await readFile(join(f.base, 'stdin-type.txt'), 'utf8'), 'secret plan')
    assert.equal(await readFile(join(f.base, 'stdin-set-value.txt'), 'utf8'), 'Renamed.pdf')
    const env = await readFile(join(f.base, 'env.txt'), 'utf8')
    assert.doesNotMatch(env, /OVERLAY_TEST_HOST_SECRET/)
    const home = join(f.stateDirectory, 'local-tools', 'agent-desktop')
    assert.match(env, new RegExp(`AGENT_DESKTOP_HOME=${home}`))
    assert.match(env, /AGENT_DESKTOP_MACOS_HELPER_PATH=/)
    assert.equal((await stat(home)).mode & 0o777, 0o700)
  } finally {
    delete process.env.OVERLAY_TEST_HOST_SECRET
    await f.cleanup()
  }
})

test('a click on a control named like sending or deleting needs confirm: true', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('get', ok('get', { ref: '@s1:e5', property: 'title', value: 'Send' }))
    await f.reply('click', ok('click', { disposition: { delivery: 'delivered_verified', retry: 'unsafe' } }))
    const held = await f.run({ action: 'click', ref: '@s1:e5' })
    assert.equal(held.ok, true)
    assert.equal(held.ok && held.result.error, 'approval_required')
    assert.equal(held.ok && held.result.label, 'Send')
    assert.deepEqual((await f.calls()).map((call) => call[0]), ['get'])

    const confirmed = await f.run({ action: 'click', ref: '@s1:e5', confirm: true })
    assert.equal(confirmed.ok && confirmed.result.success, true)
    assert.deepEqual((await f.calls()).map((call) => call[0]), ['get', 'click'])

    // Choosing an option named like deleting is held without asking the app.
    const option = await f.run({ action: 'select', ref: '@s1:e6', option: 'Delete immediately' })
    assert.equal(option.ok && option.result.error, 'approval_required')
    assert.deepEqual((await f.calls()).map((call) => call[0]), ['get', 'click'])

    await f.reply('get', ok('get', { ref: '@s1:e7', property: 'title', value: 'Wi-Fi' }))
    await f.reply('toggle', ok('toggle', { disposition: { delivery: 'delivered_verified' }, surfaces: ['sheet'] }))
    const toggled = await f.run({ action: 'toggle', ref: '@s1:e7' })
    assert.match(String(toggled.ok && toggled.result.text), /Now open: sheet/)
  } finally { await f.cleanup() }
})

test('agent-desktop errors become codes the agent can act on', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('snapshot', failed('snapshot', 'PERM_DENIED'), 1)
    const denied = await f.run({ action: 'snapshot' })
    assert.equal(!denied.ok && denied.error.code, 'permission_required')
    assert.deepEqual(!denied.ok && denied.error.missing, ['accessibility'])

    await f.reply('expand', failed('expand', 'STALE_REF'), 1)
    const stale = await f.run({ action: 'expand', ref: '@s1:e9' })
    assert.equal(!stale.ok && stale.error.code, 'stale_ref')
    assert.doesNotMatch(String(!stale.ok && stale.error.message), /may have happened/)

    await f.reply('scroll', failed('scroll', 'ACTION_FAILED', 'delivered_unverified'), 1)
    const unsure = await f.run({ action: 'scroll', ref: '@s1:e9', direction: 'down', amount: 2 })
    assert.equal(!unsure.ok && unsure.error.code, 'action_failed')
    assert.match(String(!unsure.ok && unsure.error.message), /may have happened anyway/)
    assert.equal(!unsure.ok && unsure.error.detail?.retry, 'unsafe')

    await f.reply('focus-window', failed('focus-window', 'WINDOW_NOT_FOUND'), 1)
    const hidden = await f.run({ action: 'focus', app: 'Finder' })
    assert.equal(!hidden.ok && hidden.error.code, 'not_found')
    assert.match(String(!hidden.ok && hidden.error.message), /^WINDOW_NOT_FOUND happened\. Use apps.*ask the person once/)

    await f.reply('list-apps', 'not json')
    const broken = await f.run({ action: 'apps' })
    assert.equal(!broken.ok && broken.error.code, 'desktop_driver_failed')

    const invalid = await f.run({ action: 'click', ref: '@e1' })
    assert.equal(!invalid.ok && invalid.error.code, 'invalid_input')
  } finally { await f.cleanup() }
})

test('keys never force quit shortcuts, and lists show only what the agent can use', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('press', ok('press', {}))
    await f.reply('list-apps', ok('list-apps', { apps: [
      { name: 'Finder', bundle_id: 'com.apple.finder', presentation: 'foreground' },
      { name: 'AirPlay Agent', presentation: 'background' },
    ] }))
    // agent-desktop 1.3.1's real shape: data is the list of windows.
    await f.reply('list-windows', ok('list-windows', [
      { id: 'w-1', title: 'Inbox', app_name: 'Mail', is_focused: true, accessible: true },
      { id: 'w-2', title: 'Canvas', app_name: 'Paint', accessible: false },
    ]))
    await f.reply('launch', ok('launch', {}))
    await f.run({ action: 'press', keys: 'cmd+q', app: 'Mail' })
    assert.deepEqual((await f.calls())[0], ['press', 'cmd+q', '--app', 'Mail'])
    const apps = await f.run({ action: 'apps' })
    assert.equal(apps.ok && apps.result.text, 'Open apps (1):\n"Finder" com.apple.finder')
    const windows = await f.run({ action: 'windows' })
    assert.match(String(windows.ok && windows.result.text), /w-1 "Mail" "Inbox" \[focused\]/)
    assert.match(String(windows.ok && windows.result.text), /w-2 "Paint" "Canvas" \[no controls: use screenshot\]/)
    await f.run({ action: 'launch', app: 'System Settings' })
    assert.deepEqual((await f.calls()).at(-1), ['launch', 'System Settings'], 'launching never brings the app to the front')
  } finally { await f.cleanup() }
})

test('actions run in one untraced session with the cursor on, ended when the host stops', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-apps', ok('list-apps', { apps: [] }))
    await f.run({ action: 'apps' })
    await f.run({ action: 'apps' })
    assert.deepEqual(await f.allCalls(), [
      ['session', 'list'],
      ['session', 'gc'],
      ['session', 'start', '--no-trace', '--name', 'Overlay'],
      ['cursor-overlay', 'enable', '--session', 'run-test-1', '--label', 'Overlay'],
      ['list-apps', '--session', 'run-test-1'],
      ['list-apps', '--session', 'run-test-1'],
    ])
    await f.executor.shutdown()
    assert.deepEqual((await f.allCalls()).slice(-2), [
      ['cursor-overlay', 'disable', '--session', 'run-test-1'],
      ['session', 'end', '--session', 'run-test-1'],
    ])
  } finally { await f.cleanup() }
})

test('actions still run when agent-desktop cannot start a session', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('session', failed('session', 'INTERNAL'), 1)
    await f.reply('list-apps', ok('list-apps', { apps: [{ name: 'Finder', presentation: 'foreground' }] }))
    const apps = await f.run({ action: 'apps' })
    assert.equal(apps.ok, true)
    await f.run({ action: 'apps' })
    assert.deepEqual(await f.allCalls(), [['session', 'list'], ['session', 'gc'], ['session', 'start', '--no-trace', '--name', 'Overlay'], ['list-apps'], ['list-apps']],
      'a failed session is not retried on every action')
  } finally { await f.cleanup() }
})

test('a binary named per platform runs through a link named agent-desktop, so its cursor can start', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    const { rename, readlink } = await import('node:fs/promises')
    const platformBinary = join(f.base, 'agent-desktop-darwin-arm64')
    await rename(join(f.base, 'agent-desktop'), platformBinary)
    const executor = new LocalToolExecutor({ stateDirectory: f.stateDirectory, grant: () => ({ mode: 'all_user_files' }), platform: 'darwin', agentDesktop: { binary: platformBinary } })
    await f.reply('list-apps', ok('list-apps', { apps: [] }))
    const result = await executor.execute(localToolCallSchema.parse({
      protocolVersion: 1, callId: 'c', environmentId: 'e', workspaceId: 'w', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000,
      request: { kind: 'driver', command: 'ui', args: { action: 'apps' } },
    }))
    assert.equal(result.ok, true)
    assert.equal(await readlink(join(f.stateDirectory, 'local-tools', 'agent-desktop', 'bin', 'agent-desktop')), platformBinary)
  } finally { await f.cleanup() }
})


const phone = { id: 'w-516', pid: 4242, app_name: 'iPhone Mirroring', title: 'iPhone Mirroring', visible: true, bounds: { x: 573, y: 34, width: 378, height: 830 } }

test('a window is pictured on its own, and click_at turns picture pixels into points of that window', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', ok('list-windows', [
      { ...phone, id: 'w-9', title: '', bounds: { x: 0, y: 0, width: 1512, height: 33 }, visible: false }, phone,
    ]))
    await f.reply('snapshot', ok('snapshot', { tree: { role: 'window', name: 'iPhone Mirroring' }, ref_count: 0 }))
    await f.reply('mouse-click', ok('mouse-click', { disposition: { delivery: 'delivered_unverified' } }))

    const early = await f.run({ action: 'click_at', windowId: 'w-516', x: 10, y: 10 })
    assert.equal(!early.ok && early.error.code, 'screenshot_required')

    const picture = await f.run({ action: 'screenshot', app: 'iPhone Mirroring' })
    assert.equal(picture.ok && picture.result.windowId, 'w-516')
    assert.equal(picture.ok && picture.result.imageBase64, 'cGljdHVyZQ==')

    const clicked = await f.run({ action: 'click_at', windowId: 'w-516', x: 377, y: 829 })
    assert.equal(clicked.ok && clicked.result.success, true)
    assert.deepEqual((await f.calls()).at(-1), ['mouse-click', '--window-id', 'w-516', '--window-xy', '188.8,414.8'])

    const outside = await f.run({ action: 'click_at', windowId: 'w-516', x: 756, y: 1 })
    assert.equal(!outside.ok && outside.error.code, 'invalid_input')
    await f.reply('list-windows', ok('list-windows', [{ ...phone, bounds: { ...phone.bounds, width: 300 } }]))
    const resized = await f.run({ action: 'click_at', windowId: 'w-516', x: 1, y: 1 })
    assert.equal(!resized.ok && resized.error.code, 'stale_screenshot')
    assert.equal((await f.calls()).filter((call) => call[0] === 'mouse-click').length, 1)
  } finally { await f.cleanup() }
})

test('a window on another desktop is pictured and clicked there; one that is a thumbnail is reported clearly', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', ok('list-windows', [{ ...phone, visible: false }]))
    await f.reply('snapshot', ok('snapshot', { tree: { role: 'window', name: 'iPhone Mirroring' }, ref_count: 0 }))
    await f.reply('mouse-click', {
      version: '2.0', ok: false, command: 'mouse-click',
      error: { code: 'WINDOW_NOT_FOUND', message: 'The window is not on screen', disposition: { delivery: 'not_delivered', retry: 'safe' } },
    }, 1)
    assert.equal((await f.run({ action: 'screenshot', app: 'iPhone Mirroring' })).ok, true)
    assert.equal((await f.run({ action: 'click_at', windowId: 'w-516', x: 377, y: 829 })).ok, true)
    assert.equal(f.sentInput.length, 1)
    const windows = await f.run({ action: 'windows', app: 'iPhone Mirroring' })
    assert.match(String(windows.ok && windows.result.text), /378x830 \[minimized or on another desktop\]/)

    await f.reply('list-windows', ok('list-windows', [{ ...phone, visible: false, bounds: { x: 16, y: 418, width: 44, height: 139 } }]))
    const result = await f.run({ action: 'screenshot', app: 'iPhone Mirroring' })
    assert.equal(!result.ok && result.error.code, 'window_hidden')
    assert.match(String(!result.ok && result.error.message), /Trying again won't help/)
  } finally { await f.cleanup() }
})

test('click_at holds a point on a control named like sending until confirm: true', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', ok('list-windows', [phone]))
    await f.reply('snapshot', ok('snapshot', { tree: { role: 'window', name: 'Mail', children: [
      { role: 'group', name: 'Toolbar', ref_id: '@s1:e1', bounds: { x: 573, y: 34, width: 378, height: 60 }, children: [
        { role: 'button', name: 'Send', ref_id: '@s1:e2', bounds: { x: 580, y: 40, width: 40, height: 30 } },
      ] },
    ] } }))
    await f.reply('mouse-click', ok('mouse-click', {}))
    await f.run({ action: 'screenshot', windowId: 'w-516' })
    const held = await f.run({ action: 'click_at', windowId: 'w-516', x: 40, y: 40 })
    assert.equal(held.ok && held.result.error, 'approval_required')
    assert.equal(held.ok && held.result.label, 'Send')
    assert.equal((await f.calls()).some((call) => call[0] === 'mouse-click'), false)
    const sent = await f.run({ action: 'click_at', windowId: 'w-516', x: 40, y: 40, confirm: true })
    assert.equal(sent.ok && sent.result.success, true)
  } finally { await f.cleanup() }
})

test('executors that share one session keep its refs and pictures, and only the owner ends it', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-apps', ok('list-apps', { apps: [] }))
    const shared = new SharedDesktopUi(f.stateDirectory, 'darwin', { binary: join(f.base, 'agent-desktop') })
    for (const callId of ['one', 'two']) {
      const turn = new LocalToolExecutor({ stateDirectory: f.stateDirectory, grant: () => ({ mode: 'all_user_files' }), platform: 'darwin', desktopUi: shared })
      await turn.execute(localToolCallSchema.parse({
        protocolVersion: 1, callId, environmentId: 'e', workspaceId: 'w', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000,
        request: { kind: 'driver', command: 'ui', args: { action: 'apps' } },
      }))
      await turn.shutdown()
    }
    const sessions = async (verb: string) => (await f.allCalls()).filter((call) => call[0] === 'session' && call[1] === verb).length
    assert.equal(await sessions('start'), 1)
    assert.equal(await sessions('end'), 0)
    await shared.stop()
    assert.equal(await sessions('end'), 1)
  } finally { await f.cleanup() }
})

test('a session left open by a host that was killed is ended before a new one starts', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('session', ok('session', { session_id: 'run-test-1', sessions: [
      { session_id: 'run-old', ended_at: null }, { session_id: 'run-done', ended_at: 5 },
    ] }))
    await f.reply('list-apps', ok('list-apps', { apps: [] }))
    await f.run({ action: 'apps' })
    assert.deepEqual((await f.allCalls()).filter((call) => call[1] === 'end'), [['session', 'end', 'run-old']])
  } finally { await f.cleanup() }
})

const mayOpenDialog = {
  version: '2.0', ok: false, command: 'mouse-click',
  error: { code: 'POLICY_DENIED', message: 'mouse-click takes key focus or raises a window', disposition: { delivery: 'not_delivered', retry: 'safe' } },
}

test('click_at still clicks a window that only draws a picture, where agent-desktop cannot tell what is at the point', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', ok('list-windows', [phone]))
    await f.reply('snapshot', ok('snapshot', { tree: { role: 'window', name: 'iPhone Mirroring' }, ref_count: 0 }))
    await f.reply('mouse-click', mayOpenDialog, 1)
    await f.run({ action: 'screenshot', windowId: 'w-516' })
    const clicked = await f.run({ action: 'click_at', windowId: 'w-516', x: 377, y: 829 })
    assert.equal(clicked.ok && clicked.result.success, true)
    // Under another window, the Dock's clear one included, the click still goes to this window's app alone.
    await f.reply('mouse-click', {
      version: '2.0', ok: false, command: 'mouse-click',
      error: { code: 'ACTION_FAILED', message: 'covered', details: { covering_pid: 852, covering_window: 'w-42' }, disposition: { delivery: 'not_delivered', retry: 'safe' } },
    }, 1)
    assert.equal((await f.run({ action: 'click_at', windowId: 'w-516', x: 377, y: 829 })).ok, true)
    const sent = { kind: 'click', pid: 4242, windowNumber: 516, x: 188.75, y: 414.75, left: 573, top: 34 }
    assert.deepEqual(f.sentInput, [sent, sent])
    // One that may already have been sent is never repeated.
    await f.reply('mouse-click', {
      version: '2.0', ok: false, command: 'mouse-click',
      error: { code: 'ACTION_FAILED', message: 'failed', details: { covering_pid: 852 }, disposition: { delivery: 'delivered_unverified', retry: 'unsafe' } },
    }, 1)
    assert.equal((await f.run({ action: 'click_at', windowId: 'w-516', x: 377, y: 829 })).ok, false)
    assert.equal(f.sentInput.length, 2)
  } finally { await f.cleanup() }
})

test('click_at leaves a control that opens a menu or dialog alone, also when the window cannot be read', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', ok('list-windows', [phone]))
    await f.reply('mouse-click', mayOpenDialog, 1)
    await f.run({ action: 'screenshot', windowId: 'w-516' })
    for (const tree of [
      { role: 'window', name: 'Editor', children: [{ role: 'button', name: 'Options', ref_id: '@s1:e1', bounds: { x: 573, y: 34, width: 100, height: 100 } }] },
      undefined,
    ]) {
      await f.reply('snapshot', ok('snapshot', { tree }))
      const refused = await f.run({ action: 'click_at', windowId: 'w-516', x: 40, y: 40, confirm: true })
      assert.equal(!refused.ok && refused.error.code, 'would_interrupt')
    }
    assert.deepEqual(f.sentInput, [])
  } finally { await f.cleanup() }
})

test('scroll_at, drag_at, type_in and press_in go to the window alone', { skip: posixOnly }, async () => {
  const f = await fakeAgentDesktop()
  try {
    await f.reply('list-windows', { version: '2.0', ok: true, command: 'list-windows', data: [phone] })
    await f.reply('snapshot', { version: '2.0', ok: true, command: 'snapshot', data: { tree: { role: 'window', children: [
      { role: 'button', name: 'Trash', ref_id: '@s1:e1', bounds: { x: 573, y: 34, width: 50, height: 50 } },
      { role: 'popupbutton', name: 'Size', ref_id: '@s1:e2', bounds: { x: 573, y: 134, width: 50, height: 50 } },
    ] } } })
    const target = { pid: 4242, windowNumber: 516, left: 573, top: 34 }
    const early = await f.run({ action: 'scroll_at', windowId: 'w-516', x: 377, y: 829, direction: 'down', amount: 3 })
    assert.equal(!early.ok && early.error.code, 'screenshot_required')
    await f.run({ action: 'screenshot', windowId: 'w-516' })
    for (const input of [
      { action: 'scroll_at', windowId: 'w-516', x: 377, y: 829, direction: 'down', amount: 3 },
      { action: 'drag_at', windowId: 'w-516', x: 377, y: 829, toX: 377, toY: 429 },
      { action: 'type_in', windowId: 'w-516', text: 'Hi\n' },
      { action: 'press_in', windowId: 'w-516', keys: 'cmd+a' },
    ]) assert.equal((await f.run(input)).ok, true, input.action)
    assert.deepEqual(f.sentInput, [
      { ...target, kind: 'scroll', x: 188.75, y: 414.75, direction: 'down', amount: 3 },
      { ...target, kind: 'drag', x: 188.75, y: 414.75, toX: 188.75, toY: 214.75 },
      { ...target, kind: 'type', text: 'Hi\n' },
      { ...target, kind: 'press', keys: 'cmd+a' },
    ])
    // Dropping something on the trash waits for the person, and a menu is never opened by a drag.
    const held = await f.run({ action: 'drag_at', windowId: 'w-516', x: 377, y: 829, toX: 40, toY: 40 })
    assert.equal(held.ok && held.result.error, 'approval_required')
    const menu = await f.run({ action: 'drag_at', windowId: 'w-516', x: 40, y: 240, toX: 377, toY: 829, confirm: true })
    assert.equal(!menu.ok && menu.error.code, 'would_interrupt')
    assert.equal(f.sentInput.length, 4)
  } finally { await f.cleanup() }
})
