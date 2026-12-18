import { expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from './route'

vi.mock('server-only', () => ({}))
async function redirect(state: string, suffix = 'code=example-code') {
  const response = await GET(new NextRequest(
    'https://overlay.works/auth/native/callback?state=' + encodeURIComponent(state) + '&' + suffix,
  ))
  expect(response.headers.get('cache-control')).toContain('no-store')
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  return new URL(response.headers.get('location')!)
}

test('CLI native callback forwards success or cancellation to the fixed loopback listener', async () => {
  const state = 'cli_50123_' + 'a'.repeat(43)
  const url = await redirect(state)
  expect(url.origin + url.pathname).toBe('http://127.0.0.1:50123/callback')
  expect(url.searchParams.get('code')).toBe('example-code')
  expect(url.searchParams.get('state')).toBe(state)
  const cancelled = await redirect(state, 'error=access_denied')
  expect(cancelled.searchParams.get('state')).toBe(state)
  expect(cancelled.searchParams.has('code')).toBe(false)
})

test('desktop callbacks and malformed CLI states cannot select a web destination', async () => {
  for (const prefix of ['', 'cli_99999_', 'cli_1000_', 'cli_5555_example.com/']) {
    const url = await redirect(prefix + 'b'.repeat(43))
    expect(url.protocol + '//' + url.host + url.pathname).toBe('overlay://auth/callback')
  }
})
