import 'server-only'

import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import type { ServiceAuthPayload } from '@/server/auth/service-auth'
import type { ServiceAuthReplayRepository } from './ServiceAuthReplayRepository'

export class ConvexServiceAuthReplayRepository implements ServiceAuthReplayRepository {
  async consume(payload: ServiceAuthPayload): Promise<boolean> {
    return this.consumeNonce({
      jti: payload.jti,
      subject: payload.sub,
      method: payload.method,
      path: payload.path,
      expiresAt: payload.exp,
    })
  }

  async consumeNonce(args: {
    jti: string
    subject: string
    method: string
    path: string
    expiresAt: number
  }): Promise<boolean> {
    const result = await convex.mutation<{ consumed: boolean }>(
      'auth/serviceAuth:consumeReplayNonceByServer',
      {
        serverSecret: getInternalApiSecret(),
        expiresAt: args.expiresAt,
        jti: args.jti,
        method: args.method,
        path: args.path,
        subject: args.subject,
      },
      { throwOnError: true, timeoutMs: 10_000 },
    )
    return result?.consumed === true
  }

  async cleanupExpired(args: { limit?: number; now?: number } = {}): Promise<number> {
    const result = await convex.mutation<{ deleted: number }>(
      'auth/serviceAuth:cleanupExpiredReplayNoncesByServer',
      { serverSecret: getInternalApiSecret(), ...args },
      { throwOnError: true, timeoutMs: 10_000 },
    )
    return result?.deleted ?? 0
  }
}
