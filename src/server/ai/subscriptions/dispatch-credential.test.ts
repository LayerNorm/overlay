import assert from 'node:assert/strict'
import test from 'node:test'
import { generateText } from 'ai'
import type { ByokCredentialStore } from '@/server/ai/gateway/byok-credential-store'
import { SubscriptionBridgeClient, type BridgeCredential } from './bridge-client'
import type { SubscriptionRepository } from './repository'
import { SubscriptionService } from './service'
import { createSubscriptionLanguageModel } from './transport'

type State = {
  userId: string; connectionId: string; providerId: 'codex'; generation: number; revision: number
  phase: string; credentialRef: string; cleanupRefs: string[]
  leaseToken?: string; leaseUntil?: number; leaseOperation?: string
}
type Fence = { revision: number; leaseToken: string }

/** The same lease and revision rules as convex/providers/subscriptions.ts, whose error text production hides. */
class LeasedRepository {
  revoked = new Set<string>()
  constructor(public state: State) {}

  private acquire(operation: string, phases: string[], leaseToken: string) {
    const busy = this.state.leaseUntil !== undefined && this.state.leaseUntil > Date.now()
    if (!phases.includes(this.state.phase) || busy) throw new Error('Server Error')
    this.state = {
      ...this.state, revision: this.state.revision + 1, leaseToken,
      leaseUntil: Date.now() + 60_000, leaseOperation: operation,
    }
    const { generation, revision, credentialRef, providerId } = this.state
    return { generation, revision, credentialRef, providerId }
  }

  private release(args: Fence, patch: Partial<State> = {}) {
    if (this.state.leaseToken !== args.leaseToken || this.state.revision !== args.revision) throw new Error('Server Error')
    this.state = {
      ...this.state, ...patch, revision: this.state.revision + 1,
      leaseToken: undefined, leaseUntil: undefined, leaseOperation: undefined,
    }
    return { revision: this.state.revision, enabledModelIds: [], cleanupRefs: this.state.cleanupRefs }
  }

