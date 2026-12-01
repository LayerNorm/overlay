import assert from 'node:assert/strict'
import test from 'node:test'
import { COMMAND_OUTPUT_MAX_CHARS, keepStartAndEnd, limitCommandOutput, OUTPUT_GAP } from './index.js'

test('long output keeps its start and its end, and marks the gap', () => {
  const kept = keepStartAndEnd(`FIRST${'x'.repeat(10_000)}LAST`, 2_000)
  assert.ok(kept.startsWith('FIRST') && kept.endsWith('LAST') && kept.includes(OUTPUT_GAP))
  assert.equal(kept.length, 2_000)
  assert.equal(keepStartAndEnd('short', 2_000), 'short')
})

test('a cut never splits an emoji', () => {
  for (let max = 60; max < 90; max++) {
    const kept = keepStartAndEnd('😀'.repeat(500), max)
    assert.ok(kept.length <= max)
    assert.equal(Buffer.from(kept, 'utf8').toString('utf8'), kept)
  }
  for (let max = 0; max < 60; max++) assert.ok(keepStartAndEnd('😀'.repeat(500), max).length <= max)
})

test('stdout and stderr share one limit', () => {
  for (const [out, err] of [[90_000, 10], [10, 90_000], [90_000, 90_000], [30_000, 30_000], [1, 40_000], [40_001, 0]] as const) {
    const limited = limitCommandOutput({ stdout: `${'o'.repeat(out)}`, stderr: 'e'.repeat(err) }, 40_000)
    assert.equal(limited.truncated, true)
    assert.equal(limited.stdout.length + limited.stderr.length, 40_000)
    // A short stream is never cut to make room for a long one.
    if (out <= 20_000) assert.equal(limited.stdout.length, out)
    if (err <= 20_000) assert.equal(limited.stderr.length, err)
  }
  assert.equal(limitCommandOutput({ stdout: 'a', stderr: 'b' }).truncated, false)
})

test('the largest limit stays under the 16,000 tokens the harness keeps in full', () => {
  assert.ok(COMMAND_OUTPUT_MAX_CHARS / 4 < 15_000)
})
