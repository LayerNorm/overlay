import assert from 'node:assert/strict'
import test from 'node:test'
import { comparePositions, type MessagePage, type MessagePageRange, type MessagePosition } from './message-position'
import {
  applyResults, createMessageWindow, keepPages, loadNewer, loadOlder, openAround, showLatest, windowPages, windowStatus,
  type MessageWindow,
} from './message-window'

type Row = { id: string; size: number; at: MessagePosition }
const BUDGET = 40

/** The same rules as the Convex reader: exact edges, a message limit and a size budget. */
class Server {
  rows: Row[] = []
  private inserted = 0
  add(createdAt: number, size = 1) {
    this.inserted += 1
    this.rows.push({ id: `m${this.inserted}`, size, at: { createdAt, insertedAt: this.inserted } })
    this.rows.sort((left, right) => comparePositions(left.at, right.at))
    return this.rows.find(row => row.id === `m${this.inserted}`)!
  }
  read(range: MessagePageRange): MessagePage<Row> {
    let found = this.rows.filter(({ at }) => {
      const top = range.newest ? comparePositions(at, range.newest) : -1
      const bottom = range.oldest ? comparePositions(at, range.oldest) : 1
      return (top < 0 || (top === 0 && range.newest!.inclusive)) && (bottom > 0 || (bottom === 0 && range.oldest!.inclusive))
    })
    if (range.direction === 'older') found = found.reverse()
    const page: Row[] = []
    let size = 0
    for (const row of found) {
      if (page.length && (page.length >= range.limit || size + row.size > BUDGET)) break
      page.push({ ...row })
      size += row.size
    }
    const complete = page.length === found.length
    if (range.direction === 'newer') page.reverse()
    return { messages: page, positions: page.map(row => row.at), complete }
  }
}

/** Stands in for the live queries: every page's result follows the server, and arrives when `deliver` says so. */
class Client {
  window: MessageWindow<Row>
  reads = 0
  private results = new Map<number, MessagePage<Row>>()
  private keys = new Map<number, string>()
  private applied: ReadonlyMap<number, MessagePage<Row>> = new Map()
  constructor(private readonly server: Server, pageSize: number) { this.window = createMessageWindow<Row>(pageSize) }

  deliver(chance = () => true) {
    const ids = new Set<number>()
    for (const page of windowPages(this.window)) {
      ids.add(page.id)
      const key = JSON.stringify(page.range)
      // A page whose edges changed has no result until the new query answers.
      if (this.keys.get(page.id) !== key) { this.results.delete(page.id); this.keys.set(page.id, key) }
      if (!chance()) continue
      const next = this.server.read(page.range)
      if (JSON.stringify(next) === JSON.stringify(this.results.get(page.id))) continue
      this.results.set(page.id, next)
      this.reads += 1
    }
    for (const id of [...this.results.keys()]) if (!ids.has(id)) this.results.delete(id)
    const results = new Map(this.results)
    this.window = applyResults(this.window, results, this.applied)
    this.applied = results
  }
  settle() {
    for (let round = 0; round < 60; round++) {
      const before = this.window
      this.deliver()
      if (before === this.window) return
    }
    assert.fail('The window never settled.')
  }
  run(pages: MessageWindow<Row>['live'] | null) { return (pages ?? []).flatMap(page => page.rows ?? []).map(row => row.message.id) }
}

function assertNoHoles(server: Server, ids: string[], label: string) {
  assert.equal(new Set(ids).size, ids.length, `${label}: a message is on screen twice`)
  if (!ids.length) return
  const all = server.rows.map(row => row.id).reverse()
  const start = all.indexOf(ids[0]!)
  assert.deepEqual(ids, all.slice(start, start + ids.length), `${label}: a message is missing or out of order`)
}

function assertCorrect(server: Server, client: Client) {
  const { live, reading } = client.window
  const liveIds = client.run(live)
  assertNoHoles(server, liveIds, 'live')
  assert.equal(liveIds[0], server.rows.at(-1)?.id, 'the live end is always loaded')
  assertNoHoles(server, client.run(reading), 'reading')
  assert.equal(new Set([...liveIds, ...client.run(reading)]).size, liveIds.length + client.run(reading).length)
  // Each message shows its latest content, not just its place.
  const sizes = new Map(server.rows.map(row => [row.id, row.size]))
  for (const page of windowPages(client.window)) for (const row of page.rows ?? []) assert.equal(row.message.size, sizes.get(row.message.id))
}

test('scrolling to the first message and back loads everything once and keeps only nearby pages', () => {
  const server = new Server()
  for (let index = 0; index < 2_000; index++) server.add(Math.floor(index / 7))
  const client = new Client(server, 30)
  client.settle()
  const seen = new Set(client.run(client.window.live))
  let most = 0
  const keepNear = (id: number) => {
    const pages = windowPages(client.window)
    const index = pages.findIndex(page => page.id === id)
    client.window = keepPages(client.window, new Set(pages.slice(Math.max(0, index - 1), index + 2).map(page => page.id)))
    client.settle()
    most = Math.max(most, windowPages(client.window).length)
    assertCorrect(server, client)
  }
  while (windowStatus(client.window).hasOlder) {
    client.window = loadOlder(client.window)
    client.settle()
    keepNear(windowPages(client.window).at(-1)!.id)
    for (const page of windowPages(client.window)) for (const row of page.rows ?? []) seen.add(row.message.id)
  }
  assert.equal(seen.size, 2_000)
  assert.equal(client.run(client.window.reading).at(-1), 'm1')
  assert.ok(most <= 4, `${most} pages stayed loaded`)
  assert.ok(client.reads < 200, `${client.reads} reads`)

  let steps = 0
  while (windowStatus(client.window).gap) {
    assert.ok(++steps < 200, 'the gap never closed')
    client.window = loadNewer(client.window)
    client.settle()
    const top = client.window.reading?.[0]
    if (top) keepNear(top.id)
  }
  assertCorrect(server, client)
  assert.equal(client.window.reading, null)
})

