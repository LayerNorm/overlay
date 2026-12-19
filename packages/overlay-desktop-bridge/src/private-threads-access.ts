import { randomUUID } from 'node:crypto'

/**
 * Short-lived tokens for one private turn, asked for with this app's own signed-in session: Overlay's model relay
 * (Overlay's models or the agent's provider connection) and Overlay's tools. The page never sees one, and they are only
 * kept in memory. A turn that outlives its token gets another from here. The Agent Host names only the turn, and this
 * file knows whose it is, so a token is always for the turn's own person, workspace and agent.
 */
export type AccessKind = 'model' | 'tools'
export type TurnIdentity = { userId: string; workspaceId: string; agentId: string }
export type Access = {
  token: string
  /** By this computer's clock. */
  expiresAt: number
  /** The agent's saved model and its context window, when Overlay's catalog lists it. */
  model?: { id: string; contextWindow: number }
  tier?: string
}

export type AccessServer = {
  /** This app's own Overlay server. */
  origin: () => string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  now?: () => number
}

const PATHS: Record<AccessKind, string> = {
  model: '/api/v1/private-threads/model-access',
  tools: '/api/v1/mcp/private-thread'
}
const PREFIX: Record<AccessKind, string> = { model: 'ovmcu_m_', tools: 'ovmcu_t_' }
const TIMEOUT_MS = 15_000
/** Tokens never last longer, whatever the answer says. */
export const MAX_ACCESS_MS = 60 * 60_000
/** Signed out, unpaid or out of budget, no access, or the agent is gone. Anything else may work later. */
const REFUSED = new Set([401, 402, 403, 404])
const UNREACHABLE = 'Couldn’t reach Overlay. Check your connection.'

export class AccessError extends Error {
  constructor(message: string, readonly refused: boolean) {
    super(message)
  }
}

