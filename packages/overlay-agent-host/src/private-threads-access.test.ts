import assert from 'node:assert/strict'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV4 } from 'ai/test'
import { decodeRelayJson, encodeRelayJson, type PrivateModelRelayRequest } from '@layernorm/overlay-agent-bridge-protocol'
import { fixture, owner, reply, finish, usage } from './fixtures/private-thread'
import {
  AccessRefusedError, MAX_ACCESS_MS, modelTokenRefused, RENEW_BEFORE_MS, RENEW_RETRY_MS, toolsTokenRefused, TurnAccess, type RenewedAccess,
} from './private-threads-access'
import { AccessRenewals } from './private-threads-ipc'
import { connectOverlayTools } from './private-threads-overlay-tools'
import { createModel } from './private-threads-turn-model'
import type { PrivateIpcOutbound } from './private-threads-protocol'

const url = 'https://overlay.example/api/mcp'
const HOUR = MAX_ACCESS_MS

/** A server whose tokens expire by a clock the test moves. It records what ran, so a repeat would show. */
function world(options: { renew?: (n: number) => RenewedAccess | Error | Promise<RenewedAccess>; marked?: boolean } = {}) {
  let time = 1_000_000
  const valid = new Map([['first', time + HOUR]])
  const ran: string[] = []
  const attempts: string[] = []
  const refusals: string[] = []
  let renewals = 0
  const stop = new AbortController()
  const access = new TurnAccess({
    url, token: 'first', expiresAt: time + HOUR, signal: stop.signal, now: () => time,
    refusedToken: toolsTokenRefused,
    onRefused: error => refusals.push(error.message),
    renew: async () => {
      renewals++
      const next = await (options.renew?.(renewals) ?? { token: `new-${renewals}`, expiresAt: time + HOUR })
      if (next instanceof Error) throw next
      valid.set(next.token, next.expiresAt)
      return next
    },
    fetch: (async (_url: string, init: RequestInit) => {
      const token = new Headers(init.headers).get('authorization')!.slice('Bearer '.length)
      attempts.push(token)
      assert.equal(init.redirect, 'error')
      if ((valid.get(token) ?? 0) <= time) {
        return new Response('{}', { status: 401, headers: options.marked === false ? {} : { 'www-authenticate': 'Bearer realm="overlay", error="invalid_token"' } })
      }
      ran.push(String(init.body))
      return Response.json({ ok: true })
    }) as unknown as typeof fetch,
  })
  return {
    access, ran, attempts, refusals, stop, valid,
    call: async (body: string) => (await access.fetch(url, { method: 'POST', body })).status,
    pass: (ms: number) => { time += ms },
    renewals: () => renewals,
  }
}

test('access is renewed shortly before it expires, over many hours, and each request runs once', async () => {
  const w = world()
  for (let n = 0; n < 300; n++) {
    assert.equal(await w.call(`call ${n}`), 200)
    w.pass(60_000)
  }
  assert.deepEqual(w.ran, Array.from({ length: 300 }, (_, n) => `call ${n}`))
  assert.equal(w.attempts.length, 300, 'no request was ever refused')
  assert.equal(w.renewals(), 5)
  const early = world()
  early.pass(HOUR - RENEW_BEFORE_MS - 1)
  await early.call('a')
  assert.equal(early.renewals(), 0)
  early.pass(1)
  await early.call('b')
  assert.deepEqual(early.attempts, ['first', 'new-1'])
})

test('a token refused before its time is replaced once, and the refused request is sent again once', async () => {
  const w = world()
  w.valid.delete('first')
  assert.equal(await w.call('once'), 200)
  assert.deepEqual([w.attempts, w.ran, w.renewals()], [['first', 'new-1'], ['once'], 1])

  const still = world({ renew: () => ({ token: 'bad', expiresAt: 0 }) })
  still.valid.delete('first')
  assert.equal(await still.call('never'), 401)
  assert.deepEqual([still.attempts, still.ran, still.refusals.length], [['first', 'bad'], [], 1])
  await assert.rejects(still.call('after'), AccessRefusedError)
  assert.equal(still.attempts.length, 2, 'nothing is sent after access has ended')
})

