import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import { CHAT_MESSAGES_KEPT, CHAT_MESSAGES_MAX } from '@/shared/chat/transcript-limits'
import { joinedReply, privateThreadWindowRows, replyGroups } from './private-thread-view'
import {
  addNewer, addOlder, applyLatest, keepPages, onlyTail, openAround, openWindow, pageMessages, shortenTail, withoutMessages, type ThreadWindow,
} from './private-thread-window'

const message = (n: number): UIMessage => ({ id: `m${n}`, role: n % 2 ? 'user' : 'assistant', parts: [{ type: 'text', text: `${n}` }] })
const between = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) => message(first + index))
/** The computer's side: messages 1 to `last`, 30 a page. */
const thread = (last: number) => ({
  latest: () => ({ messages: between(Math.max(1, last - 29), last), older: last > 30 ? `m${last - 29}` : null, newer: null }),
  before: (cursor: string) => {
    const end = Number(cursor.slice(1)) - 1
    const start = Math.max(1, end - 29)
    return { messages: between(start, end), older: start > 1 ? `m${start}` : null, newer: `m${end}` }
  },
  after: (cursor: string) => {
    const start = Number(cursor.slice(1)) + 1
    const end = Math.min(last, start + 29)
    return { messages: between(start, end), older: `m${start}`, newer: end < last ? `m${end}` : null }
  },
})
const ids = (view: ThreadWindow, tail: UIMessage[]) => [...pageMessages(view, tail), ...tail].map(({ id }) => id)
const range = (first: number, last: number) => between(first, last).map(({ id }) => id)

test('scrolling to the first message and back keeps a few pages, misses nothing and never unloads the tail', () => {
  const saved = thread(1_000)
  const { latest } = { latest: saved.latest() }
  const tail = latest.messages
  let view = openWindow(latest)
  const seen = new Set<string>()
  while (view.older) {
    view = addOlder(view, saved.before(view.older))
    view.pages.flat().forEach(({ id }) => seen.add(id))
    view = keepPages(view, 0, Math.min(view.pages.length, 4), tail)
    assert.ok(view.pages.length <= 4)
    assert.equal(ids(view, tail).at(-1), 'm1000')
  }
  assert.deepEqual([...seen].map(id => Number(id.slice(1))).sort((a, b) => a - b), between(1, 970).map((_, index) => index + 1))
  assert.equal(view.pages[0]![0]!.id, 'm1')
  assert.equal(view.gapAfter, view.pages.at(-1)!.at(-1)!.id)

  let reached = Number(view.gapAfter!.slice(1))
  while (view.gapAfter) {
    const page = saved.after(view.gapAfter)
    assert.equal(page.messages[0]!.id, `m${reached + 1}`, 'the next page follows on')
    view = addNewer(view, page, tail)
    reached = Number(view.pages.at(-1)!.at(-1)!.id.slice(1))
    const first = Math.max(0, view.pages.length - 4)
    view = keepPages(view, first, view.pages.length, tail)
  }
  assert.equal(reached, 970)
  assert.deepEqual(ids(view, tail), range(Number(view.pages[0]![0]!.id.slice(1)), 1_000), 'joined to the tail without a gap or repeat')
  assert.equal(view.older, view.pages[0]![0]!.id)
})

test('opening around a message replaces the pages, keeps the tail, and joins it when they meet', () => {
  const tail = between(971, 1_000)
  const around = (n: number) => ({ messages: between(n - 15, n + 14), older: n > 16 ? `m${n - 15}` : null, newer: n < 986 ? `m${n + 14}` : null })
  const middle = openAround(around(500), tail)
  assert.deepEqual([middle.older, middle.gapAfter], ['m485', 'm514'])
  assert.deepEqual(ids(middle, tail), [...range(485, 514), ...range(971, 1_000)])
  const meeting = openAround(around(965), tail)
  assert.deepEqual([meeting.older, meeting.gapAfter], ['m950', null])
  assert.deepEqual(ids(meeting, tail), range(950, 1_000))
  // Either way loads on from there.
  const saved = thread(1_000)
  const both = addNewer(addOlder(middle, saved.before(middle.older!)), saved.after(middle.gapAfter!), tail)
  assert.deepEqual(pageMessages(both, tail).map(({ id }) => id), range(455, 544))
})

test('going back to the latest starts again from the tail', () => {
  const saved = thread(200)
  const latest = saved.latest()
  let view = addOlder(openWindow(latest), saved.before(latest.older!))
  view = addOlder(view, saved.before(view.older!))
  view = keepPages(view, 0, 1, latest.messages)
  view = onlyTail(view, latest.messages)
  assert.deepEqual(view, { pages: [], older: 'm171', gapAfter: null })
  assert.equal(onlyTail(view, latest.messages), view)
  assert.equal(addOlder(view, saved.before(view.older!)).pages[0]!.at(-1)!.id, 'm170')
})

