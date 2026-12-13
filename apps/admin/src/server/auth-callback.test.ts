import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET as callback } from '../app/auth/callback/route'
import { GET as signIn } from '../app/auth/sign-in/route'

process.env.ADMIN_SESSION_SECRET = 'review-test-session-secret'
process.env.ADMIN_CONVEX_URL = 'https://admin-test.convex.invalid'
process.env.ADMIN_API_SECRET = 'admin-test-api-secret'
process.env.WORKOS_CLIENT_ID = 'client_test_only'
process.env.WORKOS_API_KEY = 'sk_test_only'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

async function callbackRequest(): Promise<NextRequest> {
  const signInResponse = await signIn(new NextRequest('https://admin.example.invalid/auth/sign-in'))
  const cookie = signInResponse.headers.get('set-cookie')?.split(';', 1)[0]
  const state = new URL(signInResponse.headers.get('location')!).searchParams.get('state')
  assert.ok(cookie)
  assert.ok(state)
  return new NextRequest(
    `https://admin.example.invalid/auth/callback?code=code_test&state=${encodeURIComponent(state)}`,
    { headers: { cookie } },
  )
}

function errorFrom(response: Response): string | null {
  return new URL(response.headers.get('location')!).searchParams.get('error')
}

test('callback consumes state before token exchange and rejects replay', async () => {
  const originalFetch = globalThis.fetch
  let convexCalls = 0
  let workosCalls = 0
  globalThis.fetch = async (input) => {
    if (new URL(requestUrl(input)).pathname.endsWith('/api/mutation')) {
      convexCalls += 1
      return Response.json({ status: 'success', value: { consumed: convexCalls === 1 } })
    }
    workosCalls += 1
    throw new Error('WorkOS unavailable in test')
  }

  try {
    const request = await callbackRequest()
    const first = await callback(request)
    assert.equal(errorFrom(first), 'auth')
    assert.equal(workosCalls, 1)

    const replay = await callback(request)
    assert.equal(new URL(replay.headers.get('location')!).pathname + new URL(replay.headers.get('location')!).search,
      '/sign-in?error=state')
    assert.equal(workosCalls, 1)
    assert.equal(convexCalls, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('callback fails closed when state consumption throws or returns HTTP 500', async () => {
  const originalFetch = globalThis.fetch
  try {
    for (const failure of ['throw', 'http']) {
      let workosCalls = 0
      globalThis.fetch = async (input) => {
        if (new URL(requestUrl(input)).pathname.endsWith('/api/mutation')) {
          if (failure === 'throw') throw new Error('Convex unavailable in test')
          return Response.json({ status: 'error', errorMessage: 'Convex unavailable in test' }, { status: 500 })
        }
        workosCalls += 1
        throw new Error('WorkOS should not be reached')
      }

      const request = await callbackRequest()
      const response = await callback(request)
      const location = new URL(response.headers.get('location')!)
      assert.equal(location.pathname + location.search, '/sign-in?error=state')
      assert.equal(workosCalls, 0)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})