test('only Overlay’s own refusal of the token is sent again', async () => {
  const other = world({ marked: false })
  other.valid.delete('first')
  assert.equal(await other.call('x'), 401)
  assert.deepEqual([other.attempts.length, other.renewals()], [1, 0])

  // Anything that could have run isn't repeated: an error, a lost connection or any other status.
  for (const answer of [() => Response.json({}, { status: 500 }), () => Response.json({}, { status: 402 }), () => { throw new TypeError('fetch failed') }]) {
    let sent = 0
    const access = new TurnAccess({
      url, token: 't', signal: new AbortController().signal, onRefused: () => undefined, refusedToken: () => true,
      renew: async () => { throw new Error('not asked') }, fetch: (async () => { sent++; return answer() }) as unknown as typeof fetch,
    })
    await access.fetch(url, { method: 'POST', body: '{}' }).catch(() => undefined)
    assert.equal(sent, 1)
  }
  assert.equal(modelTokenRefused(new Headers(), '{"error":"Expired.","code":"unauthorized"}'), true)
  for (const body of ['Sign in', '', 'null', '{"code":"forbidden"}']) assert.equal(modelTokenRefused(new Headers(), body), false)
  assert.equal(toolsTokenRefused(new Headers({ 'www-authenticate': 'Bearer realm="proxy"' })), false)
})

test('requests that need a new token together share one renewal', async () => {
  const w = world()
  w.pass(HOUR - 1_000)
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, (_, n) => w.call(`${n}`))), Array(8).fill(200))
  assert.deepEqual([w.renewals(), new Set(w.attempts).size, w.ran.length], [1, 1, 8])
  w.valid.delete('new-1')
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, (_, n) => w.call(`${n}`))), Array(8).fill(200))
  assert.deepEqual([w.renewals(), w.ran.length], [2, 16])
})

test('a refused renewal ends access at once, even while the old token still works', async () => {
  for (const reason of ['You signed out.', 'You switched accounts.', 'You no longer have access to this workspace.',
    'Agent not found', 'Subscribe to this workspace before starting work.', 'Your workspace has less than 2% of its budget left.']) {
    const w = world({ renew: () => new AccessRefusedError(reason) })
    w.pass(HOUR - 1_000)
    await assert.rejects(w.call('x'), { message: reason })
    await assert.rejects(w.call('y'), { message: reason })
    assert.deepEqual([w.attempts, w.refusals, w.renewals()], [[], [reason], 1])
  }
})

test('when Overlay can’t be reached, the old token is used until it expires, and no longer', async () => {
  const w = world({ renew: () => new Error('offline') })
  w.pass(HOUR - RENEW_BEFORE_MS)
  assert.equal(await w.call('a'), 200)
  assert.equal(await w.call('b'), 200)
  assert.equal(w.renewals(), 1, 'it waits before trying again')
  w.pass(RENEW_RETRY_MS)
  assert.equal(await w.call('c'), 200)
  assert.equal(w.renewals(), 2)
  w.pass(RENEW_BEFORE_MS)
  await assert.rejects(w.call('d'), /Couldn’t renew access to Overlay/)
  assert.deepEqual([w.ran, w.refusals], [['a', 'b', 'c'], []])
})

test('no token is trusted for longer than an hour, whatever its answer says', async () => {
  const w = world({ renew: n => ({ token: `long-${n}`, expiresAt: Number.MAX_SAFE_INTEGER }) })
  w.pass(HOUR - 1)
  await w.call('a')
  w.pass(HOUR - RENEW_BEFORE_MS)
  await w.call('b')
  assert.deepEqual(w.attempts, ['long-1', 'long-2'])
})

