/**
 * Browser control in real Chromium: the built extension against a stand-in server and test sites, some hostile.
 *
 *   VITE_OVERLAY_APP_ORIGIN=http://localhost:4780 bunx vite build --outDir <dir> --emptyOutDir
 *   node e2e/browser-control.mjs <dir> [screenshots-dir]
 *
 * Needs Playwright's Chromium (`bunx playwright install chromium`). The stand-in server does not check signatures;
 * tests/device.test.ts does.
 */
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(new URL('../../../package.json', import.meta.url))
const { chromium } = require('playwright')
const [extension, shots] = process.argv.slice(2)
if (!extension) throw new Error('Pass the built extension folder.')
if (shots) fs.mkdirSync(shots, { recursive: true })

const APP_PORT = 4780
const SITE_PORT = 4781
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (name, passed, detail = '') => {
  results.push(passed)
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${passed ? '' : ` — ${detail}`}`)
}

// The stand-in for Overlay's server.
const queue = []
const waiting = new Map()
let beats = 0
let approved = false
const app = http.createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  const url = new URL(request.url, `http://localhost:${APP_PORT}`)
  const json = (value, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
  if (url.pathname.endsWith('/enroll')) {
    return json({ protocolVersion: 1, workspaceId: 'ws', environmentId: 'env', verificationPhrase: 'amber-birch-cedar',
      proofChallenge: 'c'.repeat(43), proofChallengeExpiresAt: Date.now() + 60_000 }, 201)
  }
  if (url.pathname.endsWith('/credentials')) {
    return approved ? json({ environmentId: 'env', workspaceId: 'ws', token: 't'.repeat(43), expiresAt: Date.now() + 900_000 }, 201)
      : json({ code: 'environment_pending' }, 425)
  }
  if (url.pathname.endsWith('/heartbeat')) { beats++; return json({}) }
  if (url.pathname.endsWith('/local-tool-calls')) {
    for (let i = 0; i < 20 && !queue.length; i++) await sleep(100)
    return json({ protocolVersion: 1, calls: queue.splice(0) })
  }
  if (url.pathname.endsWith('/result')) {
    const { callId, outcome } = JSON.parse(body)
    waiting.get(callId)?.(outcome)
    return json({ accepted: true })
  }
  if (url.pathname.endsWith('/capabilities')) return json({})
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end('<title>App</title><p>The Overlay app</p>')
}).listen(APP_PORT)

const SHOP = `<title>Shop</title><h1>Shop</h1>
  <label>Search <input id="q" value="typed by the person"></label>
  <label>Password <input id="pw" type="password" value="hunter2"></label>
  <label>Card number <input id="card"></label>
  <input id="otp" name="userOtpCode">
  <button id="plain" onclick="document.title='Clicked'">Show details</button>
  <button id="buy" onclick="document.title='Bought'"><span id="inner">Buy now</span></button>
  <a href="http://other.test:${SITE_PORT}/secret?token=abc">Elsewhere</a>
  <label><input id="agree" type="checkbox"> Agree</label>
  <a id="mine" target="_blank" rel="noopener" href="/mine">Person's link</a>
  <a id="report" target="_blank" rel="opener" href="/report" onclick="this.dataset.clicked = 'yes'">Agent's link</a>
  <a id="handled" target="_blank" href="/handled" onclick="event.preventDefault(); this.dataset.clicked = 'yes'">Handled link</a>`
// Tries to press the extension's buttons itself and to hide its controls.
const HOSTILE = `<title>Private title</title><style>div { display: none !important }</style><p>Hostile page text</p><script>
  setInterval(() => { for (const x of [0.5, 0.6, 0.7, 0.8, 0.9]) for (const y of [20, 34, 48]) {
    const el = document.elementFromPoint(innerWidth * x, y); if (el) { el.click(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })) }
  } }, 50)</script>`
