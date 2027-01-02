import { mediaToolResolver, withMediaInstructions } from '@/server/ai/media-tool-call'
import 'server-only'

import { randomUUID } from 'node:crypto'
import type {
  LanguageModelV4,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from '@ai-sdk/provider'
import {
  decodeRelayJson,
  encodeRelayJson,
  MAX_PRIVATE_MODEL_RELAY_REQUEST_BYTES,
  PRIVATE_MODEL_RELAY_VERSION,
  retryWithoutToolImages,
  withVisibleThinking,
  type PrivateModelRelayRequest,
} from '@layernorm/overlay-agent-bridge-protocol'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { RelayCallError, relayCallOptions, relayedPart, type RelayModelLimits } from './relay-call-options'
import { openMcpValue, PRIVATE_MODEL_TOKEN_TTL_MS, sealMcpValue } from '@/server/mcp/mcp-tokens'

/**
 * Overlay's models and provider connections in private threads (internal/develop/private-threads.md). The agent loop
 * runs on the person's computer; the Agent Host sends each model call here with a short-lived token Overlay Desktop
 * asked for with its own session. The call is rebuilt from known fields (relay-call-options.ts) and may run only the
 * agent's own saved model. Overlay's models need a paid workspace with at least 2% of its budget left, like the agent's
 * cloud turns; nothing is estimated or held. They are charged to the workspace from the reported usage, even when
 * the computer disconnects first. A provider connection (subscription or API key) is billed by its provider, so the
 * workspace is never charged: a paid workspace still needs 2% of its budget left, and a Free workspace with only this
 * person may use their connections without a budget (`privateModelAccessDecision`). Nothing about a
 * call is stored or logged: no prompt, no reply, no thread.
 */

export type PrivateModelClaims = { userId: string; workspaceId: string; agentId: string }

export type PrivateModelRefusal = { ok: false; status: number; code: string; message: string }
/** `free`: a Free workspace with only this person, using their own provider connection. Never charged, no budget. */
export type PrivateModelAccess = { ok: true; free: boolean } | PrivateModelRefusal

export const FREE_HOSTED_MODEL_REFUSAL: PrivateModelRefusal = {
  ok: false, status: 402, code: 'paid_plan_required',
  message: 'Overlay’s models need a paid plan. On Free, use your own ChatGPT, Claude or API key.',
}
export const FREE_SHARED_WORKSPACE_REFUSAL: PrivateModelRefusal = {
  ok: false, status: 402, code: 'paid_plan_required',
  message: 'A workspace with other people needs a paid plan to use Overlay’s servers. Use an API key saved on this computer instead.',
}

/**
 * Who may use the relay for a model. A paid workspace (or a deployment without billing) may use Overlay's models and
 * connections. Free means the person's own models: a Free workspace with only this person may use their provider
 * connection (`byok/…`), the same condition as the free tier of Overlay's tools, but never Overlay's hosted models.
 * Any other billing state (past due, payment pending) refuses with its own reason.
 */
export async function privateModelAccessDecision(args: {
  access: { canExecute: boolean; state: string }
  connection: boolean
  /** Asked only when the answer depends on it. */
  humanMemberCount: () => Promise<number>
  stateRefusal: (state: string) => PrivateModelRefusal
}): Promise<PrivateModelAccess> {
  if (args.access.canExecute) return { ok: true, free: false }
  if (args.access.state !== 'subscription_required') return args.stateRefusal(args.access.state)
  if (!args.connection) return FREE_HOSTED_MODEL_REFUSAL
  return (await args.humanMemberCount()) <= 1 ? { ok: true, free: true } : FREE_SHARED_WORKSPACE_REFUSAL
}

export function issuePrivateModelToken(claims: PrivateModelClaims): { token: string; expiresAt: number } | null {
  const token = sealMcpValue('private_model', { uid: claims.userId, ws: claims.workspaceId, ag: claims.agentId }, PRIVATE_MODEL_TOKEN_TTL_MS)
  return token ? { token, expiresAt: Date.now() + PRIVATE_MODEL_TOKEN_TTL_MS } : null
}

export function openPrivateModelToken(bearer: string | null): PrivateModelClaims | null {
  const payload = openMcpValue('private_model', bearer)
  const { uid, ws, ag } = payload ?? {}
  return typeof uid === 'string' && typeof ws === 'string' && typeof ag === 'string'
    ? { userId: uid, workspaceId: ws, agentId: ag }
    : null
}

export type PrivateModelUsage = { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number }

export type PrivateModelRelayDependencies = {
  /** The person may have left the workspace since the desktop asked for the token. */
  isMember(userId: string, workspaceId: string): Promise<boolean>
  /**
   * A model `agentConnectionScope` allows: an Overlay chat model, or a provider connection this person may use. Null
   * for anything else.
   */
  resolveModel(claims: PrivateModelClaims, modelId: string): Promise<{ model: LanguageModelV4; limits: RelayModelLimits } | null>
  /**
   * The cloud's checks: model permission, data retention setting, a paid workspace and at least 2% of its budget left,
   * or a Free workspace with only this person on their own connection.
   */
  admit(claims: PrivateModelClaims, modelId: string): Promise<{ ok: true } | { ok: false; status: number; message: string; code: string }>
  /** Charges the call's reported usage to the workspace, under the agent like its cloud turns. */
  charge(claims: PrivateModelClaims, modelId: string, usage: PrivateModelUsage, providerCostUsd: number | null): Promise<void>
  /** Keeps the server working until a call is settled, after the computer has gone. */
  keepAlive?(settled: Promise<void>): void
  /** Failures only, without content. */
  log?(message: string, details: Record<string, unknown>): void
}

/**
 * Ends a call just before the route's own limit (800 seconds), so it ends cleanly and is logged. Like a call the
 * provider fails, it reports no usage, so it isn't charged: a cost is never estimated.
 */
const CALL_TIMEOUT_MS = 780_000

/**
 * Which models a token may call, or null for none; `admit` still checks plan, permission and budget on every call.
 *
 * - The agent's own saved model.
 * - With one person in the workspace, any provider connection of theirs: on Free it stands in for an Overlay model.
 * - For the Overlay agent, any model the person may use. It also runs their chats and automations, which have a model
 *   of their own, with the same reach as their chats in the cloud.
 *
 * `workspaceOnly` keeps an agent others can use on the workspace's own connections.
 */
export function agentConnectionScope(
  agent: { modelId: string; visibility?: 'workspace' | 'creator'; isDefault?: boolean } | null,
  modelId: string,
  soleHuman = false,
): { workspaceOnly: boolean } | null {
  // A workspace agent keeps to workspace connections only where someone else could read. With one person in the
  // workspace (every Free or Personal workspace), it may use that person's own connection.
  if (!agent) return null
  if (agent.modelId === modelId) return { workspaceOnly: agent.visibility !== 'creator' && !soleHuman }
  return agent.isDefault || (soleHuman && isByokModelId(modelId)) ? { workspaceOnly: false } : null
}

const NO_STORE = { 'Cache-Control': 'no-store' }

function refusal(status: number, message: string, code: string): Response {
  return Response.json({ error: message, code }, { status, headers: NO_STORE })
}

function bearerFrom(request: Request): string | null {
  const header = request.headers.get('authorization')?.trim() ?? ''
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() || null : null
}

function count(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0
}

export function relayUsage(usage: LanguageModelV4Usage | undefined): PrivateModelUsage | null {
  if (!usage) return null
  const cacheReadTokens = count(usage.inputTokens.cacheRead)
  const cacheWriteTokens = count(usage.inputTokens.cacheWrite)
  const inputTokens = Math.max(count(usage.inputTokens.total), count(usage.inputTokens.noCache) + cacheReadTokens + cacheWriteTokens)
  const outputTokens = count(usage.outputTokens.total)
  return inputTokens + outputTokens > 0 ? { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens } : null
}

/** Overlay's model provider reports its own cost for a call; used when the catalog has no rate for the model. */
function reportedCostUsd(providerMetadata: unknown): number | null {
  const gateway = (providerMetadata as { gateway?: { cost?: unknown } } | undefined)?.gateway
  const cost = typeof gateway?.cost === 'string' ? Number(gateway.cost) : typeof gateway?.cost === 'number' ? gateway.cost : NaN
  return Number.isFinite(cost) && cost >= 0 ? cost : null
}

function parseRequest(text: string): PrivateModelRelayRequest | null {
  try {
    const value = decodeRelayJson<Partial<PrivateModelRelayRequest>>(text)
    if (value?.version !== PRIVATE_MODEL_RELAY_VERSION) return null
    if (value.mode !== 'stream' && value.mode !== 'generate') return null
    if (typeof value.modelId !== 'string' || !value.modelId.trim() || value.modelId.length > 200) return null
    const options = value.options as Record<string, unknown> | undefined
    if (!options || typeof options !== 'object' || !Array.isArray(options.prompt)) return null
    return value as PrivateModelRelayRequest
  } catch (_error) {
    return null
  }
}

export async function handlePrivateModelRelay(request: Request, dependencies: PrivateModelRelayDependencies): Promise<Response> {
  try {
    return await relay(request, dependencies)
  } catch (error) {
    // A check that couldn't finish refuses the call; its details stay out of the reply.
    dependencies.log?.('[private-thread-model] checks failed', { error: error instanceof Error ? error.name : 'unknown' })
    return refusal(503, 'Overlay couldn’t check this call. Try again in a moment.', 'unavailable')
  }
}

async function relay(request: Request, dependencies: PrivateModelRelayDependencies): Promise<Response> {
  const claims = openPrivateModelToken(bearerFrom(request))
  if (!claims) return refusal(401, 'This private thread’s access to Overlay’s models expired. Send the message again.', 'unauthorized')

  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_PRIVATE_MODEL_RELAY_REQUEST_BYTES) return refusal(413, 'This conversation is too large for one model call.', 'too_large')
  const text = await request.text()
  if (text.length > MAX_PRIVATE_MODEL_RELAY_REQUEST_BYTES) return refusal(413, 'This conversation is too large for one model call.', 'too_large')
  const body = parseRequest(text)
  if (!body) return refusal(400, 'The model call was not valid.', 'invalid_request')

  if (!await dependencies.isMember(claims.userId, claims.workspaceId).catch((_error) => false)) {
    return refusal(403, 'You no longer have access to this workspace.', 'forbidden')
  }
  const connection = isByokModelId(body.modelId)
  // Plan access comes first, so a workspace that may not use the relay never opens a saved credential.
  const admission = await dependencies.admit(claims, body.modelId)
  if (!admission.ok) return refusal(admission.status, admission.message, admission.code)
  const resolved = await dependencies.resolveModel(claims, body.modelId).catch((_error) => null)
  if (!resolved) {
    return connection
      ? refusal(404, 'This agent’s provider isn’t available. Check it in Settings → Providers, then send the message again.', 'provider_not_available')
      : refusal(404, 'This agent’s model changed or isn’t available from Overlay. Send the message again.', 'model_not_found')
  }
  let options: ReturnType<typeof relayCallOptions>
  try {
    options = relayCallOptions(body.options, resolved.limits)
  } catch (error) {
    return refusal(400, error instanceof RelayCallError ? error.message : 'The model call was not valid.', 'invalid_request')
  }
  return await runCall({ request, claims, body, connection, model: resolved.model, options, dependencies })
}

