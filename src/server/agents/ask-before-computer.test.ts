import assert from 'node:assert/strict'
import test from 'node:test'
import type { ToolSet } from 'ai'
import { askBeforeComputerInChat, askBeforeFirstComputerUse } from './ask-before-computer'

const thread = { conversationId: 'c1', userId: 'u1', workspaceId: 'w1' }

function computerTools(calls: unknown[]): ToolSet {
  return {
    computer_exec: { inputSchema: {} as never, execute: async (input: unknown) => { calls.push(input); return 'ran' } },
    search_memory: { inputSchema: {} as never, execute: async () => 'memory' },
  } as unknown as ToolSet
}

type Wrapped = { needsApproval(input: unknown, options: unknown): Promise<boolean>; execute(input: unknown, options: unknown): Promise<unknown> }

/** An in-memory allowance: which computer the thread allowed, and which one a call would reach now. */
function allowance(initial: { allowed?: string | null; current?: string | null } = {}) {
  const state = { allowed: initial.allowed ?? null, current: initial.current ?? 'env1', saved: [] as unknown[] }
  return {
    state,
    deps: {
      allowedComputer: async () => state.allowed,
      currentComputer: async () => state.current,
      allow: async (value: typeof thread & { environmentId: string }) => { state.saved.push(value); state.allowed = value.environmentId },
    },
  }
}

test('a cloud thread asks before its first call reaches the person’s computer, then stops asking', async () => {
  const calls: unknown[] = []
  const { state, deps } = allowance()
  const tools = askBeforeFirstComputerUse(computerTools(calls), { ...thread, cloudByDefault: true }, deps)
  const exec = tools.computer_exec as unknown as Wrapped
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), false, 'the cloud computer does not ask')
  assert.equal(await exec.needsApproval({ command: 'ls', target: 'local' }, {}), true)
  assert.equal(await exec.execute({ command: 'ls', target: 'local' }, {}), 'ran')
  // Exactly the fields the Convex mutation accepts: an extra one fails validation and nothing is remembered.
  assert.deepEqual(state.saved, [{ ...thread, environmentId: 'env1' }])
  assert.equal(await exec.needsApproval({ command: 'pwd', target: 'local' }, {}), false)
  await exec.execute({ command: 'pwd', target: 'local' }, {})
  assert.equal(state.saved.length, 1, 'remembered once')
})

test('allowing one computer never allows another of the person’s computers', async () => {
  const { state, deps } = allowance({ allowed: 'env1', current: 'env1' })
  const exec = askBeforeFirstComputerUse(computerTools([]), { ...thread, cloudByDefault: false }, deps).computer_exec as unknown as Wrapped
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), false)
  state.current = 'env2'
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), true, 'a different computer asks again')
  await exec.execute({ command: 'ls' }, {})
  assert.equal(state.allowed, 'env2', 'once allowed, the thread remembers the new one')
})

test('without a cloud computer, a call with no target reaches the person’s computer', async () => {
  const tools = askBeforeFirstComputerUse(computerTools([]), { ...thread, cloudByDefault: false }, allowance().deps)
  assert.equal(await (tools.computer_exec as unknown as Wrapped).needsApproval({ command: 'ls' }, {}), true)
})

test('a thread the person already allowed does not ask', async () => {
  const { deps } = allowance({ allowed: 'env1', current: 'env1' })
  const tools = askBeforeFirstComputerUse(computerTools([]), { ...thread, cloudByDefault: false }, {
    ...deps, allow: async () => { throw new Error('not again') },
  })
  const exec = tools.computer_exec as unknown as Wrapped
  assert.equal(await exec.needsApproval({ command: 'ls' }, {}), false)
  assert.equal(await exec.execute({ command: 'ls' }, {}), 'ran')
})

test('a person’s own chat with Overlay asks too, unless an agent, a shared room, an automation or the Mac setting decides', async () => {
  const tools = computerTools([])
  const chat = { conversationId: 'c1', workspaceId: 'w1', userId: 'u1', computerApprovalContext: 'work' as const }
  const noCloud = async () => false
  assert.notEqual(await askBeforeComputerInChat(tools, chat, noCloud), tools)
  for (const skipped of [
    { ...chat, agentId: 'a1' },
    { ...chat, sharedRoom: true },
    { ...chat, computerApprovalContext: 'automation' as const },
    { ...chat, computerTarget: 'local' as const },
    { ...chat, conversationId: undefined },
  ]) assert.equal(await askBeforeComputerInChat(tools, skipped, noCloud), tools)
  const withoutComputer = { search_memory: tools.search_memory } as ToolSet
  assert.equal(await askBeforeComputerInChat(withoutComputer, chat, noCloud), withoutComputer)
})
