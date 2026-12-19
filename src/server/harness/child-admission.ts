import 'server-only'

import { createHash } from 'node:crypto'
import { FatalError, RetryableError } from 'workflow'
import type { HarnessChild } from '@overlay/agent-runtime/harness-state'
import { ConvexHarnessRepository } from './ConvexHarnessRepository'
import type { HarnessDelegation, HarnessDelegationRejection } from './ports'
import { rejectedOperation } from './state-steps'

/**
 * Adds a sub-agent to a run once, however often the step is replayed. Called inside each surface's own step, after
 * that step has checked access; it never checks access itself.
 */
export async function admitHarnessChildOnce(input: {
  access: {
    actorUserId: string; runId: string; workflowRunId: string; workspaceId?: string; executionGeneration?: number
  }
  delegation: HarnessDelegation
  toolCallId: string
  authorize: () => Promise<unknown>
  refusal: string
}): Promise<HarnessChild | HarnessDelegationRejection> {
  const { access, delegation, toolCallId } = input
  if (!toolCallId || toolCallId.length > 256) throw new FatalError('Invalid delegation call identity.')
  await input.authorize()
  const repository = new ConvexHarnessRepository()
  const id = `child:${createHash('sha256').update(JSON.stringify([access.runId, toolCallId])).digest('hex')}`
  const child: HarnessChild = {
    id, stepId: delegation.stepId, allowedToolIds: [...new Set(delegation.allowedToolIds)].sort(),
    maxCostMicros: 0, costMicros: 0, status: 'running', evidenceRefs: [],
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const state = await repository.get({ actorUserId: access.actorUserId, runId: access.runId })
    if (!state || state.workflowRunId !== access.workflowRunId || state.policy.actorUserId !== access.actorUserId
      || state.policy.workspaceId !== access.workspaceId) throw new FatalError(input.refusal)
    let result
    try {
      result = await repository.apply({
        actorUserId: access.actorUserId, runId: access.runId, workflowRunId: access.workflowRunId,
        executionGeneration: access.executionGeneration ?? 0,
        operationId: `delegate:${id}`, expectedRevision: state.revision,
        operation: {
          type: 'admit_child', child, goal: delegation.goal,
          // A temporary agent knows its name and role; the person sees both in the thread.
          constraints: delegation.name?.trim()
            ? [`You are ${delegation.name.trim()}, a temporary agent${delegation.role?.trim() ? `: ${delegation.role.trim()}` : ''}.`, ...delegation.constraints]
            : delegation.constraints,
          ...(delegation.name?.trim() ? { persona: { name: delegation.name.trim(), role: delegation.role?.trim() ?? '' } } : {}),
        },
      })
    } catch (error) {
      // A rule the model can fix (unknown step, unmet dependency, extra tools)
      // is returned to it; retrying the same request can never succeed.
      const rejected = rejectedOperation(error)
      if (rejected) return { rejected: true, reason: rejected.message }
      throw error
    }
    if (!result.conflict) {
      const admitted = result.snapshot.children.find(entry => entry.id === id)
      if (!admitted) throw new FatalError('Admitted child is missing.')
      return admitted
    }
  }
  throw new RetryableError('Child admission is contended.')
}
