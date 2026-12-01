/**
 * Access to Overlay's models or tools during one turn. Its token lasts an hour at most, so a longer turn needs new ones.
 * The Agent Host can't get a token itself: it asks Overlay Desktop for another for this turn, and Overlay's server
 * checks everything again (internal/develop/private-threads.md). Tokens stay in memory, go only to the address the turn
 * started with, and are never used past the time they came with.
 */

/** Renews this long before the token expires. A model call keeps its token only while it starts, so this is plenty. */
export const RENEW_BEFORE_MS = 5 * 60_000
/** After a failed renewal with the token still valid, requests carry on with it and wait this long to try again. */
export const RENEW_RETRY_MS = 30_000
/** Overlay's tokens never last longer, whatever time comes with one. */
export const MAX_ACCESS_MS = 60 * 60_000

export type RenewedAccess = { token: string; expiresAt: number }
export type RenewAccess = (signal: AbortSignal) => Promise<RenewedAccess>

/** Overlay said no: the person signed out or switched accounts, lost access, or the workspace can't pay. It ends the turn. */
export class AccessRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccessRefusedError'
  }
}

const NOT_RENEWED = 'Couldn’t renew access to Overlay. Check your connection, then send a message to continue.'

export class TurnAccess {
  private token: string
  private expiresAt: number
  private renewing: Promise<Error | null> | null = null
  private retryAt = 0
  private refused: AccessRefusedError | null = null
  private readonly now: () => number

  constructor(private readonly options: {
    url: string
    token: string
    /** By this computer's clock. Without it, the token is used until the server refuses it. */
    expiresAt?: number
    renew: RenewAccess
    /** Stop and quit end a renewal. */
    signal: AbortSignal
    onRefused: (error: AccessRefusedError) => void
    /**
     * Whether this 401 is Overlay's own check of the token, which comes before anything else happens. Only then can the
     * same request be sent again without repeating a model or tool call.
     */
    refusedToken: (headers: Headers, body: string) => boolean
    fetch?: typeof fetch
    now?: () => number
  }) {
    this.now = options.now ?? Date.now
    this.token = options.token
    this.expiresAt = Math.min(options.expiresAt ?? Infinity, this.now() + MAX_ACCESS_MS)
  }

  /** `fetch` with the turn's access. A POST whose token was refused is sent once more with a new token. */
  readonly fetch: typeof fetch = async (input, init) => {
    const { url, refusedToken } = this.options
    if (new URL(String(input)).href !== new URL(url).href) throw new Error('Access to Overlay is only for the address it came with.')
    const token = await this.current()
    const response = await this.send(token, init)
    if (response.status !== 401 || init?.method !== 'POST') return response
    // Read once and handed on: cancelling one half of a cloned response waits for the other half.
    const body = await response.text()
    if (!refusedToken(response.headers, body)) return new Response(body, { status: response.status, headers: response.headers })
    const next = await this.replace(token)
    init.signal?.throwIfAborted()
    const again = await this.send(next, init)
    if (again.status === 401) this.refuse(new AccessRefusedError('Overlay no longer accepts this thread’s access. Send a message to continue.'))
    return again
  }

  private send(token: string, init: RequestInit | undefined): Promise<Response> {
    this.options.signal.throwIfAborted()
    const headers = new Headers(init?.headers)
    headers.set('authorization', `Bearer ${token}`)
    return (this.options.fetch ?? fetch)(this.options.url, { ...init, headers, redirect: 'error' })
  }

  private async current(): Promise<string> {
    this.check()
    const now = this.now()
    const valid = now < this.expiresAt
    if (now < this.expiresAt - RENEW_BEFORE_MS || (valid && now < this.retryAt)) return this.token
    const error = await this.renew()
    // Still good, so a connection problem can wait.
    if (error && (error instanceof AccessRefusedError || this.now() >= this.expiresAt)) throw error
    return this.token
  }

  private async replace(refused: string): Promise<string> {
    this.check()
    // Another request may have replaced it already.
    if (this.token !== refused) return this.token
    const error = await this.renew()
    if (error) throw error
    return this.token
  }

  private check(): void {
    this.options.signal.throwIfAborted()
    if (this.refused) throw this.refused
  }

  /** Requests that need a new token at the same time share one renewal. */
  private renew(): Promise<Error | null> {
    this.renewing ??= this.askDesktop().finally(() => { this.renewing = null })
    return this.renewing
  }

  private async askDesktop(): Promise<Error | null> {
    const { signal } = this.options
    const asked = this.now()
    try {
      const next = await untilAborted(this.options.renew(signal), signal)
      this.token = next.token
      this.expiresAt = Math.min(next.expiresAt, asked + MAX_ACCESS_MS)
      return null
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof AccessRefusedError) {
        this.refuse(error)
        return error
      }
      this.retryAt = this.now() + RENEW_RETRY_MS
      return new Error(NOT_RENEWED)
    }
  }

  private refuse(error: AccessRefusedError): void {
    if (this.refused) return
    this.refused = error
    this.options.onRefused(error)
  }
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** The model relay's token check, which it makes before it reads the call. */
export function modelTokenRefused(_headers: Headers, body: string): boolean {
  try {
    return (JSON.parse(body) as { code?: unknown } | null)?.code === 'unauthorized'
  } catch {
    return false
  }
}

/** The MCP server's token check, which it makes before it reads the request. */
export function toolsTokenRefused(headers: Headers): boolean {
  return headers.get('www-authenticate')?.includes('error="invalid_token"') ?? false
}
