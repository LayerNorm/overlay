/** macOS integration test. Pass an extension built for http://localhost:4780. Uses a disposable profile and SQLite DB. */
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const desktop = join(root, 'apps/desktop')
const { build } = createRequire(join(desktop, 'package.json'))('esbuild')
const { chromium } = createRequire(join(root, 'package.json'))('playwright')
const dir = mkdtempSync(join(tmpdir(), 'overlay-local-'))
const profile = join(dir, 'profile')
const resources = process.env.OVERLAY_QA_RESOURCES ?? '/Applications/Overlay.app/Contents/Resources'
const extension = resolve(process.argv[2])
const origin = 'http://localhost:4780'
const site = 'http://shop.test:4781'
const owner = { userId: 'qa', workspaceId: 'ws' }
const name = 'OverlayChrome__chrome_browser'
let step = 0
const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
}
function model(body) {
  const { options, mode } = JSON.parse(body)
  if (mode === 'generate')
    return JSON.stringify({
      content: [{ type: 'text', text: 'QA thread' }],
      finishReason: { unified: 'stop' },
      usage,
      warnings: [],
    })
  const browser = options.tools?.find((t) => t.name === name)
  console.log('model step', step, 'browser discovered', Boolean(browser))
  assert.ok(browser)
  const action = [{ action: 'new_tab', url: site + '/' }, { action: 'snapshot' }, null, { action: 'read_text' }, null][
    step++
  ]
  if (step === 3 || step === 5) assert.match(JSON.stringify(options.prompt.at(-1)), /Local test marker/)
  const end = action ? 'tool-calls' : 'stop'
  const parts = action
    ? [{ type: 'tool-call', toolName: name, toolCallId: 'call' + step, input: JSON.stringify(action) }]
    : [
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: 'Confirmed ' + step },
        { type: 'text-end', id: 't' },
      ]
  return (
    [
      { type: 'stream-start', warnings: [] },
      ...parts,
      { type: 'finish', finishReason: { unified: end, raw: end }, usage },
    ]
      .map((p) => JSON.stringify(p))
      .join('\n') + '\n'
  )
}

const web = await build({
  stdin: {
    contents:
      "import {watchChromeThreads} from './src/components/desktop/chrome-threads';watchChromeThreads('qa',c=>window.qa=c?.bridge)",
    resolveDir: root,
  },
  write: false,
  bundle: true,
  platform: 'browser',
  tsconfig: join(root, 'tsconfig.json'),
})
const app = createServer(async (req, res) => {
  const url = req.url
  const json = (obj) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(obj))
  }
  if (url === '/api/auth/session') return json({ authenticated: true, user: { id: 'qa' } })
  if (url === '/api/v1/agent-environments') {
    assert.equal(req.headers['x-overlay-workspace-id'], 'ws')
    return json({ environments: [{ id: 'env', kind: 'browser', approvedByUserId: 'qa', status: 'online' }] })
  }
  if (url.endsWith('/enroll'))
    return json({
      protocolVersion: 1,
      workspaceId: 'ws',
      environmentId: 'env',
      verificationPhrase: 'amber-birch-cedar',
      proofChallenge: 'c'.repeat(43),
      proofChallengeExpiresAt: Date.now() + 60000,
    })
  if (url.endsWith('/credentials'))
    return json({ environmentId: 'env', workspaceId: 'ws', token: 't'.repeat(43), expiresAt: Date.now() + 900000 })
  if (url.endsWith('/model-access'))
    return json({
      token: 'ovmcu_m_fixture',
      expiresAt: Date.now() + 900000,
      model: { id: 'qa/model', contextWindow: 100000 },
    })
  if (url.endsWith('/model')) {
    let body = ''
    for await (const chunk of req) body += chunk
    res.end(model(body))
    return
  }
  if (url.endsWith('/local-tool-calls')) {
    await wait(500)
    return json({ protocolVersion: 1, calls: [] })
  }
  if (url === '/app') {
    res.setHeader('content-type', 'text/html')
    res.end('<script>' + web.outputFiles[0].text + '</script>')
    return
  }
  json({})
}).listen(4780)
const shop = createServer((_, res) => res.end('<title>Shop</title><h1>Local test marker</h1>')).listen(4781)

