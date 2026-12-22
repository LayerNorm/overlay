import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAssistantVisualSegments, planAssistantWorkCollapse } from './messages'
import { readAnsweredQuestions } from './run-answers'
import { buildAssistantVisualSequence } from './visual-sequence'

const one = { questions: [{ prompt: 'Which currency should I use?' }] }
const two = { questions: [{ prompt: 'Who is this for?' }, { prompt: 'Name customers?', optional: true }] }

test('one question gets the whole answer', () => {
  assert.deepEqual(readAnsweredQuestions(one, { answer: 'Euros\n\nfor Europe only' }),
    [{ prompt: 'Which currency should I use?', answer: 'Euros\n\nfor Europe only' }])
})

test('several questions are paired with their own answers, even with blank lines inside one', () => {
  assert.deepEqual(readAnsweredQuestions(two, { answer: 'Who is this for?\nThe team\n\nand partners\n\nName customers?\n(skipped)' }), [
    { prompt: 'Who is this for?', answer: 'The team\n\nand partners' },
    { prompt: 'Name customers?', answer: '(skipped)' },
  ])
})

test('an answer in another shape is shown whole, and a waiting question is not shown as answered', () => {
  assert.deepEqual(readAnsweredQuestions(two, { answer: 'Just the team' }),
    [{ prompt: 'Who is this for?\nName customers?', answer: 'Just the team' }])
  assert.equal(readAnsweredQuestions(one, undefined), null)
  assert.equal(readAnsweredQuestions(one, { success: false, error: 'Not a real question' }), null)
})

test('an answered question is its own block in both saved forms and never folds behind the work', () => {
  const tool = { type: 'tool-invocation', toolInvocation: { toolCallId: 't', toolName: 'web_search', state: 'output-available', toolInput: {}, toolOutput: {} } }
  const saved = { type: 'tool-invocation', toolInvocation: { toolCallId: 'q', toolName: 'harness_report_blocker', state: 'output-available', toolInput: one, toolOutput: { answer: 'Euros' } } }
  const live = { type: 'tool-harness_report_blocker', toolCallId: 'q', state: 'output-available', input: one, output: { answer: 'Euros' } }
  for (const question of [saved, live]) {
    const blocks = buildAssistantVisualSequence([tool, question, tool, { type: 'text', text: 'Done.' }])
    assert.deepEqual(blocks.map(block => block.kind), ['tool', 'question', 'tool', 'text'])
    const segments = buildAssistantVisualSegments(blocks)
    const plan = planAssistantWorkCollapse(segments, { foldTextBeforeLastWork: true })
    assert.deepEqual(plan.collapsedIndexes.map(index => segments[index]!.kind), ['tools', 'tools'])
  }
  const waiting = { ...saved, toolInvocation: { ...saved.toolInvocation, state: 'input-available', toolOutput: undefined } }
  assert.deepEqual(buildAssistantVisualSequence([waiting], { terminalState: 'completed' }), [])
})
