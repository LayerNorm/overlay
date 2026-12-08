import { NextResponse } from 'next/server'
import type { ChannelCreateInput } from '@overlay/workspace-contracts'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { getOverlayServerContext } from '@/server/bootstrap'
import { WorkspaceServiceError } from '@/server/workspaces/WorkspaceService'

export async function GET(_request: Request, context: AppApiRouteContext) {
  const channels = await getOverlayServerContext().appData.repositories
    .conversationCollaboration.listChannels({
      actorUserId: context.auth.userId,
      workspaceId: context.workspace.workspace.id,
    })
  return NextResponse.json({ channels })
}

export async function POST(_request: Request, context: AppApiRouteContext) {
  const body = context.parsedJson as Partial<ChannelCreateInput>
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return NextResponse.json({ error: 'Channel name is required' }, { status: 400 })
  if (body.visibility !== 'public' && body.visibility !== 'private') {
    return NextResponse.json({ error: 'Channel visibility is required' }, { status: 400 })
  }
  if (body.scope !== undefined && body.scope !== 'personal' && body.scope !== 'workspace') {
    return NextResponse.json({ error: 'Channel scope must be personal or workspace' }, { status: 400 })
  }
  const personal = body.scope === 'personal'
  if (personal && body.visibility !== 'private') {
    return NextResponse.json({ error: 'A personal channel is private' }, { status: 400 })
  }
  try {
    // Workspace policy decides whether members, or only owners and admins, may create workspace channels. It is
    // checked before the room exists. A personal channel is the person's own, like a personal chat.
    const serverContext = getOverlayServerContext()
    if (!personal) {
      await serverContext.workspaceService.assertMemberMayCreate({
        actorUserId: context.auth.userId,
        workspaceId: context.workspace.workspace.id,
        capability: 'channel',
      })
    }
    const channel = await serverContext.appData.repositories
      .conversationCollaboration.createChannel({
        actorUserId: context.auth.userId,
        workspaceId: context.workspace.workspace.id,
        name,
        visibility: body.visibility,
        ...(personal ? { scope: 'personal' as const } : {}),
        topic: typeof body.topic === 'string' ? body.topic : undefined,
        principalIds: Array.isArray(body.principalIds)
          ? body.principalIds.filter((value): value is string => typeof value === 'string')
          : undefined,
      })
    return NextResponse.json({ channel }, { status: 201 })
  } catch (error) {
    // A policy refusal is a 403 with its own message, not a generic 400.
    if (error instanceof WorkspaceServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    const message = error instanceof Error ? error.message : 'Could not create channel'
    if (message.includes('TEAMS_PLAN_REQUIRED')) {
      return NextResponse.json({
        error: 'Workspace channels need the Teams plan. An owner can change the plan in Workspace → Billing.',
        code: 'teams_plan_required',
      }, { status: 402 })
    }
    return NextResponse.json({ error: message }, {
      status: message.includes('ACCESS_DENIED') || message.startsWith('PERSONAL_') ? 403
        : message.includes('ALREADY') ? 409 : 400,
    })
  }
}
