import { NextResponse } from 'next/server'
import { z } from 'zod/v3'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { environmentIdFrom } from '../../shared'

const bodySchema = z.object({
  path: z.string().min(1).max(1024),
  folderId: z.string().min(1).max(200).nullable(),
  manifest: z.record(z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), fileId: z.string().min(1).max(200) }).strict())
    .refine(value => Object.keys(value).length <= 2_000, 'Too many files.'),
}).strict()

/**
 * Mirrors the folder of a synced thread on the person's own Mac into Overlay Files after a turn
 * (internal/develop/thread-folders.md): the first time it copies the folder, then only changed files are uploaded and
 * deleted ones removed. Only the person who connected the Mac can do this, while it is online.
 */
export async function POST(_request: Request, context: AppApiRouteContext) {
  const { mirrorMacFolderToFiles, ThreadWorkError } = await import('@/server/agents/thread-work/thread-work-service')
  const parsed = bodySchema.safeParse(context.parsedJson)
  if (!parsed.success) return NextResponse.json({ error: 'Choose a folder by its full path.' }, { status: 400 })
  try {
    const result = await mirrorMacFolderToFiles({
      userId: context.auth.userId,
      workspaceId: context.workspace.workspace.id,
      environmentId: await environmentIdFrom(context),
      ...parsed.data,
    })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ThreadWorkError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.code === 'invalid_path' ? 400 : 409 })
    }
    throw error
  }
}
