/* eslint-disable @typescript-eslint/no-require-imports */
require('tsx/cjs')
const assert = require('node:assert/strict')
const Module = require('node:module')
const test = require('node:test')

const state = { client: {}, watches: [], stored: new Map(), queries: new Map(), writes: 0 }
const named = path => new Proxy({}, { get: (_target, key) => `${path}${String(key)}` })
const api = {
  chat: { personal: named('personal.') },
  collaboration: { rooms: named('rooms.') },
}
const convexClient = {
  api,
  convexWorkspaceId: () => 'workspace-1',
  getMobileConvexClient: () => { if (!state.client) throw new Error('Connect to your workspace to continue.'); return state.client },
  queryConvex: async (query, args) => state.queries.get(query)(args),
  subscribeConvex: (query, args, onValue, onError = () => {}) => {
    const watch = { query, args: structuredClone(args), onValue, onError, active: true }
    state.watches.push(watch)
    state.onSubscribe?.(watch)
    return () => { watch.active = false }
  },
}
const originalLoad = Module._load
Module._load = function (request, ...rest) {
  if (request === './convexClient') return convexClient
  if (request === '@react-native-async-storage/async-storage') {
    return { __esModule: true, default: {
      getItem: async key => state.stored.get(key) ?? null,
      setItem: async (key, value) => { state.writes++; state.stored.set(key, value) },
      removeItem: async (key) => { state.stored.delete(key) },
    } }
  }
  if (['./appApi', './modeState', './overlayClient'].includes(request)) return {}
  return originalLoad.call(this, request, ...rest)
}
const { watchMessageWindow } = require('../services/messageWindow.ts')
const chatStorage = require('../services/chatStorage.ts')
const { watchAgentMessages } = require('../services/agentThreadService.ts')
const { subscribeRoomMessages } = require('../services/collaborationService.ts')
const paging = require('../lib/transcriptPaging.ts')
const { LOCAL_MESSAGE_ID, withLocalMessages } = require('../lib/roomMessages.ts')
const { comparePositions } = require('../../../src/shared/chat/message-position.ts')
Module._load = originalLoad

const PAGES = new Set(['rooms.messagePage', 'personal.messagePage'])
const active = (query) => state.watches.filter(watch => watch.active && (query ? watch.query === query : true))
const activePages = () => state.watches.filter(watch => watch.active && PAGES.has(watch.query))
const tick = () => new Promise(resolve => setImmediate(resolve))

function reset() {
  Object.assign(state, { client: {}, watches: [], stored: new Map(), queries: new Map(), writes: 0, onSubscribe: undefined })
}

/** The same rules as the Convex reader: exact edges and a message limit. Results arrive when `deliver` is called. */
class Server {
  constructor(count, tied = 1) {
    this.rows = Array.from({ length: count }, (_, index) => this.row(index, Math.floor(index / tied)))
  }

  row(index, createdAt) {
    return { message: { id: `m${index}`, content: `Message ${index}`, createdAt }, at: { createdAt, insertedAt: index } }
  }

  add(values = {}) {
    const index = this.rows.length
    const row = this.row(index, this.rows.at(-1).at.createdAt + 1)
    Object.assign(row.message, values)
    this.rows.push(row)
    return row
  }

  read({ direction, newest, oldest, limit }) {
    const below = ({ at }) => !newest || comparePositions(at, newest) < (newest.inclusive ? 1 : 0)
    const above = ({ at }) => !oldest || comparePositions(at, oldest) > (oldest.inclusive ? -1 : 0)
    const found = this.rows.filter(row => below(row) && above(row))
    const page = (direction === 'older' ? found.slice(-limit) : found.slice(0, limit)).reverse()
    return { messages: page.map(row => ({ ...row.message })), positions: page.map(row => row.at), complete: page.length === found.length }
  }

