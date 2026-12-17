import 'server-only'

import { FatalError } from 'workflow'
import { assertUserCanUseByokModel } from '@/server/ai/model-runtime'
import { resolveAuthorizedModelIds } from '@/server/ai/model-policy-authority'
import type { getOverlayServerContext } from '@/server/bootstrap'
import { isByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { finalWorkspaceModelRefusal } from './workspace-model-refusal'

/**
 * The checks personal and agent access share. Who may act, in which conversation or room, stays in each access file,
 * so the two can be reviewed apart. Callers pass their own refusal text, which diagnostics use to explain the failure.
 */

type AuthorizationService = ReturnType<typeof getOverlayServerContext>['authorizationService']
type Subject = Awaited<ReturnType<AuthorizationService['resolveSubject']>>
type Capability = Parameters<AuthorizationService['checkResolvedCapability']>[1]

export async function assertHarnessModelAllowed(input: {
  modelId: string
  userId: string
  workspaceId: string
  entitlements: Parameters<typeof resolveAuthorizedModelIds>[0]['entitlements']
  /** A shared room or workspace automation spends only workspace connections (P6). */
  workspaceOnly: boolean
  refusal: string
}): Promise<void> {
  if (isByokModelId(input.modelId)) {
    try {
      await assertUserCanUseByokModel(input.modelId, input.userId, input.workspaceId, { workspaceOnly: input.workspaceOnly })
    } catch (error) {
      finalWorkspaceModelRefusal(error)
    }
  } else if (!(await resolveAuthorizedModelIds({ entitlements: input.entitlements })).chat.has(input.modelId)) {
    throw new FatalError(input.refusal)
  }
}

export async function assertHarnessCapabilities(input: {
  authorization: AuthorizationService
  subject: Subject
  modelId: string
  memoryEnabled: boolean
  toolName?: string
  refusal: string
  modelRefusal: string
}): Promise<void> {
  const { authorization, subject, toolName } = input
  const required: Capability[] = ['conversations.edit']
  if (toolName) required.push('tools.use')
  if (toolName && ['discover_triggers', 'gmail_draft_automation'].includes(toolName)) required.push('automations.use', 'integrations.use')
  if (input.memoryEnabled) required.push('memory.use')
  if (toolName && ['web_search', 'web_fetch', 'deep_search', 'run_public_code'].includes(toolName)) required.push('web_search.use')
  if (toolName && ['search_mcp_tools', 'call_mcp_tool'].includes(toolName)) required.push('mcp.use')
  for (const capability of required) {
    if (!authorization.checkResolvedCapability(subject, capability).allowed) throw new FatalError(input.refusal)
  }
  if (!(await authorization.checkResolvedCatalogResourceAccess({
    capability: 'models.use', resourceId: input.modelId, resourceType: 'model', subject,
  })).allowed) throw new FatalError(input.modelRefusal)
}