async function runCall({ request, claims, body, connection, model, options, dependencies }: {
  request: Request
  claims: PrivateModelClaims
  body: PrivateModelRelayRequest
  connection: boolean
  model: LanguageModelV4
  options: ReturnType<typeof relayCallOptions>
  dependencies: PrivateModelRelayDependencies
}): Promise<Response> {
  // The person's provider bills a connection, so Stop ends its call at once. The workspace pays for an Overlay model
  // from usage reported only at the end, so that call finishes even when the computer stops listening.
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), CALL_TIMEOUT_MS)
  const onDisconnect = () => abort.abort()
  if (connection) {
    if (request.signal.aborted) abort.abort()
    request.signal.addEventListener('abort', onDisconnect, { once: true })
  }
  const release = () => {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', onDisconnect)
  }
  const call = { ...withMediaInstructions(options), abortSignal: abort.signal }
  const resolveTool = mediaToolResolver(options)
  const settle = async (usage: LanguageModelV4Usage | undefined, providerMetadata: unknown) => {
    // The person's own provider bills its calls.
    if (connection) return
    const measured = relayUsage(usage)
    if (!measured) {
      dependencies.log?.('[private-thread-model] call reported no usage; not charged', { mode: body.mode })
      return
    }
    await dependencies.charge(claims, body.modelId, measured, reportedCostUsd(providerMetadata)).catch((error: unknown) => {
      dependencies.log?.('[private-thread-model] usage charge failed', { error: error instanceof Error ? error.name : 'unknown' })
    })
  }
  const failed = (error: unknown) => {
    dependencies.log?.('[private-thread-model] model call failed', { error: error instanceof Error ? error.name : 'unknown' })
    return refusal(502, publicMessage(error), 'model_error')
  }
  const keepAlive = (work: Promise<unknown>) => dependencies.keepAlive?.(work.then(() => undefined, () => undefined))

  if (body.mode === 'generate') {
    const work = (async () => {
      try {
        const result = await retryWithoutToolImages(call, (next) => model.doGenerate(next))
        await settle(result.usage, result.providerMetadata)
        // The provider's raw request and response bodies are not sent back: the computer already has the conversation.
        const { request: _request, response, ...rest } = result
        void _request
        const generated = { ...rest, content: rest.content.filter(relayedPart).map(resolveTool), ...(response ? { response: { id: response.id, modelId: response.modelId, timestamp: response.timestamp } } : {}) }
        return new Response(encodeRelayJson(generated), { headers: { ...NO_STORE, 'Content-Type': 'application/json' } })
      } finally {
        release()
      }
    })()
    keepAlive(work)
    return await work.catch(failed)
  }

  const started = retryWithoutToolImages(call, (next) => model.doStream(withVisibleThinking(model.modelId, next)))
  const client: { stream: ReadableStreamDefaultController<Uint8Array> | null } = { stream: null }
  const encoder = new TextEncoder()
  const send = (part: LanguageModelV4StreamPart) => {
    if (!client.stream || part.type === 'raw' || !relayedPart(part)) return
    const wire = part.type === 'error' ? { type: 'error', error: { message: publicMessage(part.error) } } : part
    client.stream.enqueue(encoder.encode(`${encodeRelayJson(wire)}\n`))
  }
  const reply = new ReadableStream<Uint8Array>({
    start(controller) { client.stream = controller },
    cancel() {
      client.stream = null
      if (connection) abort.abort()
    },
  })
  // Reads to the end at the provider's pace, not the computer's: a computer that stops reading can't hold back the
  // usage. A reply is bounded by its output limit, so what waits to be read stays small.
  const work = (async () => {
    let finish: Extract<LanguageModelV4StreamPart, { type: 'finish' }> | undefined
    try {
      let rejected = false
      const reader = (await started).stream.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value.type === 'finish') finish = value
        if (rejected) continue
        try {
          send(resolveTool(value))
        } catch (error) {
          // Drain for usage accounting without exposing the native result or later parser errors.
          rejected = true
          send({ type: 'error', error })
        }
      }
    } catch (error) {
      dependencies.log?.('[private-thread-model] stream failed', { error: error instanceof Error ? error.name : 'unknown' })
      send({ type: 'error', error })
    } finally {
      release()
      await settle(finish?.usage, finish?.providerMetadata)
      client.stream?.close()
      client.stream = null
    }
  })()
  keepAlive(work)
  try {
    await started
  } catch (error) {
    // Logged where the stream is read.
    return refusal(502, publicMessage(error), 'model_error')
  }
  return new Response(reply, { headers: { ...NO_STORE, 'Content-Type': 'application/x-ndjson' } })
}

/** Provider errors can echo request details; keep a short message only. */
function publicMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'The model call failed.'
  return message.replace(/(sk|key|pk|AIza|vck)[-_A-Za-z0-9]{12,}/g, '[redacted]').slice(0, 500) || 'The model call failed.'
}

/** One charge per model call. */
export function newPrivateModelOperationId(): string {
  return `private-thread-model:${randomUUID()}`
}