  async get({ userId }: { userId: string }) { return userId === this.state.userId ? { ...this.state } : null }
  async forDispatch({ actorUserId }: { actorUserId: string }) {
    if (this.state.phase !== 'active' || this.revoked.has(actorUserId)) return null
    const { providerId, credentialRef, userId, generation, revision } = this.state
    return { providerId, credentialRef, ownerUserId: userId, generation, revision }
  }
  async acquireRefresh(args: Fence) { return this.acquire('refresh', ['active'], args.leaseToken) }
  async acquireDiscovery(args: Fence) { return this.acquire('discovery', ['active', 'discovering'], args.leaseToken) }
  async commitCredentialForDiscovery(args: Fence & { credentialRef: string }) {
    return this.release(args, {
      phase: 'discovering', credentialRef: args.credentialRef,
      cleanupRefs: [...this.state.cleanupRefs, this.state.credentialRef],
    })
  }
  async commitActive(args: Fence) { return this.release(args, { phase: 'active' }) }
  async releaseRefresh(args: Fence) { this.release(args) }
  async releaseDiscovery(args: Fence) { this.release(args) }
  async failClosed(args: Fence) { this.release(args, { phase: 'needs_reconnect' }); return [] }
  async registerPendingWrite() {}
  async clearPendingWrite() {}
  async removeCleanupRef({ credentialRef }: { credentialRef: string }) {
    this.state = { ...this.state, cleanupRefs: this.state.cleanupRefs.filter((ref) => ref !== credentialRef) }
  }
  async retainCleanupRef() {}
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const catalog = { providerId: 'codex', models: [{ id: 'codex-model', name: 'Codex' }], source: 'provider_catalog' }

function credentialExpiringIn(ms: number, accessToken: string): BridgeCredential {
  return {
    backend: 'cliproxyapi', version: 1, providerId: 'codex',
    metadata: { accessToken }, expiresAt: Date.now() + ms,
  }
}

function setup(t: test.TestContext, options: { expiresInMs?: number; fetcher?: typeof fetch } = {}) {
  const previous = process.env.OVERLAY_SUBSCRIPTION_ENABLED_PROVIDERS
  process.env.OVERLAY_SUBSCRIPTION_ENABLED_PROVIDERS = 'codex'
  t.after(() => {
    if (previous === undefined) delete process.env.OVERLAY_SUBSCRIPTION_ENABLED_PROVIDERS
    else process.env.OVERLAY_SUBSCRIPTION_ENABLED_PROVIDERS = previous
  })
  const values = new Map([['old', JSON.stringify(credentialExpiringIn(options.expiresInMs ?? 20_000, 'old'))]])
  const repository = new LeasedRepository({
    userId: 'owner-1', connectionId: 'connection-1', providerId: 'codex', generation: 1, revision: 1,
    phase: 'active', credentialRef: 'old', cleanupRefs: [],
  })
  const calls = { refresh: 0, models: 0, sleptMs: 0 }
  const hooks: { onSleep?: () => void; onCleanup?: () => Promise<void> } = {}
  const fetcher: typeof fetch = options.fetcher ?? (async (input) => {
    await tick()
    if (new URL(String(input)).pathname === '/internal/v1/refresh') {
      calls.refresh += 1
      return Response.json({ credential: credentialExpiringIn(3_600_000, `new-${calls.refresh}`) })
    }
    calls.models += 1
    return Response.json(catalog)
  })
  const credentials = {
    newCredentialName: () => 'name',
    write: async ({ apiKey }: { apiKey: string }) => {
      const ref = `ref-${values.size + 1}-${calls.refresh}`
      values.set(ref, apiKey)
      return ref
    },
    read: async (ref: string) => { await tick(); return values.get(ref) ?? null },
    delete: async (ref: string) => { values.delete(ref); await hooks.onCleanup?.() },
    deleteByName: async () => {},
  }
  const create = () => new SubscriptionService(
    repository as unknown as SubscriptionRepository,
    credentials as unknown as ByokCredentialStore,
    fetcher,
    new SubscriptionBridgeClient('http://subscriptions.internal', 'test-service-secret-with-more-than-32-characters', fetcher),
    async (ms) => { calls.sleptMs += ms; hooks.onSleep?.(); await tick() },
  )
  return { repository, values, calls, hooks, create }
}

const accessToken = (credential: BridgeCredential) => (credential.metadata as { accessToken: string }).accessToken

test('a dispatch whose renewal is followed by another run\'s model check waits and uses the new sign-in', async (t) => {
  const { repository, calls, hooks, create } = setup(t)
  // The other run takes the discovery lease while this one deletes the old vault object (hd_psmwszz0acgr).
  const other = { userId: 'owner-1', connectionId: 'connection-1', leaseToken: 'other-run', revision: 0 }
  hooks.onCleanup = async () => { other.revision = (await repository.acquireDiscovery(other)).revision }
  hooks.onSleep = () => { if (repository.state.leaseToken === 'other-run') void repository.commitActive(other) }

  assert.equal(accessToken(await create().credentialForDispatch('owner-1', 'connection-1', 'codex-model')), 'new-1')
  assert.equal(calls.refresh, 1)
  assert.ok(calls.sleptMs > 0)
})

test('runs that start together on an expiring sign-in all succeed and renew it once', async (t) => {
  const { calls, create } = setup(t)
  const credentials = await Promise.all(['owner-1', 'member-1', 'member-2', 'owner-1'].map((actor) =>
    create().credentialForDispatch(actor, 'connection-1', 'codex-model', 'workspace-1')))
  assert.deepEqual(credentials.map(accessToken), ['new-1', 'new-1', 'new-1', 'new-1'])
  assert.equal(calls.refresh, 1)
})

test('a run that arrives mid-renewal waits, whether or not it can see the owner\'s state', async (t) => {
  for (const actor of ['owner-1', 'member-1']) {
    const { repository, hooks, create } = setup(t, { expiresInMs: 3_600_000 })
    repository.state = { ...repository.state, phase: 'discovering', leaseToken: 'x', leaseUntil: Date.now() + 60_000 }
    hooks.onSleep = () => { repository.state = { ...repository.state, phase: 'active', leaseUntil: undefined } }
    assert.equal(accessToken(await create().credentialForDispatch(actor, 'connection-1', 'codex-model')), 'old')
  }
})

test('a renewal whose model check never finished is picked up by the next run', async (t) => {
  const { repository, calls, create } = setup(t, { expiresInMs: 3_600_000 })
  repository.state = { ...repository.state, phase: 'discovering' }
  assert.equal(accessToken(await create().credentialForDispatch('owner-1', 'connection-1', 'codex-model')), 'old')
  assert.equal(calls.models, 1)
})

test('a lease that never clears ends as a temporary failure after a bounded wait', async (t) => {
  const { repository, calls, create } = setup(t)
  repository.state = { ...repository.state, leaseToken: 'x', leaseUntil: Date.now() + 3_600_000 }
  await assert.rejects(create().credentialForDispatch('owner-1', 'connection-1', 'codex-model'), /temporarily unavailable/)
  assert.ok(calls.sleptMs <= 80_000)
})

test('an uncertain renewal still fails closed instead of trying the token again', async (t) => {
  let refreshes = 0
  const { repository, create } = setup(t, {
    fetcher: async () => { refreshes += 1; throw new TypeError('socket closed') },
  })
  await assert.rejects(create().credentialForDispatch('owner-1', 'connection-1', 'codex-model'), /Reconnect your subscription/)
  assert.equal(refreshes, 1)
  assert.equal(repository.state.phase, 'needs_reconnect')
})

test('an actor without access is refused without waiting when the connection is idle', async (t) => {
  const { repository, calls, create } = setup(t, { expiresInMs: 3_600_000 })
  repository.revoked.add('owner-1')
  await assert.rejects(create().credentialForDispatch('owner-1', 'connection-1', 'codex-model'), /unavailable or this model/)
  assert.equal(calls.sleptMs, 0)
})

test('a cancelled run stops waiting', async (t) => {
  const { repository, hooks, create } = setup(t)
  const controller = new AbortController()
  repository.state = { ...repository.state, leaseToken: 'x', leaseUntil: Date.now() + 60_000 }
  hooks.onSleep = () => controller.abort()
  await assert.rejects(
    create().credentialForDispatch('owner-1', 'connection-1', 'codex-model', undefined, controller.signal),
    { name: 'AbortError' },
  )
})

test('sign-in failures reach the model call as temporary or account errors, never as an invalid request', async () => {
  for (const [message, status] of [
    ['[Request ID: abc] Server Error', 502],
    ['Subscription connection is unavailable or this model is not enabled.', 403],
    ['Reconnect your subscription to continue.', 401],
  ] as const) {
    const model = createSubscriptionLanguageModel({
      ownerId: 'owner-1', connectionId: 'connection-1', providerId: 'codex', modelId: 'codex-model',
      dispatchService: { credentialForDispatch: async () => { throw new Error(message) } },
    })
    await assert.rejects(generateText({ model, prompt: 'hi', maxRetries: 0 }), { statusCode: status })
  }
})
