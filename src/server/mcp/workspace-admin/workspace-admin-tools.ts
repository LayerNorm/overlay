import 'server-only'

import { z } from 'zod/v3'
import type { WorkspaceMember } from '@overlay/workspace-contracts'
import { tool, type ToolSet } from '@/server/ai/sdk'
import type { WorkspaceService } from '@/server/workspaces/WorkspaceService'
import type { WorkspacePlanTier } from '@/shared/billing/billing-pricing'
import { MCP_ACCESS_LABEL, mcpAccessAtLeast } from '@/shared/mcp/access'
import type { McpPrincipal } from '../McpAccessService'
import { memberLabel, sealMcpApproval, type McpApprovalAction } from './mcp-approvals'

/**
 * Running the workspace from an app connected over MCP (internal/develop/mcp-access.md): an overview every level
 * gets, and, at Admin, people, channels, app links and plan links. These are defined here rather than in the Overlay
 * tool registry because only an outside app uses them; Overlay's own agents don't manage the workspace.
 *
 * Rules: the plan decides scope (Free and Personal are Personal only, Teams adds Workspace), checked by the same
 * backend that checks the app. Payment and app sign-in are links the person finishes. Role changes and removals
 * are links the person approves in Overlay.
 */

export const MCP_OVERVIEW_TOOL_ID = 'workspace_overview'

export const MCP_WORKSPACE_ADMIN_TOOL_IDS = [
  'list_members', 'invite_members', 'change_member_role', 'remove_member', 'create_channel', 'connect_app', 'start_plan_change',
] as const

export type WorkspaceAdminDeps = {
  workspaces: Pick<WorkspaceService, 'resolveActiveWorkspace' | 'listMembers' | 'invite' | 'assertMemberMayCreate'>
  /** Null when the plan can't be read right now: the tools then don't claim what the plan allows. */
  planTier: (workspaceId: string) => Promise<WorkspacePlanTier | null>
  createChannel: (args: { actorUserId: string; workspaceId: string; name: string; topic?: string; visibility: 'public' | 'private' }) => Promise<{ conversationId: string; name: string }>
  baseUrl: string
}

const TEAMS_REFUSAL = 'TEAMS_PLAN_REQUIRED'

type Links = { billing: string; people: string; connectedApps: string; app: string }

function linksFor(baseUrl: string, workspaceId: string): Links {
  const app = `${baseUrl}/app/w/${encodeURIComponent(workspaceId)}`
  return {
    app,
    billing: `${app}/settings?section=workspace&workspace_tab=billing`,
    people: `${app}/settings?section=workspace&workspace_tab=people`,
    connectedApps: `${app}/settings?section=connected-apps`,
  }
}

const PLAN_LABEL: Record<WorkspacePlanTier, string> = { free: 'Free', personal: 'Personal', teams: 'Teams', unlimited: 'Unlimited' }

function hasWorkspaceScope(tier: WorkspacePlanTier | null) {
  return tier === 'teams' || tier === 'unlimited'
}

function teamsRefusal(what: string, tier: WorkspacePlanTier | null, links: Links) {
  return {
    success: false,
    code: 'teams_plan_required',
    error: `${what} needs the Teams plan. This workspace is on ${tier ? PLAN_LABEL[tier] : 'a plan without the Workspace scope'}, which is Personal scope only. ` +
      'Give your user the billing link: they choose Teams and pay in Overlay, then you can try again. You can\'t change the plan or pay yourself.',
    billingUrl: links.billing,
  }
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return { success: false, error: message || 'That didn\'t work.' }
}

function isTeamsRefusal(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown } | null)?.code
  return code === 'teams_plan_required' || message.includes(TEAMS_REFUSAL)
}

