import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Duplex } from 'node:stream'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test, { type TestContext } from 'node:test'
import { COMPUTER_BROWSER_DEBUG_SANITIZE_SOURCE } from './computer-driver/browser-debug-sanitize'
import { COMPUTER_DRIVER_SOURCE } from './computer-driver/driver'

const pythonCheck = spawnSync('python3', ['--version'], { encoding: 'utf8' })
const python = pythonCheck.status === 0 ? execFileSync('which', ['python3'], { encoding: 'utf8' }).trim() : undefined
const skip = python ? false : 'Python 3 is unavailable.'
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const casesPath = fileURLToPath(new URL('../../overlay-agent-host/src/fixtures/browser-debug-cases.json', import.meta.url))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type Message = { id: number; method: string; params: Record<string, unknown> }
type Payload = Record<string, unknown> & {
  error?: { code?: string } | string
  entries?: Array<Record<string, unknown>>
  requests?: Array<Record<string, unknown>>
}

function frame(value: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(value))
  const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255])
  return Buffer.concat([header, payload])
}

/** A page that speaks just enough of Chrome's debugging protocol. `sockets` holds its open connections. */
async function fakeChrome(t: TestContext, onMessage: (socket: Duplex, message: Message) => void = () => undefined) {
  const sockets = new Set<Duplex>()
  const messages: Message[] = []
  let opened = 0
  let port = 0
  const server = createServer((request, response) => {
    const url = `ws://127.0.0.1:${port}/devtools/page/test`
    response.end(JSON.stringify(request.url === '/json/version'
      ? { webSocketDebuggerUrl: url }
      : [{ id: 'page-test', type: 'page', url: 'https://a.test/', title: 'Test', webSocketDebuggerUrl: url }]))
  })
  server.on('upgrade', (request, socket: Duplex) => {
    opened++
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    // Node keeps upgraded sockets half open; Chrome closes its side too.
    socket.on('end', () => socket.end())
    socket.on('error', () => socket.destroy())
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    let buffered = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk])
      while (buffered.length >= 8) {
        const short = buffered[1]! & 0x7f
        const start = short === 126 ? 4 : 2
        const length = short === 126 ? buffered.readUInt16BE(2) : short
        if (buffered.length < start + 4 + length) return
        const mask = buffered.subarray(start, start + 4)
        const payload = Buffer.from(buffered.subarray(start + 4, start + 4 + length)).map((value, index) => value ^ mask[index % 4]!)
        buffered = buffered.subarray(start + 4 + length)
        const message = JSON.parse(Buffer.from(payload).toString('utf8')) as Message
        messages.push(message)
        onMessage(socket, message)
        const value = String(message.params.expression ?? '').includes('elementFromPoint') ? { interactive: false } : true
        socket.write(frame({ id: message.id, result: message.method === 'Runtime.evaluate' ? { result: { value } } : {} }))
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as { port: number }).port
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return { port, sockets, messages, opened: () => opened }
}

function createDriver(t: TestContext, port: number, env: Record<string, string> = {}) {
  // Unix socket paths are limited to about 100 characters, so this can't use macOS's long temporary folder.
  const directory = mkdtempSync('/tmp/ovl-debug-')
  const root = join(directory, 'debug')
  const script = join(directory, 'driver.py')
  mkdirSync(join(directory, 'bin'))
  writeFileSync(join(directory, 'bin', 'xdotool'), '#!/bin/sh\nif [ "$1" = getdisplaygeometry ]; then echo "1280 720"; else echo "$*" >> "$OVERLAY_XDOTOOL_LOG"; fi\n', { mode: 0o700 })
  writeFileSync(script, COMPUTER_DRIVER_SOURCE.replaceAll('/tmp/overlay-computer', join(directory, 'computer')).replaceAll('9222', String(port)))
  const environment = {
    ...process.env, PATH: `${join(directory, 'bin')}:${process.env.PATH}`, OVERLAY_XDOTOOL_LOG: join(directory, 'xdotool.log'),
    OVERLAY_COMPUTER_BROWSER_DEBUG_ROOT: root, OVERLAY_COMPUTER_INPUT_LOCK_PATH: join(directory, 'input.lock'), ...env,
  }
  const run = async (command: string, args: Record<string, unknown> = {}) => await new Promise<Payload>((resolve) => {
    const child = spawn(python!, [script, JSON.stringify({ command, ...args })], { env: environment, stdio: ['ignore', 'pipe', 'ignore'] })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.once('close', () => resolve(JSON.parse(output) as Payload))
  })
  const browser = (action: string, args: Record<string, unknown> = {}) => run('browser', { action, ...args })
  t.after(async () => {
    await run('browser_debug_stop')
    rmSync(directory, { recursive: true, force: true })
  })
  return { directory, root, run, browser, clicks: () => existsSync(environment.OVERLAY_XDOTOOL_LOG) && /^click/m.test(readFileSync(environment.OVERLAY_XDOTOOL_LOG, 'utf8')) }
}

