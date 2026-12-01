import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanPostHogEvent, cleanVercelEvent } from './analytics-privacy'

const THREAD = 'private_0123456789abcdef01234567'
const AGENT = 'k57abc123def456ghi789jkl012mno34'
const PAGE = `https://overlay.works/app/w/acme/agents?scope=personal&agent=${AGENT}&id=${THREAD}#${THREAD}`

function browse(referrer: string) {
  Object.assign(globalThis, { document: { referrer }, window: { location: { host: 'overlay.works' } } })
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'window')
})

test('Vercel events keep the page and drop every ID, for page views and speed data', () => {
  for (const type of ['pageview', 'event', 'vital'] as const) {
    assert.deepEqual(cleanVercelEvent({ type, url: PAGE }), {
      type, url: 'https://overlay.works/app/w/:workspace/agents',
    })
  }
  assert.equal(cleanVercelEvent({ url: `https://overlay.works/app/agents/${AGENT}` })?.url, 'https://overlay.works/app/agents/:id')
  assert.equal(cleanVercelEvent({ url: 'not an address' }), null)
})

test('marketing page views keep their page and campaign values only', () => {
  browse('https://www.google.com/')
  assert.equal(
    cleanVercelEvent({ url: `https://overlay.works/pricing?utm_source=news&utm_campaign=fall&id=${THREAD}#plans` })?.url,
    'https://overlay.works/pricing?utm_source=news&utm_campaign=fall',
  )
  assert.equal(cleanVercelEvent({ url: 'https://overlay.works/' })?.url, 'https://overlay.works/')
})

test('a referrer with a private thread ID is never sent by Vercel', () => {
  // The script adds a referrer from another site and skips one from this site.
  browse(`https://app.example.com/?id=${THREAD}`)
  assert.equal(cleanVercelEvent({ url: 'https://overlay.works/pricing' }), null)
  browse(PAGE)
  assert.equal(cleanVercelEvent({ url: 'https://overlay.works/pricing' })?.url, 'https://overlay.works/pricing')
})

test('PostHog events drop IDs from addresses and referrers, including those saved on the person', () => {
  const cleaned = cleanPostHogEvent({
    event: '$pageview',
    properties: {
      token: 'phc_project',
      $current_url: PAGE,
      $session_entry_url: PAGE,
      $session_entry_pathname: `/app/agents/${AGENT}`,
      $prev_pageview_pathname: '/app/w/acme/agents',
      $referrer: PAGE,
      $session_entry_referrer: '$direct',
      utm_source: 'news',
      nested: { list: [`opened ${THREAD}`] },
    },
    $set: { $current_url: PAGE },
    $set_once: { $initial_current_url: PAGE, $initial_referrer: PAGE, $initial_pathname: '/pricing' },
  })
  assert.ok(cleaned)
  const sent = JSON.stringify(cleaned)
  assert.doesNotMatch(sent, /private_/)
  assert.doesNotMatch(sent, new RegExp(AGENT))
  assert.doesNotMatch(sent, /acme/)
  assert.deepEqual(cleaned.properties, {
    token: 'phc_project',
    $current_url: 'https://overlay.works/app/w/:workspace/agents',
    $session_entry_url: 'https://overlay.works/app/w/:workspace/agents',
    $session_entry_pathname: '/app/agents/:id',
    $prev_pageview_pathname: '/app/w/:workspace/agents',
    $referrer: 'https://overlay.works/',
    $session_entry_referrer: '$direct',
    utm_source: 'news',
    nested: { list: ['opened [private thread]'] },
  })
  assert.equal(cleanPostHogEvent(null), null)
})
