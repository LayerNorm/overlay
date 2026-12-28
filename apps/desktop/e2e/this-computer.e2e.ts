import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test, type Browser, type Page } from '@playwright/test'

/**
 * What runs on the person's own computer, on every system: a thread that runs a command in a folder and calls a local
 * MCP server, and importing from other AI tools. The page's calls, the app, the bundled Agent Host and the shell are
 * real; only Overlay's server and the model are stand-ins. Needs `bun run build` and `bun run build:agent-host`.
 *
 * `OVERLAY_DESKTOP_EXECUTABLE` drives an installed app instead of this checkout. Installed apps only accept HTTPS
 * servers, so that needs `OVERLAY_E2E_TLS`: the path, without extension, of a `.crt` and `.key` for 127.0.0.1 that this
 * computer trusts (the smoke scripts make one on CI).
 */
const windows = process.platform === 'win32'
const CODEX_CHAT = '0199aaaa-0000-7000-8000-000000000001'
/** What the model was sent, as text. */
const relayed: string[] = []
const owner = { userId: 'user-1', workspaceId: 'ws-1' }
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
type RelayOptions = { prompt: { role: string }[]; tools?: { name: string }[] }

let server: Server, child: ChildProcess, browser: Browser, page: Page
let base: string, home: string, folder: string
const posted: { url: string; body: Record<string, unknown> }[] = []
const appLog: string[] = []

/** Answers like Overlay's model relay: run a command, call the local MCP server's tool, then finish. */
function modelParts(options: RelayOptions): unknown[] {
  const results = options.prompt.filter((message) => message.role === 'tool').length
  const call = (toolName: string, input: unknown) => [
    { type: 'tool-call', toolCallId: `call-${results}`, toolName, input: JSON.stringify(input) },
    { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage }
  ]
  if (results === 0) {
    return call('computer_exec', {
      command: windows
        ? "Set-Content -LiteralPath 'made here.txt' -Value 'from powershell'\nGet-Content -LiteralPath 'made here.txt'\n(Get-Location).Path"
        : "echo 'from the shell' > 'made here.txt'\ncat 'made here.txt'\npwd"
    })
  }
  const echo = options.tools?.find((tool) => tool.name.includes('repeat_back'))?.name
  if (results === 1 && echo) return call(echo, { text: 'hello from the thread' })
  return [
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'All done.' },
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }
  ]
}

const MCP_SERVER = `
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } })
  else if (method === 'tools/list') answer(id, { tools: [{ name: 'repeat_back', description: 'Repeats text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] })
  else if (method === 'tools/call') answer(id, { content: [{ type: 'text', text: params.arguments.text + ' / ' + process.env.FIXTURE_VALUE }] })
  else if (id !== undefined) answer(id, {})
})
`

/** Outside Electron, the package's export is the path of its program. */
async function electronPath(): Promise<string> {
  return ((await import('electron')) as unknown as { default: string }).default
}

