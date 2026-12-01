import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { joinDebugArguments, sanitizeDebugText, sanitizeDebugUrl } from './browser-debug-sanitize'
import { BrowserNetworkLog, LocalBrowserDebug, readBrowserConsole, type DebugConnection } from './local-browser-debug'
import { LocalBrowser } from './local-tools-browser'

type Cases = { urls: [string, string][]; texts: [string, string][]; arguments: [string[], string][] }
const cases = JSON.parse(readFileSync(new URL('./fixtures/browser-debug-cases.json', import.meta.url), 'utf8')) as Cases
const wait = (ms: number) => new Promise(resolvePromise => setTimeout(resolvePromise, ms))

test('addresses, console text and console arguments hide credentials', () => {
  for (const [input, expected] of cases.urls) assert.equal(sanitizeDebugUrl(input), expected)
  for (const [input, expected] of cases.texts) assert.equal(sanitizeDebugText(input), expected)
  for (const [input, expected] of cases.arguments) assert.equal(joinDebugArguments(input), expected)
  const cut = sanitizeDebugText(`${'x '.repeat(1_995)}sk-proj-abcdefghijklmnopqrstuvwxyz`)
  assert.doesNotMatch(cut, /sk-/)
  assert.ok(sanitizeDebugUrl(`https://a.test/${'b/'.repeat(5_000)}`).length <= 500)
})

class FakeConnection implements DebugConnection {
  calls: Array<[string, Record<string, unknown> | undefined]> = []
  closed = false
  fail?: string
  onEvent?: (method: string, params: Record<string, unknown>) => void
  onClose?: () => void
  async call(method: string, params?: Record<string, unknown>) {
    this.calls.push([method, params])
    if (this.fail === method) throw new Error('lost')
    return {}
  }
  close() { this.closed = true }
}

function fakeDebug(idleMs?: number) {
  const profile = `test-${Math.random()}`
  const connections: FakeConnection[] = []
  const connect = async () => {
    await wait(5)
    const connection = new FakeConnection()
    connections.push(connection)
    return connection
  }
  // A new object for each call, as each private turn has its own executor.
  const debug = () => new LocalBrowserDebug(profile, connect, idleMs)
  const tab = (id: string) => async () => ({ id, webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' })
  return { debug, connections, tab }
}

const send = (connection: DebugConnection, id: string, url: string) => connection.onEvent!('Network.requestWillBeSent', {
  requestId: id, timestamp: 1, type: 'Fetch',
  request: { method: 'POST', url, headers: { Authorization: 'Bearer HEADER_SECRET' }, postData: 'BODY_SECRET' },
})

test('network keeps a bounded list with no headers, cookies or bodies', async () => {
  const log = new BrowserNetworkLog()
  const connection = new FakeConnection()
  connection.onEvent = (method, params) => log.onEvent(method, params)
  for (let index = 0; index < 305; index++) send(connection, `r${index}`, `https://u:p@a.test/${index}?token=URL_SECRET`)
  log.onEvent('Network.responseReceived', { requestId: 'r304', type: 'Fetch', response: { status: 500, headers: { 'set-cookie': 'COOKIE_SECRET' } } })
  log.onEvent('Network.loadingFinished', { requestId: 'r304', timestamp: 1.25 })
  log.onEvent('Network.loadingFailed', { requestId: 'r303', errorText: 'net::ERR_FAILED', timestamp: 2 })
  log.onEvent('Network.loadingFinished', { requestId: 'r0', timestamp: 2 })
  const all = log.result(false)
  assert.deepEqual([(all.requests as unknown[]).length, all.omitted, all.dropped], [100, 200, 5])
  assert.doesNotMatch(JSON.stringify(log), /SECRET|u:p/)
  assert.deepEqual(log.result(true).requests, [
    { method: 'POST', url: 'https://a.test/303?token=[hidden]', type: 'Fetch', failure: 'net::ERR_FAILED', durationMs: 1_000 },
    { method: 'POST', url: 'https://a.test/304?token=[hidden]', type: 'Fetch', status: 500, durationMs: 250 },
  ])
  // A redirect reuses its request id.
  log.onEvent('Network.requestWillBeSent', { requestId: 'r304', timestamp: 3, type: 'Fetch', request: { method: 'GET', url: 'https://a.test/next' }, redirectResponse: { status: 302 } })
  assert.deepEqual((log.result(false).requests as Array<{ status?: number }>).slice(-2).map(entry => entry.status), [302, undefined])
})

test('console keeps the newest entries in order, with errors only on request', async () => {
  const connection = new FakeConnection()
  const call = connection.call.bind(connection)
  connection.call = async (method) => {
    if (method === 'Runtime.enable') {
      for (let index = 0; index < 105; index++) connection.onEvent!('Runtime.consoleAPICalled', {
        type: 'log', timestamp: index, args: [{ type: 'string', value: 'token' }, { type: 'string', value: 'PRIVATE_VALUE' }, { type: 'number', value: index }],
        stackTrace: { callFrames: [{ url: 'https://a.test/app.js?v=1', lineNumber: 4 }] },
      })
      connection.onEvent!('Runtime.exceptionThrown', { timestamp: 50, exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } } })
    }
    return call(method)
  }
  const all = await readBrowserConsole(connection, false, 1)
  const entries = all.entries as Array<Record<string, unknown>>
  assert.deepEqual([entries.length, all.omitted], [100, 6])
  assert.deepEqual(entries.at(-1), { level: 'log', text: 'token [hidden] 104', url: 'https://a.test/app.js?v=[hidden]', line: 5 })
  assert.deepEqual((await readBrowserConsole(connection, true, 1)).entries, [{ level: 'error', text: 'Uncaught Error: boom' }])
})

