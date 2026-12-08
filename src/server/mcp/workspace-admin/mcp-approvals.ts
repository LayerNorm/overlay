import 'server-only'

import type { WorkspaceMember, WorkspaceMembershipRole } from '@overlay/workspace-contracts'
import type { WorkspaceService } from '@/server/workspaces/WorkspaceService'
import type { McpGrantRecord } from '../McpGrantRepository'
import { MCP_APPROVAL_TTL_MS, openMcpValue, sealMcpValue } from '../mcp-tokens'

/**
 * A workspace change an app connected with Admin asked for, which only happens once the person approves it in
 * Overlay: changing someone's role or removing them. The request is a signed link, not a stored row: it names the
 * person, workspace, connection and change, expires after 30 minutes, and is checked again when they answer.
 * Both changes are idempotent, so approving the same link twice changes nothing more.
 */
export type McpApprovalAction =
  | { kind: 'role'; principalId: string; role: Exclude<WorkspaceMembershipRole, 'owner'> }
  | { kind: 'remove'; principalId: string }

export type McpApprovalRequest = {
  userId: string
  workspaceId: string
  grantId: string
  clientName: string
  action: McpApprovalAction
  expiresAt: number
}

export class McpApprovalError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message)
    this.name = 'McpApprovalError'
  }
}

export function sealMcpApproval(request: Omit<McpApprovalRequest, 'expiresAt'>): string | null {
  const { action } = request
  return sealMcpValue('approval', {
    uid: request.userId, ws: request.workspaceId, g: request.grantId, cn: request.clientName,
    act: action.kind, pid: action.principalId, ...(action.kind === 'role' ? { role: action.role } : {}),
  }, MCP_APPROVAL_TTL_MS)
}

export function openMcpApproval(value: string | null | undefined): McpApprovalRequest | null {
  const payload = openMcpValue('approval', value)
  if (!payload) return null
  const { uid, ws, g, cn, act, pid, role, exp } = payload
  if (typeof uid !== 'string' || typeof ws !== 'string' || typeof g !== 'string' || typeof pid !== 'string' || typeof exp !== 'number') return null
  const action: McpApprovalAction | null = act === 'remove'
    ? { kind: 'remove', principalId: pid }
    : act === 'role' && (role === 'admin' || role === 'member') ? { kind: 'role', principalId: pid, role } : null
  if (!action) return null
  return { userId: uid, workspaceId: ws, grantId: g, clientName: typeof cn === 'string' ? cn : 'An AI app', action, expiresAt: exp }
}

export type McpApprovalSummary = {
  clientName: string
  workspaceName: string
  action: 'role' | 'remove'
  memberName: string
  memberEmail: string | null
  currentRole: WorkspaceMembershipRole
  newRole: WorkspaceMembershipRole | null
  expiresAt: number
}

type Deps = {
  workspaces: Pick<WorkspaceService, 'resolveActiveWorkspace' | 'listMembers' | 'setMembershipRole' | 'removeMember'>
  /** The connection that asked: a revoked or expired one, or one no longer at Admin, can't have its request approved. */
  grant: (grantId: string) => Promise<McpGrantRecord | null>
  audit: (action: string, userId: string, request: McpApprovalRequest, decision?: 'approve' | 'decline') => Promise<void>
  now?: () => number
}

/** Reads and answers approval links on the `/oauth/approve` page. */
export class McpApprovalService {
  constructor(private readonly deps: Deps) {}

  async describe(userId: string, value: string): Promise<McpApprovalSummary> {
    const { request, workspaceName, target } = await this.load(userId, value)
    return {
      clientName: request.clientName,
      workspaceName,
      action: request.action.kind,
      memberName: memberDisplayName(target),
      memberEmail: target.principal.email?.trim() || null,
      currentRole: target.membership.role,
      newRole: request.action.kind === 'role' ? request.action.role : null,
      expiresAt: request.expiresAt,
    }
  }

  async decide(userId: string, value: string, decision: 'approve' | 'decline'): Promise<{ done: true }> {
    const { request, target } = await this.load(userId, value)
    if (decision === 'approve') {
      const base = { actorUserId: userId, workspaceId: request.workspaceId, principalId: target.principal.id }
      if (request.action.kind === 'role') await this.deps.workspaces.setMembershipRole({ ...base, role: request.action.role })
      else await this.deps.workspaces.removeMember(base)
    }
    await this.deps.audit('mcp.approval.decided', userId, request, decision)
    return { done: true }
  }

  private async load(userId: string, value: string) {
    const request = openMcpApproval(value)
    if (!request) throw new McpApprovalError('This request has expired or isn\'t valid. Ask the app to ask again.', 410)
    if (request.userId !== userId) throw new McpApprovalError('This request is for a different Overlay account. Sign in as the person who connected the app.', 403)
    const grant = await this.deps.grant(request.grantId)
    const now = this.deps.now?.() ?? Date.now()
    if (!grant || grant.revokedAt !== undefined || (grant.expiresAt !== undefined && grant.expiresAt <= now) || grant.access !== 'admin') {
      throw new McpApprovalError('The app that asked is no longer connected with Admin access, so this request no longer counts.', 410)
    }
    const access = await this.deps.workspaces.resolveActiveWorkspace(userId, request.workspaceId)
    const members = await this.deps.workspaces.listMembers({ actorUserId: userId, workspaceId: request.workspaceId })
    const target = members.find((member) => member.principal.id === request.action.principalId)
    if (!target) throw new McpApprovalError('That person is no longer in the workspace.', 404)
    return { request, workspaceName: access.workspace.name, target }
  }
}

export function memberLabel(member: WorkspaceMember): string {
  const name = member.principal.displayNameOverride?.trim() || member.principal.displayName.trim()
  const email = member.principal.email?.trim()
  return email && email !== name ? `${name} (${email})` : name || email || 'A member'
}

/** The name alone, for a headline; the email goes on the line below it. */
function memberDisplayName(member: WorkspaceMember): string {
  return member.principal.displayNameOverride?.trim() || member.principal.displayName.trim() || member.principal.email?.trim() || 'A member'
}
