import assert from 'node:assert/strict'
import test from 'node:test'
import type { StepResult, ToolSet } from 'ai'
import { describeToolCall } from '@overlay/chat-core'
import { assistantAnswerCut, assistantPartsIncomplete, markEarlierOmitted, buildAssistantPersistenceFromSteps, compactAssistantPersistenceForConvex } from './persist-assistant-turn'
import { summarizeToolResultForTranscript } from '@/shared/tools/tool-result-summary'
import { MAX_PERSISTED_TOOL_ERROR_CHARS, reconcileToolInvocationOutcomes } from './tool-outcomes'

test('long transcript compaction preserves the latest answer and is repeatable', () => {
  const tools = Array.from({ length: 100 }, (_, index) => ({
    type: 'tool-invocation', toolInvocation: { toolCallId: `call-${index}`, toolName: 'read_note',
      state: 'output-available', toolInput: {}, toolOutput: { ok: true } },
  }))
  const answer = { type: 'text', text: 'All 35 numbered lines appear exactly once.' }
  const saved = compactAssistantPersistenceForConvex({ content: answer.text, parts: [...tools, answer] })
  assert.equal(saved.parts.length, 81)
  assert.deepEqual(saved.parts.at(-1), answer)
  assert.equal(saved.parts[0].storageOmittedParts, 21)
  assert.equal((saved.parts.at(-2)?.toolInvocation as { toolCallId: string }).toolCallId, 'call-99')
  assert.deepEqual(compactAssistantPersistenceForConvex(saved), saved)
})

test('long transcript text budgets reserve space for the latest answer', () => {
  const answer = { type: 'text', text: 'Final answer remains available.' }
  const saved = compactAssistantPersistenceForConvex({
    content: `${'Older narration. '.repeat(12_000)}${answer.text}`,
    parts: [...Array.from({ length: 10 }, () => ({ type: 'reasoning', text: 'x'.repeat(24_000) })), answer],
  })
  assert.deepEqual(saved.parts.at(-1), answer)
  assert.ok(saved.content.endsWith(answer.text))
  assert.ok(saved.content.length < 160_100)
  assert.ok(saved.parts.reduce((total, part) => total + String(part.text ?? '').length, 0) < 181_000)
})

test('a long answer joined from several model calls keeps up to the whole part-text budget', () => {
  const answer = { type: 'text', text: `${'1. An item that continues across model calls. '.repeat(3_000)}End.` }
  const saved = compactAssistantPersistenceForConvex({ content: answer.text, parts: [answer] })
  assert.deepEqual(saved.parts.at(-1), answer)
  const huge = { type: 'text', text: 'y'.repeat(200_000) }
  const capped = compactAssistantPersistenceForConvex({ content: 'y', parts: [huge] })
  const text = String(capped.parts.at(-1)?.text)
  assert.ok(text.startsWith('y'.repeat(180_000)))
  assert.ok(text.endsWith('[truncated 20000 chars for storage]'))
})

test('completion preserves ordered SDK text, reasoning and tool calls across steps', () => {
  const firstCall = { type: 'tool-call', toolCallId: 'list', toolName: 'list_notes', input: {} }
  const secondCall = { type: 'tool-call', toolCallId: 'read', toolName: 'read_note', input: { id: 'note-1' } }
  const steps = [
    {
      text: 'Checking now. Found a note.',
      reasoningText: 'Inspect the workspace.',
      toolCalls: [firstCall, secondCall],
      toolResults: [{ toolCallId: 'list', output: { ids: ['note-1'] } }],
      content: [
        { type: 'reasoning', text: 'Inspect the workspace.' },
        { type: 'text', text: 'Checking now.' },
        firstCall,
        { type: 'text', text: 'Found a note.' },
        secondCall,
      ],
    },
    {
      text: 'Check complete.',
      toolCalls: [],
      toolResults: [{ toolCallId: 'read', output: { text: 'Synthetic note' } }],
      content: [{ type: 'text', text: 'Check complete.' }],
    },
  ] as unknown as StepResult<ToolSet>[]

  const saved = compactAssistantPersistenceForConvex(buildAssistantPersistenceFromSteps(steps, 'fallback'))
  assert.deepEqual(saved.parts.map((part) => part.type), [
    'reasoning', 'text', 'tool-invocation', 'text', 'tool-invocation', 'text',
  ])
  assert.deepEqual(saved.parts.filter((part) => part.type === 'text').map((part) => part.text), [
    'Checking now.', 'Found a note.', 'Check complete.',
  ])
  assert.equal(saved.content, 'Checking now. Found a note.\n\nCheck complete.')
  assert.deepEqual(saved.parts[4]?.toolInvocation, {
    toolCallId: 'read', toolName: 'read_note', state: 'output-available',
    toolInput: { id: 'note-1' }, toolOutput: { text: 'Synthetic note' },
  })
})

