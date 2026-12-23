/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../lib/markdownBlocks.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, () => ({ StyleSheet: { hairlineWidth: 1 } }))
  return exports.markdownSource
}

test('prices stay text, TeX becomes math, and tables get the flavor that draws them', () => {
  const source = load()
  const prices = source('Lunch is $5 and dinner is $10.')
  assert.equal(prices.md4cFlags.latexMath, false)
  assert.equal(prices.markdown, 'Lunch is $5 and dinner is $10.')
  assert.equal(prices.flavor, 'github')
  assert.equal(source('So \\(x^2\\) and \\[ \\frac{1}{2} \\]').markdown, 'So $x^2$ and $$\\frac{1}{2}$$')
  assert.equal(source('$$a+b$$').md4cFlags.latexMath, true)
  assert.equal(source('Let $x$ be free').md4cFlags.latexMath, true)
})
