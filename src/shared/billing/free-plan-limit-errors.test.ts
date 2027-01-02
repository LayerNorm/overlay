import assert from 'node:assert/strict'
import test from 'node:test'
import { FREE_PLAN_LIMIT_MESSAGES, freePlanLimitCode } from './free-plan-limit-errors'

test('Free limit codes are found in Convex errors and in messages, and say what to do', () => {
  assert.equal(freePlanLimitCode({ data: 'FREE_SYNC_LIMIT' }), 'FREE_SYNC_LIMIT')
  assert.equal(freePlanLimitCode(new Error('[CONVEX M(agents/localThreadCopies:start)] Uncaught ConvexError: FREE_SYNC_LIMIT')), 'FREE_SYNC_LIMIT')
  assert.equal(freePlanLimitCode(new Error('THREAD_NOT_FOUND')), null)
  assert.equal(freePlanLimitCode(null), null)
  assert.equal(FREE_PLAN_LIMIT_MESSAGES.FREE_SYNC_LIMIT, 'Free syncs up to 100 threads. Turn Sync off on another thread, or move to Personal.')
})
