/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/sendAgain.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
}).outputText
const loaded = { exports: {} }
new Function('exports', 'module', output)(loaded.exports, loaded)
const { sendAgain } = loaded.exports

const lost = () => new TypeError('Network request failed')

test('a dropped connection sends the same message again and stops once it is answered', async () => {
  const waits = []
  let tries = 0
  const result = await sendAgain(async () => { tries += 1; if (tries < 3) throw lost(); return 'sent' }, async (ms) => { waits.push(ms) })
  assert.equal(result, 'sent')
  assert.equal(tries, 3)
  assert.deepEqual(waits, [700, 2500])
})

test('it gives up after three tries, and never repeats what the server refused', async () => {
  let tries = 0
  await assert.rejects(sendAgain(async () => { tries += 1; throw lost() }, async () => {}), /Network request failed/)
  assert.equal(tries, 3)
  tries = 0
  await assert.rejects(sendAgain(async () => { tries += 1; throw new Error('You need a plan') }, async () => {}), /need a plan/)
  assert.equal(tries, 1)
})

test('after a lost try, a message the server is still working on is asked about until it answers', async () => {
  const busy = () => Object.assign(new Error('Idempotency-Key request is still processing'), { status: 409 })
  const waits = []
  const answers = [lost(), busy(), busy()]
  const result = await sendAgain(async () => { const next = answers.shift(); if (next) throw next; return 'sent' }, async (ms) => { waits.push(ms) })
  assert.equal(result, 'sent')
  assert.deepEqual(waits, [700, 2000, 2000])
  let tries = 0
  await assert.rejects(sendAgain(async () => { tries += 1; throw busy() }, async () => {}), /still processing/)
  assert.equal(tries, 1)
})