/** One member from a name, email, or id. Ambiguous or missing names fail with who matched. */
function findMember(members: WorkspaceMember[], query: string): WorkspaceMember | { error: string } {
  const wanted = query.trim().toLowerCase()
  const people = members.filter((member) => member.principal.type === 'human')
  const exact = people.filter((member) => member.principal.id === query.trim()
    || member.principal.email?.toLowerCase() === wanted
    || (member.principal.displayNameOverride ?? member.principal.displayName).trim().toLowerCase() === wanted)
  const matches = exact.length ? exact : people.filter((member) => (member.principal.displayNameOverride ?? member.principal.displayName).toLowerCase().includes(wanted))
  if (matches.length === 1) return matches[0]!
  if (matches.length === 0) return { error: `No one in this workspace matches "${query}". Call list_members to see who is in it.` }
  return { error: `More than one person matches "${query}": ${matches.map(memberLabel).join('; ')}. Use their email.` }
}

function describeScopes(tier: WorkspacePlanTier | null) {
  if (!tier) return 'unknown'
  return hasWorkspaceScope(tier) ? 'Personal and Workspace' : 'Personal only'
}

/** Every level: where the connection stands, what the plan allows, and what to ask the person for. */
export function workspaceOverviewTools(principal: McpPrincipal, deps: WorkspaceAdminDeps): ToolSet {
  return {
    [MCP_OVERVIEW_TOOL_ID]: tool({
      description:
        'Call this first. Shows the Overlay workspace this connection acts in: its plan, which scopes it allows (Personal, Workspace), ' +
        'whether cloud runs are included, your user\'s role, this connection\'s access level, what you can and can\'t do here, and the ' +
        'links to send your user for things only they can do (paying, connecting apps).',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const [access, tier] = await Promise.all([
            deps.workspaces.resolveActiveWorkspace(principal.userId, principal.workspaceId),
            deps.planTier(principal.workspaceId).catch((_error) => null),
          ])
          const links = linksFor(deps.baseUrl, principal.workspaceId)
          const admin = mcpAccessAtLeast(principal.access, 'admin')
          const teams = hasWorkspaceScope(tier)
          const canDo: string[] = []
          const cannotDo: string[] = []
          canDo.push('Search and read memory, files, notes and tasks')
          if (mcpAccessAtLeast(principal.access, 'write')) canDo.push('Create and edit notes, files, tasks, memory and skills, and search the web')
          else cannotDo.push('Change anything: this connection is Read only')
          if (mcpAccessAtLeast(principal.access, 'full')) {
            canDo.push(`Create automations${teams ? ' (Personal or Workspace scope)' : ' (Personal scope)'}, use connected apps and MCP servers, ask agents`)
          }
          if (admin) {
            canDo.push(`Create and edit agents${teams ? ' (Personal or Workspace scope)' : ' (Personal scope)'}`)
            canDo.push('Send your user links to connect apps (connect_app) and to change the plan (start_plan_change)')
            if (teams) {
              canDo.push('List members, invite people, create workspace channels')
              canDo.push('Change roles and remove people, after your user approves each change in Overlay')
            }
          } else {
            cannotDo.push(`Manage the workspace (people, channels, agents, plan): this connection is ${MCP_ACCESS_LABEL[principal.access]}. ` +
              'Ask your user to connect Overlay again and choose Admin under "What it can do". Only an owner or admin can.')
          }
          if (tier && !teams) cannotDo.push('Anything in Workspace scope, such as inviting people or workspace channels: that needs the Teams plan')
          if (tier === 'free') cannotDo.push('Cloud runs, such as scheduled automations running on their own, and hosted models: Free doesn\'t include them')
          cannotDo.push('Pay, or finish connecting an app: your user does those from the links')
          return {
            success: true,
            workspace: { name: access.workspace.name, kind: access.workspace.kind },
            yourUserRole: access.membership.role,
            plan: tier ? PLAN_LABEL[tier] : 'unknown',
            scopes: describeScopes(tier),
            cloudRuns: tier ? tier !== 'free' : 'unknown',
            connection: { app: principal.clientName, access: MCP_ACCESS_LABEL[principal.access] },
            canDo,
            cannotDo,
            links,
          }
        } catch (error) {
          return failure(error)
        }
      },
    }),
  }
}

