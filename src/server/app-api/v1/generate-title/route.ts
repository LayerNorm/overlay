import { logger } from '@/server/observability/logger'
import { NextRequest, NextResponse } from 'next/server'
import { getBillingProgrammaticSubjectId, type AppApiRouteContext } from '@/server/app-api/bff-context'
import { generateChatTitle } from '@/server/chat/generate-chat-title'

export async function POST(request: NextRequest, context: AppApiRouteContext) {
  try {
    const body = (await request.json().catch((_error) => ({}))) as { text?: string }
    const { text } = body
    if (!text || typeof text !== 'string') {
      return NextResponse.json({ error: 'text required' }, { status: 400 })
    }
    const title = await generateChatTitle({
      text,
      userId: context.auth.userId,
      workspaceId: context.workspace.workspace.id,
      accessToken: context.auth.accessToken,
      programmaticSubjectId: getBillingProgrammaticSubjectId(context),
      signal: request.signal,
    })
    return NextResponse.json({ title })
  } catch (error) {
    logger.error('[ChatTitle][server] Failed to generate title', error)
    return NextResponse.json({ error: 'Failed to generate title' }, { status: 500 })
  }
}
