/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}
const { parseCsv, isAmount } = load('lib/csv.ts')
const flat = (text, limit) => parseCsv(text, limit).rows.map((row) => row.join('|')).join('/')

test('a sheet keeps quoted separators, quotes and line breaks inside their cell', () => {
  assert.equal(flat('Item,Note\r\n"Lamp, tall","6"" wide"\r\n\r\nDesk,"two\nlines"\r\n'), 'Item|Note/Lamp, tall|6" wide/Desk|two\nlines')
  assert.equal(flat('\uFEFFa;b\n1,5;2'), 'a|b/1,5|2')
  assert.equal(flat('a\tb\n1,2\t3'), 'a|b/1,2|3')
  assert.equal(flat('a,b,c\n1,,3'), 'a|b|c/1||3')
  assert.equal(flat(''), '')
})

test('a long sheet stops at its limit and says so', () => {
  assert.equal(flat('a\nb\nc\n', 2), 'a/b')
  assert.equal(parseCsv('a\nb\nc\n', 2).more, true)
  assert.equal(parseCsv('a\nb\n', 2).more, false)
})

test('amounts line up on the right and words do not', () => {
  for (const value of ['10', '$62.00', '-4.5%', '1,200', '(30)', '€ 9']) assert.equal(isAmount(value), true, value)
  for (const value of ['Lamp', '', 'PO 41', '2026-12-22', 'v1']) assert.equal(isAmount(value), false, value)
})
