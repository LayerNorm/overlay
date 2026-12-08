import assert from 'node:assert/strict'
import test from 'node:test'
import type { SandboxInstance } from '@overlay/sandbox-runtime'
import type { Computer } from '@overlay/workspace-contracts'
import { ComputerService, ComputerServiceError } from './ComputerService'
import type { ComputerRepository } from './ComputerRepository'
import type { ComputerLifecycleService } from './ComputerLifecycleService'
import { WorkspaceExecutionError, requireWorkspaceExecution } from '@/server/billing/WorkspaceExecutionPolicy'

const member = { workspaceId: 'ws-1', userId: 'user-1', principalId: 'principal-1', workspaceRole: 'member' as const }
const otherMember = { workspaceId: 'ws-1', userId: 'user-2', principalId: 'principal-2', workspaceRole: 'member' as const }
const owner = { workspaceId: 'ws-1', userId: 'user-9', principalId: 'principal-9', workspaceRole: 'owner' as const }

class MemoryRepository implements ComputerRepository {
  rows = new Map<string, Computer>()
  async create(row: Computer) {
    const existing = await this.findByOwner(row.workspaceId, row.ownerType, row.ownerId)
    if (existing) return existing
    this.rows.set(row.id, { ...row })
    return row
  }
  async createWithLease(row: Computer) {
    const computer = await this.create(row)
    return { computer, created: computer.id === row.id }
  }
  async bindProviderReference() { return null }
  async get(id: string) { return this.rows.get(id) ?? null }
  async findByOwner(workspaceId: string, ownerType: string, ownerId: string) {
    return [...this.rows.values()].find((row) =>
      row.workspaceId === workspaceId && row.ownerType === ownerType && row.ownerId === ownerId) ?? null
  }
  async listByWorkspace(workspaceId: string) {
    return [...this.rows.values()].filter((row) => row.workspaceId === workspaceId)
  }
  async update(id: string, patch: Partial<Computer>) {
    const row = { ...this.rows.get(id)!, ...patch }
    this.rows.set(id, row)
    return row
  }
  async takeControl(id: string, userId: string, controlTakenAt: number) {
    const row = this.rows.get(id)
    if (!row || row.status !== 'ready') return null
    return await this.update(id, { controlledByUserId: userId, controlTakenAt })
  }
  async releaseControl(id: string, now: number) {
    if (!this.rows.has(id)) return null
    return await this.update(id, {
      controlledByUserId: undefined,
      controlTakenAt: undefined,
      updatedAt: now,
    })
  }
  async delete(id: string) { this.rows.delete(id) }
}

