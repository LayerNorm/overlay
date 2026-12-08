import 'server-only'

import { resumeHook } from 'workflow/api'
import { ConvexHarnessRepository } from './ConvexHarnessRepository'
import { harnessWakeToken } from './wait-token'

type WakeDependencies = {
  read?: (input: { actorUserId: string; runId: string }) => Promise<{ workflowRunId?: string; status: string } | null>
  resume?: (token: string, payload: unknown) => Promise<unknown>
}

/**
 * A run waiting on the person checks for their answer once a minute. After an approval or an answer is saved, wake it
 * so it picks the answer up at once. Best effort: if the wake fails, the run still finds the answer on its next check.
 */
export async function wakeWaitingHarnessRun(
  input: { actorUserId: string; harnessRunId: string },
  dependencies: WakeDependencies = {},
): Promise<boolean> {
  try {
    const read = dependencies.read ?? ((reference) => new ConvexHarnessRepository().get(reference))
    const state = await read({ actorUserId: input.actorUserId, runId: input.harnessRunId })
    if (!state?.workflowRunId || ['completed', 'failed', 'cancelled'].includes(state.status)) return false
    await (dependencies.resume ?? resumeHook)(harnessWakeToken(state.workflowRunId), { waitReply: input.harnessRunId })
    return true
  } catch (_error) {
    return false
  }
}