  /** Answers every page whose result changed, like live queries do. */
  deliver() {
    for (let round = 0; round < 50; round++) {
      let sent = false
      for (const watch of activePages()) {
        const result = this.read(watch.args)
        const key = JSON.stringify(result)
        if (!watch.active || watch.key === key) continue
        watch.key = key
        sent = true
        watch.onValue(result)
      }
      if (!sent) return
    }
    assert.fail('The pages never settled.')
  }
}

const replies = { query: 'rooms.activePublicStreams', args: { workspaceId: 'workspace-1', conversationId: 'room-1' }, generatingId: message => message.status === 'generating' ? message.id : null }
const stream = (id, text, sequence = 1) => ({
  assistantMessageId: id, runId: 'run', receiptId: 'receipt', executionGeneration: 1, invocation: 1, sequence, text, status: 'streaming',
})

function open(pageSize, overrides = {}) {
  const seen = { views: [], errors: [] }
  const handle = watchMessageWindow({
    query: 'rooms.messagePage', args: { workspaceId: 'workspace-1', conversationId: 'room-1' }, pageSize, replies,
    onChange: view => seen.views.push(view), onError: error => seen.errors.push(error), ...overrides,
  })
  return { handle, seen, view: () => seen.views.at(-1), ids: () => seen.views.at(-1).rows.map(row => row.message.id) }
}

/** A reader with a real screen: every page request comes from where the rows are. */
class Reader {
  constructor(server, thread, rowHeight, height) {
    Object.assign(this, { server, thread, rowHeight, height, most: { subscriptions: 0, rows: 0 }, seen: new Set() })
    this.anchor = thread.ids()[0]
    this.page()
  }

  /** Oldest first, as the transcript shows them. */
  rows() {
    return this.thread.ids().reverse().map((id, index) => ({ id, top: index * this.rowHeight, bottom: (index + 1) * this.rowHeight }))
  }

  place(rows) {
    const row = rows.find(({ id }) => id === this.anchor)
    assert.ok(row, 'the message being read is never unloaded')
    return Math.max(0, Math.min(row.top, rows.at(-1).bottom - this.height))
  }

  page() {
    for (let round = 0; round < 50; round++) {
      const before = this.thread.view()
      const view = paging.transcriptPaging(before, message => message.id)
      const rows = this.rows()
      const request = paging.requestNearReader(rows, { top: this.place(rows), height: this.height }, view)
      paging.applyPageRequest(request, view.pagesOf, this.thread.handle)
      // Pages still loading count too.
      this.most.subscriptions = Math.max(this.most.subscriptions, activePages().length)
      this.server.deliver()
      this.most.subscriptions = Math.max(this.most.subscriptions, activePages().length)
      this.most.rows = Math.max(this.most.rows, this.thread.view().rows.length)
      if (this.thread.view() === before) return
    }
    assert.fail('Paging never settled.')
  }

  scroll(screens) {
    const rows = this.rows()
    const from = this.place(rows)
    const to = Math.max(0, Math.min(from + screens * this.height, rows.at(-1).bottom - this.height))
    const moved = rows.find(row => row.bottom > to)
    const stuck = moved.id === this.anchor
    this.anchor = moved.id
    for (const top of [from, to]) for (const row of rows) if (row.bottom > top && row.top < top + this.height) this.seen.add(row.id)
    this.page()
    return !stuck
  }
}

test('each kind of thread opens with its own page size', () => {
  reset()
  chatStorage.subscribePersonalChat('personal-conversation-0001', () => {})
  assert.equal(activePages()[0].args.limit, 30)
  reset()
  watchAgentMessages('workspace-1', 'thread-1', () => {}, () => {})
  assert.equal(activePages()[0].args.limit, 30)
  for (const [room, options, limit] of [
    [{ isAgentThread: false }, {}, 100],
    [{ isAgentThread: true }, {}, 30],
    [{ isAgentThread: true }, { threadRootMessageId: 'root-1' }, 100],
  ]) {
    reset()
    subscribeRoomMessages('room-1', options, () => {})
    active('rooms.access')[0].onValue({ title: 'Room', conversationType: 'channel', ...room })
    assert.deepEqual(activePages().map(watch => watch.args.limit), [limit])
    assert.equal(activePages()[0].args.threadRootMessageId, options.threadRootMessageId)
  }
})