export async function requestAccess(
  kind: AccessKind,
  turn: TurnIdentity,
  server: AccessServer,
  options: { renewal?: { userId: string; tier?: string }; signal?: AbortSignal; memory?: false } = {}
): Promise<Access> {
  const now = server.now ?? Date.now
  const origin = server.origin()
  const asked = now()
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  let response: Response
  let body: { token?: unknown; expiresAt?: unknown; error?: unknown; tier?: unknown; model?: { id?: unknown; contextWindow?: unknown } }
  try {
    response = await server.fetch(`${origin}${PATHS[kind]}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `desktop:${randomUUID()}`, Referer: `${origin}/app` },
      body: JSON.stringify({
        workspaceId: turn.workspaceId,
        agentId: turn.agentId,
        ...(options.renewal ? { renewal: options.renewal } : {}),
        // The person turned Memory off for this thread: its tools and what Overlay remembers stay out of the turn.
        ...(kind === 'tools' && options.memory === false ? { memory: false } : {})
      }),
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    })
    body = (await response.json().catch(() => null)) ?? {}
  } catch {
    options.signal?.throwIfAborted()
    throw new AccessError(UNREACHABLE, false)
  }
  options.signal?.throwIfAborted()
  if (!response.ok) {
    const message = typeof body.error === 'string' && body.error ? body.error : 'Overlay didn’t give this thread access.'
    throw new AccessError(response.status === 401 ? 'Sign in to Overlay first.' : message, REFUSED.has(response.status))
  }
  if (typeof body.token !== 'string' || !body.token.startsWith(PREFIX[kind])) {
    throw new AccessError('Overlay didn’t give this thread access.', false)
  }
  const { id, contextWindow } = body.model ?? {}
  return {
    token: body.token,
    expiresAt: asked + lifetime(body.expiresAt, response.headers.get('date'), asked),
    ...(typeof id === 'string' && Number.isSafeInteger(contextWindow) && Number(contextWindow) > 0
      ? { model: { id, contextWindow: Number(contextWindow) } }
      : {}),
    ...(typeof body.tier === 'string' ? { tier: body.tier } : {})
  }
}

/**
 * What was said in one of the person's cloud threads, when they move it to this computer: its words, for the agent
 * here, read with this app's own session (`POST /api/v1/private-threads/earlier`). Only their own thread.
 */
export async function requestEarlierThread(
  thread: { workspaceId: string; conversationId: string },
  server: AccessServer
): Promise<{ agentId: string; title: string; text: string }> {
  const origin = server.origin()
  let response: Response
  let body: { agentId?: unknown; title?: unknown; text?: unknown; error?: unknown }
  try {
    response = await server.fetch(`${origin}/api/v1/private-threads/earlier`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `desktop:${randomUUID()}`, Referer: `${origin}/app` },
      body: JSON.stringify(thread),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    body = (await response.json().catch(() => null)) ?? {}
  } catch {
    throw new AccessError(UNREACHABLE, false)
  }
  if (!response.ok) {
    const message = typeof body.error === 'string' && body.error ? body.error : 'Couldn’t read this thread from Overlay.'
    throw new AccessError(response.status === 401 ? 'Sign in to Overlay first.' : message, REFUSED.has(response.status))
  }
  if (typeof body.agentId !== 'string' || typeof body.title !== 'string' || typeof body.text !== 'string') {
    throw new AccessError('Couldn’t read this thread from Overlay.', false)
  }
  return { agentId: body.agentId, title: body.title, text: body.text.slice(0, 100_000) }
}

/** How long the token lasts, from the server's own clock, because this computer's can be wrong. Never over an hour. */
function lifetime(expiresAt: unknown, date: string | null, asked: number): number {
  const server = date ? Date.parse(date) : Number.NaN
  const left = typeof expiresAt === 'number' ? expiresAt - (Number.isFinite(server) ? server : asked) : MAX_ACCESS_MS
  return Math.max(0, Math.min(left, MAX_ACCESS_MS))
}

type RunningTurn = TurnIdentity & { origin: string; kinds: ReadonlySet<AccessKind>; tier?: string; memory?: false }
export type RenewalAnswer =
  | { ok: true; token: string; expiresAt: number }
  | { ok: false; refused: boolean; error: string }

/** The turns that are running, and the renewals they are waiting for. */
export class TurnRenewals {
  private readonly turns = new Map<string, RunningTurn>()
  private readonly waiting = new Map<number, { turnId: string; abort: AbortController }>()

  constructor(private readonly server: AccessServer) {}

  /** The page names turns, so a name in use is refused: reusing it could renew one turn's access as another's. */
  start(turnId: string, turn: Omit<RunningTurn, 'origin'>): void {
    if (this.turns.has(turnId)) throw new Error('This turn is already running.')
    this.turns.set(turnId, { ...turn, origin: this.server.origin() })
  }

  end(turnId: string): void {
    this.turns.delete(turnId)
    for (const waiting of this.waiting.values()) if (waiting.turnId === turnId) waiting.abort.abort()
  }

  /** Signing out, quitting or the host stopping ends every turn, so none of them gets another token. */
  endAll(): void {
    for (const turnId of [...this.turns.keys()]) this.end(turnId)
  }

  cancel(id: number): void {
    this.waiting.get(id)?.abort.abort()
  }

  /** Null when nobody is waiting for the answer any more. */
  async renew(id: number, turnId: string, kind: AccessKind): Promise<RenewalAnswer | null> {
    const turn = this.turns.get(turnId)
    if (!turn?.kinds.has(kind)) return { ok: false, refused: true, error: 'This turn is no longer running.' }
    // A token is only for the server the turn started with.
    if (turn.origin !== this.server.origin()) return { ok: false, refused: true, error: 'Overlay’s server changed. Send a message to continue.' }
    const abort = new AbortController()
    this.waiting.set(id, { turnId, abort })
    try {
      const access = await requestAccess(kind, turn, this.server, {
        renewal: { userId: turn.userId, ...(kind === 'tools' && turn.tier ? { tier: turn.tier } : {}) },
        signal: abort.signal,
        ...(turn.memory === false ? { memory: false as const } : {})
      })
      return this.turns.get(turnId) === turn ? { ok: true, token: access.token, expiresAt: access.expiresAt } : null
    } catch (error) {
      if (abort.signal.aborted) return null
      return error instanceof AccessError
        ? { ok: false, refused: error.refused, error: error.message }
        : { ok: false, refused: false, error: UNREACHABLE }
    } finally {
      this.waiting.delete(id)
    }
  }
}
