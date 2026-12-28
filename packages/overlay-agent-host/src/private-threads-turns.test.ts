import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV4 } from 'ai/test'
import { fixture, finish, owner, reply, scripted, toolCall, usage } from './fixtures/private-thread'
import { SummaryBoundary } from './private-threads-context'
import { PrivateThreadService } from './private-threads'
import { DELETE_BATCH_SIZE, MESSAGE_PAGE_BYTES, MAX_USER_MESSAGE_CHARACTERS, REPLY_PART_BYTES } from './private-threads-limits'
import { pendingApprovals, toolPart } from './private-threads-messages'
import { privateRequestSchema, type PrivateRequest, type PrivateUIMessage } from './private-threads-protocol'

const said = (id: string, role: 'user' | 'assistant', text: string): PrivateUIMessage => ({ id, role, parts: [{ type: 'text', text }] })
const stream = (parts: LanguageModelV4StreamPart[]) => ({ stream: new ReadableStream<LanguageModelV4StreamPart>({ start(c) { parts.forEach(p => c.enqueue(p)); c.close() } }) })
const call = (id: string, toolName: string, input: unknown): LanguageModelV4StreamPart[] => [
  { type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) }, finish('tool-calls'),
]
const state = (event: { kind: string } & { state?: string; error?: string }) => [event.state, event.error]
/** Counts how many saved messages a turn reads. */
function countReads(f: Awaited<ReturnType<typeof fixture>>) {
  const range = f.store.range.bind(f.store)
  const reads = { messages: 0 }
  f.store.range = (...args) => { const rows = range(...args); reads.messages += rows.length; return rows }
  return reads
}