for (const [pageSize, rowHeight] of [[30, 400], [30, 60], [100, 80]]) {
  test(`reading 10,000 ${rowHeight}px messages to the first and back, ${pageSize} at a time, stays bounded and misses nothing`, (context) => {
    reset()
    // Seven messages share each time, so most pages end among equal timestamps.
    const server = new Server(10_000, 7)
    const thread = open(pageSize)
    assert.equal(activePages().length, 1)
    server.deliver()
    const reader = new Reader(server, thread, rowHeight, 800)
    const order = new Map(server.rows.map((row, index) => [row.message.id, index]))
    const check = () => {
      const view = thread.view()
      const ids = thread.ids()
      assert.equal(new Set(ids).size, ids.length, 'no message is repeated')
      assert.equal(ids[0], server.rows.at(-1).message.id, 'the newest page stays loaded')
      for (let index = 1; index < ids.length; index++) {
        if (index === view.liveCount) assert.ok(order.get(ids[index - 1]) > order.get(ids[index]))
        else assert.equal(order.get(ids[index - 1]) - 1, order.get(ids[index]), 'no message is missing')
      }
      const pages = new Set(view.rows.map(row => row.pageId))
      assert.equal(activePages().length, pages.size, 'one subscription per page, and none for pages that are gone')
      assert.equal(new Set(activePages().map(watch => JSON.stringify(watch.args))).size, activePages().length)
    }
    const read = (screens) => { while (reader.scroll(screens)) check() }

    read(-0.9)
    assert.equal(thread.ids().at(-1), 'm0')
    assert.equal(thread.view().hasOlder, false)
    assert.equal(thread.view().gap, true)
    assert.equal(reader.seen.size, 10_000, 'every message was on screen on the way up')
    reader.seen.clear()
    read(0.9)
    assert.equal(thread.view().gap, false)
    assert.equal(reader.seen.size, 10_000, 'every message was on screen on the way down')

    context.diagnostic(`${pageSize} per page, ${rowHeight}px rows: at most ${reader.most.subscriptions} subscriptions and ${reader.most.rows} messages loaded; ${state.watches.length} pages read`)
    // The pages within 3 screens either side of the reader, which can start and end partway through one, the newest
    // page, and one loading.
    const most = Math.ceil(7 * 800 / (pageSize * rowHeight)) + 1 + 1 + 1
    assert.ok(reader.most.subscriptions <= most, `at most ${most} pages, not ${reader.most.subscriptions}`)
    assert.ok(reader.most.rows <= most * pageSize)
    thread.handle.stop()
    assert.equal(active().length, 0)
  })
}

test('a gap loads from the reader side until it closes', () => {
  reset()
  const server = new Server(300)
  const thread = open(30)
  server.deliver()
  thread.handle.openAround(server.rows[100].at)
  server.deliver()
  assert.equal(thread.view().gap, true)
  let before = thread.view().rows.length
  while (thread.view().gap) {
    thread.handle.loadNewer()
    thread.handle.loadNewer()
    assert.equal(thread.view().loadingGap, true, 'asking twice loads one page')
    server.deliver()
    assert.ok(!thread.view().gap || thread.view().rows.length > before)
    before = thread.view().rows.length
  }
  assert.deepEqual(thread.ids().reverse(), server.rows.slice(71).map(row => row.message.id))
})

