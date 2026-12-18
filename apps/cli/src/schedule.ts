import { z } from 'zod'
import { MIN_INTERVAL_MINUTES } from '../../../src/shared/automations/schedule'
import { CliError } from './stream'

const text = z.string().trim().min(1)
const time = { hour: z.int().min(0).max(23), minute: z.int().min(0).max(59) }
const definition = z.strictObject({
  name: text,
  instructions: text,
  enabled: z.boolean(),
  scope: z.enum(['personal', 'workspace']).default('personal'),
  modelId: text.optional(),
  agentId: text.optional(),
  timezone: text.default('UTC'),
  schedule: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('interval'), intervalMinutes: z.int().min(MIN_INTERVAL_MINUTES) }),
    z.strictObject({ kind: z.literal('daily'), ...time }),
    z.strictObject({ kind: z.literal('weekdays'), ...time }),
    z.strictObject({ kind: z.literal('weekly'), ...time, dayOfWeek: z.int().min(0).max(6) }),
    z.strictObject({ kind: z.literal('monthly'), ...time, dayOfMonth: z.int().min(1).max(31) }),
  ]),
})

export function parseSchedule(input: string) {
  try {
    const data = definition.parse(JSON.parse(input))
    new Intl.DateTimeFormat('en', { timeZone: data.timezone })
    return data
  } catch {
    throw new CliError('Invalid schedule. Supply name, instructions, enabled, schedule and an optional IANA timezone as JSON.')
  }
}
