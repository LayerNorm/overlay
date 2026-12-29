import type { Doc } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import type { ThreadWork } from '../../src/shared/agents/thread-work'
import { grantRoots } from '../../src/shared/agents/your-computers'

type Environment = Doc<'agentEnvironments'>

/** How many earlier connections of one app are kept, so threads that name them still find the computer. */
const KEPT_REPLACED = 20

/** At the computer limit, the server revokes an old entry just before it starts the new connection. */
const REPLACED_AT_LIMIT_MS = 10_000

export const isRemoved = (environment: Environment) => environment.revokedAt !== undefined || environment.status === 'revoked'

export async function environmentById(ctx: QueryCtx, environmentId: string): Promise<Environment | null> {
  return await ctx.db.query('agentEnvironments').withIndex('by_environmentId', q => q.eq('environmentId', environmentId)).unique()
}

/** The computer an id means now. The same app gets a new id each time it connects. */
export async function currentEnvironment(ctx: QueryCtx, environmentId: string): Promise<Environment | null> {
  const environment = await environmentById(ctx, environmentId)
  return environment?.replacedByEnvironmentId ? await environmentById(ctx, environment.replacedByEnvironmentId) : environment
}

async function currentId(ctx: QueryCtx, environmentId: string): Promise<string> {
  return (await currentEnvironment(ctx, environmentId))?.environmentId ?? environmentId
}

/** A thread's saved computer and folders, with the ids they have now. */
export async function currentWork(ctx: QueryCtx, work: ThreadWork): Promise<ThreadWork> {
  const { computer } = work
  return {
    ...work,
    ...(computer?.kind === 'mac' ? { computer: { ...computer, environmentId: await currentId(ctx, computer.environmentId) } } : {}),
    folders: await Promise.all(work.folders.map(async folder => folder.source === 'mac'
      ? { ...folder, environmentId: await currentId(ctx, folder.environmentId) } : folder)),
  }
}

/** Takes away a computer's or browser's access at once: its credentials stop working and its machine leases end. */
export async function revokeEnvironment(ctx: MutationCtx, environment: Environment, now: number, replacedByEnvironmentId?: string) {
  await ctx.db.patch(environment._id, {
    status: 'revoked', revokedAt: now, updatedAt: now, threadMarks: undefined, ...(replacedByEnvironmentId ? { replacedByEnvironmentId } : {}),
  })
  const [credentials, leases] = await Promise.all([
    ctx.db.query('agentEnvironmentCredentials').withIndex('by_environmentId_expiresAt', q => q.eq('environmentId', environment.environmentId)).take(1_000),
    ctx.db.query('agentSandboxLeases').withIndex('by_workspaceId_environmentId', q => q.eq('workspaceId', environment.workspaceId).eq('environmentId', environment.environmentId)).take(1_000),
  ])
  for (const credential of credentials) if (!credential.revokedAt) await ctx.db.patch(credential._id, { revokedAt: now })
  for (const lease of leases) {
    if (!['released', 'cleanup_failed'].includes(lease.status)) {
      await ctx.db.patch(lease._id, { status: 'stopping', reservedUntil: now, cleanupAfter: now, updatedAt: now })
    }
  }
}

/**
 * The same app (one device key) connected again in this workspace, so its last connection is over. The new row takes
 * its place and keeps what its owner chose on every one it replaces, which Settings showed as one computer: off, which
 * automations may use it, and its folders.
 */
export async function replaceEarlierConnections(ctx: MutationCtx, environment: Environment, ownerId: string, enrolledAt: number, now: number): Promise<{ pausedAt?: number; automationAgentIds?: string[]; roots: string[] }> {
  if (environment.kind !== 'local' || !environment.publicKey) return { roots: [] }
  const rows = await ctx.db.query('agentEnvironments').withIndex('by_workspaceId', q => q.eq('workspaceId', environment.workspaceId)).order('desc').take(200)
  const same = rows.filter(row => row._id !== environment._id && row.kind === 'local' && row.approvedByUserId === ownerId
    && row.publicKey === environment.publicKey)
  const madeRoom = (row: Environment) => row.replacedByEnvironmentId === undefined && row.revokedAt !== undefined
    && row.revokedAt <= enrolledAt && row.revokedAt > enrolledAt - REPLACED_AT_LIMIT_MS
  const active = same.filter(row => row.status !== 'pending' && (!isRemoved(row) || madeRoom(row)))
  const ids = new Set(active.map(row => row.environmentId))
  for (const row of active) await revokeEnvironment(ctx, row, now, environment.environmentId)
  const replaced = same.filter(row => row.replacedByEnvironmentId !== undefined)
  for (const [index, row] of replaced.entries()) {
    if (index >= KEPT_REPLACED) await ctx.db.delete(row._id)
    else await ctx.db.patch(row._id, { replacedByEnvironmentId: environment.environmentId })
  }
  for (const row of rows) {
    if (row.computerEnvironmentId && ids.has(row.computerEnvironmentId)) {
      await ctx.db.patch(row._id, { computerEnvironmentId: environment.environmentId })
    }
  }
  const automationAgentIds = [...new Set(active.flatMap(row => row.automationAgentIds ?? []))]
  return {
    pausedAt: active.find(row => row.pausedAt !== undefined)?.pausedAt,
    ...(automationAgentIds.length ? { automationAgentIds } : {}),
    roots: active.flatMap(row => grantRoots(row.filesystemGrant)),
  }
}
