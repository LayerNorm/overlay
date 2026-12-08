import assert from 'node:assert/strict'
import test from 'node:test'
import { localThreadCopyBody, localThreadCopyTranscript, parseLocalThreadCopyBody } from './local-thread-copy'

test('a copied message leaves out images and cuts long tool output', () => {
  const body = localThreadCopyBody({
    id: 'm1', role: 'assistant', parts: [
      { type: 'text', text: 'Done.' },
      { type: 'file', url: 'data:image/png;base64,AAAA', filename: 'shot.png' },
      { type: 'tool-computer_exec', input: { command: 'ls' }, output: 'x'.repeat(10_000) },
      { type: 'source-url', url: 'https://example.com' },
    ],
  })
  const parsed = parseLocalThreadCopyBody(body)!
  assert.equal(parsed.parts.length, 3)
  assert.equal(parsed.parts[1]!.text, '(Image: shot.png)')
  assert.ok(String(parsed.parts[2]!.output).length < 4_100)
  assert.ok(!body.includes('base64'))
})

test('the transcript names who spoke and which tools ran, newest kept', () => {
  const bodies = [
    localThreadCopyBody({ id: 'u', role: 'user', parts: [{ type: 'text', text: 'List files' }] }),
    localThreadCopyBody({ id: 'a', role: 'assistant', parts: [{ type: 'tool-computer_exec' }, { type: 'text', text: 'Two files.' }] }),
  ]
  assert.equal(localThreadCopyTranscript(bodies), 'Person: List files\n\nYou: Two files.\n(used computer_exec)')
  const long = Array.from({ length: 200 }, (_, index) => localThreadCopyBody({ id: String(index), role: 'user', parts: [{ type: 'text', text: `${index} ${'y'.repeat(500)}` }] }))
  const transcript = localThreadCopyTranscript(long)
  assert.ok(transcript.startsWith('…\n'))
  assert.ok(transcript.includes('199 '))
  assert.equal(parseLocalThreadCopyBody('not json'), null)
})