test('legacy steps without ordered content retain their transcript and fallback text', () => {
  const steps = [{
    text: 'Done.',
    reasoningText: 'Check notes.',
    toolCalls: [{ toolCallId: 'list', toolName: 'list_notes', input: {} }],
    toolResults: [{ toolCallId: 'list', output: [] }],
  }] as unknown as StepResult<ToolSet>[]
  const saved = buildAssistantPersistenceFromSteps(steps, 'fallback')
  assert.deepEqual(saved.parts.map((part) => part.type), ['reasoning', 'tool-invocation', 'text'])
  assert.deepEqual(buildAssistantPersistenceFromSteps(undefined, 'Partial response'), {
    content: 'Partial response', parts: [{ type: 'text', text: 'Partial response' }],
  })
})

test('invalid names, malformed arguments, and thrown calls persist terminal errors', () => {
  const saved = buildAssistantPersistenceFromSteps([
    {
      text: '',
      toolCalls: [{
        toolCallId: 'bad-name',
        toolName: 'computer_bash',
        input: { command: 'pwd' },
        invalid: true,
        error: new Error('No such tool: computer_bash'),
      }, {
        toolCallId: 'bad-input',
        toolName: 'computer_exec',
        input: {},
        invalid: true,
        error: new Error('Input validation failed: command is required'),
      }],
      toolResults: [],
      content: [{
        type: 'tool-call',
        toolCallId: 'bad-name',
        toolName: 'computer_bash',
        input: { command: 'pwd' },
        invalid: true,
        error: new Error('No such tool: computer_bash'),
      }, {
        type: 'tool-call',
        toolCallId: 'bad-input',
        toolName: 'computer_exec',
        input: {},
        invalid: true,
        error: new Error('Input validation failed: command is required'),
      }],
    },
    {
      text: '',
      toolCalls: [{
        toolCallId: 'thrown',
        toolName: 'computer_exec',
        input: { command: 'pwd' },
      }],
      toolResults: [],
      content: [{
        type: 'tool-call',
        toolCallId: 'thrown',
        toolName: 'computer_exec',
        input: { command: 'pwd' },
      }, {
        type: 'tool-error',
        toolCallId: 'thrown',
        toolName: 'computer_exec',
        input: { command: 'pwd' },
        error: new Error('computer unavailable'),
      }],
    },
  ] as unknown as StepResult<ToolSet>[], '')
  const invocations = saved.parts
    .filter((part) => part.type === 'tool-invocation')
    .map((part) => part.toolInvocation as Record<string, unknown>)

  assert.deepEqual(invocations.map((invocation) => invocation.state), ['output-error', 'output-error', 'output-error'])
  assert.match(String((invocations[0]!.toolOutput as Record<string, unknown>).error), /No such tool/)
  assert.match(String((invocations[1]!.toolOutput as Record<string, unknown>).error), /Input validation failed/)
  assert.match(String((invocations[2]!.toolOutput as Record<string, unknown>).error), /computer unavailable/)
  assert.match(saved.content, /No such tool|Input validation failed|computer unavailable/)
})