async function until(check: () => boolean, ms = 5_000) {
  const deadline = Date.now() + ms
  while (!check() && Date.now() < deadline) await wait(50)
  return check()
}

test('the cloud driver hides credentials with the same rules as the Agent Host', { skip }, () => {
  const script = `import re, json\n${COMPUTER_BROWSER_DEBUG_SANITIZE_SOURCE}
cases = json.load(open(${JSON.stringify(casesPath)}, encoding="utf-8"))
rules = {"urls": sanitize_debug_url, "texts": sanitize_debug_text, "arguments": join_debug_arguments}
print(json.dumps([[rules[name](value), expected] for name in rules for value, expected in cases[name]]))`
  const result = spawnSync(python!, ['-I', '-c', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const pairs = JSON.parse(result.stdout) as [string, string][]
  assert.ok(pairs.length > 25)
  for (const [actual, expected] of pairs) assert.equal(actual, expected)
})

test('concurrent starts share one private session with a bounded list and no credentials', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { root, browser } = createDriver(t, chrome.port)
  const started = await Promise.all([browser('network'), browser('network'), browser('network')])
  assert.deepEqual(started.map(result => result.recording).sort(), ['on', 'on', 'started'])
  assert.equal(chrome.opened(), 1)
  assert.deepEqual(chrome.messages[0]!.params, { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1 })
  assert.equal(statSync(root).mode & 0o777, 0o700)
  for (const name of readdirSync(root)) assert.equal(statSync(join(root, name)).mode & 0o777, 0o600, name)

  const [socket] = [...chrome.sockets]
  for (let index = 0; index < 305; index++) socket!.write(frame({ method: 'Network.requestWillBeSent', params: {
    requestId: `r${index}`, timestamp: 1, type: 'Fetch',
    request: { method: 'POST', url: `https://u:p@a.test/${index}?token=URL_SECRET`, headers: { Cookie: 'HEADER_SECRET' }, postData: 'BODY_SECRET' },
  } }))
  socket!.write(frame({ method: 'Network.responseReceived', params: { requestId: 'r304', type: 'Fetch', response: { status: 500, headers: { 'set-cookie': 'COOKIE_SECRET' } } } }))
  socket!.write(frame({ method: 'Network.loadingFinished', params: { requestId: 'r304', timestamp: 1.25 } }))
  await wait(300)
  const all = await browser('network')
  assert.deepEqual([all.requests!.length, all.omitted, all.dropped], [100, 200, 5])
  assert.doesNotMatch(JSON.stringify(all), /SECRET|u:p/)
  assert.deepEqual((await browser('network', { errorsOnly: true })).requests,
    [{ method: 'POST', url: 'https://a.test/304?token=[hidden]', type: 'Fetch', status: 500, durationMs: 250 }])
  for (const name of readdirSync(root).filter(entry => !entry.endsWith('.sock'))) {
    assert.doesNotMatch(readFileSync(join(root, name), 'utf8'), /a\.test|SECRET/, 'nothing recorded is saved to disk')
  }
})

test('console keeps the newest entries and sanitizes them', { skip }, async (t) => {
  const chrome = await fakeChrome(t, (socket, message) => {
    if (message.method !== 'Runtime.enable') return
    for (let index = 0; index < 105; index++) socket.write(frame({ method: 'Runtime.consoleAPICalled', params: {
      type: index === 104 ? 'error' : 'log', timestamp: index, args: [{ value: 'token' }, { value: 'PRIVATE_VALUE' }, { value: index }],
      stackTrace: { callFrames: [{ url: 'https://a.test/app.js?v=1', lineNumber: 4 }] },
    } }))
  })
  const { browser } = createDriver(t, chrome.port)
  const all = await browser('console')
  assert.deepEqual([all.entries!.length, all.omitted], [100, 5])
  const last = { level: 'error', text: 'token [hidden] 104', url: 'https://a.test/app.js?v=[hidden]', line: 5 }
  assert.deepEqual(all.entries!.at(-1), last)
  assert.deepEqual((await browser('console', { errorsOnly: true })).entries, [last])
  assert.ok(await until(() => chrome.sockets.size === 0))
})

test('a resized page makes coordinate clicks ask until it is reset', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { browser, run, clicks, root } = createDriver(t, chrome.port)
  assert.equal((await browser('viewport', { width: 100, height: 812 })).error !== undefined, true)
  assert.deepEqual(await browser('viewport', { width: 375, height: 812, mobile: true }), { success: true, viewport: { width: 375, height: 812, mobile: true } })
  await browser('reload')
  assert.equal(chrome.sockets.size, 1, 'the resize outlives other actions')
  const blocked = await run('click', { x: 10, y: 10 })
  assert.deepEqual([blocked.error, blocked.reason, clicks()], ['approval_required', 'viewport_changed', false])

  // A session that doesn't answer counts as resized.
  const pid = Number(readFileSync(join(root, 'serve.lock'), 'utf8'))
  rmSync(join(root, 'session.sock'))
  assert.equal((await run('click', { x: 10, y: 10 })).reason, 'viewport_changed')
  process.kill(pid, 'SIGKILL')
  assert.ok(await until(() => chrome.sockets.size === 0))
  assert.deepEqual(await run('click', { x: 10, y: 10 }), { success: true })

  await browser('viewport', { width: 375, height: 812 })
  assert.deepEqual(await browser('viewport', { reset: true }), { success: true, viewport: null })
  assert.equal(chrome.messages.some(message => message.method === 'Emulation.clearDeviceMetricsOverride'), true)
  assert.deepEqual(await run('click', { x: 10, y: 10 }), { success: true })
  assert.ok(await until(() => chrome.sockets.size === 0), 'nothing uses the session, so it ends')
  assert.deepEqual(await browser('viewport', { reset: true }), { success: true, viewport: null })
})

