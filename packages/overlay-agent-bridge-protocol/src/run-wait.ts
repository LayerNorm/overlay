import { z } from 'zod/v3'
import { computerTerminalIdSchema } from './computer-tools.js'

/** One way for agents to wait without using model calls, shared by the cloud harness and private threads. */
export const RUN_WAIT_TOOL = 'harness_wait'
export const RUN_WAIT_MAX_SECONDS = 60 * 60
/** Access is checked again, and Stop is noticed, at least this often. */
export const RUN_WAIT_CHECK_MAX_MS = 60_000

export const RUN_WAIT_DESCRIPTION =
  'Wait without using model calls: for a set time, or until a computer_terminal session ends. Use it for long builds, tests and renders '
  + 'instead of reading their output again and again. Start long work with computer_terminal, finish other independent work, tell the person '
  + 'what you are waiting for, then call this alone. With terminalId it returns soon after the command ends; seconds is the longest to wait. '
  + 'If the job is still running, call it again only if it is making progress. Do not wait for a server or watcher to end, or for the person: ask them instead.'

export const runWaitFields = {
  seconds: z.number().int().min(5).max(RUN_WAIT_MAX_SECONDS).describe('How long to wait, at most. Up to 3600 (one hour) per call.'),
  terminalId: computerTerminalIdSchema.optional().describe('Return early when this computer_terminal session ends'),
}

export type RunJobStatus =
  | { state: 'running' }
  | { state: 'ended'; exitCode: number | null }
  /** The computer is off, so the job is gone. It is never started just to check. */
  | { state: 'computer_stopped' }
  /** The job can't be found, or this kind of check was refused: waiting longer can't help. */
  | { state: 'not_found'; message: string }
  /** Could not be checked just now, for example because a Mac is asleep. */
  | { state: 'unavailable'; message: string }

export type RunWaitResult = {
  status: 'time_passed' | 'job_ended' | 'computer_stopped' | 'job_not_found' | 'stopped'
  waitedSeconds: number
  exitCode?: number | null
  jobRunning?: boolean
  message?: string
}

/** Quick checks at first, so short jobs return soon, then up to one a minute. */
export function runWaitDelay(check: number, remainingMs: number): number {
  return Math.max(1, Math.min(5_000 * 2 ** Math.min(check, 4), RUN_WAIT_CHECK_MAX_MS, remainingMs))
}

/**
 * The wait itself. `pause` is a durable sleep in the cloud and a timer on a person's computer; `keepGoing` renews the
 * run and returns false once it was stopped.
 */
export async function waitForRun(
  input: { seconds: number; terminalId?: string },
  ports: {
    now(): number
    pause(milliseconds: number): Promise<void>
    keepGoing(): Promise<boolean>
    job?(terminalId: string): Promise<RunJobStatus>
  },
): Promise<RunWaitResult> {
  const startedAt = ports.now()
  const deadline = startedAt + input.seconds * 1000
  const waited = () => Math.round((ports.now() - startedAt) / 1000)
  if (input.terminalId && !ports.job) {
    return { status: 'job_not_found', waitedSeconds: 0, message: 'Terminal sessions are not available in this run.' }
  }
  for (let check = 0; ; check++) {
    const job = input.terminalId ? await ports.job!(input.terminalId) : null
    if (job?.state === 'ended') {
      return { status: 'job_ended', waitedSeconds: waited(), exitCode: job.exitCode, message: 'Read its output with computer_terminal.' }
    }
    if (job?.state === 'computer_stopped') {
      return { status: 'computer_stopped', waitedSeconds: waited(), message: 'The computer was stopped, so the job is no longer running and its output is gone. Nothing was restarted.' }
    }
    if (job?.state === 'not_found') return { status: 'job_not_found', waitedSeconds: waited(), message: job.message }
    const remaining = deadline - ports.now()
    if (remaining <= 0) {
      if (!job) return { status: 'time_passed', waitedSeconds: waited() }
      return job.state === 'running' ? { status: 'time_passed', waitedSeconds: waited(), jobRunning: true }
        : { status: 'time_passed', waitedSeconds: waited(), message: `The job could not be checked: ${job.message}` }
    }
    await ports.pause(runWaitDelay(check, remaining))
    if (!await ports.keepGoing()) return { status: 'stopped', waitedSeconds: waited() }
  }
}

/** Reads a `computer_terminal` status result. */
export function runJobStatus(output: unknown): RunJobStatus {
  const result = (output && typeof output === 'object' ? output : {}) as Record<string, unknown>
  const message = typeof result.message === 'string' ? result.message : typeof result.error === 'string' ? result.error : 'No answer from the computer.'
  if (result.computerStopped === true) return { state: 'computer_stopped' }
  if (result.running === true) return { state: 'running' }
  if (result.running === false) return { state: 'ended', exitCode: typeof result.exitCode === 'number' ? result.exitCode : null }
  const code = typeof result.code === 'string' ? result.code : result.error
  return code === 'terminal_not_found' || code === 'invalid_input' ? { state: 'not_found', message } : { state: 'unavailable', message }
}
