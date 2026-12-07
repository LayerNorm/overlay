import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { scheduleThreadPullRequestRefresh } from './lib/threadPullRequests'
import { githubPullState } from './agents/threadPullRequestRefresh'

const modules = import.meta.glob('./**/*.ts')
const check = makeFunctionReference<'action'>('agents/threadPullRequestRefresh:check')

beforeEach(() => {
  vi.stubEnv('OVERLAY_BFF_URL', 'https://app.test/')
  vi.stubEnv('INTERNAL_API_SECRET', 'internal-secret')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const appAnswers = (pull: Record<string, unknown> | null) => vi.fn(async () => Response.json({
  pulls: [{ owner: 'LayerNorm', repo: 'overlay', number: 770, pull }],
}))

const openPr = {
  owner: 'LayerNorm', repo: 'overlay', number: 770, title: 'Scope switches', url: 'https://github.com/LayerNorm/overlay/pull/770',
  state: 'open' as const, observedAt: 1, updatedAt: Date.parse('2026-12-07T17:00:00Z'),
}

async function thread(pullRequests = [openPr]) {
  const t = convexTest(schema, modules)
  const conversationId = await t.run(ctx => ctx.db.insert('conversations', {
    userId: 'alice', workspaceId: 'ws', agentId: 'agent', title: 'Merge', lastModified: 1, createdAt: 1,
    lastMode: 'act', askModelIds: [], actModelId: 'model', pullRequests,
  } as never))
  return { t, conversationId }
}

test('maps GitHub pull states, merged first', () => {
  expect(githubPullState({ state: 'closed', merged: true })).toBe('merged')
  expect(githubPullState({ state: 'closed', merged_at: '2026-12-07T18:00:39Z' })).toBe('merged')
  expect(githubPullState({ state: 'closed', merged: false, merged_at: null })).toBe('closed')
  expect(githubPullState({ state: 'open', draft: true })).toBe('draft')
  expect(githubPullState({ state: 'open' })).toBe('open')
  expect(githubPullState({})).toBeNull()
})

test('an open PR is rechecked on GitHub and recorded as merged, which ends the checks', async () => {
  const { t, conversationId } = await thread()
  await t.run(ctx => scheduleThreadPullRequestRefresh(ctx, conversationId, [openPr]))
  const scheduled = await t.run(async ctx => (await ctx.db.get(conversationId))?.pullRequestRefreshJobId)
  expect(scheduled).toBeDefined()

  const fetchMock = appAnswers({
    state: 'closed', merged: true, merged_at: '2026-12-07T18:00:39Z', title: 'Make scope switches feel instant',
    updated_at: '2026-12-07T18:00:40Z',
  })
  vi.stubGlobal('fetch', fetchMock)
  await t.action(check, { conversationId, attempt: 0 })

  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toBe('https://app.test/api/v1/github/pull-requests')
  expect(new Headers(init.headers).get('x-internal-api-secret')).toBe('internal-secret')
  expect(JSON.parse(init.body as string)).toEqual({ pulls: [{ owner: 'LayerNorm', repo: 'overlay', number: 770 }] })
  const conversation = await t.run(ctx => ctx.db.get(conversationId))
  expect(conversation?.pullRequests).toMatchObject([{ number: 770, state: 'merged', title: 'Make scope switches feel instant' }])
  expect(conversation?.pullRequestRefreshJobId).toBeUndefined()
})

test('a PR GitHub will not show stays as it was and is checked again later', async () => {
  const { t, conversationId } = await thread()
  vi.stubGlobal('fetch', appAnswers(null))
  await t.action(check, { conversationId, attempt: 0 })

  const conversation = await t.run(ctx => ctx.db.get(conversationId))
  expect(conversation?.pullRequests).toMatchObject([{ state: 'open', observedAt: 1 }])
  expect(conversation?.pullRequestRefreshJobId).toBeDefined()
})

test('an older GitHub answer never overwrites a newer recorded state', async () => {
  const { t, conversationId } = await thread()
  vi.stubGlobal('fetch', appAnswers({ state: 'closed', updated_at: '2026-12-07T16:00:00Z' }))
  await t.action(check, { conversationId, attempt: 0 })
  expect((await t.run(ctx => ctx.db.get(conversationId)))?.pullRequests?.[0]?.state).toBe('open')
})

test('an app error leaves the PR as it was and checks again later', async () => {
  const { t, conversationId } = await thread()
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401 })))
  await t.action(check, { conversationId, attempt: 0 })
  const conversation = await t.run(ctx => ctx.db.get(conversationId))
  expect(conversation?.pullRequests?.[0]?.state).toBe('open')
  expect(conversation?.pullRequestRefreshJobId).toBeDefined()
})

test('restarting the checks cancels the pending one', async () => {
  const { t, conversationId } = await thread()
  await t.run(ctx => scheduleThreadPullRequestRefresh(ctx, conversationId, [openPr]))
  const first = await t.run(async ctx => (await ctx.db.get(conversationId))?.pullRequestRefreshJobId)
  await t.run(ctx => scheduleThreadPullRequestRefresh(ctx, conversationId, [openPr]))
  const jobs = await t.run(ctx => ctx.db.system.query('_scheduled_functions').collect())
  expect(jobs.find(job => job._id === first)?.state.kind).toBe('canceled')
  expect(jobs.filter(job => job.state.kind === 'pending')).toHaveLength(1)
})

test('threads with only merged or closed PRs are not checked', async () => {
  const { t, conversationId } = await thread([{ ...openPr, state: 'merged' as never }])
  await t.run(ctx => scheduleThreadPullRequestRefresh(ctx, conversationId, [{ state: 'merged' }]))
  expect((await t.run(ctx => ctx.db.get(conversationId)))?.pullRequestRefreshJobId).toBeUndefined()
})