test('a send carries no history: the model gets the saved messages, and the page only adds its own', async () => {
  const prompts: string[] = []
  const model = new MockLanguageModelV4({ doStream: async ({ prompt }) => { prompts.push(JSON.stringify(prompt)); return stream(reply('Noted.')) } })
  const f = await fixture(model)
  try {
    await f.send('My name is Ada')
    await f.send('What is my name?')
    assert.match(prompts[1]!, /My name is Ada.*Noted\..*What is my name\?/)
    assert.deepEqual(f.saved().map(message => message.role), ['user', 'assistant', 'user', 'assistant'])
    const started = f.events.flatMap(event => event.kind === 'chunk' && event.chunk.type === 'start' ? [event.chunk.messageId] : [])
    assert.deepEqual(started, [f.saved()[1]!.id, f.saved()[3]!.id], 'the page uses the same ids as the saved replies')

    const request = { method: 'send', owner, threadId: 'p1', turnId: 't', model: { provider: 'anthropic', modelId: 'm', apiKey: 'k' }, agent: { name: 'A' }, roots: ['/tmp'] }
    const accepts = (input: unknown) => privateRequestSchema.safeParse({ ...request, ...(input as object) }).success
    assert.equal(accepts({ input: { message: { id: 'x', text: 'hi' } } }), true)
    for (const refused of [
      { messages: f.saved() }, { input: { message: { id: 'x', text: 'hi' } }, messages: f.saved() },
      { input: { message: { id: 'x', role: 'assistant', text: 'hi' } } }, { input: { message: { id: 'x', parts: [] } } },
      { input: { message: { id: 'x', text: 'hi' }, approvals: [{ id: 'a', approved: true }] } },
      { input: { approvals: [{ id: 'a', approved: true, input: { command: 'rm' } }] } }, { input: { approvals: [] } },
    ]) assert.equal(accepts(refused), false, JSON.stringify(refused).slice(0, 80))
    const tooLong = privateRequestSchema.safeParse({ ...request, input: { message: { id: 'x', text: 'x'.repeat(MAX_USER_MESSAGE_CHARACTERS + 1) } } })
    assert.match(JSON.stringify(tooLong.error?.issues), /Put the text in a file/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a message can be tried again only while it is the unanswered last one, and never replaces another', async () => {
  let failing = true
  const f = await fixture(new MockLanguageModelV4({
    doStream: async () => { if (failing) throw new Error('Less than 2% of the workspace budget is left.'); return stream(reply('Hi.')) },
  }))
  const send = async (id: string, text: string) => await f.service.handle({
    method: 'send', owner, threadId: 'p1', turnId: 't', input: { message: { id, text } },
    model: { provider: 'anthropic', modelId: 'm', apiKey: 'sk-test' }, agent: { name: 'A' }, roots: [f.base],
  })
  try {
    assert.deepEqual(state(await f.send('hello')), ['error', 'Less than 2% of the workspace budget is left.'], 'a refusal ends the turn and says why')
    assert.deepEqual(f.saved().map(message => message.id), ['u1'], 'an empty reply is not saved')
    await assert.rejects(send('u1', 'something else'), /already sent/)
    failing = false
    await send('u1', 'hello')
    await assert.rejects(send('u2', 'too soon'), /already running/)
    await f.service.handle({ method: 'stop', owner, threadId: 'p1' })
    assert.equal(f.saved().filter(message => message.id === 'u1').length, 1)
    await f.send('next')
    await assert.rejects(send('u1', 'hello'), /already sent/)
    await assert.rejects(send(f.saved().at(-1)!.id, 'Hi.'), /already sent/, 'a reply can’t be taken over')
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('approvals are checked against the saved reply: forged, stale, partial and repeated answers run nothing', async () => {
  const f = await fixture(new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const sawResult = prompt.some(message => message.role === 'tool' && message.content.some(part => part.type === 'tool-result'))
      return stream(sawResult ? reply('Done.') : [
        ...call('one', 'computer_exec', { command: 'echo first >> first.txt' }).slice(0, 1),
        ...call('two', 'computer_exec', { command: 'echo second >> second.txt' }),
      ])
    },
  }))
  // The two commands run at the same time, and Windows refuses a second writer to one file, so each has its own.
  // They append, so a command that ran twice leaves two lines. PowerShell starts a file with a byte order mark.
  const ran = async () => await Promise.all(['first.txt', 'second.txt'].map(async name =>
    (await readFile(join(f.base, name), 'utf8').catch(() => '')).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)))
  try {
    await f.send('Run both')
    const waiting = f.saved()
    const [one, two] = pendingApprovals(f.store.latest('p1')) as [string, string]
    const yes = (...ids: string[]) => ids.map(id => ({ id, approved: true }))
    await assert.rejects(f.send(yes(one, 'forged')), /no longer waiting/)
    await assert.rejects(f.send(yes(one)), /every request/)
    await assert.rejects(f.send(yes(one, one)), /once/)
    assert.deepEqual(f.saved(), waiting)
    assert.deepEqual(await ran(), [[], []])

    assert.deepEqual(state(await f.send(yes(two, one))), ['finished', undefined])
    assert.deepEqual(await ran(), [['first'], ['second']], 'each ran once')
    const done = f.saved()
    await assert.rejects(f.send(yes(one, two)), /no longer waiting/)
    assert.deepEqual(f.saved(), done)
    assert.deepEqual(await ran(), [['first'], ['second']])
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a newer message passes by a waiting request: it can’t be approved later, and the thread goes on', async () => {
  let asked = false
  const f = await fixture(new MockLanguageModelV4({ doStream: async () => {
    if (asked) return stream(reply('Fine.'))
    asked = true
    return stream(toolCall('computer_exec', { command: 'echo no > ran.txt' }))
  } }))
  try {
    await f.send('Run it')
    const [approval] = pendingApprovals(f.store.latest('p1'))
    assert.deepEqual(state(await f.send('Never mind')), ['finished', undefined])
    await assert.rejects(f.send([{ id: approval!, approved: true }]), /no longer waiting/)
    assert.equal(await readFile(join(f.base, 'ran.txt')).catch(() => null), null)
    assert.equal(f.saved()[1]!.parts.map(toolPart).find(Boolean)?.state, 'output-denied')
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a turn stopped during a tool call leaves a thread that still works', async () => {
  let step = 0
  const f = await fixture(new MockLanguageModelV4({ doStream: async () => stream(step++ === 0 ? toolCall('computer_exec', { command: 'sleep 30' }) : reply('Still here.')) }))
  try {
    const ended = f.send('Wait', 'auto')
    for (let n = 0; n < 200 && !f.events.some(event => event.kind === 'chunk' && event.chunk.type === 'tool-input-available'); n++) await new Promise(resolve => setTimeout(resolve, 10))
    await f.service.handle({ method: 'stop', owner, threadId: 'p1' })
    assert.equal(state(await ended)[0], 'stopped')
    assert.deepEqual(state(await f.send('Are you there?')), ['finished', undefined])
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('every call checks who owns the thread', async () => {
  const f = await fixture(scripted([toolCall('computer_exec', { command: 'echo no' })]))
  try {
    await f.send('secret plan')
    const before = f.saved()
    const [approval] = pendingApprovals(f.store.latest('p1'))
    const turn = { turnId: 't', model: { provider: 'anthropic' as const, modelId: 'm', apiKey: 'k' }, agent: { name: 'A' }, roots: [f.base] }
    for (const other of [{ userId: 'user-2', workspaceId: 'ws-1' }, { userId: 'user-1', workspaceId: 'ws-2' }]) {
      const thread = { owner: other, threadId: 'p1' }
      const refused: PrivateRequest[] = [
        { method: 'get', ...thread }, { method: 'get', ...thread, page: { before: 'u1' } }, { method: 'get', ...thread, page: { after: 'u1' } },
        { method: 'get', ...thread, page: { around: 'u1' } }, { method: 'activity', ...thread }, { method: 'activity', ...thread, before: '9:0' },
        { method: 'edits', ...thread }, { method: 'search', ...thread, words: 'secret' },
        { method: 'pieces', ...thread, messageId: 'u1', revision: 0, from: { after: '0:0' } },
        { method: 'part', ...thread, messageId: 'u1', revision: 0, part: 0, from: 0 }, { method: 'update', ...thread, title: 'Mine' }, { method: 'update', ...thread, folder: null },
        { method: 'send', ...thread, ...turn, input: { message: { id: 'x', text: 'hi' } } },
        { method: 'send', ...thread, ...turn, input: { approvals: [{ id: approval!, approved: true }] } },
      ]
      for (const request of refused) await assert.rejects(f.service.handle(request), /not on this computer/, request.method)
      assert.deepEqual(await f.service.handle({ method: 'list', owner: other }), { threads: [], next: null, running: [] })
      assert.deepEqual(await f.service.handle({ method: 'delete', ...thread }), { deleted: false })
      assert.deepEqual(await f.service.handle({ method: 'stop', ...thread }), { stopped: false })
    }
    assert.deepEqual(f.saved(), before)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('running threads are named only to their owner', async () => {
  const f = await fixture(scripted([reply('never')], new Promise(() => undefined)))
  try {
    const ended = f.send('Wait')
    assert.deepEqual((await f.service.handle({ method: 'list', owner })).running, ['p1'])
    assert.deepEqual((await f.service.handle({ method: 'list', owner: { ...owner, userId: 'user-2' } })).running, [])
    // Someone else's delete must not stop the run either.
    await f.service.handle({ method: 'delete', owner: { ...owner, userId: 'user-2' }, threadId: 'p1' })
    assert.deepEqual((await f.service.handle({ method: 'list', owner })).running, ['p1'])
    await f.service.handle({ method: 'stop', owner, threadId: 'p1' })
    await ended
  } finally { await f.service.shutdown(); await f.cleanup() }
})

/** A model that writes summaries, and answers with a search and a read before it replies. */
function recalling(summaries: string[], prompts: string[]) {
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const text = JSON.stringify(prompt)
      if (!text.includes('Write a title')) summaries.push(text)
      return { content: [{ type: 'text', text: `Summary ${summaries.length}` }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }
    },
    doStream: async ({ prompt }) => {
      const text = JSON.stringify(prompt)
      prompts.push(text)
      if (!text.includes('What was the code')) return stream(reply('Noted.'))
      if (!prompt.some(message => message.role === 'tool')) return stream(call('s', 'search_this_thread', { words: 'vault code' }))
      const code = /marigold-\d+/.exec(text)?.[0]
      return stream(reply(`It was ${code}.`))
    },
  })
}

test('a long thread without a summary is summarized in saved batches, read in parts, and its first message can still be found', async () => {
  const summaries: string[] = []
  const prompts: string[] = []
  const f = await fixture(recalling(summaries, prompts), { contextWindow: async () => 20_000 })
  try {
    f.store.saveMessage('p1', said('m1', 'user', 'The vault code is marigold-4471.'))
    const filler = 'filler '.repeat(100)
    for (let n = 2; n <= 600; n++) f.store.saveMessage('p1', said(`m${n}`, n % 2 ? 'user' : 'assistant', `number${n} ${filler}`))
    let largest = 0
    const range = f.store.range.bind(f.store)
    f.store.range = (...args) => { const rows = range(...args); largest = Math.max(largest, rows.length); return rows }

    assert.deepEqual(state(await f.send('What was the code?')), ['finished', undefined])
    assert.ok(summaries.length > 5, 'in batches')
    assert.ok(largest < 120, `read at most ${largest} messages at once`)
    assert.ok(summaries.every(text => text.length < 45_000), 'each batch fits the model')
    assert.match(summaries[1]!, /Summary 1/, 'each batch adds to the summary before it')
    // Every message before the boundary was summarized, and every later one is sent word for word.
    const boundary = Number(f.store.summary('p1')!.throughMessageId!.slice(1))
    for (let n = 2; n <= 600; n++) {
      assert.equal(summaries.some(text => text.includes(`number${n} `)), n <= boundary, `m${n} summarized`)
      assert.equal(prompts[0]!.includes(`number${n} `), n > boundary, `m${n} sent`)
    }
    assert.ok(!prompts[0]!.includes('marigold'))
    assert.match(JSON.stringify(f.saved().at(-1)), /It was marigold-4471\./)

    const before = summaries.length
    const reads = countReads(f)
    await f.send('Thanks')
    assert.equal(summaries.length, before, 'the saved summary is used again')
    assert.ok(reads.messages < 120, `${reads.messages} of 600 messages read`)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a summary that fails halfway keeps the batches it finished, and the turn still answers', async () => {
  const summaries: string[] = []
  const prompts: string[] = []
  const model = recalling(summaries, prompts)
  const generate = model.doGenerate
  let working = 2
  model.doGenerate = async (options) => {
    if (!JSON.stringify(options.prompt).includes('Write a title') && working-- <= 0) throw new Error('overloaded')
    return await generate(options)
  }
  const f = await fixture(model, { contextWindow: async () => 20_000 })
  try {
    for (let n = 1; n <= 300; n++) f.store.saveMessage('p1', said(`m${n}`, n % 2 ? 'user' : 'assistant', `number${n} ${'filler '.repeat(100)}`))
    assert.equal(state(await f.send('Go on'))[0], 'finished')
    const halfway = Number(f.store.summary('p1')!.throughMessageId!.slice(1))
    assert.equal(f.store.summary('p1')!.summary, 'Summary 2')
    working = Infinity
    const done = summaries.length
    await f.send('And again')
    assert.ok(f.store.position('p1', f.store.summary('p1')!.throughMessageId!)! >= halfway)
    assert.ok(!summaries.slice(done).some(text => text.includes(`number${halfway} `)), 'finished batches are not summarized again')
    assert.ok(summaries.slice(done).some(text => text.includes(`number${halfway + 1} `)))
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a long reply is saved in parts of bounded size, in order, with one start for each', async () => {
  const contents = 'line\n'.repeat(12_000)
  const steps = 14
  let step = 0
  const prompts: string[] = []
  const f = await fixture(new MockLanguageModelV4({ doStream: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt))
    return stream(step++ < steps ? call(`c${step}`, 'computer_write_file', { path: join(f.base, `f${step}.txt`), contents }) : reply('All written.'))
  } }), { contextWindow: async () => 2_000_000 })
  try {
    assert.deepEqual(state(await f.send('Write the files')), ['finished', undefined])
    const [, ...parts] = f.saved()
    assert.ok(parts.length > 2)
    assert.ok(parts.every(part => JSON.stringify(part).length < REPLY_PART_BYTES + contents.length * 2))
    assert.deepEqual(parts.flatMap(part => part.parts.map(toolPart)).flatMap(found => found ? [found.toolCallId] : []), Array.from({ length: steps }, (_, n) => `c${n + 1}`))
    assert.match(JSON.stringify(parts.at(-1)), /All written/)
    const started = f.events.flatMap(event => event.kind === 'chunk' && event.chunk.type === 'start' ? [event.chunk.messageId] : [])
    assert.deepEqual(started, parts.map(part => part.id))
    prompts.forEach((prompt, n) => assert.equal(prompt.match(/"type":"tool-call"/g)?.length ?? 0, n, 'each step sends every call before it once'))
    assert.deepEqual((await f.service.handle({ method: 'activity', owner, threadId: 'p1' })).totals, { calls: steps, files: 0, added: 0, removed: 0 })
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('the summary boundary never covers a message that was kept word for word', () => {
  const context = () => new SummaryBoundary(['m1', 'm2', 'm3'].map(id => ({ id, modelMessages: 1 })))
  assert.equal(context().after(2, 0), 'm1')
  assert.equal(context().after(3, 0), null)
  assert.equal(context().after(2, 1), 'm3', 'only the open part was kept')
  const boundary = context()
  boundary.close('part-1', 5)
  assert.equal(boundary.after(2, 0), 'm3', 'the newest step of the closed part was kept')
  assert.equal(boundary.after(2, 1), 'part-1')
  assert.equal(boundary.after(9, 0), 'part-1', 'it never moves back')
  const empty = new SummaryBoundary([{ id: 'm1', modelMessages: 1 }, { id: 'm2', modelMessages: 1 }, { id: 'empty', modelMessages: 0 }])
  assert.equal(empty.after(2, 0), null)
})

/** Deleting files takes real time, longest on Windows. */
async function until(done: () => boolean): Promise<void> {
  for (const end = Date.now() + 10_000; !done() && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 10))
}

test('a deletion cut off by quitting is finished when the host starts again', async () => {
  const f = await fixture(scripted([reply('hi')]))
  try {
    for (let n = 0; n < DELETE_BATCH_SIZE * 2 + 1; n++) f.store.saveMessage('p1', said(`m${n}`, 'user', 'x'))
    assert.equal(f.store.startDelete(owner, 'p1'), true)
    assert.equal(f.store.deleteNext('p1'), true)
    const again = new PrivateThreadService({ store: f.store, stateDirectory: join(f.base, 'state'), emit: () => undefined })
    // Shut down even if this takes too long, because the deletion uses the database that the test closes.
    try { await until(() => f.store.deleting().length === 0) } finally { await again.shutdown() }
    assert.deepEqual(f.store.deleting(), [])
    assert.equal(f.store.hasMessages('p1'), false)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a thread being deleted is named until its command logs are gone, and its messages go either way', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const f = await fixture(scripted([reply('hi')]))
  const state = join(f.base, 'state')
  const parent = join(state, 'local-tools', 'command-output')
  const logs = join(parent, createHash('sha256').update('p1').digest('hex'))
  const start = () => new PrivateThreadService({ store: f.store, stateDirectory: state, emit: () => undefined })
  try {
    await mkdir(logs, { recursive: true })
    await writeFile(join(logs, 'secret.log'), 'secret')
    f.store.saveMessage('p1', said('m1', 'user', 'x'))
    f.store.startDelete(owner, 'p1')
    await chmod(logs, 0o500)
    const blocked = start()
    try { await until(() => !f.store.hasMessages('p1')) } finally { await blocked.shutdown() }
    assert.equal(f.store.hasMessages('p1'), false)
    assert.deepEqual(f.store.deleting(), ['p1'])

    await chmod(logs, 0o700)
    const again = start()
    try { await until(() => f.store.deleting().length === 0) } finally { await again.shutdown() }
    assert.deepEqual(f.store.deleting(), [])
    assert.deepEqual(await readdir(parent), [])
  } finally { await chmod(logs, 0o700).catch(() => undefined); await f.service.shutdown(); await f.cleanup() }
})

test('a search answers while a long thread is still being indexed, other threads keep working, and it finishes by itself', async () => {
  const f = await fixture(scripted([reply('hi')]))
  try {
    await f.service.handle({ method: 'create', owner, threadId: 'p2', agentId: 'a', title: 'Other', folder: null, model: null })
    for (let n = 1; n <= 1_500; n++) f.store.saveMessage('p1', said(`m${n}`, 'user', `needle ${n}`))
    const indexNext = f.store.indexNextText.bind(f.store)
    let batches = 0
    let busy = true
    // Each batch takes 60 ms, so the search can't wait for them all.
    f.store.indexNextText = (id) => {
      batches++
      const until = performance.now() + (busy ? 60 : 0)
      while (performance.now() < until);
      return indexNext(id)
    }
    const searching = f.service.handle({ method: 'search', owner, threadId: 'p1', words: 'needle' })
    const asked = performance.now()
    await f.service.handle({ method: 'get', owner, threadId: 'p2' })
    assert.ok(performance.now() - asked < 300, 'another thread opens meanwhile')
    const first = await searching
    assert.deepEqual([first.complete, first.results[0]!.messageId], [false, 'm1500'])
    busy = false
    let last = first
    for (let n = 0; n < 200 && !last.complete; n++) {
      await new Promise(resolve => setTimeout(resolve, 5))
      last = await f.service.handle({ method: 'search', owner, threadId: 'p1', words: 'needle 1' })
    }
    assert.deepEqual(last.results.map(result => result.messageId), ['m1'])
    assert.ok(batches < 60, `${batches} batches: one indexer, however many searches`)
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a very large message is shortened only for showing: a waiting reply, its approval and the model use all of it', async () => {
  const prompts: string[] = []
  const large = `LARGE-START ${'x'.repeat(MESSAGE_PAGE_BYTES * 1.5)} LARGE-END`
  const f = await fixture(new MockLanguageModelV4({ doStream: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt))
    const sawResult = prompt.some(message => message.role === 'tool' && message.content.some(part => part.type === 'tool-result'))
    return stream(sawResult ? reply('Ran it.') : [
      { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: large }, { type: 'text-end', id: 't' },
      ...toolCall('computer_exec', { command: 'echo ok > ran.txt' }),
    ])
  } }), { contextWindow: async () => 4_000_000 })
  const get = async () => await f.service.handle({ method: 'get', owner, threadId: 'p1' })
  try {
    await f.send('Go')
    const waiting = await get()
    assert.deepEqual([waiting.shortened, waiting.messages.at(-1)], [[], f.store.latest('p1')], 'complete while it can go on')
    assert.deepEqual(state(await f.answer(true)), ['finished', undefined])
    assert.equal(await readFile(join(f.base, 'ran.txt'), 'utf8').then(text => text.trim()), 'ok')
    assert.ok(prompts.at(-1)!.includes('LARGE-START') && prompts.at(-1)!.includes('LARGE-END'))

    const done = await get()
    assert.equal(done.shortened.length, 1)
    assert.ok(JSON.stringify(done).length < MESSAGE_PAGE_BYTES * 1.3)
    assert.ok(JSON.stringify(f.store.latest('p1')).includes('LARGE-START'))
    const whole = await f.service.handle({ method: 'get', owner, threadId: 'p1', whole: true })
    assert.deepEqual([whole.shortened, whole.messages.at(-1)], [[], f.store.latest('p1')])

    await f.send('And now?')
    assert.ok(prompts.at(-1)!.includes('LARGE-START') && prompts.at(-1)!.includes('LARGE-END'), 'the next turn sends all of it')
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('private tool work gets the shared completion review without storing its internal prompt', async () => {
  let calls = 0
  const model = new MockLanguageModelV4({ doStream: async ({ prompt }) => {
    const step = calls++
    const reviewed = JSON.stringify(prompt).includes('[Overlay completion check]')
    assert.equal(reviewed, step === 3)
    return stream(step < 3
      ? call(`read-${step}`, 'computer_exec', { command: `printf check-${step}` })
      : reply('Verified all three outputs.'))
  } })
  const f = await fixture(model)
  try {
    assert.deepEqual(state(await f.send('Check three outputs.', 'auto')), ['finished', undefined])
    assert.equal(calls, 4)
    assert.ok(!JSON.stringify(f.saved()).includes('[Overlay completion check]'))
  } finally { await f.service.shutdown(); await f.cleanup() }
})

test('a private reply keeps its editable prompts in metadata without another model call', async () => {
  const prompts: string[] = []
  const model = new MockLanguageModelV4({ doStream: async ({ prompt }) => {
    prompts.push(JSON.stringify(prompt))
    return stream(reply('The estimate is ready.\n<overlay-follow-ups>["Break down the estimate."]</overlay-follow-ups>'))
  } })
  const f = await fixture(model)
  try {
    await f.send('Estimate it.')
    assert.equal(prompts.length, 1)
    assert.match(prompts[0]!, /overlay-follow-ups/)
    const text = f.saved()[1]?.parts.find(part => part.type === 'text')
    assert.equal(text?.text.trim(), 'The estimate is ready.')
    assert.deepEqual(text?.providerMetadata?.overlay?.followUps, ['Break down the estimate.'])
    await f.send('What is included?')
    assert.equal(prompts.length, 2)
    assert.doesNotMatch(prompts[1]!, /Break down the estimate/)
  } finally { await f.service.shutdown(); await f.cleanup() }
})
