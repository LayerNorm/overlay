import assert from 'node:assert/strict'
import test from 'node:test'
import { getDraftFromToolBlock } from '@overlay/chat-core'
import { buildAutomationDraft } from './automation-drafts'

const NOW = Date.UTC(2026, 11, 22, 12)
const input = { name: ' Weekly launch review ', instructions: 'Review the launch.' }

test('the draft keeps the local schedule beside a UTC one the iPhone app can read', () => {
  const result = buildAutomationDraft({ ...input, schedule: { kind: 'weekly', dayOfWeek: 1, hour: 9, minute: 0 }, timezone: 'America/New_York' }, NOW)
  assert.equal(result.timezone, 'America/New_York')
  assert.equal(result.schedule.kind === 'weekly' && result.schedule.hour, 9)
  assert.deepEqual(result.draft.schedule, { kind: 'weekly', dayOfWeekUTC: 1, hourUTC: 14, minuteUTC: 0 })
  assert.equal(result.draft.name, 'Weekly launch review')
})

test('the draft has exactly the fields the iPhone app accepts', () => {
  const { draft } = buildAutomationDraft({ ...input, schedule: { kind: 'daily', hour: 9 } }, NOW)
  assert.deepEqual(Object.keys(draft).sort(), ['confidence', 'description', 'detectedIntegrations', 'instructions', 'missingFields', 'name', 'reason', 'schedule', 'timezone'])
})

test('weekdays reach the iPhone app as daily, with a note, and the card as weekdays', () => {
  const result = buildAutomationDraft({ ...input, schedule: { kind: 'weekdays', hour: 8 }, timezone: 'not/a-zone' }, NOW)
  assert.equal(result.schedule.kind, 'weekdays')
  assert.match(result.cardShows, /^Every weekday/)
  assert.equal(result.draft.schedule.kind, 'daily')
  assert.equal(result.draft.missingFields.length, 1)
  assert.equal(result.timezone, undefined)
})

test('a drafted automation is still read from the tool result', () => {
  const output = { success: true, ...buildAutomationDraft({ ...input, schedule: { kind: 'interval', intervalMinutes: 60 } }, NOW) }
  const state = getDraftFromToolBlock({ kind: 'tool', key: 'a', name: 'draft_automation_from_chat', state: 'output-available', toolOutput: output })
  assert.equal(state?.kind, 'automation')
  assert.equal(state?.draft.name, 'Weekly launch review')
})
