import { NextResponse } from 'next/server'
import { getInternalApiSecret, matchesInternalApiSecret } from '@/server/shared/internal-api-secret'
import { readPullRequestState } from '@/server/integrations/github/github-app'
import { logger } from '@/server/observability/logger'

const MAX_PULLS = 20
const SLUG = /^[A-Za-z0-9_.-]{1,100}$/

type PullKey = { owner: string; repo: string; number: number }

function pullKeys(body: unknown): PullKey[] | null {
  const pulls = (body as { pulls?: unknown } | null)?.pulls
  if (!Array.isArray(pulls) || pulls.length > MAX_PULLS) return null
  const keys: PullKey[] = []
  for (const pull of pulls) {
    const { owner, repo, number } = (pull ?? {}) as Record<string, unknown>
    if (typeof owner !== 'string' || typeof repo !== 'string' || !SLUG.test(owner) || !SLUG.test(repo)
      || owner === '.' || owner === '..' || repo === '.' || repo === '..'
      || typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) return null
    keys.push({ owner, repo, number })
  }
  return keys
}

/**
 * Internal: Convex asks for the current GitHub state of agent threads' open pull requests, because the GitHub App's
 * key stays on this server (convex/agents/threadPullRequestRefresh.ts). Answers only callers with the internal secret.
 */
export async function POST(request: Request) {
  const supplied = request.headers.get('x-internal-api-secret')?.trim()
  if (!matchesInternalApiSecret(supplied, getInternalApiSecret())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const keys = pullKeys(await request.json().catch((_error) => null))
  if (!keys) return NextResponse.json({ error: 'Invalid pull requests' }, { status: 400 })
  const pulls = await Promise.all(keys.map(async key => {
    try {
      return { ...key, pull: await readPullRequestState(key.owner, key.repo, key.number) }
    } catch (error) {
      logger.warn('[github/pull-requests] reading a pull request failed', {
        error: error instanceof Error ? error.message : 'UnknownError',
      })
      return { ...key, pull: null }
    }
  }))
  return NextResponse.json({ pulls }, { headers: { 'Cache-Control': 'no-store' } })
}
