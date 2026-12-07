import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceAccess, WorkspaceMember } from '@overlay/workspace-contracts'
import type { WorkspacePlanTier } from '@/shared/billing/billing-pricing'
import type { McpAccessLevel } from '@/shared/mcp/access'
import type { McpPrincipal } from '../McpAccessService'
import { openMcpApproval } from './mcp-approvals'
import { MCP_WORKSPACE_ADMIN_TOOL_IDS, workspaceAdminTools, workspaceOverviewTools, type WorkspaceAdminDeps } from './workspace-admin-tools'

process.env.OVERLAY_MCP_OAUTH_SECRET = 'test-secret-for-workspace-admin-tools'

const BASE = 'https://overlay.test'

function member(id: string, name: string, email: string, role: 'owner' | 'admin' | 'member', userId = `user_${id}`): WorkspaceMember {
  return {
    principal: { id, workspaceId: 'ws_1', type: 'human', userId, displayName: name, email, createdAt: 0, updatedAt: 0 } as WorkspaceMember['principal'],
    membership: { workspaceId: 'ws_1', principalId: id, role, status: 'active', joinedAt: 0, updatedAt: 0 },
  }
}

function setup(tier: WorkspacePlanTier, access: McpAccessLevel = 'admin') {
  const calls: Array<{ name: string; args: unknown }> = []
  const members = [member('p_owner', 'Sam Lee', 'sam@example.test', 'owner', 'user_1'), member('p_priya', 'Priya Shah', 'priya@example.test', 'member')]
  const deps: WorkspaceAdminDeps = {
    baseUrl: BASE,
    planTier: async () => tier,
    workspaces: {
      resolveActiveWorkspace: async () => ({
        workspace: { id: 'ws_1', name: 'Northwind', kind: 'organization' },
        membership: { role: 'owner' },
      }) as unknown as WorkspaceAccess,
      listMembers: async () => members,
      invite: async (args) => {
        calls.push({ name: 'invite', args })
        if (!(tier === 'teams' || tier === 'unlimited')) throw new Error('TEAMS_PLAN_REQUIRED')
        return {} as never
      },
      assertMemberMayCreate: async (args) => { calls.push({ name: 'assertMemberMayCreate', args }) },
    },
    createChannel: async (args) => {
      calls.push({ name: 'createChannel', args })
      return { conversationId: 'conv_1', name: args.name }
    },
  }
  const principal: McpPrincipal = { grantId: 'grant_1', userId: 'user_1', workspaceId: 'ws_1', access, clientName: 'Claude Code' }
  const tools = { ...workspaceOverviewTools(principal, deps), ...workspaceAdminTools(principal, deps) }
  const run = async (name: string, input: unknown = {}) => {
    const definition = tools[name] as unknown as { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> }
    assert.ok(definition, `${name} is not offered`)
    return await definition.execute(input, { toolCallId: 'call_1', messages: [] })
  }
  return { tools, run, calls }
}

test('the overview is offered at every level, and the admin tools only at Admin', () => {
  for (const level of ['read', 'write', 'full'] as const) {
    const { tools } = setup('teams', level)
    assert.deepEqual(Object.keys(tools), ['workspace_overview'], level)
  }
  const { tools } = setup('teams', 'admin')
  assert.deepEqual(Object.keys(tools).sort(), ['workspace_overview', ...MCP_WORKSPACE_ADMIN_TOOL_IDS].sort())
})

test('the overview says what each plan allows', async () => {
  const free = await setup('free').run('workspace_overview')
  assert.equal(free.plan, 'Free')
  assert.equal(free.scopes, 'Personal only')
  assert.equal(free.cloudRuns, false)
  assert.ok((free.cannotDo as string[]).some((line) => line.includes('Teams plan')))
  assert.ok((free.cannotDo as string[]).some((line) => line.startsWith('Cloud runs')))
  assert.equal((free.links as { billing: string }).billing, `${BASE}/app/w/ws_1/settings?section=workspace&workspace_tab=billing`)

  const personal = await setup('personal').run('workspace_overview')
  assert.equal(personal.scopes, 'Personal only')
  assert.equal(personal.cloudRuns, true)

  const teams = await setup('teams').run('workspace_overview')
  assert.equal(teams.scopes, 'Personal and Workspace')
  assert.ok((teams.canDo as string[]).some((line) => line.includes('invite people')))
})

test('below Admin, the overview says how to get Admin', async () => {
  const result = await setup('teams', 'full').run('workspace_overview')
  assert.ok((result.cannotDo as string[]).some((line) => line.includes('reconnect with Admin')))
  assert.deepEqual(result.connection, { app: 'Claude Code', access: 'Everything' })
})