test('falsey tool outputs remain successful terminal results', () => {
  const saved = buildAssistantPersistenceFromSteps([
    {
      text: '',
      toolCalls: [{ toolCallId: 'null', toolName: 'probe', input: {} }],
      toolResults: [{ toolCallId: 'null', toolName: 'probe', input: {}, output: null }],
      content: [{ type: 'tool-call', toolCallId: 'null', toolName: 'probe', input: {} }],
    },
    {
      text: '',
      toolCalls: [{ toolCallId: 'false', toolName: 'probe', input: {} }],
      toolResults: [{ toolCallId: 'false', toolName: 'probe', input: {}, output: false }],
      content: [{ type: 'tool-call', toolCallId: 'false', toolName: 'probe', input: {} }],
    },
  ] as unknown as StepResult<ToolSet>[], '')
  const invocations = saved.parts
    .filter((part) => part.type === 'tool-invocation')
    .map((part) => part.toolInvocation as Record<string, unknown>)

  assert.deepEqual(invocations.map((invocation) => invocation.state), ['output-available', 'output-available'])
  assert.equal((invocations[0] as Record<string, unknown>).toolOutput, null)
  assert.equal((invocations[1] as Record<string, unknown>).toolOutput, false)
})

test('null error metadata stays successful and structured failures retain their fields', () => {
  const saved = buildAssistantPersistenceFromSteps([
    {
      text: '',
      toolCalls: [
        { toolCallId: 'success', toolName: 'computer_exec', input: { command: 'printf ok' } },
        { toolCallId: 'failure', toolName: 'computer_exec', input: { command: 'false' } },
      ],
      toolResults: [
        {
          toolCallId: 'success',
          output: {
            success: true,
            error: null,
            stdout: 'ok',
            stderr: '',
            exitCode: 0,
          },
        },
        {
          toolCallId: 'failure',
          output: {
            success: false,
            error: null,
            exitCode: 1,
            stdout: '',
            stderr: 'command failed',
            details: { signal: null },
          },
        },
      ],
      content: [
        { type: 'tool-call', toolCallId: 'success', toolName: 'computer_exec', input: { command: 'printf ok' } },
        { type: 'tool-call', toolCallId: 'failure', toolName: 'computer_exec', input: { command: 'false' } },
      ],
    },
  ] as unknown as StepResult<ToolSet>[], '')
  const invocations = saved.parts
    .filter((part) => part.type === 'tool-invocation')
    .map((part) => part.toolInvocation as Record<string, unknown>)

  assert.equal(invocations[0]?.state, 'output-available')
  assert.deepEqual(invocations[0]?.toolOutput, {
    success: true,
    error: null,
    stdout: 'ok',
    stderr: '',
    exitCode: 0,
  })
  assert.equal(invocations[1]?.state, 'output-error')
  assert.deepEqual(invocations[1]?.toolOutput, {
    success: false,
    error: 'The tool returned success:false.',
    exitCode: 1,
    stdout: '',
    stderr: 'command failed',
    details: { signal: null },
  })
})

test('failure summaries win over success-specific web prose', () => {
  assert.equal(
    summarizeToolResultForTranscript({
      toolName: 'web_search',
      toolInput: { query: 'Overlay' },
      toolOutput: { success: false, error: 'search backend unavailable' },
      state: 'output-available',
    }),
    'search backend unavailable',
  )
})

test('an answered question is remembered as what was asked and answered', () => {
  assert.equal(summarizeToolResultForTranscript({
    toolName: 'harness_report_blocker', state: 'output-available',
    toolInput: { questions: [{ prompt: 'Which currency?' }] }, toolOutput: { answer: 'Euros' },
  }), 'I asked: Which currency?\nThey answered: Euros')
})

test('pending web requests do not claim search completion and denied calls stay denied', () => {
  assert.equal(
    summarizeToolResultForTranscript({
      toolName: 'web_search',
      toolInput: { query: 'Overlay' },
      toolOutput: { provider: 'search-provider' },
      state: 'pending',
    }),
    null,
  )
  assert.equal(
    summarizeToolResultForTranscript({
      toolName: 'web_search',
      toolInput: { query: 'Overlay' },
      state: 'input-available',
    }),
    null,
  )
  assert.equal(
    summarizeToolResultForTranscript({
      toolName: 'web_search',
      toolInput: { query: 'Overlay' },
      state: 'output-denied',
    }),
    'The web_search tool was denied.',
  )
})