function service(overrides: {
  repository?: MemoryRepository
  agents?: Record<string, { visibility: 'workspace' | 'creator'; createdByPrincipalId: string; personalChiefOwnerUserId?: string }>
  assertCanRun?: () => Promise<void>
  requireExecution?: typeof requireWorkspaceExecution
  stopBrowserDebug?: (input: { block: boolean; control: string }) => Promise<void>
} = {}) {
  const repository = overrides.repository ?? new MemoryRepository()
  const agents = overrides.agents ?? {}
  const calls: string[] = []
  let nextId = 0
  const lifecycle: Pick<ComputerLifecycleService, 'provision' | 'openDesktop' | 'stop' | 'withOwnerOperation' | 'peek'> = {
    peek: async () => null,
    async provision(args) {
      calls.push('provision')
      const existing = await repository.findByOwner(args.workspaceId, args.ownerType, args.ownerId)
      if (existing) return existing
      return await repository.create({
        id: `computer-${++nextId}`, workspaceId: args.workspaceId, ownerType: args.ownerType, ownerId: args.ownerId,
        provider: 'box', providerRef: 'provider-ref', size: args.size, status: 'ready',
        name: args.name ?? null, createdBy: args.actorUserId, createdAt: 1, updatedAt: 1, lastActiveAt: 1,
      })
    },
    async openDesktop(computer, actorUserId, mode) {
      calls.push(`openDesktop:${computer.id}:${actorUserId}:${mode ?? 'default'}`)
      return { ready: true, url: 'https://stream.example/t', mode: mode ?? 'webrtc' }
    },
    async stop(computer, actorUserId, explicitDelete) {
      calls.push(`${explicitDelete ? 'delete' : 'stop'}:${computer.id}:${actorUserId}`)
      if (explicitDelete) await repository.delete(computer.id)
      else await repository.update(computer.id, { status: 'stopped' })
    },
    async withOwnerOperation(args) {
      calls.push(`operation:${args.ownerId}:${args.actorUserId}`)
      const computer = await repository.findByOwner(args.workspaceId, args.ownerType, args.ownerId)
      if (!computer) throw new Error('computer missing')
      const instance = { reference: computer.providerRef ?? 'provider-ref' } as SandboxInstance
      return await args.operation(computer, instance)
    },
  }
  const svc = new ComputerService({
    repository,
    assertCanRun: overrides.assertCanRun ?? (async () => {}),
    requireExecution: overrides.requireExecution ?? (async () => ({ billingEnabled: true }) as never),
    agentOwner: async (_workspaceId, agentId) => agents[agentId] ?? null,
    lifecycle,
    stopBrowserDebug: async (_instance, input) => { await overrides.stopBrowserDebug?.(input) },
  })
  return { svc, repository, calls }
}

