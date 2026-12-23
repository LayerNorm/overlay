import assert from 'node:assert/strict'
import test from 'node:test'
import { messagePreviewText } from './message-preview'

test('a preview is one plain line', () => {
  assert.equal(messagePreviewText('## Plan\n\n- **Call** the [bakery](https://example.com)\n- Order `40` pastries'), 'Plan Call the bakery Order 40 pastries')
  assert.equal(messagePreviewText('| Item | Cost |\n| --- | --- |\n| Food | $240 |'), 'Item Cost Food $240')
  assert.equal(messagePreviewText('It costs 2 * 3 * 4 and uses snake_case_name'), 'It costs 2 * 3 * 4 and uses snake_case_name')
})

test('a message that is only a file shows the file name', () => {
  assert.equal(messagePreviewText('[Indexed documents: lease.pdf]'), 'lease.pdf')
  assert.equal(messagePreviewText('Look at this\n\n[Indexed documents: lease.pdf]'), 'Look at this')
  assert.equal(messagePreviewText(''), '')
})

test('a long message is cut with an ellipsis', () => {
  const line = messagePreviewText('word '.repeat(100))
  assert.ok(line.length <= 140 && line.endsWith('…'))
})
