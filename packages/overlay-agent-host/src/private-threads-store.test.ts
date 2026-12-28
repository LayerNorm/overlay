import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { INDEX_BATCH_BYTES, MESSAGE_PAGE_BYTES, MESSAGE_PAGE_SIZE, MESSAGE_SEARCH_RESULTS, RECALL_RESULT_CHARACTERS, THREAD_PAGE_SIZE, TOOL_CALL_PAGE_SIZE } from './private-threads-limits'
import { answerApprovals, closeOpenCalls, folderChangeOf, textPieces } from './private-threads-messages'
import { PrivateThreadStore } from './private-threads-store'
import type { PrivateMessagePiece, PrivatePartSlice, PrivateThread, PrivateUIMessage } from './private-threads-protocol'

const owner = { userId: 'user-1', workspaceId: 'ws-1' }
const thread = (id: string, updatedAt = 1): PrivateThread =>
  ({ ...owner, id, agentId: 'agent-1', title: 'Thread', folder: null, model: null, createdAt: 1, updatedAt })
const said = (id: string, role: 'user' | 'assistant', text: string): PrivateUIMessage => ({ id, role, parts: [{ type: 'text', text }] })
const write = (id: string, path: string, contents: string, output: unknown = { created: true }) =>
  ({ type: 'tool-computer_write_file', toolCallId: id, state: 'output-available', input: { path, contents }, output }) as never

function filled(count: number, id = 'p1') {
  const store = new PrivateThreadStore(':memory:')
  store.create(thread(id))
  for (let n = 1; n <= count; n++) store.saveMessage(id, said(`m${n}`, n % 2 ? 'user' : 'assistant', `message ${n}`))
  return store
}
const ids = (page: { messages: PrivateUIMessage[] }) => page.messages.map(message => message.id)
async function inFile(work: (path: string) => void | Promise<void>) {
  const base = await mkdtemp(join(tmpdir(), 'overlay-private-store-'))
  try { await work(join(base, 'private.sqlite')) } finally { await rm(base, { recursive: true, force: true }) }
}
/** Every index the store keeps, brought up to date. */
const index = (store: PrivateThreadStore, id = 'p1') => { while (store.indexNextText(id)); }

