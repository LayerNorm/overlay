import 'server-only'

import { getOverlayServerContext } from '@/server/bootstrap'
import { asConversationId } from '@/server/conversations/ActConversationRepository'
import { ConvexHarnessRepository } from './ConvexHarnessRepository'
import { addComposerFollowUp } from './composer-follow-up'
import type { NativeHarnessAccess } from './native-access'
import type { PersonalHarnessAccess } from './personal-access'

export async function prepareComposerFollowUp(
  access: PersonalHarnessAccess | NativeHarnessAccess,
  parts: Record<string, unknown>[],
  programmaticSubjectId?: string,
): Promise<Record<string, unknown>[]> {
  'use step'
  const state = await new ConvexHarnessRepository().get(access)
  if (state?.status !== 'completed' || state.diagnostic?.code === 'PERSISTENCE_FAILED' || state.parentRunId
    || state.workflowRunId !== access.workflowRunId || state.policy.actorUserId !== access.actorUserId
    || state.policy.workspaceId !== access.workspaceId) return parts

  const repository = getOverlayServerContext().appData.repositories.conversations
  const run = await repository.getLatestAgentRun({
    conversationId: asConversationId(access.conversationId), agentRunId: access.agentRunId, userId: access.actorUserId,
  })
  if (!run || run.id !== access.agentRunId || run.userId !== access.actorUserId || run.conversationId !== access.conversationId
    || run.harnessRunId !== state.runId || run.workflowRunId !== access.workflowRunId
    || ['completed', 'failed', 'cancelled'].includes(run.status)) return parts

  return addComposerFollowUp(parts, access, programmaticSubjectId)
}

prepareComposerFollowUp.maxRetries = 0
