import { expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const teams = api.integrations.teams

test('Teams codes are one-use and scoped; blocking and unlinking revoke delivery', async () => {
  const serverSecret = 'teams-test-server-only'
  process.env.INTERNAL_API_SECRET = serverSecret
  const t = convexTest(schema, modules)
  const code = 'a'.repeat(32)
  const workspaceId = 'ws'
  const now = Date.now()
  const args = { serverSecret, teamId: 'teams:org', slackUserId: 'aad' }
  await t.run(async ctx => {
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: now, updatedAt: now })
    for (const userId of ['owner', 'member'] as const) {
      await ctx.db.insert('workspacePrincipals', { workspaceId, principalId: userId, userId, displayName: userId, type: 'human', createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { workspaceId, principalId: userId, membershipId: userId, role: userId, status: 'active', joinedAt: now, updatedAt: now })
    }
    for (const [key, ws, expiry] of [[code, workspaceId, now + 600000], ['b'.repeat(32), 'other', now + 600000], ['c'.repeat(32), workspaceId, now - 1]] as const) {
      await ctx.db.insert('slackChatState', { key: 'teams:link:' + key, expiresAt: expiry, value: { teamId: args.teamId, aadId: 'aad', workspaceId: ws } })
    }
  })
  const member = t.withIdentity({ subject: 'member' })
  const admin = t.withIdentity({ subject: 'owner' })
  for (const char of ['b', 'c']) await expect(member.mutation(teams.link, { workspaceId, code: char.repeat(32) })).rejects.toThrow('INVALID_CODE')
  await member.mutation(teams.link, { workspaceId, code })
  await expect(admin.mutation(teams.link, { workspaceId, code })).rejects.toThrow('INVALID_CODE')
  expect(await t.query(teams.resolveRequesterByServer, args)).toMatchObject({ userId: 'member', allowed: true })
  expect(await t.query(teams.resolveRequesterByServer, { ...args, teamId: 'teams:other' })).toBeNull()
  const block = { workspaceId, userId: 'member', blocked: true }
  await expect(member.mutation(teams.setBlocked, block)).rejects.toThrow('FORBIDDEN')
  await admin.mutation(teams.setBlocked, block)
  expect(await t.query(teams.resolveRequesterByServer, args)).toBeNull()
  await admin.mutation(teams.setBlocked, { ...block, blocked: false })
  await member.mutation(teams.unlink, { workspaceId })
  expect(await t.query(teams.resolveRequesterByServer, args)).toBeNull()
})
