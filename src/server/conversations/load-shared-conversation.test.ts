import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ page: vi.fn() }))
vi.mock('@/server/bootstrap', () => ({
  getOverlayServerContext: () => ({ appData: { repositories: { conversations: { getPublicConversationPage: mocks.page } } } }),
}))

import { loadSharedConversation, sharedPageRange } from './load-shared-conversation'

beforeEach(() => vi.resetAllMocks())
const page = (complete: boolean) => ({
  _id: 'c', title: 'Shared', createdAt: 1, sharedAt: 2, messages: [], complete,
  newest: { createdAt: 30, insertedAt: 30.5 }, oldest: { createdAt: 10, insertedAt: 10.25 },
})

test('a shared chat opens at its first message and links to the pages on either side', async () => {
  mocks.page.mockResolvedValueOnce(page(false))
  expect(await loadSharedConversation(' token ')).toMatchObject({ earlierHref: null, laterHref: '/share/c/token?after=30_30.5' })
  expect(mocks.page).toHaveBeenCalledWith({ token: 'token', direction: 'newer', limit: 30 })

  mocks.page.mockResolvedValueOnce(page(true))
  expect(await loadSharedConversation('token', { after: '9_9.5' })).toMatchObject({
    earlierHref: '/share/c/token?before=10_10.25', laterHref: null,
  })
  mocks.page.mockResolvedValueOnce(page(true))
  expect(await loadSharedConversation('token', { before: '31_31' })).toMatchObject({
    earlierHref: null, laterHref: '/share/c/token?after=30_30.5',
  })
  mocks.page.mockResolvedValueOnce(null)
  expect(await loadSharedConversation('token')).toBeNull()
})

test('a link that does not name a real place opens at the start', () => {
  for (const after of ['', 'x', '1', '1_', '-1_2', 'Infinity_1', '1_1; drop', ['1_1', '2_2']]) {
    expect(sharedPageRange({ after })).toEqual({ direction: 'newer', limit: 30 })
  }
})
