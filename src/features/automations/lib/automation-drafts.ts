import type { AutomationDraftSummary, AutomationScheduleDraft } from '@overlay/chat-core'
import { scheduleDraftFromSchedule, scheduleLabel } from '@/shared/automations/schedule-draft'
import { isValidTimeZone, normalizeSchedule, withUtcFields, type AutomationSchedule } from '@/shared/automations/schedule'

export type AutomationDraftInput = {
  name: string
  instructions: string
  description?: string
  /** Wall-clock time in `timezone`. */
  schedule: AutomationSchedule
  timezone?: string
}

/** The schedule in UTC, for the iPhone app, which has no "every weekday". */
function utcSchedule(schedule: AutomationSchedule, timeZone: string, nowMs: number): AutomationScheduleDraft {
  if (schedule.kind === 'interval') return { kind: 'interval', intervalMinutes: schedule.intervalMinutes ?? 60 }
  const utc = withUtcFields(schedule, timeZone, nowMs)
  if (utc.kind === 'interval') return { kind: 'interval', intervalMinutes: utc.intervalMinutes ?? 60 }
  const time = { hourUTC: utc.hourUTC ?? 9, minuteUTC: utc.minuteUTC ?? 0 }
  if (utc.kind === 'weekly') return { kind: 'weekly', dayOfWeekUTC: utc.dayOfWeekUTC ?? 1, ...time }
  if (utc.kind === 'monthly') return { kind: 'monthly', dayOfMonthUTC: utc.dayOfMonthUTC ?? 1, ...time }
  return { kind: 'daily', ...time }
}

/**
 * What the draft card shows. `schedule` and `timezone` are the automation's own; `draft` is the exact shape the iPhone app
 * accepts, so nothing may be added to it.
 */
export function buildAutomationDraft(input: AutomationDraftInput, nowMs: number): {
  draft: AutomationDraftSummary
  schedule: AutomationSchedule
  timezone?: string
  /** For the agent: `draft.schedule` is the iPhone's rougher version, and must not be described as the card's. */
  cardShows: string
} {
  const timezone = isValidTimeZone(input.timezone) ? input.timezone : undefined
  const schedule = normalizeSchedule(input.schedule)
  const description = input.description?.trim() || 'Runs on a schedule.'
  return {
    schedule,
    cardShows: `${scheduleLabel(scheduleDraftFromSchedule(schedule, timezone ?? 'UTC'))}, ${timezone ? `${timezone} time` : 'in the time zone of the person reading it'}`,
    ...(timezone ? { timezone } : {}),
    draft: {
      name: input.name.trim(),
      description,
      instructions: input.instructions.trim(),
      schedule: utcSchedule(schedule, timezone ?? 'UTC', nowMs),
      timezone: timezone ?? 'UTC',
      detectedIntegrations: [],
      missingFields: schedule.kind === 'weekdays' ? ['Run on weekdays only (Monday to Friday)'] : [],
      confidence: 'high',
      reason: description,
    },
  }
}
