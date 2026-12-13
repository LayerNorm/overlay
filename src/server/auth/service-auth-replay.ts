import 'server-only'

import type { ServiceAuthPayload } from '@/server/auth/service-auth'

export async function consumeServiceAuthReplayNonce(payload: ServiceAuthPayload): Promise<boolean> {
  const { getOverlayServerContext } = await import('@/server/bootstrap')
  return await getOverlayServerContext().appData.repositories.serviceAuthReplay.consume(payload)
}

export async function consumeAuthorizationStateNonce(args: {
  nonce: string
  expiresAt: number
}): Promise<boolean> {
  const { getOverlayServerContext } = await import('@/server/bootstrap')
  return await getOverlayServerContext().appData.repositories.serviceAuthReplay.consumeNonce({
    jti: `workos-auth-state:${args.nonce}`,
    subject: 'workos-auth-state',
    method: 'GET',
    path: '/api/auth/callback',
    expiresAt: args.expiresAt,
  })
}