test('opening around a message loads both sides, and the gap closes into one run', () => {
  const server = new Server()
  for (let index = 0; index < 300; index++) server.add(index)
  const client = new Client(server, 30)
  // The link is opened before the live page has loaded.
  const target = server.rows[100]!
  client.window = openAround(client.window, target.at)
  client.settle()
  const reading = client.run(client.window.reading)
  assert.ok(reading.includes(target.id) && reading.includes('m102') && reading.includes('m100'))
  assertCorrect(server, client)
  assert.equal(openAround(client.window, target.at), client.window)
  for (let step = 0; windowStatus(client.window).gap; step++) {
    assert.ok(step < 20)
    client.window = loadNewer(client.window)
    client.settle()
    assertCorrect(server, client)
  }
  assert.ok(client.run(client.window.live).includes(target.id))

  const near = new Client(server, 30)
  near.window = openAround(near.window, server.rows.at(-35)!.at)
  near.settle()
  assert.equal(near.window.reading, null, 'a nearby message needs no gap')
  assertCorrect(server, near)
})

test('a busy thread splits its live page, and nothing on screen disappears while it does', () => {
  const server = new Server()
  for (let index = 0; index < 50; index++) server.add(index)
  const client = new Client(server, 10)
  client.settle()
  client.window = loadOlder(client.window)
  client.settle()
  const bottom = client.run(client.window.live).at(-1)!
  for (let index = 0; index < 200; index++) {
    server.add(1_000 + index)
    for (let delivery = 0; delivery < 4; delivery++) {
      client.deliver()
      assertCorrect(server, client)
      assert.equal(client.run(client.window.live).at(-1), bottom)
    }
  }
  assert.ok(Math.max(...windowPages(client.window).map(page => page.rows!.length)) <= 20)
})

test('a reply that grows past the size budget never pushes the messages above it off the screen', () => {
  const server = new Server()
  for (let index = 0; index < 30; index++) server.add(index, 2)
  const reply = server.add(100, 1)
  const client = new Client(server, 10)
  client.settle()
  const bottom = client.run(client.window.live).at(-1)!
  for (let size = 1; size < 120; size += 3) {
    reply.size = size
    for (let delivery = 0; delivery < 3; delivery++) {
      client.deliver()
      assertCorrect(server, client)
      assert.equal(client.run(client.window.live).at(-1), bottom)
    }
  }
})

test('an empty thread, its first message and deleting everything all work', () => {
  const server = new Server()
  const client = new Client(server, 5)
  client.settle()
  assert.deepEqual(windowStatus(client.window), { loadingFirst: false, hasOlder: false, loadingOlder: false, gap: false, loadingGap: false })
  server.add(1)
  client.settle()
  assert.deepEqual(client.run(client.window.live), ['m1'])
  for (let index = 2; index < 40; index++) server.add(index)
  client.settle()
  client.window = openAround(client.window, server.rows[3]!.at)
  client.settle()
  server.rows = []
  client.settle()
  assert.deepEqual(windowPages(client.window).flatMap(page => page.rows ?? []), [])
  assert.equal(windowStatus(client.window).gap, false)
})

test('random sends, edits, deletes, scrolling, jumps and slow results never lose or repeat a message', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let state = seed * 7_919
    const random = (max: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
      return Math.floor((state / 2_147_483_648) * max)
    }
    const server = new Server()
    let clock = 0
    for (let index = 0; index < random(200); index++) server.add(clock += random(2), 1 + random(6))
    const client = new Client(server, 3 + random(12))
    for (let step = 0; step < 120; step++) {
      const action = random(12)
      const pages = windowPages(client.window)
      if (action <= 2) server.add(clock += random(2), 1 + random(10))
      else if (action === 3 && server.rows.length) server.rows[random(server.rows.length)]!.size = 1 + random(90)
      else if (action === 4 && server.rows.length > 1) server.rows.splice(random(server.rows.length), 1)
      else if (action <= 6) client.window = loadOlder(client.window)
      else if (action === 7) client.window = loadNewer(client.window)
      else if (action === 8 && server.rows.length) client.window = openAround(client.window, server.rows[random(server.rows.length)]!.at)
      else if (action === 9) {
        const from = random(pages.length)
        client.window = keepPages(client.window, new Set(pages.slice(from, from + 1 + random(3)).map(page => page.id)))
      } else if (action === 10) client.window = showLatest(client.window)
      // Results arrive late and out of order, so pages briefly disagree. They must agree once everything has arrived.
      if (random(3)) client.deliver(() => random(4) > 0)
      else {
        client.settle()
        try {
          assertCorrect(server, client)
        } catch (error) {
          throw new Error(`seed ${seed}, step ${step}, after action ${action}`, { cause: error })
        }
      }
    }
  }
})
