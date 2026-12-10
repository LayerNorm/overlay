/** An agent's built-in Daily check-in: what it is called, when it runs by default, and what it is asked each day. */

export const AGENT_CHECK_IN_NAME = 'Daily check-in'

/** 9:00 AM in the time zone of whoever turned it on. */
export const DEFAULT_CHECK_IN_HOUR = 9

/** Proposals one check-in may make, so a check-in never floods Work. */
export const MAX_CHECK_IN_PROPOSALS = 3

export const AGENT_CHECK_IN_INSTRUCTIONS = [
  'Daily check-in.',
  'Review your instructions, your open tasks in Work, your threads since the last check-in and what you remember.',
  `Then do what your job needs: update your tasks, schedule follow-ups for yourself, or propose up to ${MAX_CHECK_IN_PROPOSALS} tasks for a person to approve.`,
  'Do not start work nobody asked for.',
  'If nothing needs doing, reply with one short line and nothing else.',
].join(' ')

export const CHECK_IN_HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const

export function formatCheckInTime(hour: number, minute = 0): string {
  const suffix = hour < 12 ? 'AM' : 'PM'
  const h = hour % 12 === 0 ? 12 : hour % 12
  return `${h}:${String(minute).padStart(2, '0')} ${suffix}`
}
