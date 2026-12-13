import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import * as route from './route'
import { POST } from './route'

function request(headers: HeadersInit = {}): NextRequest {
  return new NextRequest('https://admin.example.invalid/auth/sign-out', {
    method: 'POST',
    headers,
  })
}

test('cross-site POST is forbidden without clearing the session cookie', async () => {
  const response = await POST(request({
    origin: 'https://attacker.example.invalid',
    'sec-fetch-site': 'cross-site',
  }))

  assert.equal(response.status, 403)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('set-cookie'), null)
})

test('POST without an Origin is forbidden without clearing the session cookie', async () => {
  const response = await POST(request({ 'sec-fetch-site': 'same-origin' }))

  assert.equal(response.status, 403)
  assert.equal(response.headers.get('set-cookie'), null)
})

test('same-origin POST confirms sign-out and clears the session cookie', async () => {
  const response = await POST(request({
    origin: 'https://admin.example.invalid',
    'sec-fetch-site': 'same-origin',
  }))
  const setCookie = response.headers.get('set-cookie') ?? ''

  assert.equal(response.status, 204)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match(setCookie, /__Host-overlay_admin_session=/)
  assert.match(setCookie, /Max-Age=0/)
})

test('the route does not export GET', () => {
  assert.equal('GET' in route, false)
})
