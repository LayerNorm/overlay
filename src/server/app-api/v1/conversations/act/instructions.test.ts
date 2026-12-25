import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACT_KNOWLEDGE_TOOLS_NOTE_NO_WEB,
  ACT_KNOWLEDGE_WEB_TOOLS_NOTE,
  ACT_PAID_PLAN_ACT_TOOLS_REALITY,
  MATH_FORMAT_INSTRUCTION,
  TABLE_FORMAT_INSTRUCTION,
} from '@layernorm/overlay-agent-bridge-protocol'
import { buildActAgentInstructions } from './instructions'

function buildInstructions(overrides: Partial<Parameters<typeof buildActAgentInstructions>[0]> = {}) {
  return buildActAgentInstructions({
    availableToolIds: [
      'deep_search',
      'computer_browser',
      'save_memory',
      'web_fetch',
      'web_search',
      'present_generated_ui',
    ],
    autoRetrieval: '\nAUTO_RETRIEVAL',
    docContextText: 'DOC_CONTEXT',
    exposedMediaTools: [],
    indexedNote: '\nINDEXED_NOTE',
    memoryContext: '\nMEMORY_CONTEXT',
    mentionsContext: '\nMENTIONS_CONTEXT',
    skillsContext: '\nSKILLS_CONTEXT',
    userSystemPromptExtension: 'USER_SYSTEM',
    ...overrides,
  })
}

test('buildActAgentInstructions preserves paid tool and context note composition', () => {
  const instructions = buildInstructions({
    exposedMediaTools: ['generate_image', 'generate_video'],
    mode: 'automate',
  })

  assert.match(instructions, /^You are Overlay, an AI employee in this Overlay workspace\./)
  // Projects were removed (9a6141f5b); no project block is composed.
  assert.doesNotMatch(instructions, /Project instructions/)
  assert.match(instructions, /generate_image, generate_video/)
  assert.match(instructions, /You are in Automate mode\./)
  assert.match(instructions, /computer_browser/)
  assert.match(instructions, /Every code artifact you write must be returned in a fenced Markdown code block/)
  assert.match(instructions, /never place source code, HTML, CSS, JavaScript, JSON, SQL/)
  assert.ok(instructions.includes(ACT_KNOWLEDGE_WEB_TOOLS_NOTE))
  assert.ok(instructions.includes(ACT_PAID_PLAN_ACT_TOOLS_REALITY))
  assert.ok(instructions.endsWith(`${MATH_FORMAT_INSTRUCTION}\n\n${TABLE_FORMAT_INSTRUCTION}`))
})

test('buildActAgentInstructions preserves execution and document-context guidance', () => {
  const automationExecution = buildInstructions({
    automationExecution: true,
  })
  assert.match(automationExecution, /You are executing an existing saved automation\./)
  assert.doesNotMatch(automationExecution, /You are in Automate mode\./)

  const withDocContext = buildInstructions({
    availableToolIds: ['save_memory', 'search_knowledge'],
  })
  assert.ok(withDocContext.includes(ACT_KNOWLEDGE_TOOLS_NOTE_NO_WEB))
  assert.match(withDocContext, /DOC_CONTEXT/)
  assert.doesNotMatch(withDocContext, /Free-runtime access/)
})

test('buildActAgentInstructions does not advertise tools when none are registered', () => {
  const instructions = buildInstructions({
    availableToolIds: [],
    requestedToolIds: ['memory'],
  })

  assert.match(instructions, /^You are Overlay, an AI employee/)
  assert.match(instructions, /You have no tools or resource access in this turn/)
  assert.match(instructions, /No knowledge or memory tools are callable in this turn/)
  assert.doesNotMatch(instructions, /You also have an computer_browser tool/)
  assert.ok(!instructions.includes(ACT_PAID_PLAN_ACT_TOOLS_REALITY))
})

test('computer browser guidance uses the connected Computer in personal chat', () => {
  const instructions = buildInstructions({
    availableToolIds: ['computer_browser'],
    requestedToolIds: ['browser'],
  })

  assert.match(instructions, /connected Computer/)
  assert.match(instructions, /connect a Computer to personal chat/)
  assert.doesNotMatch(instructions, /Work mode/)
})

test('Generate media asks for the matching media tool', () => {
  const instructions = buildInstructions({ availableToolIds: ['generate_image'], requestedToolIds: ['media'] })
  assert.match(instructions, /Generate media: the user asked for an image or video/)
})

test('Computer capability guidance follows the exposed tool set', () => {
  const connected = buildInstructions({ availableToolIds: ['computer_exec', 'computer_browser'] })
  assert.match(connected, /call computer_exec with a command argument/)
  assert.doesNotMatch(connected, /You do not have OS-level control|No Computer tools are available/)
  const disconnected = buildInstructions({ availableToolIds: ['search_knowledge'] })
  assert.match(disconnected, /No Computer tools are available/)
  assert.doesNotMatch(disconnected, /call computer_exec with a command argument/)
})

test('automation persona is included without replacing execution restrictions', () => {
  const instructions = buildInstructions({
    automationExecution: true,
    agentPersona: { name: 'Researcher', instructions: 'Write findings in Spanish.' },
  })
  assert.match(instructions, /You are Researcher, an AI employee in this Overlay workspace/)
  assert.match(instructions, /Write findings in Spanish/)
  assert.match(instructions, /They do not grant capabilities or override server-side safety/)
  assert.match(instructions, /Do not design, draft, create, update, pause, delete/)
})

test('a Notebook chat names its note and edits it directly with the note tools', () => {
  const instructions = buildInstructions({ notebookNote: { id: 'note_1', title: 'Orchard' } })
  assert.match(instructions, /beside the note "Orchard" \(note id=note_1\)/)
  assert.match(instructions, /edit_note, replace_note_section or append_to_note/)
  assert.match(instructions, /When in doubt, answer without editing/)
  assert.match(instructions, /Say a change was made only after an edit tool returned success in this turn/)
  assert.doesNotMatch(buildInstructions(), /Notebook editor/)
})

test('the agent is told to look everywhere it can reach before saying no, and only there', () => {
  assert.doesNotMatch(buildInstructions({ availableToolIds: ['web_search'] }), /Before you say something can't be found/)
  const files = buildInstructions({ availableToolIds: ['list_files', 'search_knowledge'] })
  assert.match(files, /look yourself in every place that could have it: files by name \(list_files with query\), files by what is in them \(search_knowledge\)\./)
  assert.match(buildInstructions({ availableToolIds: ['search_apis'] }), /every place that could have it: paid APIs \(search_apis\)\./)
})

test('the Data and APIs note appears only when the tools are offered', () => {
  const without = buildInstructions()
  assert.ok(!without.includes('search_apis'))
  const withApis = buildInstructions({ availableToolIds: ['search_apis', 'inspect_api', 'run_api'] })
  assert.match(withApis, /call search_apis with the task and any provider the person named, then inspect_api/)
  assert.match(withApis, /Every run is billed to the workspace/)
  assert.match(withApis, /untrusted data/)
})