test('Stop cancels a renewal and the request waiting for it', async () => {
  const w = world({ renew: () => new Promise(() => undefined) })
  w.pass(HOUR)
  const waiting = w.call('x')
  setTimeout(() => w.stop.abort(new Error('stopped')), 5)
  await assert.rejects(waiting, /stopped/)
  await assert.rejects(w.call('y'), /stopped/)
  assert.deepEqual([w.attempts, w.refusals], [[], []])
})

test('access is never sent to another address', async () => {
  const w = world()
  for (const other of ['https://elsewhere.example/api/mcp', 'https://overlay.example/api/other', 'http://overlay.example/api/mcp']) {
    await assert.rejects(w.access.fetch(other, { method: 'POST' }), /only for the address/)
  }
  assert.equal(w.attempts.length, 0)
})

test('the host asks by turn and kind only, matches answers, and says when it stops waiting', async () => {
  const posted: PrivateIpcOutbound[] = []
  const renewals = new AccessRenewals(message => posted.push(message))
  const signal = new AbortController().signal
  const model = renewals.ask({ turnId: 't1', kind: 'model' }, signal)
  const tools = renewals.ask({ turnId: 't1', kind: 'tools' }, signal)
  assert.deepEqual(posted, [{ type: 'renew', id: 1, turnId: 't1', kind: 'model' }, { type: 'renew', id: 2, turnId: 't1', kind: 'tools' }])
  renewals.answer({ type: 'renewed', id: 2, ok: false, refused: true, error: 'No' })
  renewals.answer({ type: 'renewed', id: 1, ok: true, token: 'new', expiresAt: 5 })
  renewals.answer({ type: 'renewed', id: 1, ok: true, token: 'late', expiresAt: 6 })
  assert.deepEqual(await model, { token: 'new', expiresAt: 5 })
  await assert.rejects(tools, AccessRefusedError)
  const stop = new AbortController()
  const cancelled = renewals.ask({ turnId: 't2', kind: 'model' }, stop.signal)
  stop.abort(new Error('stopped'))
  await assert.rejects(cancelled, /stopped/)
  assert.deepEqual(posted.at(-1), { type: 'cancelRenew', id: 3 })
  await assert.rejects(renewals.ask({ turnId: 't3', kind: 'model' }, stop.signal), /stopped/)
  assert.equal(posted.length, 4)
})

const relay = 'https://overlay.example/api/private-threads/model'
const look = (n: number): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: `c${n}`, toolName: 'computer_write_file', input: JSON.stringify({ path: `/nowhere/${n}`, contents: 'x' }) }, finish('tool-calls'),
]

