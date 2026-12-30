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
const { parseSheet, sheetText, setCell, isAmount } = load('lib/csv.ts')
const flat = (text, limit) => parseSheet(text, limit).rows.filter((row) => row.raw.trim()).map((row) => row.cells.join('|')).join('/')

test('a sheet keeps quoted separators, quotes and line breaks inside their cell', () => {
  assert.equal(flat('Item,Note\r\n"Lamp, tall","6"" wide"\r\n\r\nDesk,"two\nlines"\r\n'), 'Item|Note/Lamp, tall|6" wide/Desk|two\nlines')
  assert.equal(flat('\uFEFFa;b\n1,5;2'), 'a|b/1,5|2')
  assert.equal(flat('a\tb\n1,2\t3'), 'a|b/1,2|3')
  assert.equal(flat('a,b,c\n1,,3'), 'a|b|c/1||3')
  assert.equal(flat(''), '')
  assert.equal(flat('a\nb\nc\n', 2), 'a/b')
})

const FILES = [
  '\uFEFFItem;Cost\r\n"Lamp; tall";"62"\r\n\r\nDesk;  310 \r\n',
  'a,b\n"said ""hi""",2\n\n\nlast,"two\nlines"',
  'a\tb\t\n\t\t\n1\t2\t3',
  'a,b\r1,2\r',
  '"half,open\n1,2',
  '"a"b,c\n',
  '\n\na,b\n',
  'one',
  '',
]

test('a sheet that was only read is written back exactly', () => {
  for (const text of FILES) assert.equal(sheetText(parseSheet(text)), text, JSON.stringify(text))
})

test('an edit changes its own cell and nothing else in the file', () => {
  const sheet = parseSheet(FILES[0])
  assert.equal(sheetText(setCell(sheet, 1, 1, '65')), FILES[0].replace('"62"', '"65"'))
  assert.equal(sheetText(setCell(sheet, 3, 1, '1;2')), FILES[0].replace('  310 ', '"1;2"'))
  assert.equal(sheetText(setCell(sheet, 3, 1, 'a "b"')), FILES[0].replace('  310 ', '"a ""b"""'))
  assert.equal(setCell(sheet, 1, 1, '62'), sheet)
  assert.equal(sheetText(sheet), FILES[0])
})

test('writing past the end of a short line adds the cells between', () => {
  const sheet = setCell(parseSheet('a,b,c\n1\n4,5,6'), 1, 2, '3')
  assert.equal(sheetText(sheet), 'a,b,c\n1,,3\n4,5,6')
  assert.equal(sheet.rows[1].cells.join('|'), '1||3')
})

test('whatever is typed reads back as it was typed', () => {
  for (const value of ['', 'plain', 'a,b', '"', '""', 'two\nlines', 'a\r\nb', ' spaced ', '=1+1', '\t']) {
    const again = parseSheet(sheetText(setCell(parseSheet('h,i\nx,y\n'), 1, 0, value)))
    assert.equal(again.rows[1].cells[0], value, JSON.stringify(value))
    assert.equal(again.rows[1].cells[1], 'y')
    assert.equal(again.rows.length, 2)
  }
})

test('amounts line up on the right and words do not', () => {
  for (const value of ['10', '$62.00', '-4.5%', '1,200', '(30)', '€ 9']) assert.equal(isAmount(value), true, value)
  for (const value of ['Lamp', '', 'PO 41', '2026-12-22', 'v1']) assert.equal(isAmount(value), false, value)
})
