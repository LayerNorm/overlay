import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cutText, factsWithoutModel, MEMORY_IMPORT_PIECE_CHARS, memoryContentKey, readImportedFacts, sameMemory, textFromJson,
} from './memory-import'

test('text of any length is cut into pieces without losing or changing a line', () => {
  const lines = Array.from({ length: 9_000 }, (_, index) => `- Fact ${index}: leads the platform team, prefers written updates 🙂`)
  const pieces = cutText(lines.join('\n'), MEMORY_IMPORT_PIECE_CHARS)
  assert.ok(pieces.length > 100)
  assert.ok(pieces.every(piece => piece.length <= MEMORY_IMPORT_PIECE_CHARS))
  assert.deepEqual(pieces.join('\n').split('\n'), lines)
})

test('text without line breaks is cut between sentences, and unbroken text never inside an emoji', () => {
  const sentences = cutText('Works at Acme as a designer. '.repeat(50), 100)
  assert.ok(sentences.every(piece => piece.length <= 100 && piece.endsWith('.')))
  const emoji = cutText('a' + '🙂'.repeat(300), 100)
  assert.equal(emoji.join(''), 'a' + '🙂'.repeat(300))
  assert.ok(emoji.every(piece => !/[\uD800-\uDBFF]$/.test(piece)))
})

test('without a model each line is a memory: list marks and headings go, the topic is guessed', () => {
  assert.deepEqual(factsWithoutModel([
    '# About me', 'Work:', '- Works at Acme', '2. **Prefers** short answers', '---', '', '• Building a booking app', 'Decided to use Convex',
  ].join('\n')).map(fact => [fact.type, fact.content]), [
    ['fact', 'Works at Acme'], ['preference', 'Prefers short answers'], ['project', 'Building a booking app'], ['decision', 'Decided to use Convex'],
  ])
})

test('the model’s answer is cleaned', () => {
  assert.deepEqual(readImportedFacts({ memories: [
    { content: ' Lives in  Lisbon ', type: 'fact', importance: 9 }, { content: 'lives in lisbon.', type: 'fact', importance: 3 },
    { content: '', type: 'fact', importance: 3 },
  ] }), [{ content: 'Lives in Lisbon', type: 'fact', importance: 5 }])
})

test('the same words are the same memory, whatever the capitals and punctuation, in any script', () => {
  assert.ok(sameMemory('Lives in Lisbon.', 'lives in  lisbon'))
  assert.ok(!sameMemory('Lives in Lisbon', 'Lives in Porto'))
  assert.notEqual(memoryContentKey('東京に住んでいます'), memoryContentKey('大阪に住んでいます'))
  assert.ok(!sameMemory('🙂', '🙃'))
})

test('a JSON export gives its sentences, not its ids', () => {
  assert.equal(textFromJson('{"id":"abc","memories":[{"text":"Lives in Lisbon"},{"text":"Has two cats"}]}'), 'Lives in Lisbon\nHas two cats')
  assert.equal(textFromJson('not json'), 'not json')
})
