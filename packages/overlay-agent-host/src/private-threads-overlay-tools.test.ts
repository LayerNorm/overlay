import assert from 'node:assert/strict'
import test from 'node:test'
import { ASKS_FIRST_HEADER, connectOverlayTools } from './private-threads-overlay-tools'

const access = { url: 'https://overlay.example/api/mcp', token: 'token' }

test('Stop while the tool list is loading ends the wait and closes the connection', async () => {
  let closed = 0
  const client = { tools: () => new Promise(() => {}), close: async () => { closed++ }, instructions: '' }
  const stop = new AbortController()
  const reasons: string[] = []
  const pending = connectOverlayTools(access, {
    signal: stop.signal, fetch,
    onUnavailable: (reason) => reasons.push(reason),
    connect: (async () => client) as never,
  })
  setTimeout(() => stop.abort(new Error('stopped')), 20)
  assert.equal(await pending, null)
  assert.equal(closed, 1)
  assert.deepEqual(reasons, ['stopped'])
})

test('a connection that finishes after Stop is closed', async () => {
  let closed = 0
  let finish: (value: unknown) => void = () => {}
  const client = { tools: async () => ({}), close: async () => { closed++ }, instructions: '' }
  const stop = new AbortController()
  const pending = connectOverlayTools(access, {
    signal: stop.signal, fetch,
    connect: (() => new Promise((resolve) => { finish = resolve })) as never,
  })
  stop.abort(new Error('stopped'))
  assert.equal(await pending, null)
  finish(client)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(closed, 1)
})

test('every request tells Overlay this host asks before the tools that need it', async () => {
  const sent: Headers[] = []
  const fetchSpy = (async (_input: unknown, init?: RequestInit) => {
    sent.push(new Headers(init?.headers))
    return new Response('{}')
  }) as typeof fetch
  let transportFetch: typeof fetch | undefined
  const client = { tools: async () => ({}), close: async () => {}, instructions: '' }
  await connectOverlayTools(access, {
    signal: new AbortController().signal, fetch: fetchSpy,
    connect: (async (options: { transport: { fetch: typeof fetch } }) => { transportFetch = options.transport.fetch; return client }) as never,
  })
  await transportFetch!(access.url, { headers: { authorization: 'Bearer token' } })
  assert.equal(sent[0]?.get(ASKS_FIRST_HEADER), '1')
  assert.equal(sent[0]?.get('authorization'), 'Bearer token')
})
