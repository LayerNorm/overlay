import { NextResponse } from 'next/server'
import { scopeErrorMessage } from '@/shared/workspaces/resource-scope'

const PREFIX = 'RESOURCE_SCOPE_FORBIDDEN:'

/**
 * Convex rejects creating a workspace-scoped item the member may not create with
 * `RESOURCE_SCOPE_FORBIDDEN:<reason>`. Returns a 403 with a plain message for that (402 `teams_plan_required` when the
 * workspace scope needs the Teams plan), or null for any other error.
 */
export function scopeForbiddenResponse(error: unknown): NextResponse | null {
  const message = error instanceof Error ? error.message : ''
  const index = message.indexOf(PREFIX)
  if (index < 0) return null
  const reason = message.slice(index + PREFIX.length).split(/[\s\n]/)[0] ?? ''
  const text = reason === 'workspace_required' ? 'Choose a workspace first.' : scopeErrorMessage(reason)
  if (reason === 'teams_plan_required') {
    return NextResponse.json({ error: text, code: 'teams_plan_required', reason }, { status: 402 })
  }
  return NextResponse.json({ error: text, code: 'resource_scope_forbidden', reason }, { status: 403 })
}