/** Admin only: the person's own role is checked again by every backend call these make. */
export function workspaceAdminTools(principal: McpPrincipal, deps: WorkspaceAdminDeps): ToolSet {
  if (!mcpAccessAtLeast(principal.access, 'admin')) return {}
  const actor = { actorUserId: principal.userId, workspaceId: principal.workspaceId }
  const links = linksFor(deps.baseUrl, principal.workspaceId)
  const members = () => deps.workspaces.listMembers(actor)

  const approval = async (action: McpApprovalAction, summary: string) => {
    const token = sealMcpApproval({ userId: principal.userId, workspaceId: principal.workspaceId, grantId: principal.grantId, clientName: principal.clientName, action })
    if (!token) return { success: false, error: 'Approvals aren\'t configured on this server.' }
    return {
      success: true,
      status: 'waiting_for_approval',
      approvalUrl: `${deps.baseUrl}/oauth/approve?request=${encodeURIComponent(token)}`,
      message: `${summary} needs your user's approval. Give them the link: nothing changes until they approve it in Overlay, and it ` +
        'expires in 30 minutes. Afterwards, call list_members to confirm.',
    }
  }

  return {
    list_members: tool({
      description: 'The people in this workspace, with their roles. Agents are not included.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const list = await members()
          return {
            success: true,
            members: list.filter((member) => member.principal.type === 'human').map((member) => ({
              id: member.principal.id,
              name: (member.principal.displayNameOverride ?? member.principal.displayName).trim(),
              email: member.principal.email ?? null,
              role: member.membership.role,
              you: member.principal.userId === principal.userId,
            })),
          }
        } catch (error) {
          return failure(error)
        }
      },
    }),

    invite_members: tool({
      description:
        'Invite people to this workspace by email, as members. Each gets an email from Overlay. Needs the Teams plan. ' +
        'To make someone an admin, invite them, then use change_member_role once they join.',
      inputSchema: z.object({
        emails: z.array(z.string().email()).min(1).max(20).describe('Email addresses to invite.'),
      }),
      execute: async ({ emails }) => {
        const tier = await deps.planTier(principal.workspaceId).catch((_error) => null)
        if (tier && !hasWorkspaceScope(tier)) return teamsRefusal('Inviting people', tier, links)
        const invited: string[] = []
        const failed: Array<{ email: string; error: string }> = []
        for (const email of [...new Set(emails.map((value) => value.trim().toLowerCase()))]) {
          try {
            await deps.workspaces.invite({ ...actor, email, role: 'member' })
            invited.push(email)
          } catch (error) {
            if (isTeamsRefusal(error)) return teamsRefusal('Inviting people', tier, links)
            failed.push({ email, error: failure(error).error })
          }
        }
        return { success: failed.length === 0, invited, failed, peopleUrl: links.people }
      },
    }),

    change_member_role: tool({
      description:
        'Make someone in this workspace an admin or a member. This asks your user first: it returns a link they open in Overlay to ' +
        'approve, and the role changes only then. Owners can only be changed in Overlay.',
      inputSchema: z.object({
        member: z.string().min(1).describe('Their email, name, or id from list_members.'),
        role: z.enum(['admin', 'member']),
      }),
      execute: async ({ member, role }) => {
        try {
          const found = findMember(await members(), member)
          if ('error' in found) return { success: false, error: found.error }
          if (found.membership.role === 'owner') return { success: false, error: 'Owners can only be changed by an owner in Overlay.' }
          if (found.membership.role === role) return { success: true, status: 'unchanged', message: `${memberLabel(found)} is already ${role === 'admin' ? 'an admin' : 'a member'}.` }
          return await approval({ kind: 'role', principalId: found.principal.id, role }, `Making ${memberLabel(found)} ${role === 'admin' ? 'an admin' : 'a member'}`)
        } catch (error) {
          return failure(error)
        }
      },
    }),

    remove_member: tool({
      description:
        'Remove someone from this workspace. This asks your user first: it returns a link they open in Overlay to approve, and the person ' +
        'is removed only then. Call this only when your user asks.',
      inputSchema: z.object({
        member: z.string().min(1).describe('Their email, name, or id from list_members.'),
      }),
      execute: async ({ member }) => {
        try {
          const found = findMember(await members(), member)
          if ('error' in found) return { success: false, error: found.error }
          if (found.principal.userId === principal.userId) return { success: false, error: 'Your user can\'t remove themselves from here. They can leave in Overlay.' }
          if (found.membership.role === 'owner') return { success: false, error: 'Owners can only be removed by an owner in Overlay.' }
          return await approval({ kind: 'remove', principalId: found.principal.id }, `Removing ${memberLabel(found)}`)
        } catch (error) {
          return failure(error)
        }
      },
    }),

    create_channel: tool({
      description:
        'Create a workspace channel that members can see and post in. Needs the Teams plan. Public channels are open to every member; ' +
        'private ones only to the people added in Overlay.',
      inputSchema: z.object({
        name: z.string().min(1).max(80).describe('Channel name without the #, e.g. "launch".'),
        topic: z.string().max(240).optional(),
        visibility: z.enum(['public', 'private']).optional().describe('Default public.'),
      }),
      execute: async ({ name, topic, visibility }) => {
        const tier = await deps.planTier(principal.workspaceId).catch((_error) => null)
        if (tier && !hasWorkspaceScope(tier)) return teamsRefusal('A workspace channel', tier, links)
        try {
          await deps.workspaces.assertMemberMayCreate({ ...actor, capability: 'channel' })
          const channel = await deps.createChannel({ ...actor, name: name.replace(/^#/, ''), visibility: visibility ?? 'public', ...(topic ? { topic } : {}) })
          return { success: true, channel: { id: channel.conversationId, name: channel.name } }
        } catch (error) {
          if (isTeamsRefusal(error)) return teamsRefusal('A workspace channel', tier, links)
          return failure(error)
        }
      },
    }),

    connect_app: tool({
      description:
        'Get the link where your user connects an app (GitHub, Slack, Gmail, Linear, …) to Overlay. You can\'t sign in to the app ' +
        'yourself: give your user the link, they finish in Overlay, and then the app\'s tools work here. Workspace scope connects one ' +
        'account for every member and needs the Teams plan.',
      inputSchema: z.object({
        app: z.string().min(1).max(60).describe('The app, e.g. "github", "slack", "gmail".'),
        scope: z.enum(['personal', 'workspace']).optional().describe('Personal (your user\'s own account, the default) or Workspace.'),
      }),
      execute: async ({ app, scope }) => {
        const workspaceScope = scope === 'workspace'
        if (workspaceScope) {
          const tier = await deps.planTier(principal.workspaceId).catch((_error) => null)
          if (tier && !hasWorkspaceScope(tier)) return teamsRefusal('Connecting an app for the whole workspace', tier, links)
        }
        const key = app.trim().toLowerCase()
        const url = key === 'github' || key === 'slack'
          ? `${links.connectedApps}&app=${key}`
          : `${links.app}/tools?${new URLSearchParams({ ...(workspaceScope ? { scope: 'workspace' } : {}), q: app.trim() })}`
        return {
          success: true,
          connectUrl: url,
          message: `Give your user this link to connect ${app.trim()}. They sign in to it in Overlay; you can't. Its tools reach you once it's connected.`,
        }
      },
    }),

    start_plan_change: tool({
      description:
        'Get the link where your user changes this workspace\'s plan: Personal (one person, Personal scope, from $8 a month) or Teams ' +
        '(people, Workspace scope, from $50 a month). You can\'t pay or change the plan yourself; your user chooses the amount and ' +
        'pays in Overlay. Call workspace_overview afterwards to see the new plan.',
      inputSchema: z.object({
        plan: z.enum(['personal', 'teams']),
      }),
      execute: async ({ plan }) => {
        const tier = await deps.planTier(principal.workspaceId).catch((_error) => null)
        if (tier === plan) return { success: true, status: 'unchanged', message: `This workspace is already on ${PLAN_LABEL[plan]}.`, billingUrl: links.billing }
        if (tier === 'unlimited') return { success: true, status: 'unchanged', message: 'This Overlay has no plans to change: everything is included.' }
        return {
          success: true,
          status: 'waiting_for_payment',
          currentPlan: tier ? PLAN_LABEL[tier] : 'unknown',
          billingUrl: links.billing,
          message: `Give your user the billing link to choose ${PLAN_LABEL[plan]}. Nothing changes until they pay in Overlay.`,
        }
      },
    }),
  }
}
