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

test('a misspelled tag on the answer’s last line is hidden at any stream split', async () => {
  for (const [open, list, expected] of [
    ['<overlay-followups>', '[]', []],
    ['<overlay-followups>', JSON.stringify(prompts), prompts],
    ['<overlay-follow-uphrm>', JSON.stringify(prompts), prompts],
  ] as const) {
    const raw = 'One moving system.' + open + list + '</overlay-followups>'
    for (let i = 0; i <= raw.length; i++) {
      const stream = new ReadableStream<LanguageModelV4StreamPart>({ start(controller) {
        for (const delta of [raw.slice(0, i), raw.slice(i)]) controller.enqueue({ type: 'text-delta', id: 'a', delta })
        controller.enqueue({ type: 'text-end', id: 'a' })
        controller.close()
      } })
      const result = []
      for await (const part of splitFollowUpStream(stream)) result.push(part)
      assert.equal(result.flatMap(p => p.type === 'text-delta' ? [p.delta] : []).join(''), 'One moving system.')
      assert.deepEqual(textFollowUps(result.at(-1)), expected)
    }
  }
  const mention = 'Overlay writes `<overlay-follow-ups>` after an answer.'
  assert.equal(splitFollowUpText({ type: 'text', text: mention }).text, mention)
  assert.equal(splitFollowUpText({ type: 'text', text: 'The tag is <overlay-follow-ups>' }).text, 'The tag is <overlay-follow-ups>')
})

test('an empty tag inside a line hides itself and an answer the model then repeats', async () => {
  const answer = '3. Millau Viaduct, France'
  const raw = answer + '<overlay-followups>\n</overlay-followups>\n' + answer + '<overlay-followups>\n</overlay-followups>'
  for (const deltas of [...Array.from({ length: raw.length + 1 }, (_, i) => [raw.slice(0, i), raw.slice(i)]), [...raw]]) {
    const stream = new ReadableStream<LanguageModelV4StreamPart>({ start(controller) {
      for (const delta of deltas) controller.enqueue({ type: 'text-delta', id: 'a', delta })
      controller.enqueue({ type: 'text-end', id: 'a' })
      controller.close()
    } })
    let text = ''
    for await (const part of splitFollowUpStream(stream)) if (part.type === 'text-delta') text += part.delta
    assert.equal(text, answer)
  }
})
