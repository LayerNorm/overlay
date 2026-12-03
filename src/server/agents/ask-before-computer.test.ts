import assert from 'node:assert/strict'
import test from 'node:test'
import type { ToolSet } from 'ai'
import { askBeforeFirstComputerUse } from './agent-tooling'

const thread = { conversationId: 'c1', userId: 'u1', workspaceId: 'w1' }

function computerTools(calls: unknown[]): ToolSet {
  return {
    computer_exec: { inputSchema: {} as never, execute: async (input: unknown) => { calls.push(input); return 'ran' } },
    search_memory: { inputSchema: {} as never, execute: async () => 'memory' },
  } as unknown as ToolSet
}

type Wrapped = { needsApproval(input: unknown, options: unknown): Promise<boolean>; execute(input: unknown, options: unknown): Promise<unknown> }

test('a cloud thread asks before its first call reaches the person’s computer, then stops asking', async () => {
  const calls: unknown[] = []
  const allowed: unknown[] = []
  const tools = askBeforeFirstComputerUse(computerTools(calls), { ...thread, cloudByDefault: true }, {
    allowedComputer: async () => null,
    allow: async (value) => { allowed.push(value) },
  })
  const exec = tools.computer_exec as unknown as Wrapped
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), false, 'the cloud computer does not ask')
  assert.equal(await exec.needsApproval({ command: 'ls', target: 'local' }, {}), true)
  assert.equal(await exec.execute({ command: 'ls', target: 'local' }, {}), 'ran')
  // Exactly the fields the Convex mutation accepts: an extra one fails validation and nothing is remembered.
  assert.deepEqual(allowed, [thread])
  assert.equal(await exec.needsApproval({ command: 'pwd', target: 'local' }, {}), false)
  await exec.execute({ command: 'pwd', target: 'local' }, {})
  assert.equal(allowed.length, 1, 'remembered once')
})

test('without a cloud computer, a call with no target reaches the person’s computer', async () => {
  const tools = askBeforeFirstComputerUse(computerTools([]), { ...thread, cloudByDefault: false }, {
    allowedComputer: async () => null,
    allow: async () => {},
  })
  assert.equal(await (tools.computer_exec as unknown as Wrapped).needsApproval({ command: 'ls' }, {}), true)
})

test('a thread the person already allowed does not ask', async () => {
  const tools = askBeforeFirstComputerUse(computerTools([]), { ...thread, cloudByDefault: false }, {
    allowedComputer: async () => 'env1',
    allow: async () => { throw new Error('not again') },
  })
  const exec = tools.computer_exec as unknown as Wrapped
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), false)
  assert.equal(await exec.execute({ command: 'ls' }, {}), 'ran')
})
