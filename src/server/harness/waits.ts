import { FatalError, sleep } from 'workflow'
import type { HarnessWait, HarnessWaitRequest } from '@overlay/agent-runtime/harness-store'
import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { z } from 'zod'
import type { HarnessExecutionPorts } from './ports'
import { applyHarnessOperation, readHarnessState, type HarnessExecutionReference } from './state-steps'
import { sameHarnessApprovalRequests } from './tool-approvals'
import { recordHarnessRunAnswer } from './harness-transcript'
import {
  listHarnessWaits, notifyHarnessAncestors,
  publishHarnessWait, readHarnessChild, resolveHarnessWait,
  readHarnessWaitReply,
} from './personal-wait-steps'

export class HarnessWaitRollover extends Error {}

const inputReply = z.object({ text: z.string().trim().min(1).max(32_000) })
const approvalReply = z.object({ approved: z.boolean(), reason: z.string().max(2_000).optional() })

export type HarnessWaitProjection = { wait: HarnessWait } | { status: 'running' | 'waiting_for_children' }

export function createHarnessWaitPorts(input: {
  reference: HarnessExecutionReference
  deliveryRunId?: string
  renewLease: () => Promise<void>
  projectWait: (projection: HarnessWaitProjection) => Promise<'projected' | 'stale' | 'inactive'>
  readState?: (reference: HarnessExecutionReference) => Promise<HarnessSnapshot>
  // The workflow registers this hook before launching any children, and keeps
  // it alive until finalization. Notifications are buffered while the model runs.
  wake: AsyncIterator<unknown>
}): Pick<HarnessExecutionPorts, 'waitForInput' | 'waitForApproval' | 'waitForChildren'> {
  const access = input.reference
  const segmentStartedAt = Date.now()
  const checkRollover = () => {
    if (Date.now() - segmentStartedAt >= 60 * 60_000) throw new HarnessWaitRollover()
  }
  const readState = () => input.readState ? input.readState(access) : readHarnessState(access)
  const ownsDelivery = (state: HarnessSnapshot) => input.deliveryRunId
    ? state.runId === input.deliveryRunId
    : !state.parentRunId
  let sequence = 0
  let pendingWake: Promise<IteratorResult<unknown>> | undefined
  const nextWake = () => {
    pendingWake ??= input.wake.next().finally(() => { pendingWake = undefined })
    return pendingWake
  }

  const receive = async (request: HarnessWaitRequest): Promise<unknown> => {
    const state = await readState()
    const existing = (await listHarnessWaits(access)).find(wait => wait.runId === state.runId)
    const wait = existing ?? await publishHarnessWait(access, request)
    if (wait.kind !== request.kind || (wait.kind === 'approval' && request.kind === 'approval'
      && !sameHarnessApprovalRequests(wait.requests, request.requests))) {
      throw new FatalError('Persisted approval request changed.')
    }
    await notifyHarnessAncestors(access)
    if (ownsDelivery(state) && await input.projectWait({ wait }) === 'inactive') return null
    while (true) {
      const now = Date.now()
      if (state.policy.taskDeadlineAt !== undefined && now >= state.policy.taskDeadlineAt) {
        throw new FatalError('The explicit harness task deadline was reached while waiting.')
      }
      const reply = await readHarnessWaitReply(access, wait.token)
      if (reply !== null) {
        await resolveHarnessWait(access, wait.token)
        await notifyHarnessAncestors(access)
        if (ownsDelivery(state)) await input.projectWait({ status: 'running' })
        return reply
      }
      checkRollover()
      // The answer's route wakes this hook, so it is picked up at once; the minute's sleep is the fallback.
      const wake = await Promise.race([
        nextWake().then(event => ({ kind: 'notification' as const, event })),
        sleep(new Date(Math.min(now + 60_000, state.policy.taskDeadlineAt ?? Number.MAX_SAFE_INTEGER))).then(() => ({ kind: 'poll' as const })),
      ])
      if (wake.kind === 'notification' && wake.event.done) throw new FatalError('Wake channel closed while waiting.')
      await input.renewLease()
      const current = await readState()
      if (['completed', 'failed', 'cancelled'].includes(current.status)) return null
    }
  }

  const joinChildren = async (childRunIds: string[], onWaitProjected: () => void): Promise<void> => {
    while (true) {
      const state = await readHarnessState(access)
      if (['completed', 'cancelled', 'failed'].includes(state.status)) return
      let settled = false
      for (const childRunId of childRunIds) {
        const child = await readHarnessChild(access, childRunId)
        if (['completed', 'cancelled', 'failed'].includes(child.status)) {
          if (child.modelReservation || child.children.some(descendant => ['running', 'cancelled'].includes(descendant.status))) {
            throw new FatalError('A child ended with unresolved model usage. Its billing holds were preserved; reconcile before continuing.')
          }
          await applyHarnessOperation(access, `settle-child:${child.runId}:${child.revision}`, { type: 'settle_child', childRunId })
          settled = true
        }
      }
      if (settled || !childRunIds.length) {
        if (ownsDelivery(state)) await input.projectWait({ status: 'running' })
        return
      }
      if (ownsDelivery(state)) {
        const [wait] = await listHarnessWaits(access)
        const projected = await input.projectWait(wait ? { wait } : { status: 'waiting_for_children' })
        if (projected === 'projected') onWaitProjected()
        if (projected === 'inactive') return
        if (projected === 'stale') continue
      }
      checkRollover()
      const wake = await Promise.race([
        nextWake().then(event => ({ kind: 'notification' as const, event })),
        sleep(new Date(Date.now() + 60_000)).then(() => ({ kind: 'poll' as const })),
      ])
      if (wake.kind === 'notification') {
        if (wake.event.done) throw new FatalError('Child notification channel closed before completion.')
      } else {
        await input.renewLease()
      }
    }
  }

  return {
    waitForInput: async () => {
      const token = `harness:wait:${access.workflowRunId}:${sequence++}`
      const reply = await receive({ kind: 'input', token })
      if (reply === null) return null
      const parsed = inputReply.safeParse(reply)
      if (!parsed.success) throw new FatalError('Invalid authenticated input response.')
      await applyHarnessOperation(access, `input-evidence:${token}`, { type: 'record_evidence', evidence: {
        id: `input:${token}`, kind: 'user_input', verdict: 'observed', source: `workflow-hook:${token}`,
        summary: parsed.data.text.slice(0, 2_000), createdAt: Date.now(),
      } })
      await recordHarnessRunAnswer(access, parsed.data.text)
      return [{ role: 'user', content: parsed.data.text }]
    },
    waitForApproval: async requests => {
      const token = `harness:wait:${access.workflowRunId}:${sequence++}`
      const reply = await receive({ kind: 'approval', token, requests })
      if (reply === null) return null
      const parsed = approvalReply.safeParse(reply)
      if (!parsed.success) throw new FatalError('Invalid authenticated approval response.')
      return requests.map(request => ({ approvalId: request.approvalId, ...parsed.data }))
    },
    waitForChildren: async childRunIds => {
      let projectedWaiting = false
      try {
        await joinChildren(childRunIds, () => { projectedWaiting = true })
      } catch (error) {
        // The join ended without the children settling: an error the agent sees as a
        // tool failure, or the hourly rollover. Either way the agent may run again
        // before it waits again, so its delivery must not keep saying it is waiting.
        // A successor that resumes the wait projects it again.
        if (projectedWaiting) {
          // Best effort: the original error is the one to report.
          await input.projectWait({ status: 'running' }).catch((_error: unknown) => undefined)
        }
        throw error
      }
    },
  }
}
