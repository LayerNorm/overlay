import assert from 'node:assert/strict'
import test from 'node:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { parseFollowUps, splitFollowUpStream, splitFollowUpText, textFollowUps, withFollowUpInstructions } from './reply-suggestions'

const prompts = ['Which costs changed?', 'Recalculate for 10 users.']
const trailer = '<overlay-follow-ups>' + JSON.stringify(prompts) + '</overlay-follow-ups>'

test('metadata never enters visible text at any stream split and preserves provider fields', async () => {
  const answer = 'The price is < $50.\n'
  const raw = answer + trailer
  for (let i = 0; i <= raw.length; i++) {
    const stream = new ReadableStream<LanguageModelV4StreamPart>({ start(controller) {
      for (const delta of [raw.slice(0, i), raw.slice(i)]) controller.enqueue({ type: 'text-delta', id: 'a', delta })
      controller.enqueue({ type: 'text-end', id: 'a', providerMetadata: { example: { id: 123 } } })
      controller.close()
    } })
    const result = []
    for await (const part of splitFollowUpStream(stream)) result.push(part)
    assert.equal(result.flatMap(p => p.type === 'text-delta' ? [p.delta] : []).join(''), answer)
    assert.deepEqual(textFollowUps(result.at(-1)), prompts)
    assert.deepEqual(result.at(-1), { type: 'text-end', id: 'a', providerMetadata: { example: { id: 123 }, overlay: { followUps: prompts } } })
  }
})

test('ordinary text survives, damaged metadata stays hidden, and invalid suggestions are discarded', () => {
  const split = (text: string) => splitFollowUpText({ type: 'text', text })
  assert.equal(split('Example: <overlay-follow-ups>\n<').text, 'Example: <overlay-follow-ups>\n<')
  assert.equal(split('Answer.\n<overlay-follow').text, 'Answer.\n')
  const cut = split('The estimate.\n<overlay-follow-ups>["Cut off')
  assert.equal(cut.text.trim(), 'The estimate.')
  assert.deepEqual(textFollowUps(cut), [])
  assert.deepEqual(parseFollowUps(JSON.stringify(['One', ' One ', 'bad\ntext'])), ['One'])
  assert.deepEqual(parseFollowUps(JSON.stringify(['x'.repeat(161), 'bad\u202etext', '<html>'])), [])
  assert.deepEqual(parseFollowUps('["1","2","3","4"]'), [])
  assert.deepEqual(parseFollowUps('not json'), [])
  assert.deepEqual(textFollowUps(split('Answer.\n' + trailer)), prompts)
})

test('structured output and forced tools do not get the follow-up instruction', () => {
  for (const options of [{ prompt: [], responseFormat: { type: 'json' as const } }, { prompt: [], toolChoice: { type: 'required' as const } }]) {
    assert.equal(withFollowUpInstructions(options), options)
  }
})
