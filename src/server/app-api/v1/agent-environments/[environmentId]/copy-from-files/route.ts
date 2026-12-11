import { NextResponse } from 'next/server'
import { z } from 'zod/v3'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { environmentIdFrom } from '../../shared'

const bodySchema = z.object({ folderId: z.string().min(1).max(200) }).strict()

/**
 * Moving a cloud thread to the person's own Mac (internal/develop/private-threads.md, "Moving a thread"): copies the
 * thread's Files folder into `~/Overlay Files/<name>` there and returns its path with a mirror manifest. Only the
 * person who connected the Mac can do this, while it is online.
 */
export async function POST(_request: Request, context: AppApiRouteContext) {
  const { copyFilesFolderToMac, ThreadWorkError } = await import('@/server/agents/thread-work/thread-work-service')
  const parsed = bodySchema.safeParse(context.parsedJson)
  if (!parsed.success) return NextResponse.json({ error: 'Choose a folder.' }, { status: 400 })
  try {
    const result = await copyFilesFolderToMac({
      userId: context.auth.userId,
      workspaceId: context.workspace.workspace.id,
      environmentId: await environmentIdFrom(context),
      folderId: parsed.data.folderId,
    })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ThreadWorkError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.code === 'invalid_path' ? 400 : 409 })
    }
    throw error
  }
}
