import { NextRequest, NextResponse } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { lazyConvex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { createPublicTranscriptStream, type PublicTranscriptPage } from '@/server/harness/public-transcript'

export async function GET(request: NextRequest, context: AppApiRouteContext) {
  const messageId = request.nextUrl.searchParams.get('messageId')?.trim()
  if (!messageId || messageId.length > 256) return NextResponse.json({ error: 'A message is required.' }, { status: 400 })
  const before = request.nextUrl.searchParams.get('before')
  const beforeSequence = before === null ? undefined : Number(before)
  if (before === '' || (beforeSequence !== undefined && (!Number.isSafeInteger(beforeSequence) || beforeSequence < 0))) {
    return NextResponse.json({ error: 'That page of steps is not valid.' }, { status: 400 })
  }
  try {
    const page = await lazyConvex.query<PublicTranscriptPage | null>(
      'harness/runs:listMessageTranscriptSteps', {
        actorUserId: context.auth.userId, workspaceId: context.workspace.workspace.id, messageId,
        newestFirst: true, ...(beforeSequence !== undefined ? { beforeSequence } : {}), serverSecret: getInternalApiSecret(),
      }, { throwOnError: true },
    )
    if (!page) return NextResponse.json({ error: 'Trace not found.' }, { status: 404 })
    return new NextResponse(createPublicTranscriptStream({ page, signal: request.signal }), {
      headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch (error) {
    const denied = error instanceof Error && /(?:CONVERSATION|WORKSPACE)_ACCESS_DENIED/.test(error.message)
    return NextResponse.json({ error: denied ? 'Trace not found.' : 'Could not load the trace.' }, { status: denied ? 404 : 503 })
  }
}