test('unfinished local calls fail while provider calls and pending approvals keep their identity', () => {
  const saved = buildAssistantPersistenceFromSteps([{
    text: '',
    toolCalls: [
      { toolCallId: 'missing', toolName: 'computer_exec', input: {} },
      { toolCallId: 'provider', toolName: 'provider_tool', input: {}, providerExecuted: true },
    ],
    toolResults: [],
    content: [
      { type: 'tool-call', toolCallId: 'missing', toolName: 'computer_exec', input: {} },
      { type: 'tool-call', toolCallId: 'provider', toolName: 'provider_tool', input: {}, providerExecuted: true },
      {
        type: 'tool-approval-request',
        approvalId: 'approval-1',
        toolCall: { toolCallId: 'approval-call', toolName: 'send_message', input: { text: 'hello' } },
      },
    ],
  }] as unknown as StepResult<ToolSet>[], '')
  const invocations = saved.parts
    .filter((part) => part.type === 'tool-invocation')
    .map((part) => part.toolInvocation as Record<string, unknown>)

  assert.equal(invocations[0]?.state, 'output-error')
  assert.match(String((invocations[0]?.toolOutput as Record<string, unknown>).error), /without an execution result/)
  assert.equal(invocations[1]?.state, 'input-available')
  assert.equal(invocations[1]?.providerExecuted, true)
  assert.equal(invocations[2]?.state, 'input-available')
  assert.equal(invocations[2]?.approvalId, 'approval-1')
  assert.equal(invocations[2]?.approvalStatus, 'requested')
})

test('tool outcome reconciliation upgrades only provisional outcomes and preserves settled parts', () => {
  const fallback = { success: false, error: 'The tool call ended without an execution result.' }
  const settled = {
    content: 'Starting the computer task.',
    parts: [
      { id: 'text-id', type: 'text', text: 'Starting the computer task.' },
      { id: 'call-id', type: 'tool-invocation', toolInvocation: {
        toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-error',
        toolInput: { command: 'printf ok' }, toolOutput: fallback,
      } },
    ],
  }
  const observed = {
    content: 'A duplicate narrative must not replace settled text.',
    parts: [{ type: 'tool-invocation', toolInvocation: {
      toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-available',
      toolInput: { command: 'different input' }, toolOutput: { success: true, stdout: 'ok' },
    } }],
  }
  const reconciled = reconcileToolInvocationOutcomes(settled, observed)
  assert.equal(reconciled.changed, true)
  assert.equal(reconciled.persistence.content, settled.content)
  assert.deepEqual(reconciled.persistence.parts.map(part => part.id), ['text-id', 'call-id'])
  assert.equal(reconciled.persistence.parts.length, settled.parts.length)
  assert.deepEqual(reconciled.persistence.parts[1]?.toolInvocation, {
    toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-available',
    toolInput: { command: 'printf ok' }, toolOutput: { success: true, stdout: 'ok' },
  })
})

test('tool outcome reconciliation keeps real errors, denials and missing or pending outcomes unchanged', () => {
  const success = { content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-available', toolOutput: { success: true },
  } }] }
  const preserved = [
    { state: 'output-error', toolOutput: { success: false, error: 'The command failed.' } },
    { state: 'output-denied', toolOutput: { success: false, error: 'The approval was denied.' }, approvalStatus: 'denied' },
  ]
  for (const invocation of preserved) {
    const early = { content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
      toolCallId: 'call-1', toolName: 'computer_exec', ...invocation,
    } }] }
    const result = reconcileToolInvocationOutcomes(early, success)
    assert.equal(result.changed, false)
    assert.deepEqual(result.persistence, early)
  }
  const pending = { content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'call-1', toolName: 'computer_exec', state: 'input-available',
    approvalStatus: 'requested', approvalId: 'approval-1',
  } }] }
  const pendingWithoutResult = reconcileToolInvocationOutcomes(pending, pending)
  assert.equal(pendingWithoutResult.changed, false)
  assert.deepEqual(pendingWithoutResult.persistence, pending)
  assert.equal(reconcileToolInvocationOutcomes(pending, success).changed, true)
  const missing = { content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-error',
    toolOutput: { success: false, error: 'The tool call ended without an execution result.' },
  } }] }
  const stillMissing = reconcileToolInvocationOutcomes(missing, missing)
  assert.equal(stillMissing.changed, false)
  assert.equal((stillMissing.persistence.parts[0]?.toolInvocation as { state: string }).state, 'output-error')
  const actualError = reconcileToolInvocationOutcomes(missing, {
    content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
      toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-error',
      toolOutput: { success: false, error: 'Command exited with status 2.' },
    } }],
  })
  assert.equal((actualError.persistence.parts[0]?.toolInvocation as { state: string }).state, 'output-error')
  assert.deepEqual(
    (actualError.persistence.parts[0]?.toolInvocation as { toolOutput: unknown }).toolOutput,
    { success: false, error: 'Command exited with status 2.' },
  )
  const denied = reconcileToolInvocationOutcomes(missing, {
    content: '', parts: [{ type: 'tool-invocation', toolInvocation: {
      toolCallId: 'call-1', toolName: 'computer_exec', state: 'output-denied',
      approvalStatus: 'denied', toolOutput: { success: false, error: 'Denied.' },
    } }],
  })
  assert.equal((denied.persistence.parts[0]?.toolInvocation as { state: string }).state, 'output-denied')
})

