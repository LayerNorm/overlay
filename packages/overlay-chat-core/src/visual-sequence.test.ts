import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAssistantVisualSequence } from './visual-sequence'

test('terminal remote run status resolves stale remote action and terminal visuals', () => {
  const blocks = buildAssistantVisualSequence([
    { type: 'tool-invocation', toolInvocation: {
      toolCallId: 'action-1', toolName: 'remote_action', state: 'input-available',
      toolInput: { title: 'Remote action' },
    } },
    { type: 'data-remote-agent-terminal', data: {
      key: 'terminal-1', title: 'Remote terminal', summary: 'Attached terminal', status: 'running',
    } },
    { type: 'data-remote-agent-status', data: { state: 'completed' } },
  ])

  const tools = blocks.filter((block) => block.kind === 'tool')
  assert.deepEqual(tools.map((tool) => tool.state), ['output-available', 'output-available'])
})

test('active remote run status keeps running remote visuals in progress', () => {
  const blocks = buildAssistantVisualSequence([
    { type: 'tool-invocation', toolInvocation: {
      toolCallId: 'action-1', toolName: 'remote_action', state: 'input-available',
      toolInput: { title: 'Remote action' },
    } },
    { type: 'data-remote-agent-terminal', data: {
      key: 'terminal-1', title: 'Remote terminal', summary: 'Attached terminal', status: 'running',
    } },
    { type: 'data-remote-agent-status', data: { state: 'running' } },
  ])

  const tools = blocks.filter((block) => block.kind === 'tool')
  assert.deepEqual(tools.map((tool) => tool.state), ['input-available', 'input-available'])
})

test('attached terminal detail follows its completed action while the turn continues', () => {
  for (const state of ['output-available', 'output-error', 'output-denied']) {
    const action = {type: 'tool-invocation', toolInvocation: {
      toolCallId: 'finished', toolName: 'remote_action', state,
    }}
    const terminal = {type: 'data-remote-agent-terminal', data: {
      key: 'finished', terminalId: 'finished', status: 'running', text: 'Retained output',
    }}
    for (const pair of [[action, terminal], [terminal, action]]) {
      const tools = buildAssistantVisualSequence([
        ...pair,
        {type: 'tool-invocation', toolInvocation: {
          toolCallId: 'live', toolName: 'remote_action', state: 'input-available',
        }},
        {type: 'data-remote-agent-terminal', data: {key: 'standalone', status: 'running'}},
        {type: 'data-remote-agent-status', data: {state: 'running'}},
      ]).filter(block => block.kind === 'tool')
      assert.deepEqual(tools.filter(tool => tool.key === 'finished').map(tool => tool.state), [state, state])
      assert.equal(tools.find(tool => tool.key === 'live')?.state, 'input-available')
      assert.equal(tools.find(tool => tool.key === 'standalone')?.state, 'input-available')
    }
  }
})

test('repairs a word split across reasoning and text without a trailing-word regex', () => {
  const blocks = buildAssistantVisualSequence([
    { type: 'reasoning', text: 'This can', state: 'done' },
    { type: 'text', text: "'t remain split." },
  ])

  assert.deepEqual(blocks, [
    { kind: 'reasoning', key: 'reasoning-0', text: 'This', state: 'done' },
    { kind: 'text', text: "can't remain split." },
  ])
})

test('plan and question tools are not shown as work, but a wait is', () => {
  const blocks = buildAssistantVisualSequence([
    { type: 'tool-invocation', toolInvocation: { toolCallId: 'plan', toolName: 'harness_set_plan', state: 'output-available', toolOutput: {} } },
    { type: 'tool-harness_wait', toolCallId: 'wait', state: 'input-available', input: { seconds: 600 } },
    { type: 'tool-harness_update_step', toolCallId: 'step', state: 'output-available', input: {}, output: {} },
    { type: 'tool-web_search', toolCallId: 'search', state: 'output-available', input: {}, output: {} },
  ])
  assert.deepEqual(blocks.map(block => block.kind === 'tool' ? block.name : block.kind), ['harness_wait', 'web_search'])
})

const approvalCall = (invocation: Record<string, unknown>) => [{ type: 'tool-invocation', toolInvocation: {
  toolCallId: 'mcp', toolName: 'call_mcp_tool', toolInput: { toolName: 'echo' }, ...invocation,
} }]
const stateOf = (invocation: Record<string, unknown>, options?: Parameters<typeof buildAssistantVisualSequence>[1]) => {
  const [block] = buildAssistantVisualSequence(approvalCall(invocation), options)
  return block?.kind === 'tool' ? block.state : undefined
}

test('a call waiting for approval is never running, done or failed, and one left waiting was not run', () => {
  const waiting = { state: 'input-available', approvalStatus: 'requested' }
  assert.equal(stateOf(waiting), 'approval-requested')
  assert.equal(stateOf(waiting, { approvalsClosed: false }), 'approval-requested')
  assert.equal(stateOf(waiting, { approvalsClosed: true }), 'output-denied')
  for (const terminalState of ['error', 'cancelled', 'interrupted'] as const) {
    assert.equal(stateOf(waiting, { terminalState }), 'output-denied')
  }
})

test('decided calls show what happened, and one approved without a result is never shown as done', () => {
  const approved = { state: 'input-available', approvalStatus: 'approved' }
  assert.equal(stateOf(approved), 'input-available')
  assert.equal(stateOf(approved, { terminalState: 'completed' }), 'input-available')
  assert.equal(stateOf(approved, { terminalState: 'error' }), 'output-error')
  assert.equal(stateOf(approved, { approvalsClosed: true }), 'output-error')
  assert.equal(stateOf({ state: 'output-available', approvalStatus: 'requested' }), 'output-available')
  assert.equal(stateOf({ state: 'output-denied', approvalStatus: 'denied' }), 'output-denied')
  assert.equal(stateOf({ state: 'output-error' }, { approvalsClosed: true }), 'output-error')
})

// A personal chat's reply can read as completed while it waits, because its step is already saved.
test('a call waiting for approval keeps waiting in a settled reply, and was not run when the turn fails', () => {
  const parts = [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'read-1', toolName: 'computer_read_file', state: 'input-available', approvalStatus: 'requested',
    toolInput: { path: '/notes.txt' },
  } }]
  const waiting = buildAssistantVisualSequence(parts as never, { terminalState: 'completed' })
  assert.equal(waiting.find((block) => block.kind === 'tool')?.state, 'approval-requested')
  const failed = buildAssistantVisualSequence(parts as never, { terminalState: 'error' })
  assert.equal(failed.find((block) => block.kind === 'tool')?.state, 'output-denied')
})
