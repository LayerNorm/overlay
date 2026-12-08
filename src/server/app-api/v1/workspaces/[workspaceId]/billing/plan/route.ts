import { NextResponse } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { billingErrorResponse, workspaceBillingService } from '@/server/billing/http'
import { requiredWorkspaceParam } from '@/server/app-api/v1/workspaces/inputs'
import type { PaidPlanTier } from '@/shared/billing/billing-pricing'

/** Change plan: owners and admins move a live plan between Personal and Teams, or change its monthly amount. */
export async function POST(_request: Request, context: AppApiRouteContext) {
  try {
    return NextResponse.json(await workspaceBillingService.changePlan({
      actorUserId: context.auth.userId,
      workspaceId: requiredWorkspaceParam(await context.params, 'workspaceId'),
      planTier: context.parsedJson.planTier as PaidPlanTier,
      planAmountCents: Number(context.parsedJson.planAmountCents),
    }))
  } catch (error) {
    return billingErrorResponse(error, 'Your plan couldn’t be changed. Check billing before trying again.')
  }
}
