import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeSentryEvent, sanitizeSentryTrace } from './sentry-sanitize'

test('sanitizeSentryEvent strips sensitive headers and cookies', () => {
  const event = {
    request: {
      headers: {
        Authorization: 'Bearer secret-token',
        cookie: 'overlay_session=abc',
        'x-api-key': 'sk-secret-key',
        'content-type': 'application/json',
      },
      cookies: { overlay_session: 'abc' },
      data: {
        prompt: 'use sk-test-secret',
      },
      url: 'https://example.com/callback?token=abc123&safe=1',
    },
    message: 'jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlMTIz',
  }

  const sanitized = sanitizeSentryEvent(event)

  assert.deepEqual(sanitized.request?.headers, {
    'content-type': 'application/json',
  })
  assert.equal(sanitized.request?.cookies, '[REDACTED]')
  assert.equal(sanitized.request?.data, '[REDACTED]')
  assert.equal(sanitized.request?.url, 'https://example.com/callback?token=%5BREDACTED%5D&safe=1')
  assert.equal(sanitized.message, '[REDACTED]')
})

test('sanitizeSentryEvent redacts nested strings without mutating the original event', () => {
  const original = {
    exception: {
      values: [
        {
          value: 'provider key pk_live_1234567890',
        },
      ],
    },
    extra: {
      nested: {
        token: '0123456789abcdef0123456789abcdef01234567',
      },
    },
    breadcrumbs: [
      {
        message: 'rk_live_1234567890',
      },
    ],
  }

  const sanitized = sanitizeSentryEvent(original)

  assert.equal(original.exception.values[0]?.value, 'provider key pk_live_1234567890')
  assert.equal(sanitized.exception.values[0]?.value, '[REDACTED]')
  assert.equal(sanitized.extra.nested.token, '[REDACTED]')
  assert.equal(sanitized.breadcrumbs[0]?.message, '[REDACTED]')
})

test('sanitizeSentryEvent removes identity and prompt fields before vendor delivery', () => {
  const sanitized = sanitizeSentryEvent({
    extra: {
      documentName: 'private.pdf',
      prompt: 'summarize this private document',
    },
    user: {
      email: 'person@example.com',
      id: 'user_1',
      username: 'Person Name',
    },
  })

  assert.deepEqual(sanitized.extra, {
    documentName: '[REDACTED]',
    prompt: '[REDACTED]',
  })
  assert.deepEqual(sanitized.user, {
    email: '[REDACTED]',
    id: 'user_1',
    username: '[REDACTED]',
  })
})

test('sanitizeSentryEvent redacts share tokens from request URLs and navigation breadcrumbs', () => {
  const token = 'sentryprobeZ9y8X7w6V5u4T3s2R1q0PONML'
  const sanitized = sanitizeSentryEvent({
    request: { url: `https://overlay.works/share/c/${token}` },
    breadcrumbs: [{ category: 'navigation', data: { from: `/share/c/${token}`, to: `/share/c/${token}` } }],
    transaction: '/share/c/:token',
  })

  assert.doesNotMatch(JSON.stringify(sanitized), new RegExp(token))
  assert.equal(sanitized.request.url, 'https://overlay.works/share/c/[redacted]')
  assert.equal(sanitized.transaction, '/share/c/:token')
})

const THREAD = 'private_0123456789abcdef01234567'
const PAGE = `https://overlay.works/app/w/acme/agents?scope=personal&id=${THREAD}`

test('errors never include a private thread ID', () => {
  const sanitized = sanitizeSentryEvent({
    request: { url: PAGE, query_string: `id=${THREAD}`, headers: { Referer: PAGE } },
    breadcrumbs: [{ category: 'navigation', data: { from: PAGE, to: `/app/agents?id=${THREAD}` } }],
  })
  assert.doesNotMatch(JSON.stringify(sanitized), /private_/)
  assert.match(sanitized.request.url, /^https:\/\/overlay\.works\/app\/w\/acme\/agents\?/)
})

test('performance data keeps useful names but no private thread ID or title', () => {
  const metadata = { scope: new Map([['live', THREAD]]) }
  const trace = {
    type: 'transaction',
    transaction: '/app/agents',
    request: { url: PAGE, headers: { Referer: PAGE } },
    contexts: { trace: { data: { 'url.full': PAGE } } },
    spans: [
      { op: 'http.client', description: `GET /app/agents?id=${THREAD}`, data: { 'http.query': `?id=${THREAD}` } },
      { op: 'ui.interaction.click', description: 'li > button.row[aria-label="My "secret" plan"][title="My secret plan"]', data: {} },
    ],
    sdkProcessingMetadata: metadata,
  }
  const sanitized = sanitizeSentryTrace(trace)
  assert.equal(sanitized.sdkProcessingMetadata, metadata)
  assert.equal(sanitized.transaction, '/app/agents')
  assert.equal(sanitized.spans[0]?.description, 'GET /app/agents?id=[private thread]')
  assert.equal(sanitized.spans[1]?.description, 'li > button.row')
  assert.doesNotMatch(JSON.stringify({ ...sanitized, sdkProcessingMetadata: null }), /private_|secret/)
})

test('performance data redacts share tokens from URLs, descriptions, spans, and breadcrumbs', () => {
  const token = 'sentryprobeZ9y8X7w6V5u4T3s2R1q0PONML'
  const trace = {
    type: 'transaction',
    request: { url: `https://overlay.works/share/c/${token}` },
    data: { 'url.full': `https://overlay.works/share/c/${token}` },
    description: `/share/c/${token}`,
    spans: [{ data: { 'url.full': `/share/c/${token}` } }],
    breadcrumbs: [{ data: { from: `/share/c/${token}`, to: `/share/c/${token}` } }],
  }

  const sanitized = sanitizeSentryTrace(trace)

  assert.doesNotMatch(JSON.stringify(sanitized), new RegExp(token))
})
