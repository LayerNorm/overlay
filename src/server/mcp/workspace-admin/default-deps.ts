import 'server-only'

import { getOverlayServerContext } from '@/server/bootstrap'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { getBaseUrl } from '@/server/web/app-url'
import type { WorkspacePlanTier } from '@/shared/billing/billing-pricing'
import type { WorkspaceAdminDeps } from './workspace-admin-tools'

/** The workspace's plan, from the same rule (`workspacePlanTierFor`) the backend uses to refuse Workspace scope. */
export async function readWorkspacePlanTier(workspaceId: string): Promise<WorkspacePlanTier | null> {
  return await convex.query<WorkspacePlanTier>('billing/planTier:forWorkspaceByServer', { serverSecret: getInternalApiSecret(), workspaceId }, { throwOnError: true })
}

export function defaultWorkspaceAdminDeps(): WorkspaceAdminDeps {
  const server = getOverlayServerContext()
  return {
    workspaces: server.workspaceService,
    planTier: readWorkspacePlanTier,
    createChannel: async (args) => await server.appData.repositories.conversationCollaboration.createChannel(args),
    baseUrl: getBaseUrl(),
  }
}
