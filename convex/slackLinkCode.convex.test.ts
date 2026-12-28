import { beforeAll, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const secret = 'slack-link-code-secret'
const redeem = makeFunctionReference<'mutation'>('integrations/slack:redeemLinkCodeByServer')
const create = makeFunctionReference<'mutation'>('integrations/slack:createLinkCode')
const resolve = makeFunctionReference<'query'>('integrations/slack:resolveRequesterByServer')

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

async function fixture() {
  vi.useFakeTimers()
  vi.setSystemTime(1_900_000_000_000)
  const now = Date.now()
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId: 'ws', kind: 'organization', name: 'QA', slug: 'qa', status: 'active', createdAt: now, updatedAt: now })
    for (const [userId, displayName] of [['ada', 'Ada'], ['bob', 'Bob']] as const) {
      await ctx.db.insert('workspacePrincipals', { workspaceId: 'ws', principalId: `p-${userId}`, userId, type: 'human', displayName, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { workspaceId: 'ws', principalId: `p-${userId}`, membershipId: `m-${userId}`, role: 'member', status: 'active', joinedAt: now, updatedAt: now })
    }
    await ctx.db.insert('slackInstallations', { workspaceId: 'ws', teamId: 'T1', teamName: 'QA', installedByUserId: 'ada', createdAt: now, updatedAt: now })
    await ctx.db.insert('slackIdentityLinks', { workspaceId: 'ws', teamId: 'T1', slackUserId: 'U_BROWSER', userId: 'ada', createdAt: now, updatedAt: now })
  })
  const send = (slackUserId: string, code: string, teamId = 'T1') => t.mutation(redeem, { serverSecret: secret, teamId, slackUserId, code } as never)
  const asker = async (slackUserId: string) => (await t.query(resolve, { serverSecret: secret, teamId: 'T1', slackUserId } as never) as { userId: string | null }).userId
  const newCode = async () => (await t.withIdentity({ subject: 'ada' }).mutation(create, { workspaceId: 'ws' } as never) as { code: string }).code
  return { t, send, asker, newCode }
}

test('a code links the account that sends it, once, and replaces the earlier link', async () => {
  const { send, asker, newCode } = await fixture()
  const code = await newCode()
  expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/)
  expect(await asker('U_APP')).toBeNull()
  expect(await send('U_APP', code)).toEqual({ workspaceId: 'ws', userId: 'ada', name: 'Ada' })
  expect(await asker('U_APP')).toBe('ada')
  expect(await asker('U_BROWSER')).toBeNull()
  expect(await send('U_OTHER', code)).toBeNull()
  expect(await asker('U_OTHER')).toBeNull()
})

test('expired, replaced and other-team codes link nothing', async () => {
  const { send, asker, newCode } = await fixture()
  const first = await newCode()
  const second = await newCode()
  expect(await send('U_APP', first)).toBeNull()
  expect(await send('U_APP', second, 'T2')).toBeNull()
  vi.setSystemTime(Date.now() + 11 * 60_000)
  expect(await send('U_APP', second)).toBeNull()
  expect(await asker('U_APP')).toBeNull()
  expect(await asker('U_BROWSER')).toBe('ada')
})

test('a code from someone who left the workspace links nothing', async () => {
  const { t, send, asker, newCode } = await fixture()
  const code = await newCode()
  await t.run(async (ctx) => {
    const row = (await ctx.db.query('workspaceMemberships').collect()).find(item => item.principalId === 'p-ada')!
    await ctx.db.patch(row._id, { status: 'suspended' })
  })
  expect(await send('U_APP', code)).toBeNull()
  expect(await asker('U_APP')).toBeNull()
})
