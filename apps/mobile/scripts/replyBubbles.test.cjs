/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../lib/replyBubbles.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const exports = {}
  new Function('exports', outputText)(exports)
  return exports.replyBubbles
}
const shape = (bubbles) => bubbles.map((bubble) => (bubble.wide ? 'wide' : 'short')).join()

test('short paragraphs are bubbles and structure or length starts one wide bubble', () => {
  const split = load()
  assert.equal(shape(split('Hi.\n\nAll done.')), 'short,short')
  assert.equal(shape(split('Here it is.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nAnything else?')), 'short,wide')
  assert.equal(shape(split('x'.repeat(601))), 'wide')
  assert.equal(shape(split('a\n\nb\n\nc\n\nd\n\ne\n\nf')), 'short,short,short,short,wide')
  assert.equal(split('  ').length, 0)
})

test('finished bubbles never change while a reply is written', () => {
  const split = load()
  const reply = 'Sure.\n\nHere is the plan for Monday.\n\n- one\n- two\n\nThen `rest`.\n\n```\ncode\n\nmore\n```\n\nBye.'
  let before = []
  for (let end = 1; end <= reply.length; end += 1) {
    const now = split(reply.slice(0, end))
    assert.ok(now.length >= before.length)
    before.slice(0, -1).forEach((bubble, index) => assert.equal(now[index].text, bubble.text))
    before = now
  }
})
