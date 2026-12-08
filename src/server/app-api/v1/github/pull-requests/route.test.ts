import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const readPullRequestState = vi.fn()
vi.mock('@/server/integrations/github/github-app', () => ({ readPullRequestState }))

const { POST } = await import('./route')

beforeEach(() => vi.stubEnv('INTERNAL_API_SECRET', 'internal-secret'))
afterEach(() => {
  vi.unstubAllEnvs()
  readPullRequestState.mockReset()
})

function request(body: unknown, secret: string | null = 'internal-secret') {
  return new Request('https://app.test/api/v1/github/pull-requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(secret ? { 'x-internal-api-secret': secret } : {}) },
    body: JSON.stringify(body),
  })
}

const pulls = [{ owner: 'LayerNorm', repo: 'overlay', number: 770 }]

test('refuses callers without the internal secret', async () => {
  for (const secret of [null, 'wrong']) {
    const response = await POST(request({ pulls }, secret))
    expect(response.status).toBe(401)
  }
  expect(readPullRequestState).not.toHaveBeenCalled()
})

test('answers each pull request with its GitHub state, or null when GitHub does not say', async () => {
  readPullRequestState
    .mockResolvedValueOnce({ state: 'closed', merged: true })
    .mockRejectedValueOnce(new Error('GitHub returned 502.'))
  const response = await POST(request({ pulls: [...pulls, { owner: 'acme', repo: 'private', number: 3 }] }))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ pulls: [
    { owner: 'LayerNorm', repo: 'overlay', number: 770, pull: { state: 'closed', merged: true } },
    { owner: 'acme', repo: 'private', number: 3, pull: null },
  ] })
  expect(readPullRequestState).toHaveBeenCalledWith('LayerNorm', 'overlay', 770)
})

test('rejects malformed or oversized requests before calling GitHub', async () => {
  for (const body of [
    {},
    { pulls: [{ owner: '../x', repo: 'overlay', number: 1 }] },
    { pulls: [{ owner: 'LayerNorm', repo: 'overlay', number: 0 }] },
    { pulls: [{ owner: 'LayerNorm', repo: 'overlay/../y', number: 1 }] },
    { pulls: Array.from({ length: 21 }, (_, index) => ({ owner: 'a', repo: 'b', number: index + 1 })) },
  ]) {
    expect((await POST(request(body))).status).toBe(400)
  }
  expect(readPullRequestState).not.toHaveBeenCalled()
})
