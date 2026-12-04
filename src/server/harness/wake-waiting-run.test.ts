import { expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('workflow/api', () => ({ resumeHook: vi.fn() }))
import { wakeWaitingHarnessRun } from './wake-waiting-run'
import { submitAgentRunApproval } from '@/server/agents/submit-agent-run-approval'
import { harnessWakeToken } from './wait-token'

test('an answered wait wakes the run that is waiting, so it does not sit out its minute', async () => {
  const resumed: Array<[string, unknown]> = []
  const woke = await wakeWaitingHarnessRun({ actorUserId: 'user-1', harnessRunId: 'personal:run-1' }, {
    read: async () => ({ workflowRunId: 'wf-1', status: 'waiting_for_input' }),
    resume: async (token, payload) => { resumed.push([token, payload]) },
  })
  expect(woke).toBe(true)
  expect(resumed).toEqual([[harnessWakeToken('wf-1'), { waitReply: 'personal:run-1' }]])
})

test('a finished run is not woken, and a failed wake never fails the answer', async () => {
  expect(await wakeWaitingHarnessRun({ actorUserId: 'u', harnessRunId: 'r' }, {
    read: async () => ({ workflowRunId: 'wf', status: 'completed' }),
    resume: async () => { throw new Error('should not wake') },
  })).toBe(false)
  expect(await wakeWaitingHarnessRun({ actorUserId: 'u', harnessRunId: 'r' }, {
    read: async () => ({ workflowRunId: 'wf', status: 'running' }),
    resume: async () => { throw new Error('hook gone') },
  })).toBe(false)
})

test('approving a Harness run saves the answer and then wakes the run', async () => {
  const calls: string[] = []
  const access = await submitAgentRunApproval({
    actorUserId: 'user-1', workspaceId: 'ws', conversationId: 'conv', agentRunId: 'run-1', token: 'tok', decision: { approved: true },
  }, {
    getLatestAgentRun: async () => ({
      id: 'run-1', userId: 'user-1', conversationId: 'conv', status: 'waiting_for_approval', harnessRunId: 'personal:run-1', runner: 'workflow', executionEngine: 'overlay_harness',
      approval: { token: 'tok', requests: [] },
    }) as never,
    submitWaitReply: async () => { calls.push('submit'); return true },
    wake: async (input) => { calls.push(`wake ${input.harnessRunId}`); return true },
  })
  expect(access).toBe('allowed')
  expect(calls).toEqual(['submit', 'wake personal:run-1'])
})
