import assert from 'node:assert/strict'
import test from 'node:test'
import { requestSignOut } from './sign-out'

test('the console only leaves after a confirmed same-origin sign-out', async () => {
  let request: [unknown, unknown] | undefined
  const confirmed = await requestSignOut(async (path, options) => {
    request = [path, options]
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(request, ['/auth/sign-out', { credentials: 'same-origin', method: 'POST', redirect: 'error' }])
  assert.equal(confirmed, true)
  for (const status of [200, 303, 403, 500]) {
    assert.equal(await requestSignOut(async () => new Response(null, { status })), false)
  }
  assert.equal(await requestSignOut(async () => { throw new Error('offline') }), false)
})
