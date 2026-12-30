import assert from 'node:assert/strict'
import test from 'node:test'
import type { ImportedChat } from '@overlay/desktop-bridge/imported-chats'
import { chatPieces, MAX_CHARACTERS_PER_CALL, MAX_MESSAGES_PER_CALL, pieceSender, type ChatPiece } from './upload'

const chat = (id: string, count: number, text = 'hi'): ImportedChat => ({
  source: 'chatgpt', sourceId: id, title: id, createdAt: 1, updatedAt: 2,
  messages: Array.from({ length: count }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text, at: null })),
})

test('a long chat is cut into pieces that join back up exactly', () => {
  const pieces = chatPieces(chat('long', MAX_MESSAGES_PER_CALL * 2 + 7))
  assert.deepEqual(pieces.map(piece => [piece.from, piece.messages.length]),
    [[0, MAX_MESSAGES_PER_CALL], [MAX_MESSAGES_PER_CALL, MAX_MESSAGES_PER_CALL], [MAX_MESSAGES_PER_CALL * 2, 7]])
  assert.ok(pieces.every(piece => piece.messageCount === MAX_MESSAGES_PER_CALL * 2 + 7))
  const wide = chatPieces(chat('wide', 25, 'x'.repeat(100_000)))
  assert.equal(wide.reduce((sum, piece) => sum + piece.messages.length, 0), 25)
  assert.ok(wide.every(piece => piece.messages.length * 100_000 <= MAX_CHARACTERS_PER_CALL))
})

test('small chats share a call, in order, and nothing is left behind', async () => {
  const calls: ChatPiece[][] = []
  const sender = pieceSender(async pieces => { calls.push(pieces) })
  for (let index = 0; index < 120; index++) await sender.add(chat(`c${index}`, 6))
  await sender.flush()
  assert.deepEqual(calls.flat().map(piece => piece.sourceId), Array.from({ length: 120 }, (_, index) => `c${index}`))
  assert.ok(calls.length < 5)
  assert.ok(calls.every(call => call.reduce((sum, piece) => sum + piece.messages.length, 0) <= MAX_MESSAGES_PER_CALL))
})
