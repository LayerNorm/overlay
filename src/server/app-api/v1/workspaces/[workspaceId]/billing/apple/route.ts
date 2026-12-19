import { NextResponse } from 'next/server'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { billingErrorResponse, workspaceBillingService } from '@/server/billing/http'
import { requiredWorkspaceParam } from '@/server/app-api/v1/workspaces/inputs'

/** What the iPhone app may sell this workspace through the App Store, with the token that ties a purchase to it. */
export async function GET(_request: Request, context: AppApiRouteContext) {
  try {
    return NextResponse.json(await workspaceBillingService.appleBilling({
      actorUserId: context.auth.userId,
      workspaceId: requiredWorkspaceParam(await context.params, 'workspaceId'),
    }))
  } catch (error) {
    return billingErrorResponse(error, 'App Store plans couldn’t be loaded.')
  }
}

/** Applies an App Store purchase or restore from the iPhone app: Apple's signed transaction funds the workspace plan. */
export async function POST(_request: Request, context: AppApiRouteContext) {
  try {
    return NextResponse.json(await workspaceBillingService.applyApplePurchase({
      actorUserId: context.auth.userId,
      workspaceId: requiredWorkspaceParam(await context.params, 'workspaceId'),
      signedTransaction: String(context.parsedJson.signedTransaction ?? ''),
    }))
  } catch (error) {
    return billingErrorResponse(error, 'Your App Store purchase couldn’t be applied. Try Restore purchases.')
  }
}
