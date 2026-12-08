import 'server-only'

import { workspaceBillingService } from '@/server/billing/http'
import { logger } from '@/server/observability/logger'

/**
 * A workspace made on the consent page (or never opened in Billing) has no billing account yet, and without one an
 * app connected to it gets no tools. When the person connecting manages the workspace, set the account up here, on
 * the Free plan, the same way opening Billing does. Doing this twice changes nothing. A member can't set it up, so
 * for them this does nothing.
 */
export async function ensureWorkspaceBillingForMcp(userId: string, workspaceId: string): Promise<void> {
  await workspaceBillingService.initialize({ actorUserId: userId, workspaceId }).catch((error: unknown) => {
    logger.info('[mcp] workspace billing not set up for this connection', {
      reason: error instanceof Error ? error.message : String(error),
    })
  })
}
