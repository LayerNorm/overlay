import assert from 'node:assert/strict'
import test from 'node:test'
import { searchSpots, snippetText } from '@/shared/chat/search-text'
import { answers, bestPassage, mergeResults, rankResults, type SearchResult } from './global-search'

const thread = (id: string, title: string, more: Partial<SearchResult> = {}): SearchResult => ({ kind: 'thread', id, title, ...more })

test('something found by its title and by its text is one result with every passage once', () => {
  const [merged, ...others] = mergeResults([
    [thread('a', 'Launch', { at: 5 })],
    [thread('a', 'Launch', { at: 9, agentId: 'agent', passages: [{ id: 'm1', text: 'one' }] })],
    [thread('a', 'Launch', { passages: [{ id: 'm1', text: 'one' }, { id: 'm2', text: 'two' }] })],
  ])
  assert.equal(others.length, 0)
  assert.equal(merged!.at, 9)
  assert.equal(merged!.agentId, 'agent')
  assert.deepEqual(merged!.passages?.map(({ id }) => id), ['m1', 'm2'])
})

test('titles come before text, and newer before older', () => {
  const ranked = rankResults([
    thread('text', 'Notes', { at: 100 }), thread('words', 'Plan for the launch', { at: 50 }),
    thread('old', 'Launch plan', { at: 1 }), thread('new', 'The launch plan', { at: 2 }),
  ], 'launch plan')
  assert.deepEqual(ranked.map(({ id }) => id), ['new', 'old', 'words', 'text'])
})

test('a result shows the passage with the phrase as typed, starting near the match', () => {
  const result = thread('a', 'Notes', { passages: [{ text: 'the plan and the launch' }, { text: 'our launch plan' }] })
  assert.equal(bestPassage(result, 'launch plan')?.text, 'our launch plan')
  const line = snippetText(`${'filler words '.repeat(20)}the **launch** plan`, 'launch')
  assert.match(line, /^….*the launch plan$/)
  assert.ok(line.length < 60)
})

test('words are found from their start, apart or together', () => {
  assert.deepEqual(searchSpots('Deployed; redeploy', 'deploy'), [[0, 6], [12, 18]])
  assert.deepEqual(searchSpots('plan the launch', 'launch plan'), [[0, 4], [9, 15]])
  assert.deepEqual(searchSpots('anything', '  '), [])
  assert.equal(searchSpots('what? (yes)', '(yes)').length, 1)
  assert.equal(answers(thread('a', 'Weekly report', { description: 'Sends sales' }), 'sales weekly'), true)
  assert.equal(answers(thread('a', 'Weekly report'), 'sales weekly'), false)
})
