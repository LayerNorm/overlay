import 'server-only'

import { NextResponse } from 'next/server'
import { logger } from '@/server/observability/logger'
import { BillingPayerResolutionError } from '@/server/billing/BillingPayerResolver'

type RouteErrorContext = {
  route: string
  operation: string
  clientMessage: string
  status?: number
  details?: Record<string, unknown>
}

export function handleRouteError(error: unknown, context: RouteErrorContext): NextResponse {
  // A workspace with no plan (no billing wallet yet) is something the person can fix, not a server failure.
  if (error instanceof BillingPayerResolutionError && error.code === 'workspace_wallet_not_configured') {
    return NextResponse.json(
      { error: 'workspace_plan_required', message: 'This workspace needs a plan first. Choose one in Billing.' },
      { status: 402 },
    )
  }
  logger.error(`[${context.route}] ${context.operation} failed`, {
    error,
    ...(context.details ?? {}),
  })
  return NextResponse.json(
    { error: context.clientMessage },
    { status: context.status ?? 500 },
  )
}
