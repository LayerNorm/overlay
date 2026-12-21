import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { agentRoleInstructions } from '@layernorm/overlay-agent-bridge-protocol'
import { buildActAgentInstructions } from '@/server/app-api/v1/conversations/act/instructions'
import { buildHarnessInstructions } from '@/server/harness/context'
import { instructionsFor } from '../../../packages/overlay-agent-host/src/private-threads-instructions'
import { buildAgentSystemPrompt } from './workspace-agent-invocation'

/** Tools a cloud thread and a thread on a person's computer can both have. */
const tools = [
  'computer_exec', 'computer_edit_file', 'web_search', 'search_memory', 'save_memory', 'search_apis',
  'list_agents', 'ask_agent', 'create_task', 'create_automation', 'list_automations',
]

const cloud = buildHarnessInstructions(buildAgentSystemPrompt({
  agentName: 'Scout', contextBlock: '', exposedToolIds: tools, instructions: 'Research customers.',
  isDefaultMaster: false, personWaiting: true,
}))
const host = (extra: Partial<Parameters<typeof instructionsFor>[0]> = {}) => instructionsFor({
  request: { agent: { name: 'Scout', instructions: 'Research customers.' }, roots: ['/work'] },
  overlay: null, localMcp: null, project: '', tools,
  runTools: ['harness_wait', 'harness_set_plan', 'harness_update_step', 'harness_report_blocker'],
  ...extra,
})
const sentences = (text: string) => text.split(/\n|(?<=[.:!?]) (?=[A-Z])/).map((part) => part.trim()).filter(Boolean)

/** Every sentence a cloud agent gets that a thread on this computer doesn't. Adding one here needs a reason. */
const CLOUD_ONLY = [
  // Where the thread runs.
  /@mention them in this thread/, /^Hand off work another agent owns/, /^It continues in this thread/,
  /^Computer access does not imply/, /on the connected Computer/, /^\s*Use only the Computer capabilities/,
  // The list names the tools of that turn.
  /^The exact tool names available in this turn are/,
  // The server sends the agent's role with its tools (tested below).
  /^Respond as this agent/,
  // The cloud runner: saved state, artifacts and children.
  /Overlay Harness/, /working[- ]state/i, /^If a successful result already covers it/, /^Reads, searches and lookups in the same step/,
  /artifact/i, /^Read scoped excerpts/, /harness_delegate/, /^Shared computers, browser tabs/, /^Children do not inherit/,
  /harness_read_child/, /^Start independent children/, /enforced by the server/, /^Unfinished plan steps/, /^Keep tool names and schemas/,
  /^Saved observations show/, /^Earlier answers and summaries can be wrong/,
]

test('a thread on this computer gets every instruction a cloud thread gets, except what only the cloud can do', () => {
  const local = new Set(sentences(host()))
  const missing = sentences(cloud).filter((sentence) => !local.has(sentence) && !CLOUD_ONLY.some((allowed) => allowed.test(sentence)))
  assert.deepEqual(missing, [])
})

test('the role part the server sends to this computer is the cloud role text', () => {
  assert.ok(cloud.includes(agentRoleInstructions({ role: undefined, isDefault: false, surface: 'computer', tools })))
  const chief = agentRoleInstructions({ role: 'workspace_chief', isDefault: true, surface: 'computer', tools })
  assert.match(chief, /You are the chief of staff/)
  assert.match(chief, /Work on this computer is the exception/)
  assert.doesNotMatch(chief, /harness_delegate|harness_read_child|@mention/)
  assert.doesNotMatch(agentRoleInstructions({ role: 'workspace_chief', isDefault: true, surface: 'computer', tools: ['list_notes'] }), /chief of staff/)
})

test('this computer adds its folders and says what leaves it, and names no tool it lacks', () => {
  const local = host()
  assert.match(local, /in these folders: \/work\./)
  assert.match(local, /runs in a thread of its own in Overlay's cloud/)
  assert.match(local, /Automations run in Overlay's cloud and cannot use this computer/)
  assert.doesNotMatch(local, /search_this_thread|harness_delegate|harness_read_child|connected Computer/)
  assert.match(host({ tools: [...tools, 'search_this_thread', 'read_this_thread'] }), /search_this_thread/)
  assert.doesNotMatch(host({ tools: ['computer_exec'] }), /create_task|save_memory|web_search|ask_agent/)
  assert.doesNotMatch(host({ runnerAddsRunInstructions: true }), /Keep the user informed in ordinary assistant text/)
})

test('personal chat and automations start from the same instructions', () => {
  const chat = (automationExecution: boolean) => buildActAgentInstructions({
    availableToolIds: tools, autoRetrieval: '', exposedMediaTools: [], indexedNote: '', memoryContext: '', mentionsContext: '',
    skillsContext: '', userSystemPromptExtension: '', automationExecution,
  })
  assert.match(chat(false), /an AI employee in this Overlay workspace/)
  assert.match(chat(false), /one to three specific next steps/)
  assert.doesNotMatch(chat(true), /one to three specific next steps/)
  // These turns run as the person: a task can't be assigned to "self" or proposed.
  assert.doesNotMatch(chat(false), /assigned to "self"|status "proposed"/)
})

test('no surface writes its own version of the shared instructions', () => {
  for (const path of [
    'src/server/agents/workspace-agent-invocation.ts',
    'src/server/app-api/v1/conversations/act/instructions.ts',
    'src/server/mcp/private-thread-tools.ts',
    'packages/overlay-agent-host/src/private-threads-instructions.ts',
  ]) {
    assert.doesNotMatch(readFileSync(path, 'utf8'), /['"`]You are (?!in Automate|executing)/, path)
  }
})
