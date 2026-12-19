import { makeFunctionReference } from 'convex/server'
import type { Doc } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

export const releaseDependentsRef = makeFunctionReference<'action'>('work/workItems:releaseDependents')
export const dispatchReadyAssignmentRef = makeFunctionReference<'action'>('work/workItems:dispatchReadyAssignment')

export async function workDependenciesDone(ctx: QueryCtx | MutationCtx, row: Doc<'workItems'>): Promise<boolean> {
  for (const id of row.blockedBy ?? []) {
    const blocker = await ctx.db.get(id)
    if (!blocker || blocker.workspaceId !== row.workspaceId || blocker.status !== 'done') return false
  }
  return true
}

/**
 * Whether an agent assignment may start now: nothing it waits on is open, it is not still an unapproved proposal, and
 * its start time (if any) has come.
 */
export async function workAssignmentReady(ctx: QueryCtx | MutationCtx, row: Doc<'workItems'>, now = Date.now()): Promise<boolean> {
  if (row.status === 'proposed') return false
  if (row.startAt !== undefined && row.startAt > now) return false
  if (row.startOnEmail && !row.startOnEmail.arrived) return false
  return await workDependenciesDone(ctx, row)
}

/**
 * Starts a pending agent assignment through the server callback: right away when it is ready, or at its start time when
 * only the clock stands in the way. A callback that finds the assignment changed or already started does nothing, so a
 * stale schedule is harmless.
 */
export async function scheduleReadyAssignment(ctx: MutationCtx, row: Doc<'workItems'>) {
  const execution = row.assignmentExecution
  if (row.archivedAt !== undefined || row.status === 'done' || row.status === 'proposed' || execution?.status !== 'pending'
    || execution.assigneePrincipalId !== row.assigneePrincipalId || (row.startOnEmail && !row.startOnEmail.arrived)
    || !await workDependenciesDone(ctx, row)) return
  const args = { workspaceId: row.workspaceId, userId: execution.assignedByUserId, id: String(row._id), generation: execution.generation }
  if (row.startAt !== undefined && row.startAt > Date.now()) await ctx.scheduler.runAt(row.startAt, dispatchReadyAssignmentRef, args)
  else await ctx.scheduler.runAfter(0, dispatchReadyAssignmentRef, args)
}
