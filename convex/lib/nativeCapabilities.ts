import type { QueryCtx } from '../_generated/server'
import type { AuthorizationCapability } from '@overlay/authz-contracts'
import { CAPABILITY_FEATURE } from '@/shared/authorization/capability-features'
import { requireNativeDeploymentFeature } from './nativeDeploymentPolicy'

const MAX_ASSIGNMENTS = 100
const MAX_GRANTS = 500

/** The person's active groups and roles. More assignments than can be read is refused, never cut short. */
async function nativeSubject(ctx: Pick<QueryCtx, 'db'>, userId: string) {
  const [direct, memberships] = await Promise.all([
    ctx.db.query('authorizationUserRoles').withIndex('by_userId', q => q.eq('userId', userId)).take(MAX_ASSIGNMENTS),
    ctx.db.query('authorizationGroupMemberships').withIndex('by_userId', q => q.eq('userId', userId)).take(MAX_ASSIGNMENTS),
  ])
  if (direct.length === MAX_ASSIGNMENTS || memberships.length === MAX_ASSIGNMENTS) throw new Error('CAPABILITY_ACCESS_DENIED')
  const roleIds = new Set(direct.map(row => row.roleId))
  const groupIds = new Set<string>()
  for (const membership of memberships) {
    const group = await ctx.db.query('authorizationGroups').withIndex('by_groupId', q => q.eq('groupId', membership.groupId)).unique()
    if (!group || group.archivedAt !== undefined) continue
    groupIds.add(group.groupId)
    const roles = await ctx.db.query('authorizationGroupRoles').withIndex('by_groupId', q => q.eq('groupId', group.groupId)).take(MAX_ASSIGNMENTS)
    if (roles.length === MAX_ASSIGNMENTS) throw new Error('CAPABILITY_ACCESS_DENIED')
    for (const role of roles) roleIds.add(role.roleId)
    if (roleIds.size >= MAX_ASSIGNMENTS) throw new Error('CAPABILITY_ACCESS_DENIED')
  }
  const roles = []
  for (const roleId of roleIds) {
    const role = await ctx.db.query('authorizationRoles').withIndex('by_roleId', q => q.eq('roleId', roleId)).unique()
    if (role && role.archivedAt === undefined) roles.push(role)
  }
  return { groupIds, roles }
}

// No deployment-owner or operator bypass belongs in the customer browser path.
export async function requireNativeCapability(
  ctx: Pick<QueryCtx, 'db'>,
  userId: string,
  capability: AuthorizationCapability,
) {
  const feature = CAPABILITY_FEATURE[capability]
  if (feature) await requireNativeDeploymentFeature(ctx, feature)
  const { roles } = await nativeSubject(ctx, userId)
  if (!roles.some(role => role.capabilities.includes(capability))) throw new Error('CAPABILITY_ACCESS_DENIED')
}

/**
 * Whether this person may run this model: `models.use`, and a grant when the model is restricted. The same rule as
 * `checkResolvedCatalogResourceAccess` on the server. Anything it can't read in full counts as no.
 */
export async function mayUseNativeModel(ctx: Pick<QueryCtx, 'db'>, userId: string, modelId: string): Promise<boolean> {
  try { await requireNativeCapability(ctx, userId, 'models.use') } catch { return false }
  const grantsFor = (resourceId: string) => ctx.db.query('authorizationResourceGrants')
    .withIndex('by_resource', q => q.eq('resourceType', 'model').eq('resourceId', resourceId)).take(MAX_GRANTS)
  const [exact, wildcard] = await Promise.all([grantsFor(modelId), grantsFor('*')])
  const grants = [...exact, ...wildcard]
  if (!grants.length) return true
  if (exact.length === MAX_GRANTS || wildcard.length === MAX_GRANTS) return false
  const { groupIds, roles } = await nativeSubject(ctx, userId)
  return grants.some(({ principalType, principalId }) => principalType === 'user' ? principalId === userId
    : principalType === 'group' ? groupIds.has(principalId) : roles.some(role => role.roleId === principalId))
}
