import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod/v3'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { logger } from '@/server/observability/logger'

const NO_STORE = { 'Cache-Control': 'no-store' }

const bodySchema = z.object({
  workspaceId: z.string().min(1).max(256),
  conversationId: z.string().min(1).max(256),
}).strict()

/**
 * Overlay Desktop asks for this when the person moves one of their cloud agent threads to their computer
 * (internal/develop/private-threads.md, "Moving a thread"): the thread's words, for the agent there. Only the person
 * whose thread it is; the desktop main process asks with its session, and the page never sends history.
 */
export async function POST(_request: NextRequest, context: AppApiRouteContext) {
  try {
    const parsed = bodySchema.safeParse(context.parsedJson)
    if (!parsed.success) return NextResponse.json({ error: 'Choose a thread.', code: 'invalid_request' }, { status: 400, headers: NO_STORE })
    const earlier = await convex.query<{ agentId: string; title: string; text: string } | null>('agents/threadMoves:earlierTextByServer', {
      serverSecret: getInternalApiSecret(),
      workspaceId: parsed.data.workspaceId,
      userId: context.auth.userId,
      conversationId: parsed.data.conversationId,
    }, { throwOnError: true })
    if (!earlier) return NextResponse.json({ error: 'This thread isn’t available to you.', code: 'not_found' }, { status: 404, headers: NO_STORE })
    return NextResponse.json(earlier, { headers: NO_STORE })
  } catch (error) {
    logger.error('[private-thread-earlier] read failed', { error: error instanceof Error ? error.name : 'unknown' })
    return NextResponse.json({ error: 'Could not complete the request', code: 'internal_error' }, { status: 500, headers: NO_STORE })
  }
}
