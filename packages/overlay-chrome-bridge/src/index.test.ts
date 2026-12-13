import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHROME_EXTENSION_ORIGIN,
  PAGE_TEXT_LIMIT,
  appLocation,
  clipPageText,
  envelope,
  pageContextFile,
  parseAppLocation,
  parseAppRequest,
  parseExtensionReply,
} from './index.ts'

test('the extension origin matches the manifest key id', () => {
  assert.match(CHROME_EXTENSION_ORIGIN, /^chrome-extension:\/\/[a-p]{32}$/)
})

test('app requests round-trip and anything else is dropped', () => {
  assert.deepEqual(parseAppRequest(envelope({ type: 'page.context', id: 'a' })), { type: 'page.context', id: 'a' })
  assert.equal(parseAppRequest({ type: 'page.current', id: 'a' }), null)
  assert.equal(parseAppRequest({ channel: 'overlay-chrome', v: 2, type: 'page.current', id: 'a' }), null)
  assert.equal(parseAppRequest(envelope({ type: 'page.current', id: 'x'.repeat(65) })), null)
  assert.equal(parseAppRequest(envelope({ type: 'tabs.close', id: 'a' } as never)), null)
  const open = { type: 'tab.open', id: 'a', url: 'https://checkout.stripe.com/c/pay' } as const
  assert.deepEqual(parseAppRequest(envelope(open)), open)
  for (const url of ['javascript:alert(1)', 'chrome://settings', 'file:///etc/passwd', '/relative']) {
    assert.equal(parseAppRequest(envelope({ ...open, url })), null)
  }
  assert.deepEqual(parseExtensionReply(envelope({ type: 'tab.open', id: 'a', opened: true })), { type: 'tab.open', id: 'a', opened: true })
})

test('replies keep only http pages and well-formed context', () => {
  const page = { url: 'https://example.com/a', title: 'A' }
  assert.deepEqual(parseExtensionReply(envelope({ type: 'page.current', id: '1', page, needsConsent: false })), { type: 'page.current', id: '1', page, needsConsent: false })
  assert.deepEqual(
    parseExtensionReply(envelope({ type: 'page.current', id: '1', page: { url: 'chrome://settings', title: 'S' }, needsConsent: false })),
    { type: 'page.current', id: '1', page: null, needsConsent: false },
  )
  const context = { ...page, selection: '', text: 'Body', truncated: false }
  assert.deepEqual(parseExtensionReply(envelope({ type: 'page.context', id: '2', context })), { type: 'page.context', id: '2', context })
  assert.deepEqual(
    parseExtensionReply(envelope({ type: 'page.context', id: '2', context: { ...context, text: 'x'.repeat(PAGE_TEXT_LIMIT + 1) } })),
    { type: 'page.context', id: '2', context: null },
  )
})

test('consent: the app can ask or take it back, never give it, and a page never comes without it', () => {
  for (const type of ['consent.status', 'consent.request', 'consent.revoke'] as const) {
    assert.deepEqual(parseAppRequest(envelope({ type, id: 'a' })), { type, id: 'a' })
  }
  assert.equal(parseAppRequest(envelope({ type: 'consent.set', id: 'a', agreed: true } as never)), null)
  assert.deepEqual(parseExtensionReply(envelope({ type: 'consent', id: 'a', agreed: 'yes' } as never)), { type: 'consent', id: 'a', agreed: false })
  assert.deepEqual(
    parseExtensionReply(envelope({ type: 'page.current', id: 'a', page: { url: 'https://example.com/', title: 'A' }, needsConsent: true })),
    { type: 'page.current', id: 'a', page: null, needsConsent: true },
  )
})

test('page text is clipped to the limit', () => {
  assert.deepEqual(clipPageText('a\n\n\n\nb'), { text: 'a\n\nb', truncated: false })
  const long = clipPageText('x'.repeat(PAGE_TEXT_LIMIT + 10))
  assert.equal(long.text.length, PAGE_TEXT_LIMIT)
  assert.equal(long.truncated, true)
})

test('the attached file names the page and includes the selection first', () => {
  const file = pageContextFile({
    url: 'https://example.com/orders',
    title: 'Orders / November',
    selection: 'Late: #1042',
    text: 'All orders',
    truncated: true,
  })
  assert.equal(file.name, 'Orders November.md')
  assert.equal(
    file.content,
    '# Orders / November\n\nhttps://example.com/orders\n\n## Selected text\n\nLate: #1042\n\n## Page text\n\nAll orders\n\n_The page text was cut short._\n',
  )
  assert.equal(pageContextFile({ url: 'https://example.com/', title: '', selection: '', text: '', truncated: false }).name, 'example.com.md')
})

test('the app can say which of its own pages it shows, and nothing else', () => {
  assert.equal(parseAppLocation(appLocation('/app/w/me/agents?id=1')), '/app/w/me/agents?id=1')
  assert.equal(parseAppLocation(appLocation('/w/me/personal/agents?id=1')), '/w/me/personal/agents?id=1')
  for (const path of ['//evil.example', '@evil.example', '/apple', 'https://evil.example/app', `/app/${'x'.repeat(2_048)}`]) {
    assert.equal(parseAppLocation(appLocation(path)), null, path)
  }
  assert.equal(parseAppLocation({ type: 'app.location', path: '/app' }), null)
})

test('the app learns whether it may connect the browser, and says when the person turned it off', () => {
  const state = (browser: unknown) => {
    const reply = parseExtensionReply(envelope({ type: 'browser.status', id: 'a', status: { browser, sites: [] } } as never))
    return reply?.type === 'browser.status' ? reply.status.browser : null
  }
  assert.deepEqual(state({ state: 'off', autoConnect: true }), { state: 'off', autoConnect: true })
  assert.deepEqual(state({ state: 'off', autoConnect: 'yes' }), { state: 'off' })
  const on = { state: 'on', workspaceId: 'w', environmentId: 'e', online: true }
  assert.deepEqual(state({ ...on, idle: true }), { ...on, idle: true })
  assert.deepEqual(state(on), on)
  assert.deepEqual(parseAppRequest(envelope({ type: 'browser.disable', id: 'a', byPerson: true })), { type: 'browser.disable', id: 'a', byPerson: true })
  assert.deepEqual(parseAppRequest(envelope({ type: 'browser.disable', id: 'a' })), { type: 'browser.disable', id: 'a' })
})
