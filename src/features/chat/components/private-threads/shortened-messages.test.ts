import assert from 'node:assert/strict'
import test from 'node:test'
import type { UIMessage } from 'ai'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { messagePieces, partSlice, shortenMessage } from '../../../../../packages/overlay-agent-host/src/private-threads-pieces'
import { loadMorePieces, noteShortened, notLoaded, shortenedParts, type ShortenedMessage } from './shortened-messages'

const owner = { userId: 'u', workspaceId: 'w' }
const tool = (id: string, size: number) => ({
  type: 'tool-computer_exec', toolCallId: id, state: 'output-available', input: { command: id }, output: { stdout: `${id} 😀 ${'x'.repeat(size)}` },
})
const reply = (text = 'The answer') => ({ id: 'a1', role: 'assistant', parts: [
  { type: 'text', text: `First 日本語 😀 ${'word '.repeat(500_000)}` }, tool('small', 10), tool('huge', 3_000_000), tool('big', 400_000),
  ...Array.from({ length: 20 }, (_, n) => tool(`c${n}`, 90_000)), { type: 'text', text },
] }) as unknown as UIMessage

/** The Agent Host's own splitting, behind the bridge. */
function computer(saved: { message: UIMessage; revision: number }) {
  let largest = 0
  const answer = <T>(value: T): T => {
    const json = JSON.stringify(value)
    largest = Math.max(largest, json.length)
    return JSON.parse(json) as T
  }
  const bridge = { call: async (method: string, input: { revision: number; from: never; part: number }) => {
    if (input.revision !== saved.revision) return null
    return answer(method === 'localThreads.pieces' ? messagePieces(saved.message, input.from) : partSlice(saved.message, input.part, input.from))
  } } as unknown as DesktopBridge
  return { thread: { bridge, owner, threadId: 't' }, page: () => answer(shortenMessage(saved.message, saved.revision)), largest: () => largest }
}
function open(saved: { message: UIMessage; revision: number }) {
  const host = computer(saved)
  const { message, shortened } = host.page()
  return { ...host, base: message, info: shortened, short: noteShortened(new Map(), [message], [shortened]).get('a1')! }
}

test('a reply opens with its answer, and showing more ends with exactly what is saved', async () => {
  const saved = { message: reply(), revision: 3 }
  const before = JSON.stringify(saved.message)
  const { thread, base, short: first, largest } = open(saved)
  assert.deepEqual(shortenedParts(first).at(-1), { type: 'text', text: 'The answer' })
  let short: ShortenedMessage = first
  let left = notLoaded(short)
  let clicks = 0
  while (notLoaded(short) > 0) {
    short = (await loadMorePieces(thread, short))!
    clicks++
    assert.ok(notLoaded(short) < left, 'each one shows more')
    left = notLoaded(short)
    assert.deepEqual(shortenedParts(short).at(-1), { type: 'text', text: 'The answer' })
    assert.ok(clicks < 30)
  }
  assert.deepEqual(shortenedParts(short), saved.message.parts)
  assert.deepEqual([short.older, short.newer, short.pieces.some(piece => piece.large)], [null, null, false])
  assert.equal(await loadMorePieces(thread, short), short, 'nothing is left')
  assert.ok(largest() < 1_400_000)
  assert.equal(JSON.stringify(saved.message), before)
  assert.notDeepEqual(base.parts, saved.message.parts, 'useChat’s own copy never changes')
})

test('what the person wrote opens at its start and goes on to its end', async () => {
  const text = `START ${'問い 😀 '.repeat(400_000)}END`
  const { thread, short: first } = open({ message: { id: 'a1', role: 'user', parts: [{ type: 'text', text }] }, revision: 0 })
  assert.equal(shortenedParts(first).length, 1)
  assert.match((shortenedParts(first)[0] as { text: string }).text, /^START/)
  let short: ShortenedMessage = first
  while (short.newer) short = (await loadMorePieces(thread, short))!
  assert.deepEqual(shortenedParts(short), [{ type: 'text', text }])
})

test('a message that changed is never mixed with pieces of the old one', async () => {
  const saved = { message: reply(), revision: 1 }
  const { thread, info, base, short } = open(saved)
  const more = (await loadMorePieces(thread, short))!
  saved.message = reply('A new answer')
  saved.revision = 2
  assert.equal(await loadMorePieces(thread, more), null)
  const done = { ...more, older: null, newer: null }
  assert.equal(await loadMorePieces(thread, done), null, 'nor are slices of a large part')

  const known = new Map([['a1', more]])
  // The same version keeps what the reader already loaded; another one starts again, and a complete message isn't short.
  assert.equal(noteShortened(known, [base], [info]).get('a1'), more)
  const fresh = computer(saved).page()
  assert.deepEqual(shortenedParts(noteShortened(known, [fresh.message], [fresh.shortened]).get('a1')!).at(-1), { type: 'text', text: 'A new answer' })
  assert.equal(noteShortened(known, [saved.message]).has('a1'), false)
  assert.equal(noteShortened(known, [{ ...base, id: 'other' }]).get('a1'), more, 'other pages change nothing')
})
