import { beforeEach, expect, test, vi } from 'vitest'
import { createHarnessSnapshot, type HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { harnessRetryPauseMs, saveObservedUsage } from './observed-usage'

const alerts = vi.hoisted(() => ({ retrying: vi.fn() }))
vi.mock('./harness-alerts', () => ({ reportHarnessRetrying: alerts.retrying }))
beforeEach(() => {
  alerts.retrying.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

const owner = { workflowRunId: 'workflow', executionGeneration: 0 }
const running = (change: Partial<HarnessSnapshot> = {}): HarnessSnapshot => ({
  ...createHarnessSnapshot({ runId: 'run', goal: 'Work', constraints: [], policy: {
    actorUserId: 'user', allowedToolIds: [], requiresPlan: false, deadlineAt: Date.now() + 60_000,
    executionPolicyVersion: 2, spendingMode: 'none', maxCostMicros: 0,
  } }, Date.now()),
  workflowRunId: 'workflow',
  ...change,
})

function attempt(failures: number, read: () => Promise<HarnessSnapshot>) {
  let remaining = failures
  const save = vi.fn(async () => { if (remaining-- > 0) throw new Error('fetch failed') })
  const pause = vi.fn(async (_milliseconds: number) => undefined)
  return { save, pause, run: () => saveObservedUsage({ runId: 'run', receiptId: 'model:1', owner, read, save, pause }) }
}

test('an outage that also stops reading the run still keeps the usage until it is saved', async () => {
  let reads = 0
  const { run, save, pause } = attempt(8, async () => {
    if (reads++ < 6) throw new Error('fetch failed')
    return running()
  })
  await run()
  expect(save).toHaveBeenCalledTimes(9)
  expect(pause.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(harnessRetryPauseMs))
  expect(alerts.retrying).toHaveBeenCalledExactlyOnceWith({ runId: 'run', code: 'BACKEND_UNAVAILABLE', attempts: 5, kind: 'usage' })
})

test.each(['HARNESS_RUN_NOT_FOUND', 'HARNESS_ACCESS_DENIED', 'Uncaught Error: CONVERSATION_ACCESS_DENIED'])('%s alerts and stops', async message => {
  const { run, save, pause } = attempt(Infinity, async () => { throw new Error(message) })
  await expect(run()).rejects.toThrow(message)
  expect(save).toHaveBeenCalledOnce()
  expect(pause).not.toHaveBeenCalled()
  expect(alerts.retrying).toHaveBeenCalledOnce()
})

test('an execution that lost the run stops at once', async () => {
  for (const state of [running({ workflowRunId: 'newer' }), running({ executionGeneration: 1 })]) {
    const { run, save } = attempt(Infinity, async () => state)
    await expect(run()).rejects.toThrow('fetch failed')
    expect(save).toHaveBeenCalledOnce()
  }
})

test('a cancelled run tries five times, then alerts and stops', async () => {
  const { run, save } = attempt(Infinity, async () => running({ status: 'cancelled' }))
  await expect(run()).rejects.toThrow('fetch failed')
  expect(save).toHaveBeenCalledTimes(5)
  expect(alerts.retrying).toHaveBeenCalledOnce()
})
