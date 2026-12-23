import { safeTimeZone, type AutomationSchedule } from '@overlay/app-core'
import { otherClockLabel, scheduleDraftFromSchedule, scheduleLabel } from '../../../src/shared/automations/schedule-draft'

/** "Every day · 9:00 AM", in the automation's own time zone, exactly as web says it. */
export function formatSchedule(schedule: AutomationSchedule | undefined, timeZone: string | undefined): string {
  if (!schedule) return 'No schedule'
  const zone = safeTimeZone(timeZone)
  const draft = scheduleDraftFromSchedule(schedule, zone)
  return scheduleLabel(draft) + otherClockLabel(draft, zone)
}
