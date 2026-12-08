import assert from 'node:assert/strict'
import test from 'node:test'
import { threadActivity, withLiveActivity } from './thread-activity'

const call = (toolCallId: string, toolName: string, toolInput: Record<string, unknown>, toolOutput?: unknown, state = 'output-available') => ({
  type: 'tool-invocation', toolInvocation: { toolCallId, toolName, state, toolInput, toolOutput },
})

test('an empty or human-only thread has no activity', () => {
  assert.deepEqual(threadActivity([]), { plan: null, plans: [], calls: [], edits: [] })
  const human = threadActivity([{ id: 'h', authorKind: 'human', createdAt: 1, parts: [call('x', 'computer_exec', { command: 'ls' })] }])
  assert.equal(human.calls.length, 0)
})

test('each reply’s plan is read, newest first, with whether its run is still going', () => {
  const steps = [{ id: 'a', title: 'Reproduce', status: 'done' }]
  const later = [{ id: 'b', title: 'Fix', status: 'running' }]
  const activity = threadActivity([
    { id: '1', authorKind: 'agent', createdAt: 1, status: 'completed', agentPlan: steps },
    { id: '2', authorKind: 'agent', createdAt: 2, status: 'generating', agentPlan: later },
    { id: '3', authorKind: 'agent', createdAt: 3, status: 'completed' },
  ])
  assert.deepEqual(activity.plan, { messageId: '2', createdAt: 2, steps: later, phase: 'active' })
  assert.deepEqual(activity.plans, [
    { messageId: '2', createdAt: 2, steps: later, phase: 'active' },
    { messageId: '1', createdAt: 1, steps, phase: 'ended' },
  ])
})

test('a plan whose run asked a question is waiting for the answer', () => {
  const steps = [{ id: 'a', title: 'Run the command', status: 'running' }]
  const question = { runId: 'r', conversationId: 'c', userId: 'u', token: 't', requestedAt: 1, question: 'Authorize?' }
  const activity = threadActivity([{
    id: '1', authorKind: 'agent', createdAt: 1, status: 'generating', agentPlan: steps,
    parts: [{ type: 'data-native-agent-input', data: question }],
  }])
  assert.equal(activity.plan?.phase, 'waiting')
})

test('a finished reply that waits for the person shows its plan as waiting', () => {
  const steps = [{ id: 'a', title: 'Ship', status: 'running' }]
  const reply = { id: '1', authorKind: 'agent', createdAt: 1, status: 'completed' as const, agentPlan: steps }
  assert.equal(threadActivity([{ ...reply, waiting: true }]).plan?.phase, 'waiting')
  assert.equal(threadActivity([reply]).plan?.phase, 'ended')
})

test('edits to the same file add up their line counts', () => {
  const activity = threadActivity([{
    id: '1', authorKind: 'agent', createdAt: 1, parts: [
      call('w1', 'computer_write_file', { path: 'src/a.ts', contents: 'x' }, { success: true, created: false, linesAdded: 3, linesRemoved: 1 }),
      call('w2', 'computer_write_file', { path: 'src/a.ts', contents: 'y' }, { success: true, created: false, linesAdded: 2, linesRemoved: 2 }),
      call('w3', 'computer_write_file', { path: 'src/b.ts', contents: 'z' }, { success: false, error: 'denied' }),
    ],
  }])
  assert.deepEqual(activity.edits, [{ path: 'src/a.ts', added: 5, removed: 3 }])
})

test('a call waiting for approval stays waiting only while its reply is open', () => {
  const state = (status: 'generating' | 'completed' | 'error', waiting?: boolean) => threadActivity([{
    id: '1', authorKind: 'agent', createdAt: 1, status, waiting,
    parts: [{ type: 'tool-invocation', toolInvocation: {
      toolCallId: 'gated', toolName: 'call_mcp_tool', state: 'input-available', approvalStatus: 'requested',
    } }],
  }]).calls[0]?.state
  assert.equal(state('generating'), 'approval-requested')
  assert.equal(state('completed'), 'output-denied')
  assert.equal(state('error'), 'output-denied')
  assert.equal(state('completed', true), 'approval-requested')
})

test('saved activity takes its newer versions from the loaded messages and skips a gap before it', () => {
  const at = (id: string, createdAt: number, status: 'generating' | 'completed' = 'completed') => ({ id, authorKind: 'agent', createdAt, status })
  const saved = [at('m5', 5), at('m6', 6)]
  const loaded = [at('m1', 1), at('m2', 2), at('m6', 6, 'generating'), at('m7', 7)]
  assert.deepEqual(withLiveActivity(saved, loaded), [at('m5', 5), at('m6', 6, 'generating'), at('m7', 7)])
  assert.equal(withLiveActivity([], loaded), loaded)
})