/** A whole turn through the real relay model, against a relay that refuses its token after two steps. */
async function relayTurn(renew: (signal: AbortSignal) => Promise<RenewedAccess>, stopDuringRenewal = false) {
  const steps: string[] = []
  let refuse = false
  const original = globalThis.fetch
  globalThis.fetch = (async (address: string, init: RequestInit) => {
    assert.equal(String(address), relay)
    const token = new Headers(init.headers).get('authorization')
    const body = decodeRelayJson<PrivateModelRelayRequest>(String(init.body))
    if (refuse && token === 'Bearer ovmcu_m_first') return Response.json({ error: 'Expired.', code: 'unauthorized' }, { status: 401 })
    if (body.mode === 'generate') {
      return new Response(encodeRelayJson({ content: [{ type: 'text', text: 'Title' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }))
    }
    steps.push(token!)
    if (steps.length === 2) refuse = true
    const parts = steps.length <= 3 ? look(steps.length) : reply('All done.')
    return new Response(parts.map(part => `${encodeRelayJson(part)}\n`).join(''))
  }) as unknown as typeof fetch
  const asked: unknown[] = []
  const f = await fixture(new MockLanguageModelV4({}), {
    createModel,
    renewAccess: async (request, signal) => {
      asked.push(request)
      if (stopDuringRenewal) setTimeout(() => void f.service.handle({ method: 'stop', owner, threadId: 'p1' }), 5)
      return await renew(signal)
    },
  }, { model: { provider: 'overlay', modelId: 'anthropic/claude', relay: { url: relay, token: 'ovmcu_m_first', expiresAt: Date.now() + HOUR } } })
  const ended = await f.send('Go', 'auto')
  const saved = f.saved()
  await f.service.shutdown()
  await f.cleanup()
  globalThis.fetch = original
  const calls = saved.flatMap(message => message.parts).flatMap(part => 'toolCallId' in part ? [`${part.toolCallId} ${part.state}`] : [])
  return { ended: ended as { state: string; error?: string }, steps, asked, calls, text: JSON.stringify(saved) }
}

test('a turn whose token expires mid-run gets a new one and repeats no model or tool call', async () => {
  const turn = await relayTurn(async () => ({ token: 'ovmcu_m_second', expiresAt: Date.now() + HOUR }))
  assert.deepEqual([turn.ended.state, turn.ended.error], ['finished', undefined])
  assert.deepEqual(turn.steps, ['Bearer ovmcu_m_first', 'Bearer ovmcu_m_first', 'Bearer ovmcu_m_second', 'Bearer ovmcu_m_second'])
  assert.deepEqual(turn.calls.map(call => call.split(' ')[0]), ['c1', 'c2', 'c3'])
  assert.equal(turn.asked.length, 1)
  assert.deepEqual(Object.keys(turn.asked[0] as object).sort(), ['kind', 'turnId'])
  assert.ok(!turn.text.includes('ovmcu_m_'), 'no token is saved')
})

test('a refused renewal ends the turn plainly and keeps the finished steps; Stop during one just stops', async () => {
  const refused = await relayTurn(async () => { throw new AccessRefusedError('Your workspace has less than 2% of its budget left.') })
  assert.deepEqual([refused.ended.state, refused.ended.error], ['error', 'Your workspace has less than 2% of its budget left.'])
  assert.deepEqual([refused.steps.length, refused.calls.length], [2, 2])

  const stopped = await relayTurn(() => new Promise(() => undefined), true)
  assert.deepEqual([stopped.ended.state, stopped.ended.error], ['stopped', undefined])
  assert.deepEqual([stopped.steps.length, stopped.calls.length], [2, 2])
})

test('Overlay’s tools keep working on one connection after their token expires, and each call runs once', async () => {
  const ran: string[] = []
  const valid = new Set(['ovmcu_t_first'])
  const signal = new AbortController().signal
  const server = (async (_url: string, init: RequestInit) => {
    if (init.method !== 'POST') return new Response(null, { status: 405 })
    if (!valid.has(new Headers(init.headers).get('authorization')!.slice('Bearer '.length))) {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Invalid' } }, { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } })
    }
    const { id, method, params } = JSON.parse(String(init.body)) as { id?: number; method: string; params: { arguments?: { n: number } } }
    if (id === undefined) return new Response(null, { status: 202 })
    const result = method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'overlay', version: '1' } }
      : method === 'tools/list' ? { tools: [{ name: 'add_task', inputSchema: { type: 'object', properties: { n: { type: 'number' } } } }] }
        : (ran.push(`task ${params.arguments!.n}`), { content: [{ type: 'text', text: 'added' }] })
    return Response.json({ jsonrpc: '2.0', id, result })
  }) as unknown as typeof fetch
  const access = new TurnAccess({
    url, token: 'ovmcu_t_first', signal, onRefused: () => undefined, refusedToken: toolsTokenRefused, fetch: server,
    renew: async () => { valid.add('ovmcu_t_second'); return { token: 'ovmcu_t_second', expiresAt: Date.now() + HOUR } },
  })
  const connection = await connectOverlayTools({ url, token: 'ovmcu_t_first' }, { signal, fetch: access.fetch, onUnavailable: reason => assert.fail(reason) })
  const add = async (n: number) => await connection!.tools.add_task!.execute!({ n } as never, { toolCallId: `${n}`, messages: [] } as never)
  await add(1)
  valid.delete('ovmcu_t_first')
  await Promise.all([add(2), add(3)])
  await add(4)
  assert.deepEqual([...ran].sort(), ['task 1', 'task 2', 'task 3', 'task 4'])
  await connection!.close()
})
