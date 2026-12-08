import {
  canonicalEnrollmentProof,
  canonicalHostRequestProof,
  enrollmentResponseSchema,
  localToolCallSchema,
  type BrowserCapabilities,
  type LocalToolCall,
  type LocalToolOutcome,
} from '../protocol'

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const encode = (value: string) => new TextEncoder().encode(value)

async function sha256(value: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encode(value)))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** This browser's key. The private half cannot be exported, so a copied profile folder's token alone is useless. */
export async function createDeviceKey(): Promise<{ key: CryptoKey; publicKey: string }> {
  const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair
  const spki = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))))
  return { key: pair.privateKey, publicKey: `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----\n` }
}

async function sign(key: CryptoKey, value: string): Promise<string> {
  return base64url(await crypto.subtle.sign('Ed25519', key, encode(value)))
}

export class DeviceRequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(`Request failed with ${status} (${code})`) }
  /** The server no longer accepts this browser: it was removed, or its credential is past renewing. */
  get revoked() { return this.status === 401 && (this.code === 'environment_unavailable' || this.code === 'credential_invalid') }
}

export type Connection = { origin: string; workspaceId: string; environmentId: string; token: string; expiresAt: number }

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * A protected preview (pr-<n>.preview.overlay.works) needs Vercel's own access cookie. Anywhere else no cookie is
 * sent: these requests carry the device's credential, not the person's sign-in.
 */
export function cookiePolicy(origin: string): RequestCredentials {
  return /^https:\/\/pr-\d+\.preview\.overlay\.works$/.test(origin) ? 'include' : 'omit'
}

async function json(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  if (!response.ok) throw new DeviceRequestError(response.status, typeof body?.code === 'string' ? body.code : 'unknown')
  return body ?? {}
}

function credential(body: Record<string, unknown>, origin: string, environmentId: string): Connection {
  if (body.environmentId !== environmentId || typeof body.workspaceId !== 'string' || typeof body.token !== 'string' || typeof body.expiresAt !== 'number') {
    throw new DeviceRequestError(502, 'credential_response_invalid')
  }
  return { origin, workspaceId: body.workspaceId, environmentId, token: body.token, expiresAt: body.expiresAt }
}

/** Redeems the single-use code. The returned `issue` gives a connection once the person approved, or null until then. */
export async function enroll(input: {
  origin: string; code: string; name: string; capabilities: BrowserCapabilities; key: CryptoKey; publicKey: string; fetch: Fetch
}): Promise<{ phrase: string; environmentId: string; issue: () => Promise<Connection | null> }> {
  const post = (path: string, body: unknown) => input.fetch(`${input.origin}/api/v1/agent-environments/${path}`, {
    method: 'POST', credentials: cookiePolicy(input.origin), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const enrolled = enrollmentResponseSchema.parse(await json(await post('enroll', {
    code: input.code, kind: 'browser', name: input.name, publicKey: input.publicKey, capabilities: input.capabilities,
    hostVersion: input.capabilities.hostVersion, platform: input.capabilities.platform,
  })))
  const signature = await sign(input.key, canonicalEnrollmentProof(enrolled.environmentId, enrolled.proofChallenge))
  return {
    phrase: enrolled.verificationPhrase,
    environmentId: enrolled.environmentId,
    issue: async () => {
      const response = await post(`${encodeURIComponent(enrolled.environmentId)}/credentials`, {
        protocolVersion: 1, proofChallenge: enrolled.proofChallenge, signature,
      })
      return response.status === 425 ? null : credential(await json(response), input.origin, enrolled.environmentId)
    },
  }
}

/** Signed requests for this browser's own environment. Renews the 15-minute credential before it runs out. */
export class DeviceClient {
  private refreshing: Promise<void> | null = null

  constructor(private readonly options: {
    connection: Connection; key: CryptoKey; fetch: Fetch; now?: () => number
    /** Saves a renewed credential. Awaited before it is used, since renewing ends the old one. */
    onRenewed: (connection: Connection) => Promise<void>
  }) { this.connection = options.connection }

  private connection: Connection
  private now() { return this.options.now?.() ?? Date.now() }

  private async send(method: string, path: string, body: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const { origin, environmentId, token } = this.connection
    const pathname = `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/${path}`
    const timestamp = String(this.now())
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(18)))
    const proof = canonicalHostRequestProof({
      method, pathname, timestamp, nonce, bodySha256: await sha256(body), tokenSha256: await sha256(token),
    })
    return await json(await this.options.fetch(`${origin}${pathname}`, {
      method, credentials: cookiePolicy(origin), ...(signal ? { signal } : {}), ...(method === 'GET' ? {} : { body }),
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
        'x-overlay-agent-timestamp': timestamp,
        'x-overlay-agent-nonce': nonce,
        'x-overlay-agent-signature': await sign(this.options.key, proof),
      },
    }))
  }

  private async fresh(): Promise<void> {
    if (this.connection.expiresAt - this.now() > 60_000) return
    this.refreshing ??= (async () => {
      const body = await this.send('POST', 'credentials/refresh', '')
      const renewed = credential(body, this.connection.origin, this.connection.environmentId)
      await this.options.onRenewed(renewed)
      this.connection = renewed
    })().finally(() => { this.refreshing = null })
    await this.refreshing
  }

  async heartbeat() { await this.fresh(); await this.send('POST', 'heartbeat', '') }

  async updateCapabilities(capabilities: BrowserCapabilities) {
    await this.fresh()
    await this.send('PUT', 'capabilities', JSON.stringify(capabilities))
  }

  async poll(waitMs: number, signal: AbortSignal): Promise<LocalToolCall[]> {
    await this.fresh()
    const { calls } = await this.send('GET', `local-tool-calls?waitMs=${waitMs}`, '', signal)
    if (!Array.isArray(calls)) throw new DeviceRequestError(502, 'poll_response_invalid')
    // Each is checked on its own: the server hands a call out once, so one bad call must not lose the others.
    const valid: LocalToolCall[] = []
    for (const call of calls as unknown[]) {
      const parsed = localToolCallSchema.safeParse(call)
      if (parsed.success) { valid.push(parsed.data); continue }
      const callId = (call as { callId?: unknown } | null)?.callId
      if (typeof callId === 'string') {
        await this.answer(callId, { ok: false, error: { code: 'invalid_request', message: 'This browser does not understand that request. Ask the person to update the Overlay extension.' } })
          .catch(() => undefined)
      }
    }
    return valid
  }

  async answer(callId: string, outcome: LocalToolOutcome) {
    await this.fresh()
    await this.send('POST', `local-tool-calls/${encodeURIComponent(callId)}/result`, JSON.stringify({ protocolVersion: 1, callId, outcome }))
  }
}