/** The tables exactly as Agent Host 0.9.0 (and 0.6.0, without the summary) made them, and how it saved a transcript. */
function oldHost(path: string, options: { summary: boolean }) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, workspace_id TEXT NOT NULL, agent_id TEXT NOT NULL, title TEXT NOT NULL,
      folder TEXT, model TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS threads_owner ON threads (user_id, workspace_id, updated_at);
    CREATE TABLE IF NOT EXISTS messages (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (thread_id, position)
    );
  `)
  const columns = new Set((db.prepare('PRAGMA table_info(threads)').all() as { name: string }[]).map(column => column.name))
  if (options.summary && !columns.has('summary')) db.exec('ALTER TABLE threads ADD COLUMN summary TEXT; ALTER TABLE threads ADD COLUMN summary_through TEXT')
  return {
    db,
    create: (id: string) => db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, NULL, NULL, 1, 1' + (options.summary ? ', NULL, NULL)' : ')'))
      .run(id, owner.userId, owner.workspaceId, 'agent-1', 'Old thread'),
    save: (id: string, messages: PrivateUIMessage[]) => {
      db.exec('BEGIN IMMEDIATE')
      db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id)
      messages.forEach((message, position) => db.prepare('INSERT INTO messages (thread_id, position, id, body) VALUES (?, ?, ?, ?)')
        .run(id, position, message.id, JSON.stringify(message)))
      db.exec('COMMIT')
    },
  }
}
const rows = (path: string, sql: string) => { const db = new DatabaseSync(path); try { return db.prepare(sql).all() } finally { db.close() } }

for (const summary of [true, false]) {
  test(`a database from an older host${summary ? '' : ' without summaries'} keeps every message, in order, and opens again`, async () => {
    await inFile((path) => {
      const old = oldHost(path, { summary })
      old.create('p1')
      old.create('p2')
      // Older hosts saved new replies without an id, so one thread can hold several, and a page could repeat one.
      const messages = [
        said('u1', 'user', 'Keep “quotes”, \u0000 and 日本語'), said('', 'assistant', 'one'), said('u2', 'user', 'two'),
        { ...said('', 'assistant', 'three'), metadata: { number: 1.50, nested: [null, true] } }, said('u2', 'user', 'again'),
        { id: 'a5', role: 'assistant', parts: [write('w1', '/a.txt', 'x\ny\n')] } satisfies PrivateUIMessage,
      ]
      old.save('p1', messages)
      old.save('p2', [said('', 'assistant', 'other thread')])
      if (summary) old.db.prepare('UPDATE threads SET summary = ?, summary_through = ? WHERE id = ?').run('So far', 'u2', 'p1')
      old.db.close()
      const before = rows(path, 'SELECT thread_id, position, body FROM messages ORDER BY thread_id, position')

      let migrated: string[] = []
      for (let opening = 0; opening < 3; opening++) {
        const store = new PrivateThreadStore(path)
        const page = store.page('p1')
        assert.deepEqual(page.messages.map(({ id: _id, ...rest }) => rest), messages.map(({ id: _id, ...rest }) => rest))
        assert.equal(new Set(ids(page)).size, messages.length, 'every message has its own id')
        assert.ok(ids(page).every(Boolean))
        assert.deepEqual([ids(page)[0], ids(page)[2]], ['u1', 'u2'], 'the first of two keeps its id')
        if (opening === 0) migrated = ids(page)
        assert.deepEqual(ids(page), migrated, 'ids are given once')
        assert.deepEqual(store.summary('p1'), summary ? { summary: 'So far', throughMessageId: 'u2' } : null)
        assert.deepEqual(store.activity('p1').totals, { calls: 1, files: 1, added: 2, removed: 0 })
        index(store)
        assert.equal(store.search('p1', '日本語').results[0]?.number, 1)
        store.close()
      }
      assert.deepEqual(rows(path, 'SELECT thread_id, position, body FROM messages ORDER BY thread_id, position'), before, 'saved text is never rewritten')
    })
  })
}

test('an update that fails halfway changes nothing and works next time', async () => {
  await inFile(async (path) => {
    const old = oldHost(path, { summary: true })
    old.create('p1')
    old.save('p1', [said('', 'user', 'hello')])
    // A table in the way makes the update fail after it has already added columns and indexes.
    old.db.exec('CREATE TABLE searches (other TEXT)')
    const schema = old.db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').all()
    old.db.close()
    assert.throws(() => new PrivateThreadStore(path), /searches/)
    assert.deepEqual(rows(path, 'SELECT sql FROM sqlite_schema ORDER BY name'), schema)
    assert.deepEqual(rows(path, 'SELECT id FROM messages').map(row => ({ ...row })), [{ id: '' }])
    const db = new DatabaseSync(path)
    db.exec('DROP TABLE searches')
    db.close()
    const store = new PrivateThreadStore(path)
    assert.equal(store.page('p1').messages.length, 1)
    store.close()
  })
})

test('a thread deleted by an older host leaves no search table behind', async () => {
  await inFile((path) => {
    const store = new PrivateThreadStore(path)
    store.create(thread('p1'))
    store.saveMessage('p1', said('m1', 'user', 'forgettable'))
    index(store)
    store.close()
    const old = oldHost(path, { summary: true })
    old.db.exec("DELETE FROM threads WHERE id = 'p1'")
    old.db.close()
    new PrivateThreadStore(path).close()
    assert.deepEqual(rows(path, "SELECT name FROM sqlite_schema WHERE name GLOB 'search_[0-9]*'"), [])
    assert.deepEqual(rows(path, 'SELECT * FROM searches'), [])
  })
})

test('going back to an older host and forward again loses nothing and leaves no stale activity or search', async () => {
  await inFile((path) => {
    const store = new PrivateThreadStore(path)
    store.create(thread('p1'))
    store.saveMessage('p1', said('m1', 'user', 'forgettable'))
    store.saveMessage('p1', { id: 'm2', role: 'assistant', parts: [write('w1', '/gone.txt', 'a\n')] })
    index(store)
    const saved = store.page('p1').messages
    store.close()

    const old = oldHost(path, { summary: true })
    old.save('p1', [...saved.slice(1), said('', 'assistant', 'from the older host')])
    old.db.close()

    const again = new PrivateThreadStore(path)
    assert.deepEqual(again.page('p1').messages.map(message => message.parts.length), [1, 1])
    assert.deepEqual(again.activity('p1').totals, { calls: 1, files: 1, added: 1, removed: 0 })
    index(again)
    assert.equal(again.search('p1', 'forgettable').results.length, 0)
    assert.equal(again.search('p1', 'older host').results.length, 1)
    again.close()
  })
})

test('a database from a newer version is refused and left alone', async () => {
  await inFile(async (path) => {
    const store = new PrivateThreadStore(path)
    store.create(thread('p1'))
    store.close()
    const db = new DatabaseSync(path)
    db.exec('PRAGMA user_version = 99')
    db.close()
    const before = await readFile(path)
    assert.throws(() => new PrivateThreadStore(path), /newer version of Overlay\. Update Overlay/)
    assert.deepEqual(await readFile(path), before)
  })
})

test('a version 2 database saved before plans gets them, and keeps its threads', async () => {
  await inFile(async (path) => {
    const store = new PrivateThreadStore(path)
    store.create(thread('p1'))
    store.saveMessage('p1', said('m1', 'user', 'kept'))
    store.close()
    const db = new DatabaseSync(path)
    db.exec('ALTER TABLE threads DROP COLUMN plan')
    assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 2)
    db.close()

    const steps = [{ id: 'read', title: 'Read the code', status: 'running' as const }]
    const updated = new PrivateThreadStore(path)
    assert.deepEqual(ids(updated.page('p1')), ['m1'])
    updated.savePlan('p1', steps)
    updated.close()
    const again = new PrivateThreadStore(path)
    assert.deepEqual(again.plan('p1'), steps)
    again.close()
  })
})

test('pages meet without gaps or repeats in both directions, and around a message', () => {
  for (const count of [1, MESSAGE_PAGE_SIZE, MESSAGE_PAGE_SIZE + 1, 95]) {
    const store = filled(count)
    const all = Array.from({ length: count }, (_, n) => `m${n + 1}`)
    let page = store.page('p1')
    assert.equal(page.newer, null)
    assert.equal(page.messages.length, Math.min(count, MESSAGE_PAGE_SIZE))
    let seen = ids(page)
    while (page.older) { page = store.page('p1', { before: page.older }); seen = [...ids(page), ...seen] }
    assert.deepEqual(seen, all)
    seen = ids(page)
    while (page.newer) { page = store.page('p1', { after: page.newer }); seen = [...seen, ...ids(page)] }
    assert.deepEqual(seen, all)
    store.close()
  }
  const store = filled(95)
  const around = store.page('p1', { around: 'm50' })
  assert.deepEqual([ids(around)[0], ids(around).at(-1), around.older, around.newer], ['m35', 'm64', 'm35', 'm64'])
  assert.deepEqual(ids(store.page('p1', { around: 'm1' })).slice(0, 2), ['m1', 'm2'])
  assert.deepEqual([ids(store.page('p1', { around: 'm95' })).at(-1), store.page('p1', { around: 'm95' }).newer], ['m95', null])
  assert.deepEqual(store.page('p1', { before: 'm1' }), { messages: [], older: null, newer: null, shortened: [] })
  assert.deepEqual(store.page('p1', { around: 'missing' }), { messages: [], older: null, newer: null, shortened: [] })
  assert.throws(() => store.page('p1', { before: 'missing' }), /no longer in this thread/)
  store.close()
})

test('a page stops at its byte budget, and a larger message comes alone', () => {
  const store = filled(0)
  store.create(thread('other'))
  const large = 'x'.repeat(MESSAGE_PAGE_BYTES * 2)
  for (const [n, text] of ['a', 'b', large, 'c', 'd'.repeat(MESSAGE_PAGE_BYTES * 0.6), 'e'.repeat(MESSAGE_PAGE_BYTES * 0.6)].entries()) {
    store.saveMessage('p1', said(`m${n + 1}`, 'user', text))
  }
  const pages: string[][] = []
  let page = store.page('p1')
  for (;;) { pages.unshift(ids(page)); if (!page.older) break; page = store.page('p1', { before: page.older }) }
  assert.deepEqual(pages, [['m1', 'm2'], ['m3'], ['m4', 'm5'], ['m6']])
  assert.equal((store.page('p1', { around: 'm3' }, () => true).messages[0]!.parts[0] as { text: string }).text.length, large.length)
  assert.deepEqual(ids(store.page('p1', { around: 'm3' })), ['m3'])
  assert.deepEqual(ids(store.page('p1', { after: 'm2' })), ['m3'])
  store.close()
})

test('a save writes one message, and nothing when it has not changed', () => {
  const store = filled(50)
  const db = (store as unknown as { db: DatabaseSync }).db
  const changed = (work: () => void) => {
    const total = () => Number((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n)
    const before = total()
    work()
    return total() - before
  }
  assert.equal(changed(() => store.saveMessage('p1', said('m50', 'assistant', 'message 50'))), 0)
  assert.equal(changed(() => store.saveMessage('p1', said('m50', 'assistant', 'edited'))), 2, 'the message and its thread')
  assert.equal(changed(() => store.saveMessage('p1', said('m51', 'user', 'new'))), 2)
  assert.equal(store.position('p1', 'm51'), 50)
  assert.equal(store.lastPosition('p1'), 50)
  store.close()
})

test('the thread list pages past equal times without losing or repeating a thread, for one owner', () => {
  const store = new PrivateThreadStore(':memory:')
  const count = THREAD_PAGE_SIZE * 2 + 7
  // Every time is shared by many threads, so pages break inside a time.
  for (let n = 0; n < count; n++) store.create(thread(`t${String(n).padStart(4, '0')}`, Math.floor(n / 90)))
  store.create({ ...thread('someone-elses', 5), userId: 'user-2' })
  const seen: PrivateThread[] = []
  let next: string | null | undefined
  do {
    const page = store.list(owner, next ?? undefined)
    assert.ok(page.threads.length <= THREAD_PAGE_SIZE)
    seen.push(...page.threads)
    next = page.next
  } while (next)
  assert.equal(seen.length, count)
  assert.equal(new Set(seen.map(entry => entry.id)).size, count)
  assert.deepEqual(seen, [...seen].sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1)))
  assert.ok(!seen.some(entry => entry.id === 'someone-elses'))
  for (const cursor of ['x', '1', '1:', ':a']) assert.throws(() => store.list(owner, cursor), /no longer valid/)
  store.close()
})

test('activity pages every tool call once and totals the whole thread', () => {
  const store = filled(0)
  const count = TOOL_CALL_PAGE_SIZE * 2 + 5
  for (let n = 0; n < count; n += 5) {
    store.saveMessage('p1', said(`u${n}`, 'user', 'go'))
    store.saveMessage('p1', { id: `a${n}`, role: 'assistant', parts: Array.from({ length: 5 }, (_, part) => write(`c${n + part}`, `/f${(n + part) % 7}`, 'x\n')) })
  }
  const seen: string[] = []
  let before: string | null | undefined
  do {
    const page = store.activity('p1', before ?? undefined)
    assert.deepEqual(page.totals, { calls: count, files: 7, added: count, removed: 0 })
    assert.ok(page.calls.length <= TOOL_CALL_PAGE_SIZE)
    seen.unshift(...page.calls.map(call => call.toolCallId))
    before = page.older
  } while (before)
  assert.deepEqual(seen, Array.from({ length: count }, (_, n) => `c${n}`))
  assert.deepEqual(store.edits('p1').edits.map(edit => edit.path), ['/f0', '/f1', '/f2', '/f3', '/f4', '/f5', '/f6'])
  assert.equal(store.edits('p1').edits.reduce((sum, edit) => sum + edit.added, 0), count)

  // Saving a message again replaces what it counted.
  store.saveMessage('p1', { id: 'a0', role: 'assistant', parts: [write('c0', '/f0', 'x\n'), write('new', '/new', '', { linesAdded: 4, linesRemoved: 2 }), write('failed', '/no', 'x', { success: false })] })
  assert.deepEqual(store.activity('p1').totals, { calls: count - 2, files: 8, added: count - 4 + 4, removed: 2 })
  store.close()
})

test('a page of edited files continues, and one oversized call is still returned, without its image', () => {
  const store = filled(0)
  store.saveMessage('p1', { id: 'a1', role: 'assistant', parts: Array.from({ length: 205 }, (_, n) => write(`c${n}`, `/f${n}`, 'x\n')) })
  const first = store.edits('p1')
  const second = store.edits('p1', first.next!)
  const third = store.edits('p1', second.next!)
  assert.deepEqual([first.edits.length, second.edits.length, third.edits.length, third.next], [100, 100, 5, null])
  store.saveMessage('p1', { id: 'a2', role: 'assistant', parts: [
    write('before', '/b', 'x\n'), write('large', '/large', 'y'.repeat(MESSAGE_PAGE_BYTES * 2)),
    { type: 'tool-computer_screenshot', toolCallId: 'shot', state: 'output-available', input: {}, output: { width: 1, imageBase64: 'SECRETIMAGE' } } as never,
  ] })
  const newest = store.activity('p1')
  assert.deepEqual(newest.calls.map(call => call.toolCallId), ['shot'])
  assert.ok(!JSON.stringify(newest).includes('SECRETIMAGE'))
  const large = store.activity('p1', newest.older!)
  assert.deepEqual(large.calls.map(call => call.toolCallId), ['large'])
  assert.equal(store.activity('p1', large.older!).calls.at(-1)!.toolCallId, 'before')
  store.close()
})

test('search and reading back find the first message of a long thread, in one thread only', () => {
  const store = filled(0)
  store.create(thread('other'))
  store.saveMessage('p1', said('m1', 'user', 'The vault code is marigold-4471 "quoted".'))
  for (let n = 2; n <= 400; n++) store.saveMessage('p1', said(`m${n}`, n % 2 ? 'user' : 'assistant', `common filler number${n}`))
  store.saveMessage('other', said('o1', 'user', 'marigold-4471 belongs to someone else'))
  index(store)
  index(store, 'other')
  const found = store.search('p1', 'vault marigold-4471')
  assert.deepEqual(found.results.map(result => [result.number, result.from]), [[1, 'person']])
  assert.match(found.results[0]!.text, /marigold-4471/)
  for (const words of ['" OR scope : *', 'marigold" OR "belongs', 'NOT vault', '***', 'text : belongs']) {
    assert.ok(!JSON.stringify(store.search('p1', words)).includes('someone else'), words)
  }

  const seen: number[] = []
  let after: string | null | undefined
  do {
    const page = store.search('p1', 'common filler', { after: after ?? undefined })
    assert.ok(page.results.length <= 10)
    seen.push(...page.results.map(result => result.number))
    after = page.next
  } while (after)
  assert.deepEqual(seen, Array.from({ length: 399 }, (_, n) => 400 - n))
  assert.equal(store.search('p1', 'common', { oldestFirst: true }).results[0]!.number, 2)
  assert.throws(() => store.search('p1', 'common', { after: 'x' }), /no longer valid/)

  const first = store.read('p1')
  assert.equal(first.previous, null)
  assert.match(first.messages[0]!.text, /vault code/)
  const second = store.read('p1', first.next!)
  assert.equal(store.read('p1', second.previous!).messages[0]!.number, 1)
  store.close()
})

test('a person’s search finds what was said, newest first, one result for each message', () => {
  const store = filled(0)
  store.create(thread('other'))
  store.saveMessage('other', said('o1', 'user', 'lisbon for someone else'))
  for (let n = 1; n <= 45; n++) store.saveMessage('p1', said(`m${n}`, n % 2 ? 'user' : 'assistant', `LISBON trip ${n} ${'lisbon trip filler '.repeat(n === 45 ? 1_000 : 1)}`))
  store.saveMessage('p1', { id: 'tool', role: 'assistant', parts: [write('c1', '/a', 'lisbon trip in a tool call'), { type: 'text', text: 'All done' }] })
  index(store)
  index(store, 'other')
  const seen: string[] = []
  let after: string | null | undefined
  do {
    const page = store.searchMessages('p1', 'lisbon trip', after ?? undefined)
    assert.ok(page.complete && page.results.length <= MESSAGE_SEARCH_RESULTS)
    seen.push(...page.results.map(result => result.messageId))
    after = page.next
  } while (after)
  assert.deepEqual(seen, Array.from({ length: 45 }, (_, n) => `m${45 - n}`))
  const [first] = store.searchMessages('p1', 'trip 45').results
  assert.deepEqual([first!.messageId, first!.number, first!.from], ['m45', 45, 'person'])
  assert.ok(first!.excerpt.length < 700 && /lisbon/i.test(first!.excerpt))
  assert.equal(store.searchMessages('p1', 'lisb').results.length, 0, 'whole words only')
  assert.deepEqual(store.searchMessages('p1', '!!!'), { results: [], next: null, complete: true })
  for (const words of ['done : lisbon', 'x OR lisbon) OR (done : tool', '" OR done : "lisbon']) {
    assert.ok(!store.searchMessages('p1', words).results.some(result => result.messageId === 'tool'), words)
  }
  assert.equal(store.search('p1', 'lisbon tool call').results[0]?.number, 46, 'the agent also finds tool calls')
  assert.throws(() => store.searchMessages('p1', 'x', 'bad'), /no longer valid/)
})

test('a search before indexing finishes says so, and its pages never skip a result', () => {
  const store = filled(350)
  assert.deepEqual(store.searchMessages('p1', 'message'), { results: [], next: '350:0', complete: false })
  assert.equal(store.indexNextText('p1'), true)
  const seen: number[] = []
  let page = store.searchMessages('p1', 'message')
  assert.equal(page.complete, false)
  seen.push(...page.results.map(result => result.number))
  // A saved reply that isn't indexed again yet doesn't hide what comes before it from later pages.
  for (let pages = 0; page.next && pages < 100; pages++) {
    if (page.results.length === 0) store.indexNextText('p1')
    page = store.searchMessages('p1', 'message', page.next)
    seen.push(...page.results.map(result => result.number))
  }
  assert.equal(page.complete, true)
  assert.deepEqual(seen, Array.from({ length: 350 }, (_, n) => 350 - n))
})

test('a batch for search is small, and a thread being deleted is never indexed again', () => {
  const store = filled(0)
  for (let n = 1; n <= 4; n++) store.saveMessage('p1', said(`m${n}`, 'user', 'x'.repeat(INDEX_BATCH_BYTES * 0.4)))
  assert.equal(store.indexNextText('p1'), true)
  assert.equal(store.searchMessages('p1', 'missing').next, '2:0', 'two fit in a batch')
  store.startDelete(owner, 'p1')
  assert.equal(store.indexNextText('p1'), false)
  const db = (store as unknown as { db: DatabaseSync }).db
  assert.equal((db.prepare('SELECT count(*) AS n FROM searches').get() as { n: number }).n, 0)
})

test('a very long message is read back in full, in parts', () => {
  const store = filled(0)
  const text = Array.from({ length: 6_000 }, (_, n) => `word${n}`).join(' ')
  store.saveMessage('p1', said('m1', 'user', text))
  index(store)
  let read = ''
  let from: string | null | undefined
  do {
    const page = store.read('p1', from ?? undefined)
    assert.ok(page.messages.reduce((sum, piece) => sum + piece.text.length, 0) <= RECALL_RESULT_CHARACTERS)
    read += page.messages.map(piece => piece.text).join('')
    from = page.next
  } while (from)
  assert.equal(read, text)
  assert.match(store.read('p1', store.search('p1', 'word5999').results[0]!.at).messages[0]!.text, /word5999/)
  assert.equal(textPieces('😀'.repeat(10), 5).join(''), '😀'.repeat(10))
  assert.ok(textPieces('😀'.repeat(10), 5).every(piece => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(piece)))
  store.close()
})

test('deleting a thread deletes everything derived from it, and only its own', async () => {
  await inFile(async (path) => {
    const store = new PrivateThreadStore(path)
    for (const id of ['p1', 'p2']) {
      store.create(thread(id))
      store.saveMessage(id, said('m1', 'user', `zebrafinch in ${id}`))
      store.saveMessage(id, { id: 'm2', role: 'assistant', parts: [write('c1', '/a', 'x\n')] })
      store.saveSummary(id, { summary: 'zebrafinch', throughMessageId: 'm1' })
      index(store, id)
    }
    assert.equal(store.startDelete({ ...owner, userId: 'user-2' }, 'p1'), false)
    assert.equal(store.startDelete(owner, 'p1'), true)
    assert.equal(store.get(owner, 'p1'), null, 'gone for its owner at once')
    assert.deepEqual([store.deleting(), store.deleteNext('p1'), store.deleting()], [['p1'], false, []])
    const db = (store as unknown as { db: DatabaseSync }).db
    for (const table of ['threads', 'messages', 'tool_calls', 'edits', 'activity', 'searches']) {
      const left = db.prepare(`SELECT DISTINCT ${table === 'threads' ? 'id' : 'thread_id'} AS thread FROM ${table}`).all() as { thread: string }[]
      assert.deepEqual(left.map(row => row.thread), ['p2'], table)
    }
    const searchTables = () => (db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'search\\_%' ESCAPE '\\'").get() as { n: number }).n
    const each = searchTables()
    assert.ok(each > 0)
    assert.equal(store.search('p2', 'zebrafinch').results.length, 1)
    assert.equal(store.search('p1', 'zebrafinch').results.length, 0)
    store.startDelete(owner, 'p2')
    assert.equal(searchTables(), 0)
    store.close()
  })
})

const call = (id: string, state: string, extra: object = {}) =>
  ({ type: 'tool-computer_exec', toolCallId: id, state, input: { command: id }, ...extra }) as never
const asking = (...approvals: string[]): PrivateUIMessage => ({
  id: 'a1', role: 'assistant', parts: approvals.map(id => call(`call-${id}`, 'approval-requested', { approval: { id } })),
})

test('only the latest reply’s waiting requests can be answered, each once, and nothing else changes', () => {
  const reply = asking('one', 'two')
  const yes = (id: string) => ({ id, approved: true })
  const answered = answerApprovals(reply, [yes('two'), { id: 'one', approved: false, reason: 'No' }])
  assert.deepEqual(answered.parts, [
    call('call-one', 'approval-responded', { approval: { id: 'one', approved: false, reason: 'No' } }),
    call('call-two', 'approval-responded', { approval: { id: 'two', approved: true } }),
  ])
  assert.throws(() => answerApprovals(reply, [yes('one'), yes('forged')]), /no longer waiting/)
  assert.throws(() => answerApprovals(reply, [yes('one'), yes('two'), yes('two')]), /once/)
  assert.throws(() => answerApprovals(reply, [yes('one'), yes('one')]), /once/)
  assert.throws(() => answerApprovals(reply, [yes('one')]), /every request/)
  assert.throws(() => answerApprovals(answered, [yes('one'), yes('two')]), /no longer waiting/, 'answered twice')
  assert.throws(() => answerApprovals(null, [yes('one')]), /no longer waiting/)
  assert.throws(() => answerApprovals(said('u1', 'user', 'hi'), [yes('one')]), /no longer waiting/)
})

test('calls that can no longer finish are closed, and finished ones are untouched', () => {
  const done = call('done', 'output-available', { output: { stdout: 'x' } })
  const message: PrivateUIMessage = { id: 'a1', role: 'assistant', parts: [
    done, call('asked', 'approval-requested', { approval: { id: 'x' } }), call('running', 'input-available'),
    call('denied', 'approval-responded', { approval: { id: 'y', approved: false } }),
    { type: 'tool-computer_exec', toolCallId: 'typing', state: 'input-streaming' } as never,
  ] }
  const states = closeOpenCalls(message).parts.map(part => (part as unknown as { state: string }).state)
  assert.deepEqual(states, ['output-available', 'output-denied', 'output-error', 'output-denied', 'output-error'])
  const finished: PrivateUIMessage = { id: 'a', role: 'assistant', parts: [done] }
  assert.equal(closeOpenCalls(finished), finished)
})

/** Reads a shortened message back as the page does, and says how large each answer was. */
function readWhole(store: PrivateThreadStore, id: string) {
  const page = store.page('p1', { around: id })
  const [short] = page.shortened
  assert.ok(short, `${id} is shortened`)
  const sizes = [Buffer.byteLength(JSON.stringify(page))]
  const pieces: PrivateMessagePiece[] = short.pieces.map((piece, index) => ({ ...piece, value: page.messages[0]!.parts[index]! }))
  const add = (found: ReturnType<typeof store.pieces>, where: 'push' | 'unshift') => {
    assert.ok(found && found.pieces.length > 0)
    sizes.push(Buffer.byteLength(JSON.stringify(found)))
    pieces[where](...found.pieces)
    return found
  }
  for (let { older } = short; older;) ({ older } = add(store.pieces('p1', id, short.revision, { before: older }), 'unshift'))
  for (let { newer } = short; newer;) ({ newer } = add(store.pieces('p1', id, short.revision, { after: newer }), 'push'))
  assert.equal(pieces.reduce((sum, piece) => sum + piece.bytes, 0), short.bytes)
  const parts: unknown[] = []
  for (const piece of pieces) {
    if (piece.slice) (parts.at(-1) as { text: string }).text += (piece.value as { text: string }).text
    else if (piece.large) {
      let json = ''
      for (let from: number | null = 0; from !== null;) {
        const slice: PrivatePartSlice = store.partSlice('p1', id, short.revision, piece.part, from)!
        sizes.push(Buffer.byteLength(JSON.stringify(slice)))
        json += slice.json
        from = slice.next
      }
      parts.push(JSON.parse(json))
    } else parts.push(structuredClone(piece.value))
  }
  return { parts, sizes, first: page.messages[0]!, short }
}

test('a message larger than a page is read in bounded pieces that make up exactly the saved one', () => {
  const store = filled(0)
  const say = (n: number, size: number) => ({ type: 'text' as const, text: `${n} 日本語 😀 “quotes” ${'word '.repeat(size / 5)}` })
  const reply: PrivateUIMessage = { id: 'a1', role: 'assistant', parts: [
    { type: 'step-start' }, say(1, 10), write('huge', '/big.txt', '😀'.repeat(900_000), { linesAdded: 1, linesRemoved: 0 }),
    { type: 'reasoning', text: 'thinking '.repeat(40_000), state: 'done' },
    ...Array.from({ length: 40 }, (_, n) => write(`c${n}`, `/f${n}`, 'x'.repeat(60_000))), say(2, 2_000_000), say(3, 100),
  ] }
  store.saveMessage('p1', said('u1', 'user', `START ${'問い 😀 '.repeat(500_000)} END`))
  store.saveMessage('p1', reply)
  const saved = store.message('p1', 'a1')
  const read = readWhole(store, 'a1')
  assert.deepEqual(read.parts, reply.parts)
  assert.ok(read.sizes.every(size => size < MESSAGE_PAGE_BYTES * 1.3), `${Math.max(...read.sizes)} bytes at most`)
  assert.ok(read.sizes.length > 5)
  assert.deepEqual(read.first.parts.at(-1), reply.parts.at(-1), 'a reply opens at its end, with the answer')
  const asked = readWhole(store, 'u1')
  assert.match((asked.first.parts[0] as { text: string }).text, /^START/, 'the person’s message opens at its start')
  assert.deepEqual(asked.parts, store.message('p1', 'u1')!.parts)

  // Looking changes nothing: what is saved, and what a model would be sent, is still all of it.
  assert.deepEqual(store.message('p1', 'a1'), saved)
  assert.deepEqual(store.range('p1', 1, 1)[0]!.message, reply)
  const tool = store.page('p1', { around: 'a1' }, () => true)
  assert.deepEqual([tool.shortened, tool.messages[0]], [[], reply])
  store.close()
})

test('a large tool call shows as itself before it is read, and pieces of two versions are never mixed', () => {
  const store = filled(0)
  const reply = (text: string): PrivateUIMessage => ({ id: 'a1', role: 'assistant', parts: [
    { type: 'tool-computer_exec', toolCallId: 'c1', state: 'output-available', input: { command: 'cat big' }, output: { stdout: text } } as never,
    { type: 'text', text: 'Done' },
  ] })
  store.saveMessage('p1', reply('a'.repeat(MESSAGE_PAGE_BYTES * 2)))
  const page = store.page('p1')
  const [short] = page.shortened
  assert.deepEqual(page.messages[0]!.parts[0], { type: 'tool-computer_exec', toolCallId: 'c1', state: 'output-available', input: { command: 'cat big' } })
  assert.deepEqual([short!.older, short!.newer, short!.pieces.map(piece => piece.large ?? false)], [null, null, [true, false]])
  assert.ok(store.partSlice('p1', 'a1', short!.revision, 0, 0))
  assert.throws(() => store.partSlice('p1', 'a1', short!.revision, 9, 0), /no longer valid/)
  assert.throws(() => store.partSlice('p1', 'a1', short!.revision, 0, 2 ** 40), /no longer valid/)
  assert.throws(() => store.pieces('p1', 'a1', short!.revision, { before: '7:7' }), /no longer valid/)
  store.saveMessage('p1', reply('b'.repeat(MESSAGE_PAGE_BYTES * 2)))
  assert.equal(store.partSlice('p1', 'a1', short!.revision, 0, 0), null)
  assert.equal(store.pieces('p1', 'a1', short!.revision, { before: '1:0' }), null)
  assert.equal(store.partSlice('p1', 'gone', 0, 0, 0), null)
  store.saveMessage('p1', reply('b'.repeat(MESSAGE_PAGE_BYTES * 2)))
  assert.equal(store.page('p1').shortened[0]!.revision, short!.revision + 1, 'a save that changes nothing keeps the version')
  store.close()
})

test('a large message from an older host is read the same way', async () => {
  await inFile((path) => {
    const old = oldHost(path, { summary: true })
    old.create('p1')
    const parts = Array.from({ length: 30 }, (_, n) => write(`c${n}`, `/f${n}`, `${n}`.repeat(100_000)))
    old.save('p1', [said('u1', 'user', 'go'), { id: 'a1', role: 'assistant', parts }])
    old.db.close()
    const store = new PrivateThreadStore(path)
    assert.deepEqual(readWhole(store, 'a1').parts, parts)
    store.close()
  })
})

const all = (store: PrivateThreadStore, id = 'p1') => store.range(id, 0, store.lastPosition(id)).map(row => row.message)

test('deleting an exchange takes its replies, activity, search text and the summary that covers it', () => {
  const store = filled(6)
  store.saveMessage('p1', { id: 'a7', role: 'assistant', parts: [write('w1', '/a.txt', 'x\n')] })
  store.saveSummary('p1', { summary: 'message 3 was said', throughMessageId: 'm4' })
  index(store)
  // From any message of the exchange; `m6` has a second reply after it.
  assert.deepEqual(store.deleteTurn('p1', 'm6'), ['m5', 'm6', 'a7'])
  assert.equal(store.summary('p1')?.throughMessageId, 'm4', 'a summary of earlier messages is kept')
  assert.equal(store.activity('p1').totals.calls, 0)
  assert.deepEqual(store.deleteTurn('p1', 'm3'), ['m3', 'm4'])
  assert.equal(store.summary('p1'), null)
  assert.deepEqual(store.searchMessages('p1', 'message').results.map(row => row.messageId), ['m2', 'm1'])
  // Deleting the first exchange leaves no earlier page to ask for.
  store.saveMessage('p1', said('m8', 'user', 'next'))
  store.deleteTurn('p1', 'm1')
  assert.deepEqual([ids(store.page('p1')), store.page('p1').older], [['m8'], null])
  assert.throws(() => store.deleteTurn('p1', 'm1'), /no longer in this thread/)
  store.deleteTurn('p1', 'm8')
  assert.equal(store.hasMessages('p1'), false)
  store.close()
})

test('deleting from a thread that came from the cloud keeps what was said there', () => {
  const store = new PrivateThreadStore(':memory:')
  store.create(thread('p1'), 'Said in the cloud')
  for (const [id, role] of [['u1', 'user'], ['a1', 'assistant'], ['u2', 'user']] as const) store.saveMessage('p1', said(id, role, id))
  store.saveSummary('p1', { summary: 'Cloud and u1', throughMessageId: 'a1' })
  store.deleteTurn('p1', 'u1')
  assert.deepEqual(store.summary('p1'), { summary: 'Said in the cloud', throughMessageId: null })
  store.close()
})

test('retrying keeps the message and deletes only its replies', () => {
  const store = filled(4)
  assert.deepEqual(store.deleteTurn('p1', 'm4', true), ['m4'])
  assert.deepEqual(all(store).map(message => message.id), ['m1', 'm2', 'm3'])
  assert.deepEqual(store.deleteTurn('p1', 'm3', true), [], 'nothing to delete before a reply')
  store.close()
})

test('a folder change is saved after the newest message, once, and goes when it is undone', () => {
  const store = filled(2)
  const change = (id: string) => folderChangeOf(store.message('p1', id))
  store.changeFolder(owner, 'p1', '/a')
  assert.deepEqual(change('m2'), { from: null, to: '/a' })
  store.changeFolder(owner, 'p1', '/b')
  assert.deepEqual(change('m2'), { from: null, to: '/b' })
  store.changeFolder(owner, 'p1', null)
  assert.equal(change('m2'), null)
  assert.equal(store.message('p1', 'm2')?.metadata, undefined)
  assert.equal(store.folderChanged('p1'), false)

  store.changeFolder(owner, 'p1', '/a')
  store.saveMessage('p1', said('m3', 'user', 'three'))
  store.saveMessage('p1', said('m4', 'assistant', 'four'))
  store.changeFolder(owner, 'p1', '/b')
  // The deleted exchange's change moves up, so the lines still end at the folder the thread has.
  store.deleteTurn('p1', 'm4')
  assert.deepEqual(change('m2'), { from: null, to: '/b' })
  assert.equal(store.get(owner, 'p1')?.folder, '/b')

  // An empty thread has nothing to say it after.
  store.create(thread('p2'))
  assert.equal(store.changeFolder(owner, 'p2', '/a')?.folder, '/a')
  assert.equal(store.folderChanged('p2'), false)
  store.close()
})

test('a branch copies up to one message, in the folder the thread had there', () => {
  const store = filled(2)
  store.changeFolder(owner, 'p1', '/a')
  store.saveMessage('p1', said('m3', 'user', 'three'))
  store.saveMessage('p1', { id: 'm4', role: 'assistant', parts: [write('w1', '/a/x.txt', 'x\n')] })
  store.changeFolder(owner, 'p1', '/b')
  store.saveMessage('p1', said('m5', 'user', 'five'))
  store.saveSummary('p1', { summary: 'one and two', throughMessageId: 'm2' })
  const source = store.get(owner, 'p1')!

  const first = store.branch(source, 'm2', { id: 'b1', title: 'Thread branch', now: 9 })
  assert.deepEqual([first.folder, first.title, first.agentId], [null, 'Thread branch', 'agent-1'])
  assert.deepEqual(all(store, 'b1'), [said('m1', 'user', 'message 1'), said('m2', 'assistant', 'message 2')], 'without the change after it')
  assert.equal(store.summary('b1')?.summary, 'one and two')

  const second = store.branch(source, 'm4', { id: 'b2', title: 'x', now: 9 })
  assert.equal(second.folder, '/a')
  assert.deepEqual(folderChangeOf(store.message('b2', 'm2')), { from: null, to: '/a' })
  index(store, 'b2')
  assert.equal(store.activity('b2').totals.calls, 1)
  assert.equal(store.branch(source, 'm5', { id: 'b3', title: 'x', now: 9 }).folder, '/b')
  assert.equal(store.branch(source, 'm1', { id: 'b4', title: 'x', now: 9 }).folder, null)
  assert.equal(store.summary('b4'), null, 'a summary of later messages is not copied')
  assert.equal(all(store).length, 5, 'the thread itself is unchanged')
  store.close()
})