test('persisted tool error text stays within its size bound', () => {
  const saved = buildAssistantPersistenceFromSteps([{
    text: '',
    toolCalls: [{ toolCallId: 'long-error', toolName: 'computer_exec', input: {} }],
    toolResults: [],
    content: [{
      type: 'tool-call',
      toolCallId: 'long-error',
      toolName: 'computer_exec',
      input: {},
    }, {
      type: 'tool-error',
      toolCallId: 'long-error',
      toolName: 'computer_exec',
      input: {},
      error: 'x'.repeat(MAX_PERSISTED_TOOL_ERROR_CHARS + 100),
    }],
  }] as unknown as StepResult<ToolSet>[], '')
  const invocation = saved.parts.find((part) => part.type === 'tool-invocation')!
    .toolInvocation as Record<string, unknown>
  const output = invocation.toolOutput as Record<string, unknown>

  assert.equal(invocation.state, 'output-error')
  assert.equal(String(output.error).length <= MAX_PERSISTED_TOOL_ERROR_CHARS, true)
})

test('compacting a large tool output again leaves it unchanged, however many save stages run', () => {
  const big = { success: true, rows: Array.from({ length: 400 }, (_, i) => ({ id: i, url: `https://x.test/${i}?sig=a/b"c` })) }
  const part = (toolOutput: unknown, toolInput: unknown = { query: 'q'.repeat(9_000) }) => ({
    type: 'tool-invocation',
    toolInvocation: { toolCallId: 'call-1', toolName: 'run_api', state: 'output-available', toolInput, toolOutput },
  })
  const once = compactAssistantPersistenceForConvex({ content: 'done', parts: [part(big), { type: 'text', text: 'done' }] })
  let current = once
  for (let pass = 0; pass < 5; pass++) current = compactAssistantPersistenceForConvex(current)
  assert.deepEqual(current, once)
  const stored = (once.parts[0].toolInvocation as { toolOutput: { truncated: boolean; summary: string } }).toolOutput
  assert.equal(stored.truncated, true)
  assert.ok(stored.summary.startsWith('{"success":true,"rows":[{"id":0,'), 'the summary holds the real result, not another wrapper')
  assert.equal(stored.summary.match(/chars for storage\]/g)?.length, 1)
  const input = (once.parts[0].toolInvocation as { toolInput: { summary: string } }).toolInput
  assert.equal(input.summary.match(/chars for storage\]/g)?.length, 1)
})

test('a long command result keeps both ends, its exit code and its log path, however many save stages run', () => {
  for (const line of ['ok line\n', '"\\\u0001\n']) {
    const toolOutput = {
      success: false, exitCode: 3, stdout: `FIRST\n${line.repeat(6_000)}1 test failed`, stderr: 'oops',
      truncated: true, outputPath: '/tmp/overlay-computer/command-output/a.log',
    }
    const part = { type: 'tool-invocation', toolInvocation: { toolCallId: 'c', toolName: 'computer_exec', state: 'output-available', toolInput: {}, toolOutput } }
    const once = compactAssistantPersistenceForConvex({ content: 'ok', parts: [part, { type: 'text', text: 'ok' }] })
    assert.deepEqual(compactAssistantPersistenceForConvex(once), once)
    const stored = (once.parts[0].toolInvocation as { toolOutput: typeof toolOutput }).toolOutput
    assert.ok(stored.stdout.startsWith('FIRST') && stored.stdout.endsWith('1 test failed'))
    assert.deepEqual([stored.exitCode, stored.stderr, stored.outputPath], [3, 'oops', toolOutput.outputPath])
    assert.ok(JSON.stringify(stored).length <= 4_000)
    assert.equal(assistantPartsIncomplete(once.parts), false, 'nothing its row shows is missing')
  }
})

