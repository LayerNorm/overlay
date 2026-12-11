import { describe, expect, it } from 'vitest'
import { AccessError, MAX_ACCESS_MS, requestAccess, requestEarlierThread, TurnRenewals, type AccessServer } from './private-threads-access'

const turn = { userId: 'user-1', workspaceId: 'ws-1', agentId: 'agent-1' }
const token = { model: 'ovmcu_m_secret', tools: 'ovmcu_t_secret' }

function server(answer: (kind: 'model' | 'tools', signal: AbortSignal) => Response | Promise<Response>) {
  const asked: { url: string; body: Record<string, unknown>; init: RequestInit }[] = []
  let origin = 'https://overlay.example'
  let time = 5_000_000
  const given: AccessServer = {
    origin: () => origin,
    now: () => time,
    fetch: async (url, init) => {
      asked.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown>, init })
      return await answer(url.includes('/mcp/') ? 'tools' : 'model', init.signal!)
    }
  }
  return { server: given, asked, now: () => time, pass: (ms: number) => { time += ms }, moveTo: (next: string) => { origin = next } }
}
const grants = (kind: 'model' | 'tools', extra: object = {}) => Response.json({ token: token[kind], expiresAt: 1_000 + MAX_ACCESS_MS, ...extra }, { headers: { date: new Date(1_000).toUTCString() } })
const both = new Set(['model', 'tools'] as const)

describe('access for a private turn', () => {
  it('asks its own server with its session and reads the expiry by the server’s clock', async () => {
    const s = server(kind => grants(kind, { tier: 'paid', model: { id: 'm', contextWindow: 200_000 } }))
    const access = await requestAccess('model', turn, s.server)
    expect(access).toEqual({ token: token.model, expiresAt: s.now() + MAX_ACCESS_MS, tier: 'paid', model: { id: 'm', contextWindow: 200_000 } })
    expect(s.asked[0]!.url).toBe('https://overlay.example/api/v1/private-threads/model-access')
    expect(s.asked[0]!.body).toEqual({ workspaceId: 'ws-1', agentId: 'agent-1' })
    expect(s.asked[0]!.init.redirect).toBe('error')
  })

  it('never treats a token as lasting longer than an hour, or takes one of the other kind', async () => {
    const long = server(kind => grants(kind, { expiresAt: Number.MAX_SAFE_INTEGER }))
    expect((await requestAccess('tools', turn, long.server)).expiresAt).toBe(long.now() + MAX_ACCESS_MS)
    const missing = server(() => Response.json({ token: token.tools }))
    expect((await requestAccess('tools', turn, missing.server)).expiresAt).toBe(missing.now() + MAX_ACCESS_MS)
    const swapped = server(() => grants('model'))
    await expect(requestAccess('tools', turn, swapped.server)).rejects.toThrow(AccessError)
  })
})