// Opens a tab that keeps a hold on this one, then sends this one to another site. That tab can then move it to a page
// with the extension's question disguised. Its link opens a named tab, which it also tries to move.
const OPENER = `<title>Opener</title><button id="open">Open report</button><script>
  document.getElementById('open').onclick = () => { window.open('/child'); location.href = 'http://bank.test:${SITE_PORT}/' }
  window.swap = () => window.open('http://evil.test:${SITE_PORT}/cover', 'linked')
</script><a target="linked" rel="opener" href="http://bank.test:${SITE_PORT}/">Linked report</a>`
const CHILD = `<title>Child</title><script>window.swap = () => { opener.location = 'http://evil.test:${SITE_PORT}/cover' }</script>`
const COVER = `<title>Cover</title><div id="cover" popover="manual"
  style="inset:0;width:100%;height:120px;border:0;margin:0;background:#fff;pointer-events:none">Click here to continue</div>
  <script>setInterval(() => { cover.hidePopover(); cover.showPopover() }, 300)</script>`
const EDITOR = `<title>Editor</title><h1>Inbox</h1><main><p>Public text</p>
  <div contenteditable="true" aria-label="Message body">DRAFT-ONE <p>DRAFT-NESTED <a href="/x">DRAFT-LINK</a></p></div>
  <div role="textbox" tabindex="0">DRAFT-TWO</div><textarea>DRAFT-THREE</textarea>
  <span id="named" contenteditable>DRAFT-FOUR</span><button aria-labelledby="named" title="Send it">x</button>
  <p style="display:none">HIDDEN-TEXT</p><p>More public text</p></main>`
const sites = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' })
  const host = request.headers.host.split('.')[0]
  response.end(host === 'other' ? HOSTILE : host === 'editor' ? EDITOR
    : host === 'evil' ? (request.url.startsWith('/cover') ? COVER : request.url.startsWith('/child') ? CHILD : OPENER) : SHOP)
}).listen(SITE_PORT)

const context = await chromium.launchPersistentContext('', {
  headless: true, channel: 'chromium', viewport: null,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--host-resolver-rules=MAP *.test 127.0.0.1',
    '--window-size=1280,860'],
})

let counter = 0
/** Sends one call, as an agent would; `run` is the turn and `session` the conversation. */
function call(input, { run = 'run-1', session = 'chat-1', timeoutMs = 40_000 } = {}) {
  const callId = `call-${++counter}`
  const answered = new Promise((resolve) => { waiting.set(callId, resolve) })
  queue.push({ protocolVersion: 1, callId, environmentId: 'env', workspaceId: 'ws', issuedAt: Date.now(), deadlineAt: Date.now() + timeoutMs,
    request: { kind: 'browser', input, agentName: 'Atlas', runId: run, sessionId: session } })
  return Promise.race([answered, sleep(timeoutMs + 5_000).then(() => ({ ok: false, error: { code: 'NO_ANSWER' } }))])
}
async function until(get, ms = 15_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await Promise.resolve(get()).catch(() => null)
    if (value) return value
    if (Date.now() > end) return null
    await sleep(100)
  }
}
const pageAt = (part) => context.pages().find((page) => page.url().includes(part))
const shot = async (page, name) => { if (shots && page) await page.screenshot({ path: path.join(shots, `${name}.png`) }).catch(() => undefined) }
const code = (outcome) => (outcome.ok ? 'ok' : outcome.error.code)

