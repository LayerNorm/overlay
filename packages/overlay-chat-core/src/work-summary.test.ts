import assert from 'node:assert/strict'
import test from 'node:test'
import { formatWorkDuration, summarizeToolGroup, workedForLabel } from './work-summary'
import type { ToolGroupItem } from './types'

const tool = (key: string, state = 'output-available'): ToolGroupItem => ({ kind: 'tool', key, name: 'remote_terminal', state })

test('formats work durations', () => {
  assert.equal(formatWorkDuration(400), '<1s')
  assert.equal(formatWorkDuration(12_000), '12s')
  assert.equal(formatWorkDuration(65_000), '1m 5s')
  assert.equal(formatWorkDuration(120_000), '2m')
  assert.equal(formatWorkDuration((584 * 60 + 52) * 1000), '9h 44m')
  assert.equal(formatWorkDuration((2757 * 60 + 59) * 1000), '1d 21h')
  assert.equal(formatWorkDuration(9 * 86_400_000), '1w 2d')
  assert.equal(formatWorkDuration(45 * 86_400_000), '1mo 2w')
  assert.equal(formatWorkDuration(400 * 86_400_000), '1y 1mo')
  assert.equal(formatWorkDuration(3 * 365 * 86_400_000), '3y')
})

test('labels a settled turn', () => {
  assert.equal(workedForLabel(65_000, 14), 'Worked for 1m 5s, called 14 tools')
  assert.equal(workedForLabel(null, 1), 'Worked, called 1 tool')
  assert.equal(workedForLabel(3_000, 0), 'Worked for 3s')
})

test('counts each call once when parts share a call key', () => {
  const items = [tool('a'), tool('a'), tool('a'), tool('b'), { kind: 'reasoning', key: 'r', text: 'x', state: 'done' } as ToolGroupItem]
  assert.equal(summarizeToolGroup(items).label, '2 tools called')
  assert.equal(summarizeToolGroup([tool('a')]).label, '1 tool called')
})

test('reports running calls', () => {
  assert.equal(summarizeToolGroup([tool('a'), tool('b', 'input-available')]).label, '2 tools · 1 running')
  assert.equal(summarizeToolGroup([tool('a', 'input-available')]).label, '1 tool in progress')
  assert.equal(summarizeToolGroup([tool('a', 'output-error')]).label, '1 tool called')
  assert.equal(summarizeToolGroup([{ kind: 'reasoning', key: 'r', text: '', state: 'streaming' }]).label, 'Working')
})