test('a long string tool output is cut once', () => {
  const part = { type: 'tool-invocation', toolInvocation: { toolCallId: 'c', toolName: 'computer_exec', state: 'output-available', toolInput: {}, toolOutput: 'x'.repeat(10_000) } }
  const once = compactAssistantPersistenceForConvex({ content: 'ok', parts: [part, { type: 'text', text: 'ok' }] })
  const twice = compactAssistantPersistenceForConvex(once)
  assert.deepEqual(twice, once)
  assert.match((once.parts[0].toolInvocation as { toolOutput: string }).toolOutput, /\n\n\[truncated 6000 chars for storage\]$/)
})

test('a compacted web search output keeps its sources and stays put when compacted again', () => {
  const results = Array.from({ length: 30 }, (_, i) => ({ url: `https://site${i}.test/page`, title: `Page ${i}`, content: 'c'.repeat(400) }))
  const part = { type: 'tool-invocation', toolInvocation: { toolCallId: 'w', toolName: 'web_search', state: 'output-available', toolInput: { query: 'q' }, toolOutput: { query: 'q', results } } }
  const once = compactAssistantPersistenceForConvex({ content: 'ok', parts: [part, { type: 'text', text: 'ok' }] })
  const output = (once.parts[0].toolInvocation as { toolOutput: { truncated: boolean; sources: unknown[] } }).toolOutput
  assert.equal(output.truncated, true)
  assert.ok(output.sources.length > 0)
  assert.deepEqual(compactAssistantPersistenceForConvex(once), once)
})

test('a tool output that merely looks compacted but is not is still capped', () => {
  const lookalike = { truncated: true, summary: 'y'.repeat(9_000) }
  const part = { type: 'tool-invocation', toolInvocation: { toolCallId: 'l', toolName: 'x', state: 'output-available', toolInput: {}, toolOutput: lookalike } }
  const saved = compactAssistantPersistenceForConvex({ content: 'ok', parts: [part, { type: 'text', text: 'ok' }] })
  const output = (saved.parts[0].toolInvocation as { toolOutput: { summary: string } }).toolOutput
  assert.ok(JSON.stringify(output).length < 4_200)
})

test('a shortened tool value keeps the details its row, card and line totals show', () => {
  const call = (toolName: string, toolInput: unknown, toolOutput: unknown) => ({
    type: 'tool-invocation', toolInvocation: { toolCallId: toolName, toolName, state: 'output-available', toolInput, toolOutput },
  })
  const long = 'line\n'.repeat(4_000)
  const full = [
    call('computer_write_file', { path: '/w/report.md', contents: long }, { success: true, created: true }),
    call('get_note', { noteId: 'n1' }, { success: true, note: { url: '/app/notes?id=n1&scope=personal', content: long } }),
    call('run_api', { provider: 'apollo', endpoint: '/search', body: long }, { success: true, chargedUsd: 0.12, files: [{ fileId: 'f1', text: long }, { fileId: 'f2' }], raw: long }),
    call('generate_image', { prompt: long }, { success: true, outputId: 'img1', truncated: 'not ours', base64: long }),
  ]
  const compact = (parts: typeof full) => compactAssistantPersistenceForConvex({ content: 'x', parts: structuredClone(parts) }).parts
  const saved = compact(full)
  const view = (parts: unknown[]) => parts.map((part) => {
    const { toolName, toolInput, toolOutput } = (part as (typeof full)[number]).toolInvocation
    return describeToolCall(toolName, toolInput as Record<string, unknown>, toolOutput, 'complete')
  })
  assert.deepEqual(view(saved), view(full))
  assert.equal(view(saved)[0]?.added, 4_000)
  const outputOf = (index: number) => (saved[index] as { toolInvocation: { toolOutput: Record<string, unknown> } }).toolInvocation.toolOutput
  assert.deepEqual(outputOf(1).note, { url: '/app/notes?id=n1&scope=personal' })
  assert.deepEqual(outputOf(2).files, [{ fileId: 'f1' }, { fileId: 'f2' }])
  assert.equal(outputOf(3).truncated, true)
  for (const part of saved) {
    const { toolInput, toolOutput } = (part as (typeof full)[number]).toolInvocation
    for (const value of [toolInput, toolOutput] as Array<Record<string, unknown>>) {
      // The kept details and the text share the 4,000 characters; the marker that says it was cut is extra.
      const { summary, ...details } = value
      assert.ok(JSON.stringify(details).length + String(summary ?? '').length < 4_100)
    }
  }
  // Every save stage runs this again, so a second pass must change nothing.
  assert.deepEqual(compact(saved as typeof full), saved)
  assert.equal(assistantPartsIncomplete(saved), false)
})

