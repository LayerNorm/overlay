import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV4 } from 'ai/test'
import { fixture, finish, owner, reply, usage } from './fixtures/private-thread'
import { globalTypeScriptErrors, parseEslint, parseTypeScript } from './local-tools-diagnostics'
import { LocalToolExecutor } from './local-tools'
import { TurnCheckpoint, checkpointsRoot, latestCheckpoint, undoCheckpoint } from './private-threads-checkpoints'

const hasRg = spawnSync('rg', ['--version']).status === 0
const posix = process.platform !== 'win32'

const stream = (parts: LanguageModelV4StreamPart[]) => ({
  stream: new ReadableStream<LanguageModelV4StreamPart>({ start(controller) { parts.forEach(part => controller.enqueue(part)); controller.close() } }),
})
const call = (id: string, toolName: string, input: unknown): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) }, finish('tool-calls'),
]
/** The main loop streams; titles and explorers generate. */
function model(steps: LanguageModelV4StreamPart[][], generate: (prompt: string) => { text?: string; toolCall?: { name: string; input: unknown } }) {
  let index = 0
  let calls = 0
  return new MockLanguageModelV4({
    doStream: async () => stream(steps[Math.min(index++, steps.length - 1)]!),
    doGenerate: async ({ prompt }) => {
      const result = generate(JSON.stringify(prompt))
      if (result.toolCall) {
        return {
          content: [{ type: 'tool-call', toolCallId: `x${++calls}`, toolName: result.toolCall.name, input: JSON.stringify(result.toolCall.input) }],
          finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage, warnings: [],
        }
      }
      return { content: [{ type: 'text', text: result.text ?? 'Title' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }
    },
  })
}

function toolOutputs(saved: { parts: unknown[] }[], name: string): Record<string, unknown>[] {
  return saved.flatMap(message => message.parts)
    .filter((part): part is { type: string; output: Record<string, unknown> } => (part as { type?: string }).type === `tool-${name}`)
    .map(part => part.output)
}

test('computer_search finds lines and lists files without approval, inside the folder only', { skip: !hasRg || !posix }, async () => {
  const f = await fixture(model([
    call('s1', 'computer_search', { path: '/', pattern: 'needle' }),
    reply('Done.'),
  ], () => ({ text: 'Title' })))
  try {
    await mkdir(join(f.base, 'src'))
    await writeFile(join(f.base, 'src', 'a.ts'), 'const needle = 1\nconst other = 2\n')
    await writeFile(join(f.base, 'src', 'b.md'), 'no match here\n')
    const executor = new LocalToolExecutor({ stateDirectory: join(f.base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [f.base] }) })
    const found = await executor.search({ path: f.base, pattern: 'needle' })
    assert.deepEqual(found.matches, [`${join(f.base, 'src', 'a.ts')}:1:const needle = 1`])
    const listed = await executor.search({ path: f.base, glob: '*.md' })
    assert.deepEqual(listed.matches, [join(f.base, 'src', 'b.md')])
    const limited = await executor.search({ path: f.base, pattern: 'const', limit: 1 })
    assert.equal(limited.matches.length, 1)
    assert.equal(limited.truncated, true)
    await assert.rejects(executor.search({ path: '/etc', pattern: 'root' }), /outside/)
    await assert.rejects(executor.search({ path: f.base, pattern: '(' }), /search failed/)

    // In Ask mode the tool runs without asking, and a folder outside the thread's is refused.
    const ended = await f.send('Find the needle.', 'ask')
    assert.equal(ended.kind === 'turn' && ended.state, 'finished')
    const outputs = toolOutputs(f.saved() as { parts: unknown[] }[], 'computer_search')
    assert.equal(outputs[0]?.code, 'outside_approved_folders')
  } finally { await f.cleanup() }
})

test('explore answers from a fresh read-only loop and returns only its answer', { skip: !hasRg || !posix }, async () => {
  const prompts: string[] = []
  const f = await fixture(model([
    call('e1', 'explore', { question: 'Where is the needle defined?' }),
    reply('It is in a.ts.'),
  ], (prompt) => {
    if (prompt.includes('Write a title')) return { text: 'Title' }
    prompts.push(prompt)
    // First the explorer searches, then answers.
    return prompts.length === 1 ? { toolCall: { name: 'computer_search', input: { path: '/', pattern: 'needle' } } } : { text: 'Defined at a.ts:1.' }
  }))
  try {
    await writeFile(join(f.base, 'a.ts'), 'const needle = 1\n')
    await f.send('Explore please', 'ask')
    const [output] = toolOutputs(f.saved() as { parts: unknown[] }[], 'explore')
    assert.equal(output?.answer, 'Defined at a.ts:1.')
    assert.equal(output?.toolCalls, 1)
    // It never saw the conversation, and it was told what it may do.
    assert.ok(!prompts[0]!.includes('Explore please'))
    assert.match(prompts[0]!, /can only read/)
    // Its tools are read-only: no shell, no writes, no explorer of its own.
    assert.ok(!prompts.some(prompt => prompt.includes('computer_exec')))
  } finally { await f.cleanup() }
})

test('checkpoints undo a turn’s writes and edits, and leave files changed since alone', { skip: !posix }, async () => {
  const f = await fixture(model([reply('ok')], () => ({ text: 'Title' })))
  try {
    const edited = join(f.base, 'edited.txt')
    const kept = join(f.base, 'kept.txt')
    const created = join(f.base, 'created.txt')
    await writeFile(edited, 'before\n')
    await writeFile(kept, 'before\n')
    await chmod(edited, 0o640)
    const state = join(f.base, 'state')
    const checkpoint = new TurnCheckpoint(state, 'p1', 'turn-a')
    for (const [path, contents] of [[edited, 'after\n'], [kept, 'after\n'], [created, 'new\n']] as const) {
      await checkpoint.before(path)
      await writeFile(path, contents)
      await checkpoint.after(path)
    }
    // Writing the same file again keeps the first copy.
    await checkpoint.before(edited)
    await writeFile(edited, 'after again\n')
    await checkpoint.after(edited)
    assert.deepEqual(await latestCheckpoint(state, 'p1'), { turnId: 'turn-a', createdAt: (await latestCheckpoint(state, 'p1'))!.createdAt, files: 3 })
    // Someone changes one file after the turn.
    await writeFile(kept, 'changed by the person\n')
    assert.equal(await undoCheckpoint(state, 'p1', 'another-turn'), null)
    const undone = await undoCheckpoint(state, 'p1', 'turn-a')
    assert.deepEqual(undone?.restored, [edited])
    assert.deepEqual(undone?.removed, [created])
    assert.deepEqual(undone?.skipped, [{ path: kept, reason: 'changed' }])
    assert.equal(await readFile(edited, 'utf8'), 'before\n')
    assert.equal(await readFile(kept, 'utf8'), 'changed by the person\n')
    await assert.rejects(readFile(created))
    assert.equal(await latestCheckpoint(state, 'p1'), null)
    assert.equal(await undoCheckpoint(state, 'p1', 'turn-a'), null, 'undoing twice does nothing')

    // A later turn that changes files replaces the checkpoint.
    const first = new TurnCheckpoint(state, 'p1', 'turn-1')
    await first.before(edited); await writeFile(edited, 'one\n'); await first.after(edited)
    const second = new TurnCheckpoint(state, 'p1', 'turn-2')
    await second.before(kept); await writeFile(kept, 'two\n'); await second.after(kept)
    assert.equal((await latestCheckpoint(state, 'p1'))?.turnId, 'turn-2')
    assert.equal(await undoCheckpoint(state, 'p1', 'turn-1'), null)
  } finally { await f.cleanup() }
})

test('a private turn’s file tools are checkpointed and the service undoes them', { skip: !posix }, async () => {
  let base = ''
  const steps = () => [
    call('w1', 'computer_write_file', { path: join(base, 'notes.txt'), contents: 'agent text\n' }),
    reply('Wrote it.'),
  ]
  let index = 0
  const shared = new MockLanguageModelV4({
    doStream: async () => stream(steps()[Math.min(index++, 1)]!),
    doGenerate: async () => ({ content: [{ type: 'text', text: 'Title' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
  })
  const f = await fixture(shared)
  base = f.base
  try {
    await writeFile(join(base, 'notes.txt'), 'mine\n')
    await f.send('Write notes', 'auto')
    assert.equal(await readFile(join(base, 'notes.txt'), 'utf8'), 'agent text\n')
    const { checkpoint } = await f.service.handle({ method: 'checkpoint', owner, threadId: 'p1' })
    assert.equal(checkpoint?.files, 1)
    const { undone } = await f.service.handle({ method: 'undo', owner, threadId: 'p1', turnId: checkpoint!.turnId })
    assert.equal(undone?.restored.length, 1)
    assert.equal(await readFile(join(base, 'notes.txt'), 'utf8'), 'mine\n')
    assert.equal((await f.service.handle({ method: 'checkpoint', owner, threadId: 'p1' })).checkpoint, null)
    // Deleting the thread deletes any copies.
    index = 0
    await f.send('Write notes again', 'auto')
    assert.equal((await readdir(checkpointsRoot(join(base, 'state')))).length, 1)
    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    assert.deepEqual(await readdir(checkpointsRoot(join(base, 'state'))), [])
  } finally { await f.cleanup() }
})

test('copies that can’t be deleted keep the thread’s tombstone, so the next start retries them', { skip: !posix || process.getuid?.() === 0 }, async () => {
  let index = 0
  const shared = new MockLanguageModelV4({
    doStream: async () => stream([
      call('w1', 'computer_write_file', { path: join(f.base, 'notes.txt'), contents: 'agent\n' }), reply('Done.'),
    ][Math.min(index++, 1)]!),
    doGenerate: async () => ({ content: [{ type: 'text', text: 'Title' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
  })
  const f = await fixture(shared)
  const root = checkpointsRoot(join(f.base, 'state'))
  try {
    await f.send('Write notes', 'auto')
    await chmod(root, 0o500)
    await f.service.handle({ method: 'delete', owner, threadId: 'p1' })
    assert.deepEqual(f.store.deleting(), ['p1'])
    await chmod(root, 0o700)
    // What a restart does for a cut-off delete.
    const { PrivateThreadService } = await import('./private-threads')
    const restarted = new PrivateThreadService({ store: f.store, stateDirectory: join(f.base, 'state'), createModel: () => shared, contextWindow: async () => 200_000, emit: () => undefined })
    await (restarted as unknown as { resumedDeletes: Promise<unknown> }).resumedDeletes
    assert.deepEqual(f.store.deleting(), [])
    assert.deepEqual(await readdir(root), [])
  } finally { await chmod(root, 0o700).catch(() => undefined); await f.cleanup() }
})

test('diagnostics run the project’s own tsc and eslint and keep only the checked files', { skip: !posix }, async () => {
  const f = await fixture(model([reply('ok')], () => ({ text: 'Title' })))
  try {
    const root = join(f.base, 'app')
    await mkdir(join(root, 'src'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'typescript', 'bin'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'eslint', 'bin'), { recursive: true })
    await writeFile(join(root, 'package.json'), '{}')
    await writeFile(join(root, 'tsconfig.json'), '{}')
    await writeFile(join(root, 'src', 'a.ts'), 'x')
    await writeFile(join(root, 'src', 'b.ts'), 'x')
    // Fakes that print what the real tools print.
    await writeFile(join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
      `process.stdout.write("src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\\nsrc/b.ts(1,1): error TS1005: ';' expected.\\n"); process.exit(2)`)
    await writeFile(join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'),
      `const files = process.argv.slice(2).filter(a => a.endsWith('.ts')); process.stdout.write(JSON.stringify(files.map(filePath => ({ filePath, messages: [{ line: 2, column: 1, severity: 1, ruleId: 'no-unused-vars', message: 'unused' }] })))); process.exit(1)`)
    await writeFile(join(f.base, 'notes.md'), 'x')
    const executor = new LocalToolExecutor({ stateDirectory: join(f.base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [f.base] }) })
    const result = await executor.check([join(root, 'src', 'a.ts'), join(f.base, 'notes.md')])
    assert.deepEqual(result.diagnostics.map(found => [found.source, found.severity, found.code, found.line]), [
      ['typescript', 'error', 'TS2322', 3], ['eslint', 'warning', 'no-unused-vars', 2],
    ])
    assert.equal(result.elsewhere, 1)
    assert.deepEqual(result.unchecked, [join(f.base, 'notes.md')])
    assert.deepEqual(result.runs.map(run => [run.source, run.failed ?? null]), [['typescript', null], ['eslint', null]])
    await assert.rejects(executor.check([]), /at least one/)
    // A project-wide tsc error has no file: it fails the run instead of reading as no problems.
    await writeFile(join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
      `process.stdout.write("error TS2688: Cannot find type definition file for 'missing'.\\n"); process.exit(2)`)
    const global = await executor.check([join(root, 'src', 'a.ts')])
    assert.equal(global.runs[0]?.failed, "error TS2688: Cannot find type definition file for 'missing'.")
  } finally { await f.cleanup() }
})

test('diagnostic parsers read tsc lines and ESLint JSON, and reject other output', () => {
  assert.deepEqual(parseTypeScript('/r/a.ts(1,2): error TS1: Boom\nnoise', '/x').map(found => [found.file, found.code]), [['/r/a.ts', 'TS1']])
  assert.equal(globalTypeScriptErrors('a.ts(1,1): error TS1: x\nerror TS2688: Missing\n'), 'error TS2688: Missing')
  assert.equal(parseEslint('Oops! Something went wrong'), null)
  assert.deepEqual(parseEslint('[]'), [])
})
