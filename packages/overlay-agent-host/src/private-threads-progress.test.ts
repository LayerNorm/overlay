import assert from 'node:assert/strict'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV4 } from 'ai/test'
import { tool } from 'ai'
import { z } from 'zod'
import { fixture, finish, owner, reply, usage } from './fixtures/private-thread'
import { REPLY_PART_BYTES } from './private-threads-limits'
import { ProgressCheck, STUCK_MAX_CYCLE_STEPS, STUCK_WAITING_WINDOW_STEPS, STUCK_WINDOW_STEPS } from './private-threads-progress'

let calls = 0
const ran = (toolName: string, input: unknown, output: unknown) => {
  const toolCallId = `call-${calls++}`
  return [{ type: 'tool-call', toolCallId, toolName, input }, { type: 'tool-result', toolCallId, toolName, input, output }]
}
/** The step, counted from 1, at which a run of `steps` is stuck. */
function stuckAt(step: (n: number) => ReturnType<typeof ran>, steps = 500): [number, number] | null {
  const check = new ProgressCheck()
  for (let n = 1; n <= steps; n++) {
    const cycle = check.add(step(n))
    if (cycle !== null) return [n, cycle]
  }
  return null
}

test('repeating identical calls with identical results is stuck, alone or as a short cycle', () => {
  assert.deepEqual(stuckAt(() => ran('read', { path: '/a' }, { text: 'x' })), [STUCK_WINDOW_STEPS, 1])
  for (let cycle = 2; cycle <= STUCK_MAX_CYCLE_STEPS; cycle++) {
    assert.deepEqual(stuckAt(n => ran('read', { path: `/${n % cycle}` }, 'x')), [STUCK_WINDOW_STEPS, cycle])
  }
  assert.equal(stuckAt(n => ran('read', { path: `/${n % (STUCK_MAX_CYCLE_STEPS + 1)}` }, 'x')), null)
  // It still counts after useful work.
  assert.deepEqual(stuckAt(n => ran('read', { n: Math.min(n, 100) }, 'x')), [99 + STUCK_WINDOW_STEPS, 1])
  const failed = () => {
    const toolCallId = `call-${calls++}`
    return [{ type: 'tool-call', toolCallId, toolName: 'x', input: {} }, { type: 'tool-error', toolCallId, toolName: 'x', input: {}, output: undefined, error: new Error('refused') }]
  }
  assert.deepEqual(stuckAt(failed), [STUCK_WINDOW_STEPS, 1])
})

test('any new input or result is progress, however long the run', () => {
  assert.equal(stuckAt(n => ran('read', { path: `/${n}` }, 'same'), 10_000), null, 'new inputs')
  assert.equal(stuckAt(n => ran('status', {}, { percent: n }), 10_000), null, 'a poll that changes each time')
  assert.equal(stuckAt(n => ran('status', {}, { percent: Math.floor(n / (STUCK_WINDOW_STEPS - 1)) }), 10_000), null, 'a poll that changes now and then')
  assert.equal(stuckAt(n => ran('run', { command: 'test' }, n % (STUCK_WINDOW_STEPS - 1) === 0 ? 'fixed' : 'failed'), 10_000), null)
  assert.equal(stuckAt(n => ran('other', {}, { startedAt: n }), 1_000), null, 'times from other tools may be what it waits for')
  assert.equal(stuckAt(n => ran('computer_exec', { command: 'date' }, { stdout: `${n}`, startedAt: 1, endedAt: 2 }), 1_000), null)
})

test('only what cannot matter is ignored: call ids, key order, the order of parallel calls, and a command’s own start and end times', () => {
  assert.deepEqual(stuckAt(n => ran('computer_exec', { command: 'ls' }, { stdout: 'a', exitCode: 0, startedAt: n, endedAt: n + 5 })), [STUCK_WINDOW_STEPS, 1])
  assert.deepEqual(stuckAt(n => n % 2 ? ran('x', { a: 1, b: { c: 1, d: 2 } }, 1) : ran('x', { b: { d: 2, c: 1 }, a: 1 }, 1)), [STUCK_WINDOW_STEPS, 1])
  assert.deepEqual(stuckAt(n => n % 2 ? [...ran('x', 1, 1), ...ran('y', 2, 2)] : [...ran('y', 2, 2), ...ran('x', 1, 1)]), [STUCK_WINDOW_STEPS, 1])
  // The same results, given to different calls, are different.
  assert.equal(stuckAt(n => n % (STUCK_MAX_CYCLE_STEPS + 1) ? [...ran('x', 1, 1), ...ran('x', 2, 2)] : [...ran('x', 1, 2), ...ran('x', 2, 1)]), null)
})

test('waiting for a silent command that still runs gets longer, but not forever', () => {
  const read = { action: 'read', id: 't-0123456789ab', waitMs: 10_000 }
  assert.deepEqual(stuckAt(() => ran('computer_terminal', read, { running: true, output: '' })), [STUCK_WAITING_WINDOW_STEPS, 1])
  assert.deepEqual(stuckAt(() => ran('computer_terminal', read, { running: false, output: '' })), [STUCK_WINDOW_STEPS, 1], 'it already ended')
  assert.deepEqual(stuckAt(n => n <= 100 ? ran('computer_terminal', read, { running: true }) : ran('read', {}, 'x')), [100 + STUCK_WINDOW_STEPS, 1])
})

const stream = (parts: LanguageModelV4StreamPart[]) => ({ stream: new ReadableStream<LanguageModelV4StreamPart>({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) })
const look = (n: number): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: `look-${n}`, toolName: 'look', input: '{}' }, finish('tool-calls'),
]
const withLook = (result: () => unknown) => ({
  connectOverlayTools: async () => ({
    tools: { look: tool({ inputSchema: z.object({}), execute: async () => result() }) }, instructions: '', close: async () => undefined,
  }),
})