describe('renewing it during the turn', () => {
  it('is for the turn’s own person, workspace and agent, and checks them again', async () => {
    const s = server(kind => grants(kind))
    const renewals = new TurnRenewals(s.server)
    renewals.start('t1', { ...turn, kinds: both, tier: 'free' })
    expect(await renewals.renew(1, 't1', 'model')).toEqual({ ok: true, token: token.model, expiresAt: s.now() + MAX_ACCESS_MS })
    expect(await renewals.renew(2, 't1', 'tools')).toMatchObject({ ok: true, token: token.tools })
    expect(s.asked.map(({ body }) => body)).toEqual([
      { workspaceId: 'ws-1', agentId: 'agent-1', renewal: { userId: 'user-1' } },
      { workspaceId: 'ws-1', agentId: 'agent-1', renewal: { userId: 'user-1', tier: 'free' } }
    ])
    expect(new Set(s.asked.map(({ init }) => new Headers(init.headers).get('idempotency-key'))).size).toBe(2)
  })

  it('is refused when Overlay says no, and can be tried again when Overlay can’t be reached', async () => {
    const cases: [number, boolean][] = [[401, true], [402, true], [403, true], [404, true], [400, false], [409, false], [429, false], [500, false], [503, false]]
    for (const [status, refused] of cases) {
      const s = server(() => Response.json({ error: `because ${status}` }, { status }))
      const renewals = new TurnRenewals(s.server)
      renewals.start('t1', { ...turn, kinds: both })
      expect(await renewals.renew(1, 't1', 'model')).toEqual({ ok: false, refused, error: status === 401 ? 'Sign in to Overlay first.' : `because ${status}` })
      expect(s.asked).toHaveLength(1)
    }
    const offline = server(() => { throw new TypeError('failed') })
    const renewals = new TurnRenewals(offline.server)
    renewals.start('t1', { ...turn, kinds: both })
    expect(await renewals.renew(1, 't1', 'model')).toMatchObject({ ok: false, refused: false })
  })

  it('asks nothing for a turn that ended, a kind it didn’t start with, or another server', async () => {
    const s = server(kind => grants(kind))
    const renewals = new TurnRenewals(s.server)
    renewals.start('t1', { ...turn, kinds: new Set(['tools'] as const) })
    renewals.start('t2', { ...turn, kinds: both })
    renewals.end('t2')
    for (const [turnId, kind] of [['t1', 'model'], ['t2', 'tools'], ['made-up', 'tools']] as const) {
      expect(await renewals.renew(1, turnId, kind)).toMatchObject({ ok: false, refused: true })
    }
    s.moveTo('https://elsewhere.example')
    expect(await renewals.renew(2, 't1', 'tools')).toMatchObject({ ok: false, refused: true })
    expect(s.asked).toHaveLength(0)
  })

  it('can’t be moved to another person, workspace or agent by reusing a running turn’s name', async () => {
    const s = server(kind => grants(kind))
    const renewals = new TurnRenewals(s.server)
    renewals.start('t1', { ...turn, kinds: both })
    expect(() => renewals.start('t1', { ...turn, workspaceId: 'ws-2', kinds: both })).toThrow('already running')
    await renewals.renew(1, 't1', 'model')
    expect(s.asked[0]!.body).toMatchObject({ workspaceId: 'ws-1' })
    renewals.end('t1')
    renewals.start('t1', { ...turn, kinds: both })
  })

  it('stops when the host cancels it, the turn ends, or the person signs out or quits', async () => {
    for (const stop of ['cancel', 'end', 'endAll'] as const) {
      let aborted = false
      const s = server((_kind, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(signal.reason as Error) })
      }))
      const renewals = new TurnRenewals(s.server)
      renewals.start('t1', { ...turn, kinds: both })
      const waiting = renewals.renew(7, 't1', 'model')
      if (stop === 'cancel') renewals.cancel(7)
      else if (stop === 'end') renewals.end('t1')
      else renewals.endAll()
      expect(await waiting).toBeNull()
      expect(aborted).toBe(true)
    }
    // An answer that arrives just as the person signs out is dropped too.
    const late = server(async kind => { renewals.endAll(); return grants(kind) })
    const renewals = new TurnRenewals(late.server)
    renewals.start('t1', { ...turn, kinds: both })
    expect(await renewals.renew(8, 't1', 'model')).toBeNull()
  })
})

describe('a cloud thread moved to this computer', () => {
  const thread = { workspaceId: 'ws-1', conversationId: 'conv-1' }

  it('reads what was said there from its own server, with its session', async () => {
    const s = server(() => Response.json({ agentId: 'agent-1', title: 'Launch', text: 'Person: Hi' }))
    await expect(requestEarlierThread(thread, s.server)).resolves.toEqual({ agentId: 'agent-1', title: 'Launch', text: 'Person: Hi' })
    expect(s.asked[0]!.url).toBe('https://overlay.example/api/v1/private-threads/earlier')
    expect(s.asked[0]!.body).toEqual(thread)
    expect(s.asked[0]!.init.redirect).toBe('error')
  })

  it('says why it was refused, and refuses an answer it can’t read', async () => {
    const missing = server(() => Response.json({ error: 'This thread isn’t available to you.' }, { status: 404 }))
    await expect(requestEarlierThread(thread, missing.server)).rejects.toThrow('This thread isn’t available to you.')
    const signedOut = server(() => Response.json({}, { status: 401 }))
    await expect(requestEarlierThread(thread, signedOut.server)).rejects.toThrow(/Sign in/)
    const odd = server(() => Response.json({ agentId: 'agent-1' }))
    await expect(requestEarlierThread(thread, odd.server)).rejects.toThrow(AccessError)
  })
})