test('inviting people on Free or Personal is refused with the billing link, without calling the backend', async () => {
  for (const tier of ['free', 'personal'] as const) {
    const { run, calls } = setup(tier)
    const result = await run('invite_members', { emails: ['maya@example.test'] })
    assert.equal(result.success, false)
    assert.equal(result.code, 'teams_plan_required')
    assert.equal(result.billingUrl, `${BASE}/app/w/ws_1/settings?section=workspace&workspace_tab=billing`)
    assert.equal(calls.length, 0, tier)
  }
})

test('inviting on Teams invites each address once, as a member', async () => {
  const { run, calls } = setup('teams')
  const result = await run('invite_members', { emails: ['Maya@example.test', 'maya@example.test', 'jon@example.test'] })
  assert.equal(result.success, true)
  assert.deepEqual(result.invited, ['maya@example.test', 'jon@example.test'])
  assert.deepEqual(calls.map((call) => (call.args as { role: string }).role), ['member', 'member'])
})

test('when the plan can\'t be read, the backend\'s own refusal still reads as the Teams refusal', async () => {
  const tools = workspaceAdminTools(
    { grantId: 'grant_1', userId: 'user_1', workspaceId: 'ws_1', access: 'admin', clientName: 'Claude Code' },
    {
      baseUrl: BASE,
      planTier: async () => null,
      workspaces: { invite: async () => { throw new Error('TEAMS_PLAN_REQUIRED') } } as unknown as WorkspaceAdminDeps['workspaces'],
      createChannel: async () => ({ conversationId: '', name: '' }),
    },
  )
  const invite = tools.invite_members as unknown as { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> }
  const result = await invite.execute({ emails: ['maya@example.test'] }, {})
  assert.equal(result.code, 'teams_plan_required')
})

test('a role change returns an approval link for this person, workspace and connection, and changes nothing', async () => {
  const { run, calls } = setup('teams')
  const result = await run('change_member_role', { member: 'priya', role: 'admin' })
  assert.equal(result.status, 'waiting_for_approval')
  const url = new URL(result.approvalUrl as string)
  assert.equal(url.origin + url.pathname, `${BASE}/oauth/approve`)
  const request = openMcpApproval(url.searchParams.get('request'))
  assert.deepEqual(request && { ...request, expiresAt: 0 }, {
    userId: 'user_1', workspaceId: 'ws_1', grantId: 'grant_1', clientName: 'Claude Code',
    action: { kind: 'role', principalId: 'p_priya', role: 'admin' }, expiresAt: 0,
  })
  assert.equal(calls.length, 0)
})

test('role changes and removals refuse owners, yourself, and names that match nobody', async () => {
  const { run } = setup('teams')
  assert.equal((await run('change_member_role', { member: 'sam@example.test', role: 'member' })).success, false)
  assert.equal((await run('remove_member', { member: 'Sam Lee' })).success, false)
  assert.match(String((await run('remove_member', { member: 'nobody' })).error), /No one in this workspace/)
  const removal = await run('remove_member', { member: 'priya@example.test' })
  assert.equal(openMcpApproval(new URL(removal.approvalUrl as string).searchParams.get('request'))?.action.kind, 'remove')
})

test('a workspace channel needs Teams; on Teams it is created after the workspace policy check', async () => {
  const free = setup('free')
  assert.equal((await free.run('create_channel', { name: '#launch' })).code, 'teams_plan_required')
  assert.equal(free.calls.length, 0)
  const teams = setup('teams')
  const result = await teams.run('create_channel', { name: '#launch' })
  assert.deepEqual(result, { success: true, channel: { id: 'conv_1', name: 'launch' } })
  assert.deepEqual(teams.calls.map((call) => call.name), ['assertMemberMayCreate', 'createChannel'])
})

test('connecting an app and changing the plan return links the person finishes', async () => {
  const { run } = setup('free')
  assert.equal((await run('connect_app', { app: 'GitHub' })).connectUrl, `${BASE}/app/w/ws_1/settings?section=connected-apps&app=github`)
  assert.equal((await run('connect_app', { app: 'Gmail' })).connectUrl, `${BASE}/app/w/ws_1/tools?q=Gmail`)
  assert.equal((await run('connect_app', { app: 'Gmail', scope: 'workspace' })).code, 'teams_plan_required')
  const plan = await run('start_plan_change', { plan: 'teams' })
  assert.equal(plan.status, 'waiting_for_payment')
  assert.equal(plan.currentPlan, 'Free')
  assert.equal((await setup('teams').run('start_plan_change', { plan: 'teams' })).status, 'unchanged')
  assert.equal((await setup('teams').run('connect_app', { app: 'Linear', scope: 'workspace' })).connectUrl, `${BASE}/app/w/ws_1/tools?scope=workspace&q=Linear`)
})