test('one session per profile is shared by every turn, and starting twice opens it once', async () => {
  const { debug, connections, tab } = fakeDebug()
  const results = await Promise.all([debug(), debug(), debug()].map(item => item.network(tab('a'), false)))
  assert.deepEqual(results.map(result => result.recording), ['started', 'on', 'on'])
  assert.equal(connections.length, 1)
  assert.deepEqual(connections[0]!.calls, [['Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1 }]])
  await debug().viewport(tab('a'), { width: 375, height: 812 })
  assert.deepEqual(connections[0]!.calls.at(-1), ['Emulation.setDeviceMetricsOverride', { width: 375, height: 812, mobile: false, deviceScaleFactor: 0 }])

  const other = await debug().network(tab('b'), false)
  assert.deepEqual([other, connections[0]!.closed, connections.length], [{ recording: 'started', replacedTab: true }, true, 2])
  await debug().stop()
  assert.equal(connections[1]!.closed, true)
  assert.equal((await debug().network(tab('b'), false)).recording, 'started', 'a new session starts empty')
  connections[2]!.onClose!()
  assert.equal((await debug().network(tab('b'), false)).recording, 'started', 'a closed tab or browser ends it')
  await debug().stop()
})

test('a session ends when idle, after a failed call, and once nothing uses it', async () => {
  const idle = fakeDebug(60)
  await idle.debug().network(idle.tab('a'), false)
  await wait(40)
  idle.debug().touch()
  await wait(40)
  assert.equal(idle.connections[0]!.closed, false, 'browser actions keep it')
  await wait(60)
  assert.equal(idle.connections[0]!.closed, true)

  const { debug, connections, tab } = fakeDebug()
  await assert.rejects(debug().viewport(tab('a'), { width: 1, height: 812 }), /width is outside/)
  assert.equal(connections.length, 0)
  await debug().viewport(tab('a'), { width: 375, height: 812 })
  assert.deepEqual(await debug().viewport(tab('b'), { reset: true }), { success: true, viewport: null })
  assert.deepEqual([connections[0]!.calls.at(-1)![0], connections[0]!.closed], ['Emulation.clearDeviceMetricsOverride', true])
  await debug().viewport(tab('a'), { width: 375, height: 812 })
  connections[1]!.fail = 'Emulation.setDeviceMetricsOverride'
  await assert.rejects(debug().viewport(tab('a'), { width: 500, height: 812 }))
  assert.equal(connections[1]!.closed, true, 'closing it restores the page')
})

const binary = process.env.CI ? null : await LocalBrowser.findBinary()

test('console, network and viewport work in a real Chrome', { skip: binary ? false : 'Needs an installed Chrome; not run in CI.' }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'overlay-browser-debug-'))
  const server = createServer((request, response) => {
    response.statusCode = request.url!.startsWith('/api') ? 500 : 200
    response.setHeader('content-type', 'text/html')
    response.end(request.url!.startsWith('/api') ? 'no' : '<title>Fixture</title><script>console.error("boom", "password", "ARGUMENT_SECRET");'
      + 'fetch("/api/items?token=URL_SECRET",{method:"POST",headers:{Authorization:"Bearer HEADER_SECRET"},body:"BODY_SECRET"})</script>'
      + '<button onclick="1">Width</button><script>document.querySelector("button").textContent="Width "+innerWidth;'
      + 'addEventListener("resize",()=>document.querySelector("button").textContent="Width "+innerWidth)</script>')
  })
  await new Promise<void>(resolvePromise => server.listen(0, '127.0.0.1', resolvePromise))
  const address = server.address() as { port: number }
  const chrome = spawn(binary!, ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
  const exited = new Promise(resolvePromise => chrome.once('exit', resolvePromise))
  const turn = () => new LocalBrowser(profile)
  try {
    for (let attempt = 0; attempt < 75; attempt++) {
      try { readFileSync(join(profile, 'DevToolsActivePort')); break } catch { await wait(200) }
    }
    await turn().run({ action: 'navigate', url: `http://127.0.0.1:${address.port}/` })
    assert.equal((await turn().run({ action: 'network' })).recording, 'started')
    await turn().run({ action: 'reload' })
    await wait(1_000)
    const network = JSON.stringify(await turn().run({ action: 'network', errorsOnly: true }))
    assert.match(network, /"method":"POST","url":"http:\/\/127\.0\.0\.1:\d+\/api\/items\?token=\[hidden\]","type":"Fetch","status":500/)
    const errors = JSON.stringify(await turn().run({ action: 'console', errorsOnly: true }))
    assert.match(errors, /boom password \[hidden\]/)
    assert.match(errors, /items\?token=\[hidden\]/)
    assert.doesNotMatch(network + errors, /SECRET/)

    const width = async () => /Width \d+/.exec(JSON.stringify(await turn().run({ action: 'snapshot' })))?.[0]
    const before = await width()
    await turn().run({ action: 'viewport', width: 375, height: 812 })
    await wait(200)
    assert.equal(await width(), 'Width 375')
    await turn().run({ action: 'reload' })
    await wait(700)
    assert.equal(await width(), 'Width 375')
    await turn().run({ action: 'viewport', reset: true })
    await wait(200)
    assert.equal(await width(), before)
  } finally {
    await turn().stopDebug()
    chrome.kill()
    await exited
    server.closeAllConnections()
    server.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
