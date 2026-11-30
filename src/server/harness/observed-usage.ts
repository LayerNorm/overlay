import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { describeHarnessFailureCause, harnessDiagnosticForFailure } from './harness-diagnostics'
import { reportHarnessRetrying } from './harness-alerts'

/** How many times a cancelled or failed run tries to save its last usage before it ends with an alert. */
const ENDED_RUN_ATTEMPTS = 5

/** The pause before the next try: 5 s, doubling, at most 5 minutes. */
export function harnessRetryPauseMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.min(attempts, 6), 300_000)
}

/** The run or the person's access to it is gone, so its usage can never be saved from here. */
const UNREADABLE_RUN = /HARNESS_RUN_NOT_FOUND|(?:HARNESS|CONVERSATION|NOTE)_ACCESS_DENIED/

type Owner = { workflowRunId: string; executionGeneration: number }

const ended = (state: HarnessSnapshot) => ['completed', 'cancelled', 'failed'].includes(state.status)

const ownedBy = (state: HarnessSnapshot, owner: Owner) =>
  state.workflowRunId === owner.workflowRunId && (state.executionGeneration ?? 0) === owner.executionGeneration

/** The run, or null while it can't be read. An outage that stops a save usually stops this read too. */
async function readDuringOutage(runId: string, receiptId: string, read: () => Promise<HarnessSnapshot>, attempts: number) {
  try {
    return await read()
  } catch (error) {
    const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error)
    if (!UNREADABLE_RUN.test(message)) return null
    logUnsaved({ runId, receiptId, code: 'RUN_UNAVAILABLE', attempts, error })
    await reportHarnessRetrying({ runId, code: 'RUN_UNAVAILABLE', attempts, kind: 'usage' })
    throw error
  }
}

function logUnsaved(input: { runId: string; receiptId: string; code: string; attempts: number; error: unknown }) {
  const { error, ...fields } = input
  // eslint-disable-next-line no-console
  console.warn(`[harness] model usage was not saved ${JSON.stringify({ ...fields, cause: describeHarnessFailureCause(error) })}`)
}

/**
 * Saves the usage of a model call that already finished, however long that takes. The SDK hides errors from its
 * callbacks, so a failed save there looks like success. Until it is saved, the run must not call the model again,
 * recover, hand off or finish: the open call would be closed with zero usage, or never charged.
 */
export async function saveObservedUsage(input: {
  runId: string
  receiptId: string
  owner: Owner
  read: () => Promise<HarnessSnapshot>
  save: () => Promise<void>
  pause: (milliseconds: number) => Promise<void>
}): Promise<void> {
  const { runId, receiptId } = input
  for (let attempts = 1; ; attempts++) {
    try {
      await input.save()
      return
    } catch (error) {
      const state = await readDuringOutage(runId, receiptId, input.read, attempts)
      // Another execution owns the run now, so this one can no longer write to it.
      if (state && !ownedBy(state, input.owner)) throw error
      const code = state ? harnessDiagnosticForFailure(runId, state, error, 'model').code : 'BACKEND_UNAVAILABLE'
      logUnsaved({ runId, receiptId, code, attempts, error })
      if (attempts % ENDED_RUN_ATTEMPTS === 0) {
        await reportHarnessRetrying({ runId, code, attempts, kind: 'usage' })
        if (state && ended(state)) throw error
      }
      await input.pause(harnessRetryPauseMs(attempts - 1))
    }
  }
}
