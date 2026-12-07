import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod/v3'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { getOverlayServerContext } from '@/server/bootstrap'
import { McpApprovalError } from '@/server/mcp/workspace-admin/mcp-approvals'
import { WorkspaceServiceError } from '@/server/workspaces/WorkspaceService'
import { mcpRouteError, NO_STORE } from '../shared'

const bodySchema = z.object({
  request: z.string().min(1).max(4096),
  decision: z.enum(['approve', 'decline']),
}).strict()

function approvalError(error: unknown): Response {
  if (error instanceof McpApprovalError || error instanceof WorkspaceServiceError) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode, headers: NO_STORE })
  }
  return mcpRouteError(error)
}

/** What an app connected with Admin asked to change, for the `/oauth/approve` page. Only the person who connected it may see it. */
export async function GET(request: NextRequest, context: AppApiRouteContext) {
  try {
    const value = request.nextUrl.searchParams.get('request') ?? ''
    return NextResponse.json(await getOverlayServerContext().mcpApprovals.describe(context.auth.userId, value), { headers: NO_STORE })
  } catch (error) {
    return approvalError(error)
  }
}

/** The person approves or declines it. Approving makes the change as them, with their own workspace role checked. */
export async function POST(_request: NextRequest, context: AppApiRouteContext) {
  try {
    const parsed = bodySchema.safeParse(context.parsedJson)
    if (!parsed.success) return NextResponse.json({ error: 'The request is incomplete.' }, { status: 400, headers: NO_STORE })
    return NextResponse.json(
      await getOverlayServerContext().mcpApprovals.decide(context.auth.userId, parsed.data.request, parsed.data.decision),
      { headers: NO_STORE },
    )
  } catch (error) {
    return approvalError(error)
  }
}