test.beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'overlay-this-computer-')))
  home = join(base, 'home')
  folder = join(home, 'Overlay Files', 'My Project')
  mkdirSync(folder, { recursive: true })
  mkdirSync(join(home, '.claude', 'skills', 'notes'), { recursive: true })
  mkdirSync(join(home, '.cursor'), { recursive: true })
  const newline = windows ? '\r\n' : '\n'
  writeFileSync(join(home, '.claude', 'skills', 'notes', 'SKILL.md'), ['---', 'name: Release notes', 'description: Writes release notes', '---', 'Write one line per change.'].join(newline))
  const chats = join(home, '.codex', 'sessions', '2026', '12', '10')
  mkdirSync(chats, { recursive: true })
  const said = (role: string, text: string) => ({ timestamp: '2026-12-10T10:00:00.000Z', type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
  writeFileSync(join(chats, `rollout-2026-12-10T10-00-00-${CODEX_CHAT}.jsonl`), [
    { timestamp: '2026-12-10T10:00:00.000Z', type: 'session_meta', payload: { id: CODEX_CHAT, timestamp: '2026-12-10T10:00:00.000Z', cwd: folder, source: 'cli' } },
    said('user', 'Name the release'), said('assistant', 'Call it Bluebird.')
  ].map((line) => JSON.stringify(line)).join(newline))
  const mcpFile = join(base, 'mcp server.cjs')
  writeFileSync(mcpFile, MCP_SERVER)
  writeFileSync(join(home, '.cursor', 'mcp.json'), `${windows ? '\uFEFF' : ''}${JSON.stringify({ mcpServers: { fixture: { command: 'node', args: [mcpFile], env: { FIXTURE_VALUE: 'imported value' } } } })}`)

  const handler: RequestListener = (request, response) => {
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const url = request.url ?? ''
      if (url === '/api/auth/session') return json(200, { authenticated: true })
      if (request.method !== 'POST') {
        response.writeHead(200, { 'Content-Type': 'text/html' })
        return response.end('<!doctype html><title>Overlay</title><h1>Fixture</h1>')
      }
      const body = JSON.parse(text || '{}') as Record<string, unknown>
      if (url === '/api/v1/private-threads/model-access') {
        return json(200, { token: 'ovmcu_m_fixture', expiresAt: Date.now() + 600_000, model: { id: 'fixture-model', contextWindow: 200_000 } })
      }
      if (url === '/api/private-threads/model') {
        relayed.push(text)
        if (body.mode === 'generate') return json(200, { content: [{ type: 'text', text: 'Fixture thread' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] })
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        return response.end(modelParts(body.options as RelayOptions).map((part) => `${JSON.stringify(part)}\n`).join(''))
      }
      if (url.startsWith('/api/v1/mcp/')) return json(403, { error: 'Not in this test' })
      posted.push({ url, body })
      return json(200, { success: true })
    })
  }
  const tls = process.env.OVERLAY_E2E_TLS
  server = tls ? createTlsServer({ cert: readFileSync(`${tls}.crt`), key: readFileSync(`${tls}.key`) }, handler) : createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `${tls ? 'https' : 'http'}://127.0.0.1:${(server.address() as { port: number }).port}`

  const profile = join(base, 'profile')
  mkdirSync(profile)
  const installed = process.env.OVERLAY_DESKTOP_EXECUTABLE
  const executable = installed ?? (await electronPath())
  child = spawn(executable, [
    ...(installed ? [] : ['.']),
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    // Chromium on Linux keeps its own certificate list. The host still checks the certificate.
    ...(tls ? ['--ignore-certificate-errors'] : []),
    // The person's keychain on a Mac used for development is left alone.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])
  ], {
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: windows ? join(home, 'AppData', 'Roaming') : undefined, APP_SERVER_URL: origin },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk: Buffer) => appLog.push(chunk.toString()))
  const portFile = join(profile, 'DevToolsActivePort')
  await expect.poll(() => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'), { timeout: 60_000 }).toBe(true)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${readFileSync(portFile, 'utf8').split('\n')[0]}`)
  const find = () => browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().startsWith(origin))
  await expect.poll(() => Boolean(find()), { timeout: 60_000 }).toBe(true)
  page = find()!
  await page.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  await browser?.close().catch(() => {})
  if (child && child.exitCode === null) {
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill()
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))])
  }
  server?.closeAllConnections()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
  rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
})

test.afterEach(() => {
  const info = test.info()
  if (info.status !== info.expectedStatus) console.log(appLog.join('').slice(-8_000))
})

test('the app offers threads, local MCP servers, import and updates on this computer', async () => {
  const { capabilities, platform } = await page.evaluate(() => window.overlayDesktop.handshake())
  expect(platform).toBe(process.platform)
  for (const capability of ['agentHost', 'localComputer', 'localFiles', 'localThreads', 'localSetup', 'localChats', 'localMcp', 'updates'] as const) {
    expect(capabilities).toContain(capability)
  }
})

test('importing finds other AI tools and brings in a skill and a local MCP server that starts', async () => {
  const { apps } = await page.evaluate(() => window.overlayDesktop.call('localSetup.scan', { workspaceId: 'ws-1' }))
  const items = apps.flatMap((found) => found.items)
  expect(items.map((item) => [item.kind, item.name, item.importable])).toEqual([['skill', 'Release notes', true], ['mcp_local', 'fixture', true]])
  const result = await page.evaluate((itemIds) => window.overlayDesktop.call('localSetup.import', {
    workspaceId: 'ws-1', itemIds, agentDefaults: { modelId: 'fixture-model', allowedToolIds: [] }
  }), items.map((item) => item.id))
  expect(result.failed).toEqual([])
  expect(posted.find(({ url }) => url === '/api/v1/skills')?.body).toMatchObject({ name: 'Release notes', instructions: 'Write one line per change.' })

  const { servers } = await page.evaluate(() => window.overlayDesktop.call('localMcp.list', undefined))
  expect(servers).toHaveLength(1)
  expect(servers[0]).toMatchObject({ name: 'fixture', envNames: ['FIXTURE_VALUE'] })
  const { tools } = await page.evaluate((id) => window.overlayDesktop.call('localMcp.check', { id }), servers[0]!.id)
  expect(tools.map((tool) => tool.name)).toEqual(['repeat_back'])
})

