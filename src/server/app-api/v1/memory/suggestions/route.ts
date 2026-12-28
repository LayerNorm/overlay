import { NextResponse, type NextRequest } from 'next/server'
import { getBillingProgrammaticSubjectId, type AppApiRouteContext } from '@/server/app-api/bff-context'
import { suggestMemoriesFromImports } from '@/server/memory/suggest-from-imports'
import { logger } from '@/server/observability/logger'
import { summarizeErrorForLog } from '@/shared/security/safe-log'

/** Memories the caller could save, from the chats they imported (internal/develop/chat-import.md). Saves nothing. */
export async function POST(_request: NextRequest, context: AppApiRouteContext) {
  try {
    const result = await suggestMemoriesFromImports({
      userId: context.auth.userId,
      workspaceId: context.workspace.workspace.id,
      billingProgrammaticSubjectId: getBillingProgrammaticSubjectId(context),
    })
    if (result.ok) return NextResponse.json({ suggestions: result.suggestions })
    if (result.reason === 'model') {
      return NextResponse.json({ error: 'This needs a plan, or your own AI account in Settings → Providers.', code: 'MODEL_NOT_INCLUDED' }, { status: 403 })
    }
    if (result.reason === 'refused') return NextResponse.json({ error: result.message, code: 'REFUSED' }, { status: result.status })
    return NextResponse.json({ error: 'There isn’t enough AI budget left for this.', code: 'AI_BUDGET_LOW' }, { status: 402 })
  } catch (error) {
    logger.error('[memory-suggestions] failed', { error: summarizeErrorForLog(error) })
    return NextResponse.json({ error: 'Couldn’t read your chats. Try again.' }, { status: 500 })
  }
}
