import assert from 'node:assert/strict'
import test from 'node:test'
import { closeNeedsYouAt, openNeedsYou, type NeedsYouItem } from './needs-you'

const review = (id: string, requestedAt: number): NeedsYouItem =>
  ({ kind: 'review', id, taskId: id, title: id, assigneePrincipalId: null, requestedAt })

test('closing sets the whole stack aside, and only something newer opens the card again', () => {
  const items = [review('new', 30), review('old', 10)]
  assert.equal(openNeedsYou(items, 0).length, 2)
  const closedAt = closeNeedsYouAt(items, 0)
  assert.deepEqual(openNeedsYou(items, closedAt), [])
  assert.deepEqual(openNeedsYou([review('newer', 31), ...items], closedAt).map(item => item.id), ['newer'])
  // An older task that enters the list once a newer one is answered stays set aside.
  assert.deepEqual(openNeedsYou([review('oldest', 5)], closedAt), [])
  assert.equal(closeNeedsYouAt([], closedAt), closedAt)
})
