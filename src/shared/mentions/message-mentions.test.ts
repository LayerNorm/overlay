import assert from 'node:assert/strict'
import test from 'node:test'
import { mentionCandidates, namedAt, namedIds, withNamedIds } from './message-mentions'

test('names nobody in the room has are looked up; emails, code and known names are not', () => {
  assert.deepEqual(mentionCandidates('Send @Gmail to a@b.com, `@code` and @Atlas\n(@Q3 plan.md)', [{ name: 'Atlas' }]),
    ['Gmail to a@b.com,   and @Atlas', 'Q3 plan.md)'])
})

test('the longest whole name wins', () => {
  const items = [{ name: 'Q3' }, { name: 'Q3 plan' }, { name: 'Q3 pla' }]
  assert.equal(namedAt('q3 plan please', items)?.name, 'Q3 plan')
  assert.equal(namedAt('Gmailer', [{ name: 'Gmail' }]), undefined)
})

test('a known id becomes its name, and ids in links stay', () => {
  const id = 'k'.repeat(32)
  assert.deepEqual(namedIds(`note ${id}, https://x.y/${id}`), [id])
  assert.equal(withNamedIds(`note \`${id}\` and https://x.y/${id}`, [{ id, name: 'Plan [v2]' }]),
    `note [Plan \\[v2\\]](#overlay-mention-${id}) and https://x.y/${id}`)
})