test('opening around a message keeps it loaded until the reader gets there, and jumping to the latest drops it', () => {
  reset()
  const server = new Server(1_000)
  const thread = open(30)
  server.deliver()
  const live = new Set(thread.view().rows.map(row => row.pageId))
  thread.handle.openAround(server.rows[500].at)
  // The reader is still at the end while the page loads, and for a moment after.
  thread.handle.keepPages(live)
  server.deliver()
  thread.handle.keepPages(live)
  assert.ok(thread.ids().includes('m500'))
  assert.ok(thread.ids().includes('m480') && thread.ids().includes('m520'), 'messages on both sides load')
  assert.equal(activePages().length, 3)
  const target = thread.view().rows.find(row => row.message.id === 'm500').pageId
  thread.handle.keepPages(new Set([target]))
  assert.equal(activePages().length, 2)
  // Now that they have been there, leaving drops it.
  thread.handle.keepPages(live)
  assert.equal(activePages().length, 1)
  thread.handle.openAround(server.rows[500].at)
  server.deliver()
  thread.handle.showLatest()
  assert.equal(activePages().length, 1)
  assert.equal(thread.view().gap, false)
  assert.deepEqual(thread.ids(), server.rows.slice(-30).reverse().map(row => row.message.id))
})

test('opening a message whose pages join the live ones keeps it loaded until the reader gets there', () => {
  reset()
  const server = new Server(1_000)
  const thread = open(100)
  server.deliver()
  const live = new Set(thread.view().rows.map(row => row.pageId))
  thread.handle.openAround(server.rows[850].at)
  thread.handle.keepPages(live)
  server.deliver()
  assert.equal(thread.view().gap, false, 'nothing was left between them')
  thread.handle.keepPages(live)
  assert.ok(thread.ids().includes('m850'))
  thread.handle.keepPages(new Set([thread.view().rows.find(row => row.message.id === 'm850').pageId]))
  thread.handle.keepPages(live)
  assert.equal(activePages().length, 1, 'once they have been there, leaving drops it')

  // A reader who scrolls somewhere else instead doesn't keep it loaded forever, and neither does a deleted message.
  thread.handle.openAround(server.rows[850].at)
  server.deliver()
  thread.handle.loadOlder()
  server.deliver()
  thread.handle.keepPages(live)
  assert.equal(activePages().length, 1)
  thread.handle.openAround({ createdAt: 850.5, insertedAt: 1 })
  server.deliver()
  thread.handle.keepPages(live)
  assert.equal(activePages().length, 1)
})

test('a live reply keeps updating while old history is open', () => {
  reset()
  const server = new Server(1_000)
  const reply = server.add({ status: 'generating', content: '' })
  const thread = open(30)
  server.deliver()
  const first = active('rooms.activePublicStreams')
  assert.deepEqual(first.map(watch => watch.args.messageIds), [[reply.message.id]])
  first[0].onValue([stream(reply.message.id, 'Working on it')])

  server.rows[500].message.status = 'generating'
  thread.handle.openAround(server.rows[500].at)
  server.deliver()
  thread.handle.keepPages(new Set(thread.view().rows.slice(thread.view().liveCount).map(row => row.pageId)))
  assert.equal(thread.view().gap, true)
  assert.equal(first[0].active, false)
  assert.equal(thread.view().streams[0].text, 'Working on it', 'the reply keeps its text while the next subscription answers')
  const [second] = active('rooms.activePublicStreams')
  assert.deepEqual(second.args.messageIds, [reply.message.id, 'm500'], 'the newest reply comes first')
  first[0].onValue([stream(reply.message.id, 'Late')])
  second.onValue([stream(reply.message.id, 'Nearly done', 2)])
  assert.equal(thread.view().streams[0].text, 'Nearly done')

  Object.assign(reply.message, { status: 'completed', content: 'Done' })
  server.add()
  server.rows[500].message.status = 'completed'
  server.deliver()
  assert.equal(thread.view().rows[1].message.content, 'Done')
  assert.equal(thread.view().streams.length, 0)
  assert.equal(active('rooms.activePublicStreams').length, 0)
  assert.equal(thread.view().gap, true, 'the reader is still in old history')
})