test('taking control ends recording, deletes it and keeps late actions from starting another', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { browser, run } = createDriver(t, chrome.port)
  await browser('network')
  assert.deepEqual(await run('browser_debug_stop', { blockId: 'first', blockSeconds: 300 }), { success: true })
  assert.ok(await until(() => chrome.sockets.size === 0))
  for (const result of [await browser('network'), await browser('viewport', { width: 375, height: 812 })]) {
    assert.equal((result.error as { code?: string }).code, 'user_in_control')
  }
  assert.equal(chrome.opened(), 1)
  await run('browser_debug_stop', { blockId: 'second', blockSeconds: 300 })
  assert.deepEqual(await run('browser_debug_stop', { blockId: 'first' }), { success: true })
  assert.equal(((await browser('network')).error as { code?: string }).code, 'user_in_control', 'the second takeover is still blocking')
  assert.deepEqual(await run('browser_debug_stop', { blockId: 'second' }), { success: true })
  assert.equal((await browser('network')).recording, 'started')
})

test('blocks that cannot be read count as one until they would have ended', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { browser, run, root } = createDriver(t, chrome.port)
  const path = join(root, 'blocks.json')
  await run('browser_debug_stop', { blockId: 'first', blockSeconds: 300 })
  for (const broken of ['', '[]', '{"first":"soon"}']) {
    writeFileSync(path, broken)
    assert.equal(((await browser('network')).error as { code?: string }).code, 'user_in_control', broken)
  }
  const old = new Date(Date.now() - 601_000)
  utimesSync(path, old, old)
  assert.equal((await browser('network')).recording, 'started')
})