test('a long tail moves its older messages into a page, or unloads them past a gap', () => {
  const tail = between(1, CHAT_MESSAGES_MAX + 1)
  const open = openWindow({ older: null })
  const moved = shortenTail(open, tail)
  assert.equal(moved.tail.length, CHAT_MESSAGES_KEPT)
  assert.deepEqual(ids(moved.view, moved.tail), range(1, CHAT_MESSAGES_MAX + 1))
  // The two change a moment apart, and nothing is listed twice meanwhile.
  assert.deepEqual(ids(moved.view, tail), range(1, CHAT_MESSAGES_MAX + 1))
  assert.equal(shortenTail(open, between(1, CHAT_MESSAGES_MAX)).view, open)
  const gap: ThreadWindow = { pages: [[message(1)]], older: null, gapAfter: 'm1' }
  assert.equal(shortenTail(gap, tail).view, gap)
})

test('the saved latest page replaces the end of the tail, and drops a message that was never saved', () => {
  const unsaved: UIMessage = { id: 'unsent', role: 'user', parts: [] }
  const short = applyLatest(openWindow({ older: null }), [...between(1, 4), unsaved], thread(4).latest())
  assert.deepEqual(ids(short.view, short.tail), range(1, 4))
  const kept = applyLatest(openWindow({ older: 'm10' }), between(10, 50), thread(51).latest())
  assert.deepEqual(ids(kept.view, kept.tail), range(10, 51))
  assert.equal(kept.view.older, 'm10')
  const first = applyLatest(openWindow({ older: null }), [unsaved], { messages: [], older: null })
  assert.deepEqual(ids(first.view, first.tail), [])
})

test('when more than a page is new, what comes between loads as the reader scrolls down', () => {
  const tail = between(1, 20)
  const saved = thread(100)
  const far = applyLatest(openWindow({ older: null }), tail, saved.latest())
  assert.equal(far.view.gapAfter, 'm20')
  let { view } = far
  while (view.gapAfter) view = addNewer(view, saved.after(view.gapAfter), far.tail)
  assert.deepEqual(ids(view, far.tail), range(1, 100))
})

test('a long reply is one row, and a gap starts over', () => {
  const reply = (id: string): UIMessage => ({ id, role: 'assistant', parts: [] })
  const asked: UIMessage = { id: 'u1', role: 'user', parts: [] }
  const ids = (rows: { messages: UIMessage[] }[]) => rows.map(row => row.messages.map(message => message.id))
  const { rows, gapBefore } = privateThreadWindowRows([asked, reply('a1'), reply('a2')], [reply('a3'), reply('a4')], { running: true, hasGap: true })
  assert.equal(gapBefore, 2)
  assert.deepEqual(ids(rows), [['u1'], ['a1', 'a2'], ['a3', 'a4']])
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length)
  const across = privateThreadWindowRows([asked, reply('a1')], [reply('a2')], { running: false, hasGap: false })
  assert.deepEqual([across.gapBefore, ids(across.rows)], [-1, [['u1'], ['a1', 'a2']]])
  // A reply keeps its key when the page before it loads, so it isn't built again.
  const key = (pages: UIMessage[]) => privateThreadWindowRows(pages, [asked, reply('a1'), reply('a2')], { running: false, hasGap: false }).rows.at(-1)!.key
  assert.equal(key([]), key([{ id: 'u0', role: 'user', parts: [] }]))
})

test('a reply saved as several messages reads as one, and stays the same object until a part changes', () => {
  const part = (text: string) => ({ type: 'text' as const, text })
  const a1: UIMessage = { id: 'a1', role: 'assistant', parts: [part('one')] }
  const a2: UIMessage = { id: 'a2', role: 'assistant', parts: [part('two')] }
  const groups = replyGroups([{ id: 'u1', role: 'user', parts: [] }, a1, a2, { id: 'u2', role: 'user', parts: [] }])
  assert.deepEqual(groups.map(group => group.map(message => message.id)), [['u1'], ['a1', 'a2'], ['u2']])
  const joined = joinedReply([a1, a2])
  assert.deepEqual([joined.id, joined.parts], ['a1', [part('one'), part('two')]])
  assert.equal(joinedReply([a1, a2]), joined)
  assert.notEqual(joinedReply([a1, { ...a2, parts: [...a2.parts, part('three')] }]), joined)
  assert.equal(joinedReply([a1]), a1)
})

test('deleted messages leave the page, and what loads next starts from a message that is still there', () => {
  const tail = between(61, 90)
  const view: ThreadWindow = { pages: [between(11, 20), between(21, 30)], older: 'm11', gapAfter: 'm30' }
  const next = withoutMessages(view, tail, new Set(['m11', 'm30', 'm89', 'm90']))
  assert.deepEqual(ids(next.view, next.tail), [...range(12, 29), ...range(61, 88)])
  assert.equal(next.view.older, 'm12')
  assert.equal(next.view.gapAfter, 'm29')
  // Nothing loaded before the tail any more: older messages load from the tail again.
  const none = withoutMessages(view, tail, new Set(range(11, 30)))
  assert.deepEqual(none.view, { pages: [], older: 'm61', gapAfter: null })
  // Nothing of it loaded: the same lists, so no row is drawn again.
  const same = withoutMessages(view, tail, new Set(['m1']))
  assert.equal(same.tail, tail)
  assert.equal(same.view.pages[0], view.pages[0])
})