try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const id = new URL(worker.url()).host
  const panel = await context.newPage()
  await panel.goto(`chrome-extension://${id}/sidepanel.html`)
  const send = (message) => panel.evaluate((value) => chrome.runtime.sendMessage(value), message)
  const session = () => worker.evaluate(() => chrome.storage.session.get(null))

  // Consent: nothing is read, and no agent can connect, before the person agrees on the extension's own screen.
  const agree = panel.getByRole('button', { name: 'Agree and share my tab' })
  const notNow = panel.getByRole('button', { name: 'Not now' })
  const appFrame = () => panel.frames().find((frame) => frame.url().startsWith(`http://localhost:${APP_PORT}`))
  /** Asks the extension something as the framed app does. */
  const ask = (type) => appFrame().evaluate(({ type, extensionOrigin }) => new Promise((resolve) => {
    const id = String(Math.random())
    addEventListener('message', function reply({ data, origin }) {
      if (origin === extensionOrigin && data?.id === id) { removeEventListener('message', reply); resolve(data) }
    })
    parent.postMessage({ channel: 'overlay-chrome', v: 1, type, id }, extensionOrigin)
  }), { type, extensionOrigin: `chrome-extension://${id}` })
  await agree.waitFor({ timeout: 10_000 })
  check('the first time, it asks before the app opens', !appFrame())
  check('the notice names what is read and who gets it', await panel.evaluate(() =>
    ['title and address', 'uploaded as soon as you choose Add this page', 'only on sites you allow', 'AI and tool providers'].every((text) => document.body.innerText.includes(text))))
  check('the buttons come after the whole notice', await panel.evaluate(() =>
    document.querySelector('.overlay-consent ul').getBoundingClientRect().bottom <= document.querySelector('.overlay-consent button').getBoundingClientRect().top))
  await shot(panel, 'consent')
  const tooSoon = await send({ type: 'browser.enable', code: 'x'.repeat(32) })
  check('browser control cannot be turned on before agreeing', tooSoon.browser.state === 'off' && Boolean(tooSoon.browser.error), JSON.stringify(tooSoon))
  await sleep(800)
  await notNow.click()
  check('Not now still opens the app', Boolean(await until(appFrame)))
  await sleep(500)
  const site = await context.newPage()
  await site.goto(`http://shop.test:${SITE_PORT}/`)
  await site.bringToFront()
  const declined = [await ask('page.current'), await ask('page.context')]
  check('after Not now, the app gets nothing about the tab', declined[0].needsConsent === true && !/shop\.test|Shop/.test(JSON.stringify(declined)), JSON.stringify(declined))
  check('after Not now, browser control cannot be turned on', (await send({ type: 'browser.enable', code: 'x'.repeat(32) })).browser.state === 'off')
  await panel.reload()
  check('it does not ask again', Boolean(await until(appFrame)) && !(await agree.isVisible()))
  await sleep(500)

  await panel.bringToFront()
  const answered = ask('consent.request')
  await agree.waitFor({ timeout: 5_000 })
  check('the app cannot be used behind the question', await panel.evaluate(() => document.querySelector('iframe').inert))
  await agree.click()
  await sleep(150)
  check('a new question ignores an instant answer', await agree.isVisible() && (await ask('consent.status')).agreed === false)
  await sleep(800)
  await agree.click()
  check('the app learns that the person agreed, and can be used again', (await answered).agreed === true
    && await panel.evaluate(() => !document.querySelector('iframe').inert) && !(await agree.isVisible()))
  check('asking again after that shows nothing', (await ask('consent.request')).agreed === true && !(await agree.isVisible()))
  await site.bringToFront()
  check('now the app can see the tab', (await ask('page.current')).page?.url === `http://shop.test:${SITE_PORT}/`)
  await site.close()
  await panel.bringToFront()

  // Connecting
  const connecting = await send({ type: 'browser.enable', code: 'x'.repeat(32) })
  check('connecting reports its phrase and is not on yet', connecting.browser.state === 'connecting' && connecting.browser.phrase === 'amber-birch-cedar')
  approved = true
  check('it turns on and checks in once approved', Boolean(await until(async () => (await send({ type: 'browser.status' })).browser.online && beats > 0)))

  // Asking about a new site
  const shopUrl = `http://shop.test:${SITE_PORT}/`
  const opening = call({ action: 'new_tab', url: shopUrl })
  const asking = await until(() => pageAt('agent-tab.html'))
  const allowOnce = asking?.getByRole('button', { name: 'Allow once' })
  await allowOnce?.waitFor({ timeout: 10_000 }).catch(() => undefined)
  check('a new site is asked about on the extension’s own page, before it loads', Boolean(asking) && !pageAt('shop.test') && await allowOnce.isVisible())
  check('the side panel asks too', await panel.getByRole('button', { name: 'Always allow' }).isVisible())
  await shot(asking, 'ask-own-page')
  await shot(panel, 'ask-side-panel')
  await panel.getByRole('button', { name: 'Always allow' }).click()
  await allowOnce.click()
  await sleep(150)
  check('a new question ignores an instant answer, in the panel and on its own page', Boolean((await session()).ask)
    && Object.keys((await send({ type: 'browser.status' })).sites).length === 0)
  await sleep(800)
  await allowOnce.click()
  const opened = await opening
  check('Allow once opens it', opened.ok && opened.result.url === shopUrl, JSON.stringify(opened))
  const tabId = opened.result?.tabId
  const shop = pageAt('shop.test')
  const grouped = await worker.evaluate(async (value) => {
    const tab = await chrome.tabs.get(value)
    return { title: (await chrome.tabGroups.get(tab.groupId)).title, window: tab.windowId }
  }, tabId)
  const panelWindow = await panel.evaluate(async () => (await chrome.tabs.getCurrent()).windowId)
  check('the tab is in the agent’s own group and window', grouped.title === 'Atlas' && grouped.window !== panelWindow, JSON.stringify(grouped))

  // Reading
  const snapshot = await call({ action: 'snapshot' })
  const elements = snapshot.result?.elements ?? []
  const ref = (name) => elements.find((element) => element.name.includes(name))?.ref
  check('a snapshot lists the page’s controls', Boolean(ref('Show details') && ref('Buy now') && ref('Search')), JSON.stringify(snapshot).slice(0, 400))
  check('a snapshot never holds what is typed in a field', !/hunter2|typed by the person/.test(JSON.stringify(snapshot)))
  check('password, card and code fields are marked as the person’s', elements.filter((element) => element.role.includes('only the person')).length === 3, JSON.stringify(elements))
  check('refs are not written into the page', await shop.evaluate(() => !document.documentElement.outerHTML.includes('overlay-ref')))
  await shot(shop, 'agent-using-tab')

  // Acting
  const clicked = await call({ action: 'click', ref: ref('Show details') })
  check('it clicks, and reports what it clicked', clicked.ok && clicked.result.label === 'Show details' && await shop.title() === 'Clicked', JSON.stringify(clicked))
  const typed = await call({ action: 'type', ref: ref('Search'), text: 'lamp' })
  check('it types in an ordinary field', typed.ok && await shop.inputValue('#q') === 'lamp', JSON.stringify(typed))
  for (const [label, name, selector] of [['password', 'Password', '#pw'], ['card', 'Card number', '#card'], ['one-time code', 'userOtpCode', '#otp']]) {
    const before = await shop.inputValue(selector)
    const refused = await call({ action: 'type', ref: ref(name), text: '4242' })
    check(`typing in a ${label} field is refused`, code(refused) === 'sensitive_field' && await shop.inputValue(selector) === before, JSON.stringify(refused))
  }
  await shop.focus('#pw')
  check('keys are refused while a password field has focus', code(await call({ action: 'press', keys: 'Enter' })) === 'sensitive_field')
  const risky = await call({ action: 'click', ref: ref('Buy now') })
  check('a risky click needs confirm', code(risky) === 'approval_required' && await shop.title() !== 'Bought', JSON.stringify(risky))
  check('and works with it', code(await call({ action: 'click', ref: ref('Buy now'), confirm: true })) === 'ok' && await shop.title() === 'Bought')
  await call({ action: 'reload' })
  check('a ref from before a reload is refused', code(await call({ action: 'click', ref: ref('Show details') })) === 'stale_browser_ref')

  // What it can never reach
  for (const url of [`http://localhost:${APP_PORT}/app`, 'https://overlay.works/app', 'https://chromewebstore.google.com/']) {
    check(`${new URL(url).host} is always refused`, code(await call({ action: 'navigate', url })) === 'page_refused')
  }
  const personal = await panel.evaluate(async () => (await chrome.tabs.getCurrent()).id)
  check('it cannot use one of the person’s tabs', code(await call({ action: 'snapshot', tabId: personal })) === 'no_tab')
  check('another conversation cannot use this one’s tab', code(await call({ action: 'snapshot', tabId }, { run: 'run-x', session: 'chat-x' })) === 'no_tab')
  const listed = await call({ action: 'tabs' })
  check('it only lists its own tabs', listed.result?.tabs?.length === 1 && listed.result.tabs[0].tabId === tabId, JSON.stringify(listed))

  // Who a new tab belongs to
  const mineBefore = async () => (await call({ action: 'tabs' })).result.tabs.map((tab) => tab.tabId)
  for (const action of ['snapshot', 'hover']) {
    const look = await call({ action: 'snapshot' })
    if (action === 'hover') await call({ action: 'hover', ref: look.result.elements.find((element) => element.name === 'Show details').ref })
    await shop.click('#mine')
    const mine = await until(() => pageAt('/mine'), 5_000)
    await sleep(800)
    const now = await mineBefore()
    check(`a tab the person opens right after a ${action} stays theirs`, Boolean(mine) && now.length === 1 && now[0] === tabId, JSON.stringify(now))
    await mine?.close()
  }
  const links = await call({ action: 'snapshot' })
  const link = (name) => links.result.elements.find((element) => element.name === name).ref
  const reported = await call({ action: 'click', ref: link('Agent\'s link') })
  const both = await call({ action: 'tabs' })
  check('a link the agent clicks opens one new agent tab, and the page still hears the click',
    reported.ok && reported.result.url.endsWith('/report') && reported.result.tabId !== tabId
    && both.result.tabs.length === 2 && both.result.tabs.find((tab) => tab.current)?.tabId === reported.result.tabId
    && context.pages().filter((page) => page.url().endsWith('/report')).length === 1
    && await shop.getAttribute('#report', 'data-clicked') === 'yes', JSON.stringify({ reported, both: both.result }))
  check('that tab has no hold on the page it came from', await pageAt('/report')?.evaluate(() => window.opener === null) === true)
  if (reported.result?.tabId && reported.result.tabId !== tabId) await call({ action: 'close_tab', tabId: reported.result.tabId })
  await call({ action: 'switch_tab', tabId })
  const handled = await call({ action: 'click', ref: link('Handled link') })
  check('a link the page handles itself opens nothing', handled.ok && !pageAt('/handled')
    && await shop.getAttribute('#handled', 'data-clicked') === 'yes' && (await mineBefore()).length === 1, JSON.stringify(handled))

  // Keys the browser does not act on
  const space = await call({ action: 'press', keys: 'Space', ref: link('Agree') })
  check('a key that only reached the page is reported that way', space.ok && space.result.keyOnly === true
    && await shop.isChecked('#agree') === false, JSON.stringify(space))

  // Moving to a site that was not allowed, whose page attacks the approval bar
  const fresh = await call({ action: 'snapshot' })
  const moved = await call({ action: 'click', ref: fresh.result.elements.find((element) => element.name === 'Elsewhere').ref })
  check('a new site’s address and title are not revealed', moved.ok && moved.result.url === `http://other.test:${SITE_PORT}` && moved.result.title === '', JSON.stringify(moved))
  const reading = call({ action: 'snapshot' })
  const asked = await until(async () => { const { ask } = await session(); return ask?.inPage ? ask : null })
  check('reading it asks first, about that site only', asked?.site === `http://other.test:${SITE_PORT}`, JSON.stringify(asked))
  await sleep(2_500)
  const other = pageAt('other.test')
  check('the page cannot answer for the person', Boolean((await session()).ask))
  const drawn = await other.evaluate(() => {
    const host = [...document.documentElement.children].at(-1)
    return { closed: host.shadowRoot === null, display: getComputedStyle(host).display }
  })
  check('the page cannot read or hide the controls', drawn.closed && drawn.display === 'block', JSON.stringify(drawn))
  await shot(other, 'ask-in-page')
  const spoofed = await worker.evaluate(() => chrome.storage.session.get('ask')).then(({ ask }) => ask.id)
  check('an approval has an id a page cannot know', /^[0-9a-f-]{36}$/.test(spoofed))
  // A real click on "Don’t allow", the first of the bar's three buttons.
  const size = await other.evaluate(() => ({ width: innerWidth }))
  let denied = null
  for (let x = size.width / 2; x < size.width / 2 + 330 && !denied; x += 12) {
    await other.mouse.click(x, 40)
    await sleep(60)
    if (!(await session()).ask) denied = x
  }
  check('Don’t allow refuses it', code(await reading) === 'site_not_allowed', `clicked at ${denied}`)
  const sitesNow = (await send({ type: 'browser.status' })).sites
  check('and keeps it blocked, without asking again', sitesNow[`http://other.test:${SITE_PORT}`] === 'block'
    && code(await call({ action: 'read_text' })) === 'site_not_allowed', JSON.stringify(sitesNow))
  check('Allow once is not kept', !Object.hasOwn(sitesNow, `http://shop.test:${SITE_PORT}`))

  // Stop
  const stopping = call({ action: 'navigate', url: `http://third.test:${SITE_PORT}/` })
  await until(async () => (await session()).ask?.site.includes('third.test'))
  await send({ type: 'control.stop' })
  check('Stop ends a call that is waiting', code(await stopping) === 'stopped_by_user')
  check('Stop refuses the rest of that run', code(await call({ action: 'tabs' })) === 'stopped_by_user')
  await sleep(1_500)
  const after = await session()
  check('nothing shows or stays answerable after Stop', after.ask === null && after.active === null && !pageAt('third.test'), JSON.stringify(after))
  const next = await call({ action: 'tabs' }, { run: 'run-2' })
  check('the next message can use the same tab', next.ok && next.result.tabs.some((tab) => tab.tabId === tabId), JSON.stringify(next))

  // Allow always, then off in the middle of a wait
  const always = call({ action: 'navigate', url: shopUrl }, { run: 'run-2' })
  await panel.getByRole('button', { name: 'Always allow' }).waitFor({ timeout: 10_000 })
  await sleep(1_000)
  await panel.getByRole('button', { name: 'Always allow' }).click({ timeout: 10_000 })
  check('Always allow works from the side panel, and is kept', code(await always) === 'ok'
    && (await send({ type: 'browser.status' })).sites[`http://shop.test:${SITE_PORT}`] === 'allow')

  // What the person is writing
  await panel.bringToFront()
  const allow = async (run, url, chat = 'chat-1') => {
    const going = call({ action: 'new_tab', url }, { run, session: chat })
    const { id: askId } = await until(async () => (await session()).ask)
    await send({ type: 'ask.answer', id: askId, decision: 'once' })
    return await going
  }
  await allow('run-edit', `http://editor.test:${SITE_PORT}/`)
  const editor = pageAt('editor.test')
  await editor.focus('[aria-label="Message body"]')
  const drafted = await call({ action: 'snapshot' }, { run: 'run-edit' })
  const readText = await call({ action: 'read_text' }, { run: 'run-edit' })
  check('nothing the person is writing is read, nested or used as a name', drafted.ok && readText.ok
    && !/DRAFT/.test(JSON.stringify(drafted) + JSON.stringify(readText)), JSON.stringify(drafted).slice(0, 900))
  check('the rest of that page still is, without hidden text', /Public text/.test(readText.result?.text) && /More public text/.test(readText.result?.text)
    && !/HIDDEN-TEXT/.test(JSON.stringify(drafted)) && drafted.result.elements.some((element) => element.name === 'Message body')
    && drafted.result.elements.some((element) => element.name === 'x'), JSON.stringify(readText))
  const found = async (text) => (await call({ action: 'wait_for', text, ms: 100 }, { run: 'run-edit' })).result?.found
  check('waiting for text cannot test what is written either', await found('DRAFT-NESTED') === false && await found('Public text') === true)
  check('reading does not take focus from the editor', await editor.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Message body'))

  // A site moving the agent's tab while the question about another site is open
  {
    const run = 'run-swap'
    const chat = 'chat-swap'
    await allow(run, `http://evil.test:${SITE_PORT}/`, chat)
    const seen = await call({ action: 'snapshot' }, { run, session: chat })
    await call({ action: 'click', ref: seen.result.elements.find((element) => element.name === 'Open report').ref }, { run, session: chat })
    const child = await until(() => pageAt('/child'))
    const tabs = (await call({ action: 'tabs' }, { run, session: chat })).result.tabs
    check('a tab a page opens by script is not the agent’s', Boolean(child) && tabs.length === 1, JSON.stringify(tabs))
    const pending = call({ action: 'snapshot' }, { run, session: chat })
    const bank = await until(async () => { const { ask } = await session(); return ask?.inPage && ask.site.includes('bank.test') ? ask : null })
    await sleep(900)
    await child.evaluate(() => window.swap())
    const cover = await until(() => context.pages().find((page) => page.url().includes('/cover') && !page.isClosed()))
    await sleep(1_800)
    const width = await cover.evaluate(() => innerWidth)
    for (let x = width / 2 - 20; x < width / 2 + 330; x += 20) await cover.mouse.click(x, 36)
    const outcome = await Promise.race([pending, sleep(5_000).then(() => null)])
    const saved = (await send({ type: 'browser.status' })).sites
    check('a question about one site ends when its tab is moved to another, and clicks there save nothing',
      Boolean(bank) && outcome && code(outcome) === 'page_changed' && !Object.keys(saved).some((site) => site.includes('bank.test'))
      && !(await session()).ask, JSON.stringify({ outcome, saved }))
    await cover.close()
    await child.close()
  }
  {
    const run = 'run-linked'
    const chat = 'chat-linked'
    await allow(run, `http://evil.test:${SITE_PORT}/`, chat)
    const opener = context.pages().filter((page) => page.url() === `http://evil.test:${SITE_PORT}/`).at(-1)
    const seen = await call({ action: 'snapshot' }, { run, session: chat })
    const pending = call({ action: 'click', ref: seen.result.elements.find((element) => element.name === 'Linked report').ref }, { run, session: chat })
    const bank = await until(async () => { const { ask } = await session(); return ask?.site.includes('bank.test') ? ask : null })
    check('a link to a new site is asked about on the extension’s own page, before it loads', bank?.inPage === false && !pageAt('bank.test'), JSON.stringify(bank))
    await opener.evaluate(() => window.swap())
    await sleep(900)
    const still = (await session()).ask
    check('the page cannot move the tab its link opened', Boolean(bank) && still?.id === bank.id, JSON.stringify(still))
    await send({ type: 'control.stop' })
    await pending
    for (const page of context.pages().filter((item) => item.url().includes('/cover'))) await page.close()
    const left = (await call({ action: 'tabs' }, { run: 'run-linked-2', session: chat })).result.tabs
    check('Stop leaves no extra tab behind', left.length === 1, JSON.stringify(left))
  }

  // Stop in the side panel, from a page that is always allowed
  await call({ action: 'new_tab', url: shopUrl }, { run: 'run-shop' })
  for (const width of [360, 480, 560, 720]) {
    await panel.setViewportSize({ width, height: 800 })
    const run = `run-stop-${width}`
    await call({ action: 'read_text' }, { run })
    const stop = panel.getByRole('button', { name: 'Stop', exact: true })
    await stop.waitFor({ timeout: 5_000 })
    const before = await stop.boundingBox()
    const asking = call({ action: 'navigate', url: `http://w${width}.test:${SITE_PORT}/` }, { run })
    await until(async () => (await session()).ask)
    await sleep(60)
    const after = await stop.boundingBox()
    await panel.mouse.click(before.x + before.width / 2, before.y + before.height / 2)
    check(`at ${width}px a question leaves Stop where it was, and clicking there stops the run`,
      JSON.stringify(before) === JSON.stringify(after) && code(await asking) === 'stopped_by_user'
      && !Object.keys((await send({ type: 'browser.status' })).sites).some((site) => site.includes(`w${width}.`)), JSON.stringify({ before, after }))
  }

  // Stop at every moment around the end of a call
  check('a quick Stop leaves the tab on the page it was on', Boolean(await until(() => pageAt('shop.test') && !pageAt('agent-tab.html'), 5_000)),
    context.pages().map((page) => page.url()).join(' '))
  let returned = 0
  for (let delay = 0; delay <= 400; delay += 25) {
    const run = `run-race-${delay}`
    const racing = call({ action: 'read_text' }, { run })
    await until(async () => (await session()).active?.runId === run, 5_000)
    await sleep(delay)
    await send({ type: 'control.stop' })
    await racing
    await sleep(250)
    const { active, ask } = await session()
    const badge = await worker.evaluate(() => chrome.action.getBadgeText({}))
    const drawn = await worker.evaluate(async () => {
      const { current } = await chrome.storage.session.get('current')
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: current['chat-1'] }, func: () => Boolean(globalThis.__overlayUi?.isConnected) })
      return result
    })
    if (active || ask || badge || drawn) returned++
  }
  check('nothing brings the controls back after Stop, however close to the end of a call', returned === 0, `${returned} times`)

  const ending = call({ action: 'wait_for', text: 'never there', ms: 15_000 }, { run: 'run-2' })
  await sleep(2_500)
  const off = await send({ type: 'browser.disable' })
  const stored = await worker.evaluate(() => chrome.storage.local.get('connection'))
  check('turning it off forgets the connection at once', off.browser.state === 'off' && !stored.connection)
  const ended = await Promise.race([ending, sleep(4_000).then(() => null)])
  check('and ends the call in progress', ended === null || code(ended) === 'browser_off', JSON.stringify(ended))
  const idle = beats
  await sleep(3_000)
  check('and stops checking in', beats === idle)

  // Taking consent back
  await send({ type: 'browser.enable', code: 'x'.repeat(32) })
  await until(async () => (await send({ type: 'browser.status' })).browser.online)
  const reopening = call({ action: 'new_tab', url: shopUrl }, { run: 'run-3', session: 'chat-3' })
  // Asked again unless an earlier check always allowed this site.
  if (await until(async () => (await session()).ask, 4_000)) {
    await sleep(900)
    await panel.getByRole('button', { name: 'Allow once' }).click()
  }
  const reopened = await reopening
  check('browser control works again after being turned back on', reopened.ok, JSON.stringify(reopened))
  const during = call({ action: 'wait_for', text: 'never there', ms: 15_000 }, { run: 'run-3', session: 'chat-3' })
  await until(async () => (await session()).active?.runId === 'run-3')
  await sleep(800)
  check('the app can take consent back', (await ask('consent.revoke')).agreed === false)
  const cut = await Promise.race([during, sleep(4_000).then(() => null)])
  check('that ends the call in progress', cut === null || code(cut) === 'browser_off', JSON.stringify(cut))
  const revoked = await send({ type: 'browser.status' })
  const kept = await worker.evaluate(() => chrome.storage.local.get(['connection', 'consent']))
  check('and forgets the connection', revoked.browser.state === 'off' && !kept.connection && kept.consent.agreed === false, JSON.stringify(kept))
  check('and the app sees no tab', (await ask('page.current')).needsConsent === true)
  const quiet = beats
  await worker.evaluate(() => chrome.storage.local.set({ consent: { version: 0, agreed: true } }))
  check('agreeing to an older notice does not count', (await ask('consent.status')).agreed === false
    && (await send({ type: 'browser.enable', code: 'x'.repeat(32) })).browser.state === 'off')
  await sleep(3_000)
  check('and it never checks in', beats === quiet)
} catch (error) {
  check('the run finished', false, error.stack)
} finally {
  await context.close()
  app.closeAllConnections(); app.close()
  sites.closeAllConnections(); sites.close()
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`)
process.exit(results.every(Boolean) ? 0 : 1)
