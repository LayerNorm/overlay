import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import type { DesktopBridge } from '@overlay/desktop-bridge'

declare global {
  interface Window {
    overlayDesktop: DesktopBridge
  }
}
let server: Server, app: ElectronApplication, page: Page, profile: string, origin: string
const isMac = process.platform === 'darwin'

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/api/auth/session') {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ authenticated: true }))
      return
    }
    response.setHeader('Content-Type', 'text/html')
    response.end(
      '<!doctype html><html><head><title>Overlay</title></head><body><h1>Bridge fixture</h1><iframe src="about:blank"></iframe></body></html>'
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  profile = mkdtempSync(join(tmpdir(), 'overlay-bridge-qa-'))
  app = await electron.launch({
    args: ['.', `--user-data-dir=${profile}`],
    env: { ...process.env, APP_SERVER_URL: origin }
  })
  page = await app.firstWindow()
  await expect
    .poll(() =>
      app
        .windows()
        .find((win) => win.url().startsWith(origin))
        ?.url()
    )
    .toMatch(/\/app$/)
  page = app.windows().find((win) => win.url().startsWith(origin))!
  await page.waitForLoadState('domcontentloaded')
})
test.afterAll(async () => {
  await app?.close().catch(() => {})
  await new Promise<void>((resolve) => server?.close(() => resolve()))
  rmSync(profile, { recursive: true, force: true })
})

test('the actual sandboxed preload exposes a versioned bridge and no Node or legacy API', async () => {
  const result = await page.evaluate(async () => ({
    info: await window.overlayDesktop.handshake(),
    node: typeof (window as unknown as { require?: unknown }).require,
    legacy: 'overlay' in window || 'electron' in window || 'recorder' in window
  }))
  expect(result.info.bridgeVersion).toBe(1)
  expect(result.info.platform).toBe(process.platform)
  if (isMac) {
    expect(result.info.capabilities).toContain('agentHost')
  } else {
    const expected = ['auth', 'authSignUp', 'notifications', 'window']
    if (process.env.SENTRY_DSN) expected.push('diagnostics')
    expect([...result.info.capabilities].sort()).toEqual(expected.sort())
  }
  expect(result.node).toBe('undefined')
  expect(result.legacy).toBe(false)
  const child = page.frames().find((frame) => frame !== page.mainFrame())!
  expect(await child.evaluate(() => 'overlayDesktop' in window)).toBe(false)
})
test('unknown methods and invalid native arguments are rejected in the main process', async () => {
  const failures = await page.evaluate(async () => {
    const call = window.overlayDesktop.call as (method: string, input: unknown) => Promise<unknown>
    const requests = [
      ['unknown', undefined],
      ['window.setBadgeCount', { count: -1 }],
      ['window.openExternal', { url: 'file:///etc/passwd' }]
    ] as const
    return Promise.all(
      requests.map(async ([method, input]) => {
        try {
          await call(method, input)
          return false
        } catch {
          return true
        }
      })
    )
  })
  expect(failures).toEqual([true, true, true])
})
test('cloud previews accept badge updates and reject Mac-only bridge calls', async () => {
  test.skip(isMac, 'Cloud preview restrictions apply to Windows and Linux')
  await page.evaluate(() => window.overlayDesktop.call('window.setBadgeCount', { count: 0 }))
  for (const method of ['agentHost.status', 'localComputer.status', 'localMcp.list'] as const) {
    await expect(
      page.evaluate((name) => window.overlayDesktop.call(name, undefined), method)
    ).rejects.toThrow('Unsupported desktop capability.')
  }
})
test('offline fallback has no bridge and retries the pinned server', async () => {
  const port = (server.address() as { port: number }).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await page.reload().catch(() => {})
  await expect(page.getByRole('heading', { name: "Can't reach Overlay" })).toBeVisible()
  expect(await page.evaluate(() => 'overlayDesktop' in window)).toBe(false)
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  await page.getByRole('link', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Bridge fixture' })).toBeVisible()
  expect((await page.evaluate(() => window.overlayDesktop.handshake())).bridgeVersion).toBe(1)
})
test('event unsubscribe stops delivery and a foreign top frame receives no bridge', async () => {
  const count = await page.evaluate(async () => {
    let calls = 0
    const off = window.overlayDesktop.on('window.focus', () => calls++)
    off()
    off()
    return calls
  })
  expect(count).toBe(0)
  await page.goto('data:text/html,<title>Untrusted</title><h1>Untrusted</h1>')
  expect(await page.evaluate(() => 'overlayDesktop' in window)).toBe(false)
})

test('quitting exits the native app', async () => {
  await page.goto(origin + '/app/work')
  const closed = app.waitForEvent('close', { timeout: 10_000 })
  await app.evaluate(({ app: nativeApp }) => nativeApp.quit())
  await closed
})
