import { createHash, createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DeviceClient, DeviceRequestError, cookiePolicy, createDeviceKey, enroll, type Connection } from '../src/background/device'
import { canonicalEnrollmentProof, canonicalHostRequestProof } from '../src/protocol'

const NOW = 1_800_000_000_000
const origin = 'https://overlay.works'
const connection: Connection = { origin, workspaceId: 'ws-1', environmentId: 'env-1', token: 't'.repeat(40), expiresAt: NOW + 600_000 }
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

type Sent = { url: string; init: RequestInit & { headers: Record<string, string> } }

async function client(respond: (sent: Sent) => Response, current = connection) {
  const { key, publicKey } = await createDeviceKey()
  const sent: Sent[] = []
  const saved: Connection[] = []
  const device = new DeviceClient({
    connection: current, key, now: () => NOW, onRenewed: async (renewed) => { saved.push(renewed) },
    fetch: async (url, init) => { const entry = { url, init } as Sent; sent.push(entry); return respond(entry) },
  })
  return { device, sent, saved, publicKey }
}

/** Exactly what ConnectedAgentControlPlaneService checks. */
function accepted({ url, init }: Sent, publicKey: string): boolean {
  const { pathname, search } = new URL(url)
  const token = init.headers.authorization!.slice('Bearer '.length)
  return verify(null, Buffer.from(canonicalHostRequestProof({
    method: init.method!, pathname: `${pathname}${search}`, timestamp: init.headers['x-overlay-agent-timestamp']!,
    nonce: init.headers['x-overlay-agent-nonce']!, bodySha256: sha256(String(init.body ?? '')), tokenSha256: sha256(token),
  })), createPublicKey(publicKey), Buffer.from(init.headers['x-overlay-agent-signature']!, 'base64url'))
}

describe('device key', () => {
  it('cannot be exported', async () => {
    const { key } = await createDeviceKey()
    expect(key.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('pkcs8', key)).rejects.toThrow()
  })
})

describe('DeviceClient', () => {
  it('signs every request the way the server checks it, each with its own nonce', async () => {
    const { device, sent, publicKey } = await client(({ url }) => reply(url.includes('waitMs') ? { protocolVersion: 1, calls: [] } : {}))
    await device.heartbeat()
    expect(await device.poll(20_000, new AbortController().signal)).toEqual([])
    await device.answer('call-1', { ok: true, result: {} })
    expect(sent.map((entry) => accepted(entry, publicKey))).toEqual([true, true, true])
    expect(new Set(sent.map((entry) => entry.init.headers['x-overlay-agent-nonce'])).size).toBe(3)
    expect(sent.every((entry) => entry.init.credentials === 'omit')).toBe(true)
  })

  it('answers a call it does not understand, and still runs the others', async () => {
    const call = (callId: string, input: unknown) => ({ protocolVersion: 1, callId, environmentId: 'env-1', workspaceId: 'ws-1',
      issuedAt: NOW, deadlineAt: NOW + 1_000, request: { kind: 'browser', input, agentName: 'Atlas', runId: 'r', sessionId: 's' } })
    const { device, sent } = await client(({ url }) => reply(url.includes('waitMs')
      ? { protocolVersion: 1, calls: [call('bad', { action: 'click' }), call('good', { action: 'tabs' })] } : {}))
    expect((await device.poll(0, new AbortController().signal)).map((item) => item.callId)).toEqual(['good'])
    expect(sent.at(-1)!.url).toContain('/bad/result')
    expect(JSON.parse(String(sent.at(-1)!.init.body))).toMatchObject({ callId: 'bad', outcome: { ok: false, error: { code: 'invalid_request' } } })
  })

  it('renews once before the credential runs out, and saves the new one before using it', async () => {
    const fresh = { environmentId: 'env-1', workspaceId: 'ws-1', token: 'n'.repeat(40), expiresAt: NOW + 900_000 }
    const { device, sent, saved } = await client(({ url }) => reply(url.endsWith('/refresh') ? fresh : {}), { ...connection, expiresAt: NOW + 1_000 })
    await Promise.all([device.heartbeat(), device.heartbeat()])
    expect(sent.filter((entry) => entry.url.endsWith('/refresh'))).toHaveLength(1)
    expect(saved).toEqual([{ origin, ...fresh }])
    expect(sent.at(-1)!.init.headers.authorization).toBe(`Bearer ${fresh.token}`)
  })

  it('refuses a renewed credential for another browser', async () => {
    const other = { environmentId: 'env-2', workspaceId: 'ws-1', token: 'n'.repeat(40), expiresAt: NOW + 900_000 }
    const { device, saved } = await client(() => reply(other), { ...connection, expiresAt: NOW })
    await expect(device.heartbeat()).rejects.toThrow()
    expect(saved).toEqual([])
  })

  it('tells being removed apart from a passing failure', () => {
    expect(new DeviceRequestError(401, 'environment_unavailable').revoked).toBe(true)
    expect(new DeviceRequestError(401, 'proof_expired').revoked).toBe(false)
    expect(new DeviceRequestError(503, 'unknown').revoked).toBe(false)
  })
})

describe('enroll', () => {
  it('enrolls as a browser, then waits for approval', async () => {
    const { key, publicKey } = await createDeviceKey()
    const challenge = 'c'.repeat(43)
    const bodies: Array<Record<string, unknown>> = []
    let approved = false
    const pending = await enroll({
      origin, code: 'x'.repeat(32), name: 'Chrome on macOS', key, publicKey,
      capabilities: { protocolVersion: 1, browserTools: { version: 1, browser: 'chrome', os: 'mac' }, hostVersion: '0.3.0', platform: 'macOS' },
      fetch: async (url, init) => {
        bodies.push(JSON.parse(String(init.body)))
        if (url.endsWith('/enroll')) {
          return reply({ protocolVersion: 1, workspaceId: 'ws-1', environmentId: 'env-1', verificationPhrase: 'amber-birch-cedar',
            proofChallenge: challenge, proofChallengeExpiresAt: NOW }, 201)
        }
        return approved ? reply(connection, 201) : reply({ code: 'environment_pending' }, 425)
      },
    })
    expect(pending.phrase).toBe('amber-birch-cedar')
    expect(await pending.issue()).toBeNull()
    approved = true
    expect(await pending.issue()).toEqual(connection)
    expect(bodies[0]).toMatchObject({ kind: 'browser' })
    expect(verify(null, Buffer.from(canonicalEnrollmentProof('env-1', challenge)), createPublicKey(publicKey),
      Buffer.from(String(bodies[1]!.signature), 'base64url'))).toBe(true)
  })
})

describe('cookiePolicy', () => {
  it('sends cookies only to a protected preview', () => {
    expect(cookiePolicy('https://pr-12.preview.overlay.works')).toBe('include')
    for (const value of ['https://overlay.works', 'http://localhost:3000', 'https://pr-12.preview.overlay.works.evil.example']) {
      expect(cookiePolicy(value)).toBe('omit')
    }
  })
})
