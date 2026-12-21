import assert from 'node:assert/strict'
import test from 'node:test'
import { chiefOrchestrationInstructions } from '@layernorm/overlay-agent-bridge-protocol'

const tools = ['list_agents', 'ask_agent', 'create_agent', 'create_task', 'harness_delegate', 'harness_read_child']

test('only explicit Chief roles receive orchestration instructions', () => {
  assert.equal(chiefOrchestrationInstructions(undefined, tools), '')
  assert.equal(chiefOrchestrationInstructions('agent', tools), '')
  for (const role of ['workspace_chief', 'personal_chief'] as const) {
    const instructions = chiefOrchestrationInstructions(role, tools)
    assert.match(instructions, /almost never do the work yourself/)
    assert.match(instructions, /create_agent/)
    assert.match(instructions, /harness_delegate/)
    assert.match(instructions, /harness_read_child/)
    assert.match(instructions, /one consolidated answer/)
    assert.match(instructions, /Delegation does not grant access/)
  }
})