const fixture = join(dir, 'desktop.cjs')
// Substitute only Electron's shell, OS paths and sign-in. Run the actual Desktop service and installed Agent Host.
await build({
  stdin: {
    contents: "export * from './chrome-local';export {privateThreadsService} from './private-threads-service'",
    resolveDir: join(desktop, 'src/main/services'),
  },
  bundle: true,
  platform: 'node',
  outfile: fixture,
  plugins: [
    {
      name: 'shell',
      setup(b) {
        b.onResolve(
          { filter: /^(electron|\.\/web-shell|\.\/local-computer|\.\/security\/safe-storage-service)$/ },
          (a) => ({ path: a.path, namespace: 'fixture' }),
        )
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `
      export const app={isPackaged:true,getPath:()=>${JSON.stringify(dir)},getAppPath:()=>''},session={fromPartition:()=>({fetch})},
        ensureLocalComputerWorkFolder=()=>${JSON.stringify(dir)},safeStorageService={},getWebShellOrigin=()=>'${origin}',WEB_SHELL_PARTITION='',remoteWindows=[],sameOrigin=()=>true
    `,
        }))
      },
    },
  ],
})
process.resourcesPath = resources
const host = createRequire(import.meta.url)(fixture)
const service = host.privateThreadsService
let context
try {
  assert.ok(service.supportsLocalMcp())
  host.startChromeLocal({
    node: join(resources, 'agent-host/node'),
    home: dir,
    origin,
    fetch,
    info: async () => ({
      bridgeVersion: 1,
      platform: 'darwin',
      capabilities: ['localThreads', 'localThreadPages', 'chromeLocal', 'modelRelay'],
    }),
    dispatch: (method, input) => service[method.split('.')[1]](input),
  })
  const file = 'works.overlay.desktop.json'
  const manifest = join(dir, 'Library/Application Support/Google/Chrome/NativeMessagingHosts', file)
  for (let i = 0; i < 100 && !existsSync(manifest); i++) await wait(20)
  mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true })
  copyFileSync(manifest, join(profile, 'NativeMessagingHosts', file))
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--host-resolver-rules=MAP *.test 127.0.0.1',
    ],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const panel = await context.newPage()
  panel.on('pageerror', (e) => console.log(e.message))
  await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/sidepanel.html')
  const agree = panel.getByRole('button', { name: 'Agree and share my tab' })
  await agree.waitFor()
  await wait(850)
  await agree.click()
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'browser.enable', code: 'x'.repeat(32) }))
  async function frame() {
    for (let i = 0; i < 100; i++) {
      const f = panel.frames().find((f) => f.url() === origin + '/app')
      if (f && (await f.evaluate(() => !!window.qa))) return f
      await wait(100)
    }
    throw Error('No native bridge')
  }
  const call = async (method, input) =>
    (await frame()).evaluate(([m, i]) => window.qa.call('localThreads.' + m, i), [method, input])
  const thread = { owner, threadId: 'local-qa' }
  await call('create', { ...thread, agentId: 'qa', folder: null })
  assert.equal((await service.list({ owner, page: {} })).threads[0].id, thread.threadId)
  console.log('PASS Chrome created a local thread visible in Desktop')
  await assert.rejects(call('list', { owner: { ...owner, userId: 'other' } }), /same account/)
  await assert.rejects(call('setKey', {}), /Unsupported/)
  console.log('PASS owner isolation and key write refusal')
  const send = (n) => ({
    ...thread,
    agent: { name: 'QA', chromeBrowser: true },
    model: { provider: 'overlay', modelId: 'qa/model' },
    approvalMode: 'auto',
    turnId: 'turn' + n,
    input: { message: { id: 'msg' + n, text: 'Check the test site ' + n } },
  })
  await service.send(send(1))
  const allow = panel.getByRole('button', { name: 'Always allow' })
  await allow.waitFor({ timeout: 15000 })
  await wait(850)
  await allow.click()
  async function confirmed(n) {
    for (let i = 0; i < 100; i++) {
      const result = await call('get', { ...thread, page: {} })
      if (JSON.stringify(result.messages).includes('Confirmed ' + n)) return
      await wait(100)
    }
    throw Error('Missing reply ' + n)
  }
  await confirmed(3)
  console.log('PASS Desktop local turn opened and read a real tab through Chrome')
  await panel.reload()
  assert.equal((await call('list', { owner, page: {} })).threads[0].id, thread.threadId)
  await confirmed(3)
  await call('send', send(2))
  await confirmed(5)
  assert.match(JSON.stringify(await service.get({ ...thread, page: {} })), /Confirmed 5/)
  console.log('PASS reopened panel resumed the same thread and read the same tab')
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'browser.disable', byPerson: true }))
  await wait(250)
  assert.equal(
    await panel
      .frames()
      .find((f) => f.url() === origin + '/app')
      .evaluate(() => !!window.qa),
    false,
  )
  assert.equal(host.chromeLocal.launch(owner, thread.threadId, 'revoked', 'QA'), null)
  console.log('PASS turning off browser access disconnects both directions')
} finally {
  await context?.close()
  service.stopAll()
  host.chromeLocal?.close()
  app.close()
  shop.close()
  rmSync(dir, { recursive: true, force: true })
}
