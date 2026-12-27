import 'server-only'

import { getOverlayServerContext } from '@/server/bootstrap'
import { recordLegalAcceptance } from '@/server/legal/legal-acceptance'
import { logger } from '@/server/observability/logger'
import type { AuthUser } from '@/shared/auth/session-types'
import type { LegalAcceptancePayload } from '@/shared/legal/legal-documents'

/**
 * Saves the profile of someone who just signed in, and the terms they accepted if that created their account.
 * Call it before reading the session: reading one also saves the profile, and then nobody looks new.
 * Returns false when it could not finish, so the caller keeps the acceptance for the first session read.
 */
export async function recordSignedInUser(
  request: Request,
  user: AuthUser,
  acceptance: LegalAcceptancePayload | null,
): Promise<boolean> {
  try {
    const { isNewUser } = await getOverlayServerContext().userService.upsertFromSession({ user })
    if (isNewUser && acceptance) {
      await recordLegalAcceptance({ acceptance, context: 'account_signup', request, userId: user.id })
    }
    return true
  } catch (error) {
    logger.error('[Auth] Failed to record the signed-in user:', error)
    return false
  }
}
