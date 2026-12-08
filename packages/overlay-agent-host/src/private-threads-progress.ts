import { createHash } from 'node:crypto'
import { RUN_WAIT_TOOL } from '@layernorm/overlay-agent-bridge-protocol'

/**
 * Notices when a run repeats itself without getting anywhere, so the number of steps needs no limit. A step is its tool
 * calls and their results. A run is stuck when its last `STUCK_WINDOW_STEPS` steps are one short cycle of identical
 * calls with identical results. Any new input or result is progress, including a poll that returns something new,
 * however long the run is.
 *
 * - 24 steps: a stuck run costs less than half the 60 steps every run was once limited to.
 * - 120 steps when the cycle checks a terminal command that is still running. Waiting for a silent build isn't being
 *   stuck, but a command that hangs must not be checked forever. With the longest wait (10 seconds each), that is 20 minutes.
 *   `harness_wait` counts the same way while its job runs, so short waits for a slow build aren't mistaken for being stuck.
 * - Cycles of up to 6 steps: even the longest repeats four times, and chance or a retry doesn't look like that.
 *
 * Only short fingerprints of the last 120 steps are kept, in memory and for one turn. After a pause, the person's
 * message starts a new turn and a new window.
 */
export const STUCK_WINDOW_STEPS = 24
export const STUCK_WAITING_WINDOW_STEPS = 120
export const STUCK_MAX_CYCLE_STEPS = 6

const HOST_FIELDS: Record<string, readonly string[] | undefined> = {
  computer_exec: ['startedAt', 'endedAt', 'outputPath'],
  [RUN_WAIT_TOOL]: ['waitedSeconds'],
}

type StepContent = readonly { type: string; toolCallId?: string; toolName?: string; input?: unknown; output?: unknown; error?: unknown }[]

export class ProgressCheck {
  private readonly recent: { step: string; waiting: boolean }[] = []

  /** Adds a finished step. Returns how many steps the run keeps repeating, or null while it makes progress. */
  add(content: StepContent): number | null {
    this.recent.push({ step: fingerprint(content), waiting: content.some(isRunningCommand) })
    if (this.recent.length > STUCK_WAITING_WINDOW_STEPS) this.recent.shift()
    for (let cycle = 1; cycle <= STUCK_MAX_CYCLE_STEPS; cycle++) {
      const waiting = this.recent.slice(-cycle).some(entry => entry.waiting)
      if (this.repeats(cycle, waiting ? STUCK_WAITING_WINDOW_STEPS : STUCK_WINDOW_STEPS)) return cycle
    }
    return null
  }

  private repeats(cycle: number, steps: number): boolean {
    const window = this.recent.slice(-steps)
    return window.length === steps && window.every((entry, index) => index < cycle || entry.step === window[index - cycle]!.step)
  }
}

/** A look at, or a wait for, a terminal command that hasn't ended. */
function isRunningCommand(part: StepContent[number]): boolean {
  if (part.type === 'tool-result' && part.toolName === RUN_WAIT_TOOL) return (part.output as { jobRunning?: unknown } | null)?.jobRunning === true
  return part.type === 'tool-result' && part.toolName === 'computer_terminal' && (part.output as { running?: unknown } | null)?.running === true
}

/** The thread's question when a run pauses. Any reply starts a new turn. */
export function stuckMessage(cycle: number): string {
  const repeated = cycle === 1 ? 'the same step' : `the same ${cycle} steps`
  return `I paused because I kept repeating ${repeated} and got the same results each time. Everything so far is saved. ` +
    'Should I keep going? You can also tell me what to try instead.'
}

/** The same for the same calls and results, whatever order parallel calls or object keys come in. Call ids are new each time. */
function fingerprint(content: StepContent): string {
  const results = new Map(content.flatMap(part =>
    (part.type === 'tool-result' || part.type === 'tool-error') && part.toolCallId ? [[part.toolCallId, part] as const] : []))
  const calls = content.filter(part => part.type === 'tool-call').map((call) => {
    const result = results.get(call.toolCallId ?? '')
    return stableJson([call.toolName, call.input, result?.type, result?.type === 'tool-error' ? errorText(result.error) : lasting(call.toolName, result?.output)])
  })
  return createHash('sha256').update(stableJson(calls.sort())).digest('base64')
}

/**
 * A command's result without its start and end times or the name of its saved log, and a wait's without its exact
 * length. The host adds these itself, so they differ even when nothing else does. Nothing else is ignored: a time in a command's output or another tool's result can be the very change it waits for.
 */
function lasting(toolName: string | undefined, output: unknown): unknown {
  const added = HOST_FIELDS[toolName ?? '']
  if (!added || !output || typeof output !== 'object') return output
  return Object.fromEntries(Object.entries(output).filter(([key]) => !added.includes(key)))
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a < b ? -1 : 1))
    : entry) ?? ''
}
