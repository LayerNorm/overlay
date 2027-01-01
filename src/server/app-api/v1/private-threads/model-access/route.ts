import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod/v3'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { issuePrivateModelToken } from '@/server/private-threads/model-relay'
import { getOverlayServerContext } from '@/server/bootstrap'
import { catalogContextWindow, privateModelAccess } from '@/server/private-threads/model-relay-runtime'
import { privateThreadRenewalRefusal, privateThreadRenewalSchema } from '@/server/private-threads/renewal'
import { logger } from '@/server/observability/logger'

const NO_STORE = { 'Cache-Control': 'no-store' }

const bodySchema = z.object({
  workspaceId: z.string().min(1).max(256),
  agentId: z.string().min(1).max(256),
  renewal: privateThreadRenewalSchema.optional(),
}).strict()

/**
 * Overlay Desktop asks for this before a private thread turn that runs on Overlay's models or the
 * agent's provider connection
 * (internal/develop/private-threads.md): a one-hour token for `/api/private-threads/model` naming this person,
 * workspace and agent, and the context window of the agent's model when the catalog lists it. Paid workspaces, or
 * Free with only this person, for their provider connections (never Overlay's models on Free). Every
 * model call is checked again. Nothing about the conversation is sent.
 */
export async function POST(_request: NextRequest, context: AppApiRouteContext) {
  try {
    const parsed = bodySchema.safeParse(context.parsedJson)
    if (!parsed.success) return NextResponse.json({ error: 'Choose a workspace and an agent.', code: 'invalid_request' }, { status: 400, headers: NO_STORE })
    const { workspaceId, agentId, renewal } = parsed.data
    const userId = context.auth.userId
    const server = getOverlayServerContext()
    const agent = await server.workspaceAgentService.get({ actorUserId: userId, workspaceId, agentId }).catch((_error) => null)
    if (!agent) return NextResponse.json({ error: 'Agent not found', code: 'not_found' }, { status: 404, headers: NO_STORE })
    // The turn may use another model than the agent's (a chat's own, or the person's on Free), so Overlay's models are
    // refused on Free when one is called, not here.
    const access = await privateModelAccess({ userId, workspaceId }, true)
    const tier = access.ok && access.free ? 'free_model' : 'model'
    const refused = (renewal && await privateThreadRenewalRefusal({ renewal, userId, workspaceId, tier }))
      ?? (access.ok ? null : access)
    if (refused) return NextResponse.json({ error: refused.message, code: refused.code }, { status: refused.status, headers: NO_STORE })
    const issued = issuePrivateModelToken({ userId, workspaceId, agentId: agent.id })
    if (!issued) return NextResponse.json({ error: 'Overlay’s models are not configured on this server.', code: 'unavailable' }, { status: 503, headers: NO_STORE })
    const contextWindow = await catalogContextWindow(agent.modelId)
    return NextResponse.json({
      ...issued, ...(contextWindow ? { model: { id: agent.modelId, contextWindow } } : {}),
    }, { headers: NO_STORE })
  } catch (error) {
    logger.error('[private-thread-model] access failed', { error: error instanceof Error ? error.name : 'unknown' })
    return NextResponse.json({ error: 'Could not complete the request', code: 'internal_error' }, { status: 500, headers: NO_STORE })
  }
}