test('a session that ignores the stop request is ended anyway', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { browser, run, root } = createDriver(t, chrome.port)
  await browser('network')
  rmSync(join(root, 'session.sock'))
  assert.deepEqual(await run('browser_debug_stop', { blockId: 'any' }), { success: true })
  assert.ok(await until(() => chrome.sockets.size === 0))
})

test('a session ends when idle and when the tab or browser closes', { skip }, async (t) => {
  const chrome = await fakeChrome(t)
  const { browser, root } = createDriver(t, chrome.port, { OVERLAY_COMPUTER_BROWSER_DEBUG_IDLE_SECONDS: '1.5' })
  const socketPath = join(root, 'session.sock')
  await browser('network')
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait(500)
    await browser('tabs')
  }
  assert.ok(existsSync(socketPath), 'browser actions keep it')
  assert.ok(await until(() => !existsSync(socketPath)), 'it ends on its own')
  assert.equal((await browser('network')).recording, 'started')
  for (const socket of chrome.sockets) socket.destroy()
  assert.ok(await until(() => !existsSync(socketPath), 1_200), 'a closed browser ends it')
})

const realChrome = python && !process.env.CI && existsSync(CHROME)
test('console, network and viewport work in a real Chrome', { skip: realChrome ? false : 'Needs Google Chrome on macOS; not run in CI.' }, async (t) => {
  const page = createServer((request, response) => {
    response.statusCode = request.url!.startsWith('/api') ? 500 : 200
    response.setHeader('content-type', 'text/html')
    response.end(request.url!.startsWith('/api') ? 'no' : '<title>Fixture</title><script>console.error("boom","password","ARGUMENT_SECRET");'
      + 'fetch("/api/items?token=URL_SECRET",{method:"POST",headers:{Authorization:"Bearer HEADER_SECRET"},body:"BODY_SECRET"})</script>'
      + '<button></button><script>(onresize=()=>document.querySelector("button").textContent="Width "+innerWidth)()</script>')
  })
  await new Promise<void>(resolve => page.listen(0, '127.0.0.1', resolve))
  const profile = mkdtempSync('/tmp/ovl-chrome-')
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
  const exited = new Promise(resolve => chrome.once('exit', resolve))
  t.after(async () => {
    chrome.kill()
    await exited
    page.closeAllConnections()
    page.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
  assert.ok(await until(() => existsSync(join(profile, 'DevToolsActivePort')), 15_000))
  const port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
  const { browser } = createDriver(t, port)
  await browser('navigate', { url: `http://127.0.0.1:${(page.address() as { port: number }).port}/` })
  assert.equal((await browser('network')).recording, 'started')
  await browser('reload')
  await wait(1_000)
  const network = JSON.stringify(await browser('network', { errorsOnly: true }))
  assert.match(network, /\/api\/items\?token=\[hidden\]","type":"Fetch","status":500/)
  const errors = JSON.stringify(await browser('console', { errorsOnly: true }))
  assert.match(errors, /boom password \[hidden\]/)
  assert.doesNotMatch(network + errors, /SECRET/)
  const width = async () => /Width \d+/.exec(JSON.stringify(await browser('snapshot')))?.[0]
  const before = await width()
  await browser('viewport', { width: 375, height: 812 })
  await wait(200)
  assert.equal(await width(), 'Width 375')
  await browser('viewport', { reset: true })
  await wait(200)
  assert.equal(await width(), before)
})
