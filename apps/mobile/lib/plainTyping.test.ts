import assert from 'node:assert/strict'
import test from 'node:test'
import { plainTyping } from './plainTyping'

test('one typed quote or dash goes back to the plain one, anywhere in the text', () => {
  assert.equal(plainTyping('<p id=', '<p id=“'), '<p id="')
  assert.equal(plainTyping('<p id=n></p>', '<p id=“n></p>'), '<p id="n></p>')
  assert.equal(plainTyping('a-', 'a—'), 'a--')
  assert.equal(plainTyping('it', 'it’'), "it'")
})

test('several keys at once go back too, along with quotes already put back once', () => {
  assert.equal(plainTyping('<p id="n', '<p id=“n”>'), '<p id="n">')
  assert.equal(plainTyping('<b x="1" y=', '<b x=“1” y=“2”'), '<b x="1" y="2"')
})

test('deleting and replacing change only what was touched', () => {
  assert.equal(plainTyping('a "b" c', 'a "b"'), 'a "b"')
  assert.equal(plainTyping('a "b" c', 'a “b” c'), 'a "b" c')
  assert.equal(plainTyping('abc', ''), '')
})

test('curly quotes in pasted text stay', () => {
  const pasted = '<p>She said “see you there” and left.</p>'
  assert.equal(plainTyping('', pasted), pasted)
  assert.equal(plainTyping(pasted, `${pasted}!`), `${pasted}!`)
})
