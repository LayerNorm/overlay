import 'server-only'

import { logger } from '@/server/observability/logger'
import { SubscriptionBridgeError, type BridgeCredential } from './bridge-client'
import type { SubscriptionRepository } from './repository'
import {
  genericSubscriptionError,
  isCredentialNearExpiry,
  isDispatchCredentialUsable,
  parseCredential,
  sameDispatchAuthorization,
  subscriptionUnavailableError,
} from './service-helpers'
import type { SubscriptionResult, SubscriptionState } from './types'

const pollMs = 500
/** Longer than a lease (one minute), so a crashed holder's lease runs out before a waiting run gives up. */
const maxLeaseWaitMs = 75_000
/** How long to wait when no lease is visible: between a renewal's steps, or when the state belongs to someone else. */
const maxUnseenWaitMs = 10_000
/** After this long without a lease, a renewal's model check is not coming back, so this run finishes it. */
const abandonedDiscoveryMs = 2_000
const maxOwnRefreshes = 2

type Authorization = NonNullable<Awaited<ReturnType<SubscriptionRepository['forDispatch']>>>

type Dependencies = {
  repository: Pick<SubscriptionRepository, 'forDispatch' | 'get'>
  isEnabled: (providerId: string) => boolean
  readSecret: (ref: string) => Promise<string | null>
  refresh: (userId: string, connectionId: string) => Promise<SubscriptionResult>
  sleep: (ms: number) => Promise<void>
}

type Request = {
  actorUserId: string
  connectionId: string
  modelId: string
  workspaceId?: string
}

function leaseIsHeld(state: SubscriptionState | null): boolean {
  return state?.leaseUntil !== undefined && state.leaseUntil > Date.now()
}

/**
 * Reads the credential for one model call, renewing it when it is about to expire. Runs share a connection, so
 * another run may be renewing it: its lease, its model check and its deleted vault object all look like failures
 * from here. Each step therefore re-reads the saved state and waits, instead of failing the call. Decisions use
 * the state and never an error's text, which production Convex hides.
 */
export class DispatchCredentialReader {
  private leaseWaitMs = 0
  private unseenWaitMs = 0
  private refusals = 0
  private refreshes = 0
  /** Only an authorized read names the owner. Until then, only the actor's own state is visible. */
  private ownerUserId: string

  constructor(
    private readonly deps: Dependencies,
    private readonly request: Request,
    private readonly signal?: AbortSignal,
  ) {
    this.ownerUserId = request.actorUserId
  }

  async read(): Promise<BridgeCredential> {
    while (true) {
      this.signal?.throwIfAborted()
      const credential = await this.attempt()
      if (credential) return credential
    }
  }

  /** One pass over the current state. Null means it changed or was waited on, so read it again. */
  private async attempt(): Promise<BridgeCredential | null> {
    const authorized = await this.deps.repository.forDispatch(this.request)
    if (!authorized) {
      await this.handleRefusal()
      return null
    }
    if (!this.deps.isEnabled(authorized.providerId)) throw new Error(subscriptionUnavailableError)
    this.ownerUserId = authorized.ownerUserId
    this.refusals = 0
    const credential = await this.readCredential(authorized)
    if (!credential) return null
    if (isCredentialNearExpiry(credential)) {
      if (leaseIsHeld(await this.ownerState())) await this.waitForLease()
      else await this.refreshOnce()
      return null
    }
    const revalidated = await this.deps.repository.forDispatch(this.request)
    if (!sameDispatchAuthorization(authorized, revalidated)) return null
    if (!isDispatchCredentialUsable(credential, authorized.providerId)) {
      throw new Error('Reconnect your subscription to continue.')
    }
    return credential
  }

  private async ownerState() {
    return await this.deps.repository.get({
      userId: this.ownerUserId, connectionId: this.request.connectionId,
    })
  }

  private async handleRefusal(): Promise<void> {
    const state = await this.ownerState()
    if (state?.phase === 'needs_reconnect') throw new Error('Reconnect your subscription to continue.')
    if (state?.phase === 'active') {
      // A renewal can finish between the two reads, so only a repeated refusal is real.
      this.refusals += 1
      if (this.refusals > 1) throw new Error(subscriptionUnavailableError)
      return
    }
    if (state && state.phase !== 'discovering') throw new Error(subscriptionUnavailableError)
    if (leaseIsHeld(state)) return await this.waitForLease()
    if (state && this.unseenWaitMs >= abandonedDiscoveryMs) return await this.refreshOnce()
    if (this.unseenWaitMs >= maxUnseenWaitMs) throw new Error(subscriptionUnavailableError)
    this.unseenWaitMs += pollMs
    await this.deps.sleep(pollMs)
  }

  private async waitForLease(): Promise<void> {
    if (this.leaseWaitMs >= maxLeaseWaitMs) throw this.temporaryFailure()
    this.leaseWaitMs += pollMs
    await this.deps.sleep(pollMs)
  }

  private async refreshOnce(): Promise<void> {
    if (this.refreshes >= maxOwnRefreshes) throw this.temporaryFailure()
    this.refreshes += 1
    let result: SubscriptionResult
    try {
      result = await this.deps.refresh(this.ownerUserId, this.request.connectionId)
    } catch (error) {
      // Usually another run took the lease first. The next pass reads the state and waits for it.
      logger.info('[subscription] renewal could not start; reading the connection again', {
        failureKind: error instanceof Error ? error.constructor.name : typeof error,
      })
      return
    }
    if (result.status === 'error' && result.error !== genericSubscriptionError) throw new Error(result.error)
  }

  private async readCredential(authorized: Authorization): Promise<BridgeCredential | null> {
    let secret: string | null = null
    let readError: unknown
    try {
      secret = await this.deps.readSecret(authorized.credentialRef)
    } catch (error) {
      readError = error
    }
    const credential = secret ? parseCredential(secret) : null
    if (credential?.providerId === authorized.providerId) return credential
    // A finished renewal deletes the vault object it replaced, possibly just before this read.
    const current = await this.deps.repository.forDispatch(this.request)
    if (current?.credentialRef !== authorized.credentialRef) return null
    if (readError) throw readError
    throw new Error('Reconnect your subscription to continue.')
  }

  private temporaryFailure(): SubscriptionBridgeError {
    return new SubscriptionBridgeError(
      'temporary_failure', 503, 'The subscription service is temporarily unavailable. Retry later.',
    )
  }
}
