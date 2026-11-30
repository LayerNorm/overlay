import { NextResponse } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { canManageWorkspace } from '@overlay/workspace-contracts'
import { getOverlayServerContext } from '@/server/bootstrap'
import { logger } from '@/server/observability/logger'

const REPORT_REASONS = ['abuse', 'spam', 'sensitive_data', 'other'] as const
type ReportReason = (typeof REPORT_REASONS)[number]

/**
 * Records a report as a durable audit event and emails the workspace's owners
 * and admins, except the reporter and the person reported. `adminsNotified` is
 * false when nobody else can act, so the app can point to support instead.
 * The reported message itself does not change.
 */
export async function POST(_request: Request, context: AppApiRouteContext) {
  const params = await context.params
  const conversationId = typeof params.conversationId === 'string'
    ? params.conversationId
    : params.conversationId?.[0]
  if (!conversationId) {
    return NextResponse.json({ error: 'conversationId is required' }, { status: 400 })
  }
  const serverContext = getOverlayServerContext()
  const workspaceId = context.workspace.workspace.id
  const canAccess = await serverContext.appData.repositories.conversationCollaboration
    .canAccessConversation({
      actorUserId: context.auth.userId,
      conversationId,
      workspaceId,
    })
  if (!canAccess) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

  const reason = parseReason(context.parsedJson.reason)
  const messageId = typeof context.parsedJson.messageId === 'string'
    ? context.parsedJson.messageId.trim()
    : undefined
  const note = typeof context.parsedJson.note === 'string'
    ? context.parsedJson.note.trim().slice(0, 1_000)
    : undefined

  await serverContext.auditService.record({
    action: 'conversation.message.reported',
    actorType: 'user',
    actorUserId: context.auth.userId,
    outcome: 'success',
    resourceType: 'conversation',
    resourceId: conversationId,
    metadata: {
      workspaceId,
      reason,
      ...(messageId ? { messageId } : {}),
      // The note is reporter-authored text; it is stored verbatim for review and
      // never rendered back into the room.
      ...(note ? { note } : {}),
    },
  })
  const adminsNotified = await notifyAdmins(context, conversationId, messageId).catch((error) => {
    // The report is already saved, so a failed email must not make it look lost.
    logger.error('[conversation reports] Could not notify admins', error)
    return false
  })
  return NextResponse.json({ recorded: true, adminsNotified })
}

async function notifyAdmins(
  context: AppApiRouteContext,
  conversationId: string,
  messageId: string | undefined,
): Promise<boolean> {
  const serverContext = getOverlayServerContext()
  const { workspace, principal: reporter } = context.workspace
  const scope = { actorUserId: context.auth.userId, workspaceId: workspace.id }
  const collaboration = serverContext.appData.repositories.conversationCollaboration
  const [members, conversation, messages] = await Promise.all([
    serverContext.workspaceService.listMembers(scope),
    collaboration.getAccessibleConversation({ ...scope, conversationId }),
    messageId ? collaboration.listMessages({ ...scope, conversationId, messageId, limit: 1 }) : [],
  ])
  const reported = members.find(({ principal }) => principal.id === messages[0]?.authorPrincipalId)?.principal
  const recipients = members.flatMap(({ principal, membership }) =>
    principal.type === 'human' && principal.userId && canManageWorkspace(membership.role)
      && principal.id !== reporter.id && principal.id !== reported?.id
      ? [principal.userId]
      : [])
  await Promise.all(recipients.map((userId) => serverContext.lifecycleEvents.publish({
    name: 'workspace.message_reported',
    userId,
    attributes: {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      conversationType: conversation?.conversationType ?? 'dm',
      reporterName: reporter.displayName.trim() || 'A teammate',
      ...(reported ? { reportedName: reported.displayName } : {}),
    },
    resource: { id: conversationId, type: 'conversation' },
    idempotencyKey: `workspace.message_reported:${conversationId}:${messageId ?? 'room'}:${reporter.id}:${userId}`,
  })))
  return recipients.length > 0
}

function parseReason(value: unknown): ReportReason {
  return typeof value === 'string' && (REPORT_REASONS as readonly string[]).includes(value)
    ? value as ReportReason
    : 'other'
}