test('only a reply missing steps, text or row details needs its full trace', () => {
  const marker = '\n\n[truncated 900 chars for storage]'
  const tool = (toolInput: unknown) => ({ type: 'tool-invocation', toolInvocation: { toolName: 'x', toolInput } })
  assert.equal(assistantPartsIncomplete(undefined), false)
  assert.equal(assistantPartsIncomplete([{ type: 'text', text: 'All here.' }, tool({ path: 'a' })]), false)
  assert.equal(assistantPartsIncomplete([{ type: 'text', text: '[3 additional assistant parts omitted for storage]', storageOmittedParts: 3 }]), true)
  assert.equal(assistantPartsIncomplete([{ type: 'text', text: `Cut${marker}` }]), true)
  assert.equal(assistantPartsIncomplete([tool({ truncated: true, summary: `{"path":"a"${marker}` })]), true)
})

test('steps left out before the saved ones are marked once, and saving again keeps the mark', () => {
  const parts = [{ type: 'text', text: 'Answer.' }]
  const marked = markEarlierOmitted(parts)
  assert.equal(assistantPartsIncomplete(marked), true)
  assert.equal(markEarlierOmitted(marked), marked)
  assert.deepEqual(compactAssistantPersistenceForConvex({ content: 'Answer.', parts: marked }).parts, marked)
})

test('only a cut answer counts as cut, however its start or end was removed', () => {
  const says = (text: string) => ({ type: 'text', text })
  assert.equal(assistantAnswerCut(undefined), false)
  assert.equal(assistantAnswerCut([says('[earlier text omitted]\n\nnarration'), says('Whole answer.')]), false)
  for (const cut of ['[earlier text omitted]\n\nthe end', '[earlier transcript content omitted]\n\nthe end',
    '[Earlier text stored in full trace]\n\nthe end', 'the start\n\n[truncated 12 chars for storage]']) {
    assert.equal(assistantAnswerCut([says('Narration.'), says(cut), { type: 'tool-invocation' }]), true, cut)
    assert.equal(assistantPartsIncomplete([says(cut)]), true, cut)
  }
})

test('tool values with keys Convex rejects are saved with those keys escaped', async () => {
  const { convexToJson } = await import('convex/values')
  const schema = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    properties: { q: { $ref: '#/$defs/query' }, 'café': { type: 'string' } },
    $defs: { query: { type: 'string' } },
  }
  const parts = [
    { type: 'tool-invocation', toolInvocation: { toolCallId: 'small', toolName: 'inspect_api', state: 'output-available', toolInput: { provider: 'apollo' }, toolOutput: { success: true, input: { body: schema } } } },
    { type: 'tool-invocation', toolInvocation: { toolCallId: 'large', toolName: 'inspect_api', state: 'output-available', toolInput: { provider: 'apollo' }, toolOutput: { $schema: 'x', notes: 'n'.repeat(10_000), input: { body: schema } } } },
    { type: 'data', dataType: 'other', data: { $id: 'kept' } },
  ]
  const { parts: stored } = compactAssistantPersistenceForConvex({ content: '', parts })
  // Convex's own check: throws on a `$` key or a non-ASCII field name.
  assert.doesNotThrow(() => convexToJson(stored as never))
  const small = (stored[0]!.toolInvocation as { toolOutput: { input: { body: Record<string, unknown> } } }).toolOutput.input.body
  assert.equal(small['\\$schema'], 'http://json-schema.org/draft-07/schema#')
  assert.deepEqual(Object.keys(small.properties as object), ['q', 'caf\\u00e9'])
  assert.deepEqual(compactAssistantPersistenceForConvex({ content: '', parts: stored }).parts, stored)
})
