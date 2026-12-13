import 'server-only'

import type { ServiceAuthPayload } from '@/server/auth/service-auth'

export interface ServiceAuthReplayRepository {
  consume(payload: ServiceAuthPayload): Promise<boolean>
  consumeNonce(args: {
    jti: string
    subject: string
    method: string
    path: string
    expiresAt: number
  }): Promise<boolean>
  cleanupExpired(args?: { limit?: number; now?: number }): Promise<number>
}
