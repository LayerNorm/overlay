import { NextResponse } from 'next/server'
import { handleAppStoreNotification } from '@/server/billing/apple/app-store-notifications'
import { appStoreVerifier } from '@/server/billing/apple/app-store-verifier'
import { ConvexBillingRepository } from '@/server/billing/ConvexBillingRepository'
import { logger } from '@/server/observability/logger'

/**
 * App Store Server Notifications (version 2) for the iPhone app's subscriptions. Nothing here trusts the caller: the
 * payload is only acted on after Apple's signature checks out. A failure answers 500 so Apple sends it again.
 */
export async function POST(request: Request) {
  let signedPayload: unknown
  try {
    signedPayload = (await request.json() as { signedPayload?: unknown }).signedPayload
  } catch (_error) {
    return NextResponse.json({ error: 'Invalid notification.' }, { status: 400 })
  }
  if (typeof signedPayload !== 'string' || !signedPayload || signedPayload.length > 200_000) {
    return NextResponse.json({ error: 'Invalid notification.' }, { status: 400 })
  }
  try {
    const result = await handleAppStoreNotification({
      signedPayload,
      verifier: appStoreVerifier,
      repository: new ConvexBillingRepository(),
      now: Date.now(),
    })
    if (!result.applied) logger.info('[app-store] notification skipped', { reason: result.reason })
    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('[app-store] notification failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Notification not applied.' }, { status: 500 })
  }
}