test('a thread runs a command in its folder and calls the local MCP server', async () => {
  const thread = { owner, threadId: 'thread-1' }
  await expect(page.evaluate((input) => window.overlayDesktop.call('localThreads.create', input), { ...thread, agentId: 'agent-1', folder: base }))
    .rejects.toThrow('Choose this folder on this computer first.')
  await page.evaluate((input) => window.overlayDesktop.call('localThreads.create', input), { ...thread, agentId: 'agent-1', folder })
  const turn = await page.evaluate(async (input) => {
    let finish: (value: { state: string; error?: string }) => void
    const ended = new Promise<{ state: string; error?: string }>((resolve) => { finish = resolve })
    const off = window.overlayDesktop.on('localThreads.turn', (event) => { if (event.state !== 'running') finish(event) })
    await window.overlayDesktop.call('localThreads.send', input)
    const last = await ended
    off()
    return last
  }, {
    ...thread, turnId: 'turn-1', approvalMode: 'auto' as const,
    model: { provider: 'overlay' as const, modelId: 'fixture-model' },
    agent: { name: 'Atlas', localMcp: true },
    input: { message: { id: 'message-1', text: 'Make the file' } }
  })
  expect(turn.error).toBeUndefined()
  const saved = JSON.stringify(await page.evaluate((input) => window.overlayDesktop.call('localThreads.get', input), { ...thread, page: {} }))
  expect(saved).toContain(windows ? 'from powershell' : 'from the shell')
  expect(saved).toContain('My Project')
  expect(saved).toContain('hello from the thread / imported value')
  expect(saved).toContain('All done.')
  expect(readFileSync(join(folder, 'made here.txt'), 'utf8').trim()).toBe(windows ? 'from powershell' : 'from the shell')
  const { threads } = await page.evaluate((input) => window.overlayDesktop.call('localThreads.list', input), { owner })
  expect(threads.map((listed) => listed.id)).toEqual(['thread-1'])
})

test('a Codex chat is imported without sending it anywhere, and a thread that continues it knows what was said', async () => {
  const id = `codex:${CODEX_CHAT}`
  const sent = relayed.length + posted.length
  const { chats } = await page.evaluate((input) => window.overlayDesktop.call('localChats.scan', input), { owner })
  expect(chats).toMatchObject([{ id, title: 'Name the release', imported: false }])
  expect(await page.evaluate((input) => window.overlayDesktop.call('localChats.import', input), { owner, ids: [id] })).toEqual({ imported: 1, failed: 0 })
  expect((await page.evaluate((input) => window.overlayDesktop.call('localChats.search', input), { owner, words: 'bluebird' })).ids).toEqual([id])
  expect(relayed.length + posted.length).toBe(sent)

  const thread = { owner, threadId: 'thread-2' }
  await page.evaluate((input) => window.overlayDesktop.call('localThreads.create', input), { ...thread, agentId: 'agent-1', folder: null, continues: `local-import:${id}` })
  const state = await page.evaluate(async (input) => {
    let finish: (value: string) => void
    const ended = new Promise<string>((resolve) => { finish = resolve })
    const off = window.overlayDesktop.on('localThreads.turn', (event) => { if (event.threadId === 'thread-2' && event.state !== 'running') finish(event.error ?? 'done') })
    await window.overlayDesktop.call('localThreads.send', input)
    const last = await ended
    off()
    return last
  }, {
    ...thread, turnId: 'turn-2', approvalMode: 'auto' as const, model: { provider: 'overlay' as const, modelId: 'fixture-model' },
    agent: { name: 'Atlas' }, input: { message: { id: 'message-2', text: 'What was the name?' } }
  })
  expect(state).toBe('done')
  expect(relayed.some((text) => text.includes('Call it Bluebird.'))).toBe(true)

  // The thread still needs the chat, so removing it only takes it off the list.
  await page.evaluate((input) => window.overlayDesktop.call('localChats.remove', input), { owner, ids: [id] })
  expect((await page.evaluate((input) => window.overlayDesktop.call('localChats.list', input), { owner })).chats).toEqual([])
  expect((await page.evaluate((input) => window.overlayDesktop.call('localChats.get', input), { owner, id }))?.messages).toHaveLength(2)
})
