import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceAccess, WorkspaceMember } from '@overlay/workspace-contracts'
import type { McpGrantRecord } from '../McpGrantRepository'
import { sealMcpValue } from '../mcp-tokens'
import { McpApprovalService, openMcpApproval, sealMcpApproval } from './mcp-approvals'

process.env.OVERLAY_MCP_OAUTH_SECRET = 'test-secret-for-mcp-approvals'

const priya: WorkspaceMember = {
  principal: { id: 'p_priya', workspaceId: 'ws_1', type: 'human', userId: 'user_2', displayName: 'Priya Shah', email: 'priya@example.test' } as WorkspaceMember['principal'],
  membership: { workspaceId: 'ws_1', principalId: 'p_priya', role: 'member', status: 'active', joinedAt: 0, updatedAt: 0 },
}

function grant(overrides: Partial<McpGrantRecord> = {}): McpGrantRecord {
  return { id: 'grant_1', userId: 'user_1', workspaceId: 'ws_1', access: 'admin', kind: 'oauth', clientName: 'Claude Code', refreshVersion: 0, createdAt: 0, ...overrides }
}

function setup(current: McpGrantRecord | null = grant()) {
  const changes: string[] = []
  const audits: string[] = []
  const service = new McpApprovalService({
    workspaces: {
      resolveActiveWorkspace: async () => ({ workspace: { id: 'ws_1', name: 'Northwind' } }) as unknown as WorkspaceAccess,
      listMembers: async () => [priya],
      setMembershipRole: async (args) => { changes.push(`role:${args.actorUserId}:${args.principalId}:${args.role}`); return {} as never },
      removeMember: async (args) => { changes.push(`remove:${args.actorUserId}:${args.principalId}`) },
    },
    grant: async () => current,
    audit: async (_action, _userId, _request, decision) => { audits.push(decision ?? '') },
  })
  return { service, changes, audits }
}

const roleRequest = () => sealMcpApproval({ userId: 'user_1', workspaceId: 'ws_1', grantId: 'grant_1', clientName: 'Claude Code', action: { kind: 'role', principalId: 'p_priya', role: 'admin' } })!

test('a request reads back as what was asked, and nothing else opens as one', () => {
  const request = openMcpApproval(roleRequest())
  assert.equal(request?.action.kind, 'role')
  assert.ok(request!.expiresAt > Date.now())
  // An access token, a tampered value, or an owner role are never approval requests.
  assert.equal(openMcpApproval(sealMcpValue('access', { g: 'grant_1' })), null)
  assert.equal(openMcpApproval(`${roleRequest()}x`), null)
  assert.equal(openMcpApproval(sealMcpValue('approval', { uid: 'user_1', ws: 'ws_1', g: 'grant_1', act: 'role', pid: 'p_priya', role: 'owner' }, 60_000)), null)
})

test('the person who connected the app sees the change, and it happens only when they approve', async () => {
  const { service, changes, audits } = setup()
  const summary = await service.describe('user_1', roleRequest())
  assert.deepEqual({ ...summary, expiresAt: 0 }, {
    clientName: 'Claude Code', workspaceName: 'Northwind', action: 'role', memberName: 'Priya Shah', memberEmail: 'priya@example.test',
    currentRole: 'member', newRole: 'admin', expiresAt: 0,
  })
  assert.deepEqual(changes, [])
  await service.decide('user_1', roleRequest(), 'decline')
  assert.deepEqual(changes, [])
  await service.decide('user_1', roleRequest(), 'approve')
  assert.deepEqual(changes, ['role:user_1:p_priya:admin'])
  assert.deepEqual(audits, ['decline', 'approve'])
})

test('a removal is made as the approving person', async () => {
  const { service, changes } = setup()
  const request = sealMcpApproval({ userId: 'user_1', workspaceId: 'ws_1', grantId: 'grant_1', clientName: 'Claude Code', action: { kind: 'remove', principalId: 'p_priya' } })!
  await service.decide('user_1', request, 'approve')
  assert.deepEqual(changes, ['remove:user_1:p_priya'])
})

test('someone else, a revoked connection, or one no longer at Admin cannot approve', async () => {
  await assert.rejects(setup().service.decide('user_2', roleRequest(), 'approve'), /different Overlay account/)
  for (const current of [null, grant({ revokedAt: 1 }), grant({ access: 'full' }), grant({ expiresAt: 1 })]) {
    const { service, changes } = setup(current)
    await assert.rejects(service.decide('user_1', roleRequest(), 'approve'), /no longer connected with Admin/)
    assert.deepEqual(changes, [])
  }
  await assert.rejects(setup().service.describe('user_1', 'ovapprove_nope.nope'), /expired or isn't valid/)
})