test('a page whose edges change keeps its rows until its new result arrives', () => {
  reset()
  const server = new Server(60)
  const thread = open(30)
  server.deliver()
  const [before] = activePages()
  const newest = server.add()
  before.onValue(server.read(before.args))
  assert.equal(before.active, false, 'the old edges are unsubscribed')
  assert.equal(activePages().length, 1)
  assert.deepEqual(thread.ids(), [newest.message.id, ...server.rows.slice(30, 60).reverse().map(row => row.message.id)])
  server.deliver()
  assert.equal(thread.ids().length, 31)
})

test('cached results that arrive while subscribing are applied once', () => {
  reset()
  const server = new Server(90)
  state.onSubscribe = (watch) => { if (PAGES.has(watch.query)) watch.onValue(server.read(watch.args)) }
  const thread = open(30)
  assert.equal(thread.ids().length, 30)
  thread.handle.loadOlder()
  thread.handle.loadOlder()
  assert.equal(thread.ids().length, 90)
  assert.equal(new Set(thread.ids()).size, 90)
  assert.equal(activePages().length, 3)
})

test('nothing arrives after a switch, and a new account never reuses the old window', () => {
  reset()
  const server = new Server(90)
  const thread = open(30)
  const [late] = activePages()
  thread.handle.stop()
  late.onValue(server.read(late.args))
  late.onError(new Error('late'))
  thread.handle.loadOlder()
  assert.equal(thread.seen.views.filter(view => view.rows.length).length, 0)
  assert.equal(thread.seen.errors.length, 0)
  assert.equal(active().length, 0)

  const second = open(30)
  server.deliver()
  assert.equal(second.ids().length, 30)
  const count = state.watches.length
  state.client = {}
  second.handle.loadOlder()
  assert.equal(state.watches.length, count, 'the new account reads nothing for the old window')
  assert.equal(active().length, 0)
  assert.equal(second.view().rows.length, 0)
  second.handle.loadOlder()
  assert.equal(state.watches.length, count)
  state.client = null
  assert.throws(() => open(30), /Connect to your workspace/)
})

test('losing access clears every page, does not loop, and recovers if access returns', () => {
  reset()
  const server = new Server(300)
  server.rows.at(-1).message.status = 'generating'
  const thread = open(30)
  server.deliver()
  thread.handle.loadOlder()
  server.deliver()
  active('rooms.activePublicStreams')[0].onValue([stream('m299', 'Private')])
  const [, older] = activePages()
  state.onSubscribe = watch => watch.onError(new Error('Server Error'))
  older.onError(new Error('Server Error'))
  assert.equal(older.active, false)
  assert.deepEqual([thread.view().rows.length, thread.view().streams.length, thread.view().failed], [0, 0, true])
  assert.deepEqual(activePages().map(watch => watch.args), [{ workspaceId: 'workspace-1', conversationId: 'room-1', direction: 'older', limit: 30 }])
  assert.equal(active('rooms.activePublicStreams').length, 0)
  assert.ok(thread.seen.errors.length >= 1)
  older.onValue(server.read(older.args))
  assert.equal(thread.view().rows.length, 0)

  state.onSubscribe = undefined
  server.deliver()
  assert.deepEqual([thread.view().rows.length, thread.view().failed], [30, false])

  // A room that can't be read any more answers with an empty page instead of an error.
  server.rows = []
  server.deliver()
  assert.equal(thread.view().rows.length, 0)
})

test('a room clears when its access goes, whatever its pages say', () => {
  for (const lose of [watch => watch.onValue(null), watch => watch.onError(new Error('Server Error'))]) {
    reset()
    const server = new Server(200)
    const seen = []
    const room = subscribeRoomMessages('room-1', { threadRootMessageId: 'root-1' }, value => seen.push(value))
    const [access] = active('rooms.access')
    access.onValue({ title: 'Room', conversationType: 'channel', isAgentThread: false })
    server.deliver()
    active('rooms.message')[0].onValue({ id: 'root-1', content: 'Root' })
    assert.equal(seen.at(-1).messages.length, 100)
    const [page] = activePages()
    lose(access)
    assert.equal(seen.at(-1), null)
    assert.equal(activePages().length, 0)
    const count = seen.length
    page.onValue(server.read(page.args))
    active('rooms.message')[0].onValue({ id: 'root-1', content: 'Root' })
    assert.equal(seen.length, count)
    room.stop()
    assert.equal(active().length, 0)
  }
})

