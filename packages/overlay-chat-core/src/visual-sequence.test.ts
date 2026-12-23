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

test('a call waiting for approval stays about to run in a settled reply, and settles when the turn fails', () => {
  const parts = [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'read-1', toolName: 'computer_read_file', state: 'input-available', approvalStatus: 'requested',
    toolInput: { path: '/notes.txt' },
  } }]
  const waiting = buildAssistantVisualSequence(parts as never, { terminalState: 'completed' })
  assert.equal(waiting.find((block) => block.kind === 'tool')?.state, 'input-available')
  const failed = buildAssistantVisualSequence(parts as never, { terminalState: 'error' })
  assert.equal(failed.find((block) => block.kind === 'tool')?.state, 'output-error')
})

test('a call the reply moved past without running reads as declined, not running', () => {
  const call = (id: string, state: string) => ({ type: 'tool-invocation', toolInvocation: { toolCallId: id, toolName: 'computer_exec', state } })
  const states = (parts: unknown[]) => buildAssistantVisualSequence(parts).flatMap((block) => block.kind === 'tool' ? [block.state] : [])
  assert.deepEqual(states([{ type: 'text', text: 'One.' }, call('a', 'input-available')]), ['input-available'])
  assert.deepEqual(states([call('a', 'input-available'), { type: 'text', text: 'Moving on.' }, call('b', 'input-available')]), ['output-denied', 'input-available'])
})
