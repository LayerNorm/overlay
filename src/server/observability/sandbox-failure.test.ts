import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxApiError } from '@overlay/sandbox-runtime/box'
import { E2BError } from '@overlay/sandbox-runtime/e2b'
import { logger } from './logger'
import { sandboxFailure } from './sandbox-failure'

const named = (name: string) => Object.assign(new Error('private'), { name })

test('provider failures become our own codes, with the status and step', () => {
  assert.deepEqual(sandboxFailure(new BoxApiError(403, 'anything', 'private'), 'reconnect'),
    { failureCode: 'forbidden', failureStatus: 403, failureStep: 'reconnect' })
  assert.deepEqual(sandboxFailure(new BoxApiError(409, 'anything', 'private')), { failureCode: 'conflict', failureStatus: 409 })
  assert.deepEqual(sandboxFailure(new BoxApiError(409, 'box_error', 'private')), { failureCode: 'box_error', failureStatus: 409 })
  assert.equal(sandboxFailure(new BoxApiError(503, 'x', 'private')).failureCode, 'provider_unavailable')
  assert.equal(sandboxFailure(new BoxApiError(418, 'x', 'private')).failureCode, 'request_refused')
  assert.equal(sandboxFailure(new E2BError('private', 'usage_incomplete')).failureCode, 'usage_incomplete')
  assert.equal(sandboxFailure(named('RateLimitError')).failureCode, 'rate_limited')
  assert.equal(sandboxFailure(new TypeError('fetch failed')).failureCode, 'network')
  assert.equal(sandboxFailure(new SyntaxError('private')).failureCode, 'invalid_json_response')
  assert.equal(sandboxFailure(new Error('BOAT_API_KEY (or legacy BOX_API_KEY) is not configured')).failureCode, 'not_configured')
})

test('anything else is unknown, and odd statuses are dropped', () => {
  for (const error of ['text', null, undefined, {}, new Error('x'), named('toString'), named('constructor')]) {
    assert.deepEqual(sandboxFailure(error), { failureCode: 'unknown' })
  }
  for (const status of [200, 999, 403.5, Number.NaN, '403']) {
    assert.deepEqual(sandboxFailure(Object.assign(new Error('x'), { status })), { failureCode: 'unknown' })
  }
})

test('the logged line keeps the codes and nothing the provider said', (t) => {
  const lines: string[] = []
  t.mock.method(console, 'warn', (line: string) => { lines.push(line) })
  const error = Object.assign(new BoxApiError(403, 'key_sk_live_private', 'person@example.com token abc', 'req_private'),
    { name: 'person@example.com', details: 'private' })
  logger.warn('cleanup', { ...sandboxFailure(error, 'delete') })
  assert.deepEqual(JSON.parse(lines[0]!).context, { failureCode: 'forbidden', failureStatus: 403, failureStep: 'delete' })
  assert.doesNotMatch(lines[0]!, /private|person|sk_live|token|req_/)
})