const CHAT = 'personal-conversation-0001'
const summary = { _id: CHAT, title: 'Chat', createdAt: 1, lastModified: 2, askModelIds: [], actModelId: 'model', lastMode: 'act' }
class PersonalServer extends Server {
  row(index, createdAt) {
    const row = super.row(index, createdAt)
    return { ...row, message: { contextUser: null, outputs: [], message: {
      _id: `m${index}`, turnId: `turn-${index}`, role: 'user', content: `Message ${index}`, parts: [], createdAt, status: 'completed',
    } } }
  }
}
const snapshotOf = async () => (await chatStorage.loadChatSnapshot(CHAT))?.messages.map(message => message.id) ?? null
async function saved() { for (let index = 0; index < 30; index++) await tick(); return snapshotOf() }

test('a personal chat opens its newest page alone, jumps to an unloaded turn and saves only the newest run', async () => {
  reset()
  const server = new PersonalServer(10_000)
  const seen = []
  const chat = chatStorage.subscribePersonalChat(CHAT, (value, next) => seen.push([value, next]))
  server.deliver()
  assert.equal(seen.length, 0, 'nothing shows before the chat itself is readable')
  active('personal.getSummary')[0].onValue(summary)
  assert.deepEqual([seen.at(-1)[0].messages.length, seen.at(-1)[0].messages[0].id, seen.at(-1)[1].hasOlder], [30, 'm9970', true])
  chat.loadOlder()
  server.deliver()
  const newestRun = server.rows.slice(-60).map(row => row.message.message._id)
  assert.deepEqual(await saved(), newestRun)

  state.queries.set('personal.messagePlace', async ({ turnId }) => server.rows.find(row => row.message.message.turnId === turnId)?.at ?? null)
  assert.equal(await chat.openTurn('turn-missing'), false)
  assert.equal(await chat.openTurn('turn-400'), true)
  server.deliver()
  const [shown, pages] = seen.at(-1)
  assert.ok(shown.messages.some(message => message.id === 'm400'))
  assert.equal(shown.messages.at(-1).id, 'm9999')
  assert.ok(pages.gapAfterId.startsWith('turn-4'))
  assert.ok(pages.pagesOf.get('turn-400').length === 1)
  assert.deepEqual(await saved(), newestRun, 'the disconnected page is never saved')

  const refreshed = await chat.refresh('turn-9999')
  assert.equal(refreshed.messages.length, shown.messages.length, 'a refresh keeps every loaded page')

  const opening = chat.openTurn('turn-5000')
  chat.stop()
  assert.equal(await opening, false, 'a jump that finishes after a switch does nothing')
  assert.equal(await chat.refresh('turn-9999'), null)
  assert.equal(active().length, 0)
})

test('losing a personal chat clears it and its saved copy, and late results change nothing', async () => {
  for (const lose of [watch => watch.onValue(null), watch => watch.onError(new Error('Server Error'))]) {
    reset()
    const server = new PersonalServer(90)
    const seen = []
    const chat = chatStorage.subscribePersonalChat(CHAT, value => seen.push(value))
    const [details] = active('personal.getSummary')
    details.onValue(summary)
    server.deliver()
    const [page] = activePages()
    // The save that is still under way must not outlive the removal.
    lose(details)
    page.onValue(server.read(page.args))
    assert.equal(seen.at(-1), null)
    assert.equal(activePages().length, 0)
    assert.equal(await saved(), null)
    assert.equal([...state.stored.keys()].filter(key => key.includes(CHAT)).length, 0)
    chat.stop()
  }
})