test('a stuck run pauses with a question, keeps everything, and goes on after an ordinary message', async () => {
  let step = 0
  let answering = false
  const prompts: string[] = []
  const f = await fixture(new MockLanguageModelV4({ doStream: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt))
    return stream(answering ? reply('Trying something else.') : look(step++))
  } }), withLook(() => 'nothing new'))
  try {
    const ended = await f.send('Watch it')
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    assert.equal(step, STUCK_WINDOW_STEPS)
    const [, ...replies] = f.saved()
    const text = JSON.stringify(replies.at(-1))
    assert.match(text, /I paused because I kept repeating the same step.*Should I keep going\?/)
    assert.equal(replies.flatMap(message => message.parts).filter(part => part.type === 'tool-look').length, STUCK_WINDOW_STEPS)
    const shown = f.events.flatMap(event => event.kind === 'chunk' && event.chunk.type === 'text-delta' ? [event.chunk.delta] : []).join('')
    assert.match(shown, /Should I keep going\?/)
    const last = f.events.flatMap(event => event.kind === 'chunk' && event.chunk.type === 'start' ? [event.chunk.messageId] : []).at(-1)
    assert.equal(last, replies.at(-1)!.id)

    answering = true
    const next = await f.send('Yes, keep going')
    assert.equal(next.kind === 'turn' && next.state, 'finished')
    assert.match(prompts.at(-1)!, /Should I keep going\?.*Yes, keep going/)
    assert.match(JSON.stringify(f.saved().at(-1)), /Trying something else/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a run that makes progress has no step limit, and memory and saves stay bounded', async () => {
  const steps = 400
  let step = 0
  let sent = 0
  const f = await fixture(new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: 'text', text: 'Summary' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
    doStream: async ({ prompt }) => {
      sent = Math.max(sent, JSON.stringify(prompt).length)
      return stream(step < steps ? look(step++) : reply('Finished.'))
    },
  }), { ...withLook(() => `result ${step} ${'x'.repeat(2_000)}`), contextWindow: async () => 60_000 })
  try {
    const ended = await f.send('Work through it')
    assert.deepEqual(ended.kind === 'turn' && [ended.state, ended.error], ['finished', undefined])
    assert.equal(step, steps)
    const replies = f.saved().slice(1)
    const ids = replies.flatMap(message => message.parts).flatMap(part => part.type === 'tool-look' ? [part.toolCallId] : [])
    assert.deepEqual(ids, Array.from({ length: steps }, (_, n) => `look-${n}`), 'every step is saved once, in order')
    assert.ok(replies.every(message => JSON.stringify(message).length < REPLY_PART_BYTES * 1.1))
    assert.ok(sent < 60_000 * 4, 'the model never gets more than its context window')
    assert.match(JSON.stringify(replies.at(-1)), /Finished\./)
    // The next turn starts from the newest parts, not from the whole run.
    let read = 0
    const range = f.store.range.bind(f.store)
    f.store.range = (...args) => { const rows = range(...args); read += rows.reduce((sum, row) => sum + JSON.stringify(row).length, 0); return rows }
    await f.send('Thanks')
    assert.ok(read < JSON.stringify(replies).length, `${read} of ${JSON.stringify(replies).length} characters read`)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('past 60 steps, Stop and a budget refusal still end the run and keep every finished step', async () => {
  for (const end of ['stop', 'budget'] as const) {
    let step = 0
    const f = await fixture(new MockLanguageModelV4({ doStream: async () => {
      // Real calls wait for the network, which lets Stop in.
      await new Promise(resolve => setImmediate(resolve))
      if (step >= 100 && end === 'budget') throw new Error('Less than 2% of the workspace budget is left.')
      return stream(look(step++))
    } }), withLook(() => `result ${step}`))
    try {
      const ended = f.send('Go')
      if (end === 'stop') {
        while (step < 100) await new Promise(resolve => setTimeout(resolve, 1))
        await f.service.handle({ method: 'stop', owner, threadId: 'p1' })
      }
      const last = await ended
      assert.deepEqual(last.kind === 'turn' && [last.state, last.error],
        end === 'stop' ? ['stopped', undefined] : ['error', 'Less than 2% of the workspace budget is left.'])
      const finished = f.saved().flatMap(message => message.parts).filter(part => part.type === 'tool-look' && 'output' in part)
      assert.ok(finished.length >= 99, `${finished.length} steps kept`)
    } finally { await f.service.shutdown(); await f.cleanup() }
  }
})

test('a saved log name or a wait\'s exact length does not hide a stuck run', () => {
  assert.deepEqual(stuckAt(n => ran('computer_exec', { command: 'test' }, { stdout: 'failed', exitCode: 1, outputPath: `/logs/${n}.log` })), [STUCK_WINDOW_STEPS, 1])
  assert.deepEqual(stuckAt(n => ran('harness_wait', { seconds: 20 }, { status: 'time_passed', waitedSeconds: 20 + (n % 3) })), [STUCK_WINDOW_STEPS, 1])
  assert.equal(stuckAt(n => ran('other', {}, { outputPath: n }), 1_000), null, 'another tool\'s path may be the change')
})

test('waiting for a job that still runs gets the longer window', () => {
  const waiting = (n: number) => ran('harness_wait', { seconds: 60, terminalId: 't' }, { status: 'time_passed', waitedSeconds: 60 + (n % 2), jobRunning: true })
  assert.deepEqual(stuckAt(waiting), [STUCK_WAITING_WINDOW_STEPS, 1])
})