test('provision delegates to the lifecycle coordinator after access and admission checks', async () => {
  const { svc, calls } = service()
  const computer = await svc.provision({ actor: member, workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', size: 'small' })
  assert.equal(computer.status, 'ready')
  assert.deepEqual(calls, ['provision'])
})

test('start and desktop operations use lifecycle delegation', async () => {
  const { svc, calls } = service()
  const computer = await svc.provision({ actor: member, workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1' })
  await svc.start({ actor: member, computerId: computer.id })
  const ticket = await svc.openDesktop({ actor: member, computerId: computer.id, mode: 'vnc' })
  assert.equal(ticket.ready, true)
  assert.deepEqual(calls, ['provision', 'operation:user-1:user-1', `openDesktop:${computer.id}:user-1:vnc`])
})

test('computer control can be taken and released by an authorized workspace member', async () => {
  const { svc, repository } = service({
    agents: { agent_1: { visibility: 'workspace', createdByPrincipalId: 'principal-1' } },
  })
  const computer = await repository.create({
    id: 'control-computer', workspaceId: 'ws-1', ownerType: 'agent', ownerId: 'agent_1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  const taken = await svc.takeControl({ actor: member, workspaceId: 'ws-1', computerId: computer.id })
  assert.equal(taken.controlledByUserId, member.userId)
  assert.equal(typeof taken.controlTakenAt, 'number')
  const released = await svc.releaseControl({ actor: otherMember, workspaceId: 'ws-1', computerId: computer.id })
  assert.equal(released.controlledByUserId, undefined)
  assert.equal(released.controlTakenAt, undefined)
})

test('handing back never ends a takeover that came after it, or removes its recording block', async () => {
  const calls: { block: boolean; control: string }[] = []
  let duringHandback: (() => Promise<unknown>) | undefined
  const { svc, repository } = service({
    stopBrowserDebug: async (input: { block: boolean; control: string }) => {
      calls.push(input)
      if (!input.block) { const take = duringHandback; duringHandback = undefined; await take?.() }
    },
  })
  await repository.create({
    id: 'handed', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1, controlledByUserId: 'earlier', controlTakenAt: 5,
  })
  const args = { actor: member, workspaceId: 'ws-1', computerId: 'handed' }
  duringHandback = () => svc.takeControl(args)
  const result = await svc.releaseControl(args)
  assert.equal(result.controlledByUserId, member.userId)
  const row = await repository.get('handed')
  assert.equal(row?.controlledByUserId, member.userId)
  assert.deepEqual(calls.map(({ block, control }) => [block, control]), [
    [false, 'earlier:5'], [true, `${member.userId}:${row?.controlTakenAt}`],
  ])
})

test('a takeover that fails leaves one that succeeded at the same time alone', async () => {
  let failFirst = () => {}
  const firstFails = new Promise<void>((resolve) => { failFirst = resolve })
  let calls = 0
  const { svc, repository } = service({
    stopBrowserDebug: async () => {
      calls += 1
      if (calls === 2) return
      await firstFails
      throw new Error('machine did not answer')
    },
  })
  await repository.create({
    id: 'contested', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  const args = { actor: member, workspaceId: 'ws-1', computerId: 'contested' }
  const first = assert.rejects(svc.takeControl(args), /don’t have control yet/)
  while (calls === 0) await new Promise(resolve => setImmediate(resolve))
  await svc.takeControl(args)
  failFirst()
  await first
  assert.equal((await repository.get('contested'))?.controlledByUserId, member.userId)
})

test('taking and returning control ends browser recording, and never continues if it cannot', async () => {
  const controlled: Array<string | undefined> = []
  const blocks: boolean[] = []
  let failing = false
  const { svc, repository } = service({
    stopBrowserDebug: async ({ block }) => {
      controlled.push((await repository.get('recorded'))?.controlledByUserId)
      blocks.push(block)
      if (failing) throw new Error('machine did not answer')
    },
  })
  await repository.create({
    id: 'recorded', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  const args = { actor: member, workspaceId: 'ws-1', computerId: 'recorded' }
  const refused = (error: unknown) => error instanceof ComputerServiceError && error.code === 'provider_error' && error.status === 503

  failing = true
  await assert.rejects(svc.takeControl(args), refused)
  assert.equal((await repository.get('recorded'))?.controlledByUserId, undefined, 'the person never gets control, and can retry')
  failing = false
  await svc.takeControl(args)
  failing = true
  await assert.rejects(svc.releaseControl(args), refused)
  assert.equal((await repository.get('recorded'))?.controlledByUserId, member.userId)

  failing = false
  await svc.releaseControl(args)
  assert.equal((await repository.get('recorded'))?.controlledByUserId, undefined)
  assert.deepEqual(controlled.slice(0, 3), [undefined, undefined, undefined], 'control is saved only once recording has stopped')
  assert.ok(controlled.slice(3).every(user => user === member.userId), 'it is cleared while the agent is still blocked')
  assert.deepEqual(blocks, [true, true, true, false, false, false])
})

test('computer control can only be taken while ready', async () => {
  const { svc, repository } = service()
  const computer = await repository.create({
    id: 'stopped-computer', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'stopped', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  await assert.rejects(
    svc.takeControl({ actor: member, workspaceId: 'ws-1', computerId: computer.id }),
    (error) => error instanceof ComputerServiceError && error.code === 'not_ready',
  )
})

test('computer control cannot be taken from another workspace', async () => {
  const { svc, repository } = service()
  const computer = await repository.create({
    id: 'other-workspace-computer', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  await assert.rejects(
    svc.takeControl({
      actor: { ...member, workspaceId: 'ws-2' },
      workspaceId: 'ws-2',
      computerId: computer.id,
    }),
    (error) => error instanceof ComputerServiceError && error.code === 'forbidden',
  )
})

test('stop and destroy delegate cleanup without requiring paid admission', async () => {
  const { svc, repository, calls } = service({ assertCanRun: async () => { throw new Error('downgraded') } })
  const computer = await repository.create({
    id: 'existing', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  await svc.stop({ actor: member, computerId: computer.id })
  assert.equal((await repository.get(computer.id))?.status, 'stopped')
  await svc.destroy({ actor: member, computerId: computer.id })
  assert.equal(await repository.get(computer.id), null)
  assert.deepEqual(calls, [`stop:${computer.id}:user-1`, `delete:${computer.id}:user-1`])
})

test('paid admission rejection happens before lifecycle access', async () => {
  const { svc, calls } = service({ assertCanRun: async () => { throw new ComputerServiceError('paid_plan_required', 'paid required', 403) } })
  await assert.rejects(
    svc.provision({ actor: member, workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1' }),
    /paid required/,
  )
  assert.deepEqual(calls, [])
})

test('workspace execution policy rejection is returned before computer launch', async () => {
  const { svc, calls } = service({
    requireExecution: async () => {
      throw new WorkspaceExecutionError({ state: 'budget_exhausted', canExecute: false }, true)
    },
  })
  await assert.rejects(
    svc.provision({ actor: member, workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1' }),
    (error: unknown) => error instanceof ComputerServiceError
      && error.status === 402
      && error.code === 'budget_exhausted',
  )
  assert.deepEqual(calls, [])
})

test('creator-only agent access remains restricted to its creator principal', async () => {
  const { svc, repository, calls } = service({
    agents: { 'agent-private': { visibility: 'creator', createdByPrincipalId: 'principal-1' } },
  })
  await repository.create({
    id: 'private-computer', workspaceId: 'ws-1', ownerType: 'agent', ownerId: 'agent-private',
    provider: 'box', providerRef: 'provider-ref', size: 'default', status: 'ready', name: null,
    createdBy: 'user-1', createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  await assert.rejects(svc.getForActor({ actor: otherMember, computerId: 'private-computer' }),
    (error) => error instanceof ComputerServiceError && error.code === 'forbidden')
  assert.equal((await svc.getForActor({ actor: member, computerId: 'private-computer' })).id, 'private-computer')
  assert.deepEqual(calls, [])
})

test('a personal chief computer is its person’s only, while the owner keeps other creator-only computers', async () => {
  const { svc, repository } = service({
    agents: {
      'chief-1': { visibility: 'creator', createdByPrincipalId: 'principal-1', personalChiefOwnerUserId: 'user-1' },
      'agent-private': { visibility: 'creator', createdByPrincipalId: 'principal-1' },
    },
  })
  for (const [id, ownerId] of [['chief-computer', 'chief-1'], ['private-computer', 'agent-private']] as const) {
    await repository.create({
      id, workspaceId: 'ws-1', ownerType: 'agent', ownerId, provider: 'box', providerRef: 'provider-ref',
      size: 'default', status: 'ready', name: null, createdBy: 'user-1', createdAt: 1, updatedAt: 1, lastActiveAt: 1,
    })
  }
  assert.equal((await svc.getForActor({ actor: member, computerId: 'chief-computer' })).id, 'chief-computer')
  for (const actor of [owner, otherMember]) {
    await assert.rejects(svc.getForActor({ actor, computerId: 'chief-computer' }),
      (error) => error instanceof ComputerServiceError && error.code === 'forbidden')
  }
  assert.equal((await svc.getForActor({ actor: owner, computerId: 'private-computer' })).id, 'private-computer')
})

test('workspace and owner checks remain ahead of lifecycle actions', async () => {
  const { svc, repository, calls } = service()
  const computer = await repository.create({
    id: 'owned', workspaceId: 'ws-1', ownerType: 'user', ownerId: 'user-1', provider: 'box',
    providerRef: 'provider-ref', size: 'default', status: 'ready', name: null, createdBy: 'user-1',
    createdAt: 1, updatedAt: 1, lastActiveAt: 1,
  })
  await assert.rejects(svc.start({ actor: { ...owner, workspaceId: 'ws-other' }, computerId: computer.id }),
    (error) => error instanceof ComputerServiceError && error.code === 'forbidden')
  await assert.rejects(svc.destroy({ actor: otherMember, computerId: computer.id }),
    (error) => error instanceof ComputerServiceError && error.code === 'forbidden')
  assert.deepEqual(calls, [])
})