test('loading a chat once reads one page', async () => {
  reset()
  const server = new PersonalServer(500)
  const reads = []
  state.queries.set('personal.getSummary', async () => summary)
  state.queries.set('personal.messagePage', async (args) => { reads.push(args); return server.read(args) })
  const chat = await chatStorage.loadChat(CHAT)
  assert.equal(chat.messages.length, 30)
  assert.deepEqual(reads.map(({ direction, limit }) => [direction, limit]), [['older', 30]])
})

test('page requests follow the screen and only count the reader side of a gap', () => {
  const rows = Array.from({ length: 20 }, (_, index) => ({ id: `r${index}`, top: index * 500, bottom: (index + 1) * 500 }))
  const base = { hasOlder: true, loadingOlder: false, loadingGap: false, gapAfterId: null }
  const at = (top, values = {}) => paging.requestNearReader(rows, { top, height: 1_000 }, { ...base, ...values })
  assert.deepEqual(at(9_000), { near: rows.slice(11).map(row => row.id), load: null })
  assert.equal(at(1_400).load, 'older')
  assert.equal(at(1_600).load, null)
  assert.equal(at(0, { loadingOlder: true }).load, null)
  assert.equal(at(0, { hasOlder: false }).load, null)
  // The gap is under r9, which ends at 5,000.
  assert.deepEqual(at(3_000, { gapAfterId: 'r9' }).near.at(-1), 'r9')
  assert.equal(at(3_000, { gapAfterId: 'r9' }).load, 'newer')
  assert.equal(at(3_000, { gapAfterId: 'r9', loadingGap: true }).load, null)
  assert.equal(at(5_500, { gapAfterId: 'r9' }).near[0], 'r10')
  assert.equal(at(5_500, { gapAfterId: 'r9' }).load, null)
  assert.deepEqual(paging.requestNearReader([], { top: 0, height: 1_000 }, base), { near: [], load: null })
  assert.deepEqual(paging.requestNearReader(rows, { top: 0, height: 0 }, base), { near: [], load: null })
})

test('only rows near the screen mount, and unmeasured rows keep their first guess', () => {
  const heights = new Map([['r0', 100], ['gone', 5_000]])
  const rows = [{ id: 'r0' }, { id: 'r1' }]
  const [, guessed] = paging.placeRows(rows, heights, 20)
  assert.deepEqual([guessed.top, guessed.bottom], [120, 220])
  assert.equal(heights.has('gone'), false, 'heights are kept only for loaded rows')
  heights.set('r0', 300)
  assert.equal(paging.placeRows(rows, heights, 20)[1].bottom, 420)

  const many = Array.from({ length: 300 }, (_, index) => ({ id: `r${index}`, top: index * 100, bottom: (index + 1) * 100 }))
  const mounted = paging.rowsToMount(many, { top: 10_000, height: 800 }, new Set(['r299']))
  assert.ok(mounted.has('r100') && mounted.has('r107') && mounted.has('r299') && !mounted.has('r60') && !mounted.has('r150'))
  assert.ok(mounted.size <= 800 * 4 / 100 + 3, 'four screens of rows, and the live reply')
})

test('messages being sent keep their place, and messages from unloaded pages go', () => {
  const local = { id: `${LOCAL_MESSAGE_ID}n1`, clientNonce: 'n1', createdAt: 5, content: 'Sending', authorKind: 'human' }
  const row = (id, createdAt, clientNonce) => ({ id, createdAt, clientNonce, content: id, authorKind: 'human' })
  const ids = messages => messages.map(message => message.id)
  assert.deepEqual(ids(withLocalMessages([row('b', 5), row('a', 5), row('c', 6)], [row('unloaded', 1), local])), ['b', 'a', local.id, 'c'])
  const arrived = withLocalMessages([row('b', 5), row('saved', 6, 'n1')], [local])
  assert.deepEqual(ids(arrived), ['b', 'saved'])
  assert.deepEqual(ids(withLocalMessages([row('b', 5)], arrived)), ['b'], 'a saved message does not come back when its page unloads')
})
