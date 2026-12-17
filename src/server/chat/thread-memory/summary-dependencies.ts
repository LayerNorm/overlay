import 'server-only'

import { authorizeBackground, generateBackground, chargeBackground } from '@/server/ai/background-text'
import { getOverlayServerContext } from '@/server/bootstrap'
import { harnessSummaryInstructions } from '@layernorm/overlay-agent-bridge-protocol'
import { readThreadModelLimits } from './budget'
import { ConvexThreadMemoryRepository } from './ThreadMemoryRepository'
import type { ThreadSummaryDependencies } from './write-summary'

/** The same checks, payer, credentials and data policy as the run's own model calls. */
export function createThreadSummaryDependencies(): ThreadSummaryDependencies {
  return {
    repository: new ConvexThreadMemoryRepository(),
    limits: request => readThreadModelLimits(request.modelId, request.scope.actorUserId),

    authorize: (request, operationId) => authorizeBackground(request, operationId),

    async participants(scope) {
      const participants = await getOverlayServerContext().appData.repositories.conversationCollaboration.listParticipants({
        actorUserId: scope.actorUserId, conversationId: scope.conversationId, workspaceId: scope.workspaceId,
      })
      return participants.map(({ displayName, principalId, principalType }) => ({ displayName, principalId, principalType }))
    },

    generate: (request, call) => generateBackground(request, call, harnessSummaryInstructions(call.targetTokens)),
    charge: chargeBackground,
  }
}
