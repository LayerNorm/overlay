import { internal } from '../_generated/api'
import { deleteRemoteMessageText } from '../lib/remoteMessageText'
import { discardCopiesOf } from '../agents/localThreadCopies'
import { discardImportsOf } from '../lib/importedChats'
import { messageBytes } from '../lib/messagePages'
import { forgetThreadSummaries } from '../lib/threadSummaries'
import { hasLiveClosingPlan } from '../billing/lib/closingPlans'
import { v } from 'convex/values'
import { mutation, query } from '../_generated/server'
import type { Doc, Id, TableNames } from '../_generated/dataModel'
import { requireAccessToken, requireServerSecret } from '../lib/auth'
import { logAuthDebug, summarizeJwtForLog } from '../lib/authDebug'

// Sync user profile from auth system (called after login). The row holds the person's profile, onboarding state and
// storage used; an account has no plan (plans belong to workspaces).
export const syncUserProfile = mutation({
  args: {
    accessToken: v.string(),
    userId: v.string(),
    email: v.string(),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    profilePictureUrl: v.optional(v.string()),
  },
  handler: async (ctx, { accessToken, userId, email, firstName, lastName, profilePictureUrl }) => {
    logAuthDebug('auth/users:syncUserProfile start', {
      userId,
      email,
      accessToken: summarizeJwtForLog(accessToken),
    })
    await requireAccessToken(accessToken, userId)
    logAuthDebug('auth/users:syncUserProfile access token verified', { userId })

    const existing = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()

    if (existing) {
      const patch: Record<string, unknown> = {
        email,
        firstName,
        lastName,
        profilePictureUrl,
        lastLoginAt: Date.now(),
      }

      await ctx.db.patch(existing._id, patch)
      logAuthDebug('auth/users:syncUserProfile updated existing subscription', { userId })
      return { success: true, isNewUser: false }
    } else {
      const now = Date.now()
      await ctx.db.insert('subscriptions', {
        userId,
        email,
        name: firstName && lastName ? `${firstName} ${lastName}` : firstName || email,
        firstName,
        lastName,
        profilePictureUrl,
        lastLoginAt: now,
      })
      logAuthDebug('auth/users:syncUserProfile created subscription', { userId })
      return { success: true, isNewUser: true }
    }
  },
})

export const syncUserProfileByServer = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.string(),
    email: v.string(),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    profilePictureUrl: v.optional(v.string()),
  },
  handler: async (ctx, { serverSecret, userId, email, firstName, lastName, profilePictureUrl }) => {
    requireServerSecret(serverSecret)
    logAuthDebug('auth/users:syncUserProfileByServer start', {
      userId,
      email,
    })

    const existing = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()

    if (existing) {
      const patch: Record<string, unknown> = {
        email,
        firstName,
        lastName,
        profilePictureUrl,
        lastLoginAt: Date.now(),
      }

      await ctx.db.patch(existing._id, patch)
      logAuthDebug('auth/users:syncUserProfileByServer updated existing subscription', { userId })
      return { success: true, isNewUser: false }
    }

    const now = Date.now()
    await ctx.db.insert('subscriptions', {
      userId,
      email,
      name: firstName && lastName ? `${firstName} ${lastName}` : firstName || email,
      firstName,
      lastName,
      profilePictureUrl,
      lastLoginAt: now,
    })
    logAuthDebug('auth/users:syncUserProfileByServer created subscription', { userId })
    return { success: true, isNewUser: true }
  },
})

// Get the person's profile (for the app bootstrap and the account page).
export const getUserProfile = query({
  args: { accessToken: v.string(), userId: v.string() },
  handler: async (ctx, { accessToken, userId }) => {
    try {
      await requireAccessToken(accessToken, userId)
    } catch {
      return null
    }
    const subscription = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (!subscription) return null
    return {
      profile: {
        userId: subscription.userId,
        email: subscription.email,
        name: subscription.name,
        firstName: subscription.firstName,
        lastName: subscription.lastName,
        profilePictureUrl: subscription.profilePictureUrl,
        lastLoginAt: subscription.lastLoginAt,
      },
    }
  },
})

const accountIdentityValidator = v.object({
  userId: v.string(),
  email: v.optional(v.string()),
  name: v.optional(v.string()),
  firstName: v.optional(v.string()),
  lastName: v.optional(v.string()),
  profilePictureUrl: v.optional(v.string()),
  displayNameOverride: v.optional(v.string()),
  photoObjectKey: v.optional(v.string()),
})

export const getAccountIdentityByServer = query({
  args: { serverSecret: v.string(), userId: v.string() },
  returns: v.union(accountIdentityValidator, v.null()),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const subscription = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .first()
    if (!subscription) return null
    return {
      userId: subscription.userId,
      email: subscription.email,
      name: subscription.name,
      firstName: subscription.firstName,
      lastName: subscription.lastName,
      profilePictureUrl: subscription.profilePictureUrl,
      displayNameOverride: subscription.displayNameOverride,
      photoObjectKey: subscription.photoObjectKey,
    }
  },
})

export const updateAccountIdentityByServer = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.string(),
    displayNameOverride: v.optional(v.union(v.string(), v.null())),
    photoObjectKey: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    oldPhotoObjectKey: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const subscription = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .first()
    if (!subscription) throw new Error('ACCOUNT_PROFILE_NOT_FOUND')
    const patch: Record<string, unknown> = {}
    if (args.displayNameOverride !== undefined) {
      patch.displayNameOverride = args.displayNameOverride || undefined
    }
    if (args.photoObjectKey !== undefined) {
      patch.photoObjectKey = args.photoObjectKey || undefined
    }
    await ctx.db.patch(subscription._id, patch)
    return {
      oldPhotoObjectKey: args.photoObjectKey !== undefined && subscription.photoObjectKey !== args.photoObjectKey
        ? subscription.photoObjectKey ?? null
        : null,
    }
  },
})

export const getAccountPhotoByServer = query({
  args: { serverSecret: v.string(), actorUserId: v.string(), targetUserId: v.string() },
  returns: v.union(v.object({ photoObjectKey: v.string() }), v.null()),
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const target = await ctx.db.query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', args.targetUserId))
      .first()
    if (!target?.photoObjectKey) return null
    if (args.actorUserId === args.targetUserId) return { photoObjectKey: target.photoObjectKey }
    const [actorPrincipals, targetPrincipals] = await Promise.all([
      ctx.db.query('workspacePrincipals')
        .withIndex('by_userId', (q) => q.eq('userId', args.actorUserId))
        .take(500),
      ctx.db.query('workspacePrincipals')
        .withIndex('by_userId', (q) => q.eq('userId', args.targetUserId))
        .take(500),
    ])
    const targetWorkspaceIds = new Set(targetPrincipals.map((principal) => principal.workspaceId))
    const shared = await Promise.all(actorPrincipals
      .filter((principal) => targetWorkspaceIds.has(principal.workspaceId) && principal.type === 'human')
      .map(async (principal) => {
        const [workspace, actorMembership, targetPrincipal] = await Promise.all([
          ctx.db.query('workspaces')
            .withIndex('by_workspaceId', (q) => q.eq('workspaceId', principal.workspaceId))
            .unique(),
          ctx.db.query('workspaceMemberships')
            .withIndex('by_workspaceId_principalId', (q) =>
              q.eq('workspaceId', principal.workspaceId).eq('principalId', principal.principalId))
            .unique(),
          ctx.db.query('workspacePrincipals')
            .withIndex('by_workspaceId_userId', (q) =>
              q.eq('workspaceId', principal.workspaceId).eq('userId', args.targetUserId))
            .unique(),
        ])
        if (
          !workspace
          || workspace.status !== 'active'
          || principal.archivedAt !== undefined
          || !actorMembership
          || actorMembership.status !== 'active'
          || !targetPrincipal
          || targetPrincipal.type !== 'human'
          || targetPrincipal.archivedAt !== undefined
        ) return false
        const targetMembership = await ctx.db.query('workspaceMemberships')
          .withIndex('by_workspaceId_principalId', (q) =>
            q.eq('workspaceId', principal.workspaceId).eq('principalId', targetPrincipal.principalId))
          .unique()
        return targetMembership?.status === 'active'
      }))
    return shared.some(Boolean) ? { photoObjectKey: target.photoObjectKey } : null
  },
})

/** Server-only: read persisted personalized chat starters (see chatStarterDay for daily refresh). */
export const getChatStartersByServer = query({
  args: { serverSecret: v.string(), userId: v.string() },
  handler: async (ctx, { serverSecret, userId }) => {
    requireServerSecret(serverSecret)
    const sub = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (!sub) return null
    const prompts = sub.chatStarterPrompts
    const day = sub.chatStarterDay
    if (!Array.isArray(prompts) || prompts.length !== 4 || typeof day !== 'string' || !day.trim()) {
      return null
    }
    return { prompts: prompts.map((p) => String(p)), day: day.trim() }
  },
})

/** Mark that a user has completed (or dismissed) the onboarding tour. */
export const markOnboardingComplete = mutation({
  args: { serverSecret: v.string(), userId: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { serverSecret, userId, email }) => {
    requireServerSecret(serverSecret)
    const sub = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (sub) {
      await ctx.db.patch(sub._id, { hasSeenOnboarding: true, onboardingSession: undefined })
      return { ok: true as const }
    }
    // Subscription row is normally created by syncUserProfile; if missing, bootstrap
    // a personal usage row so onboarding completion can persist.
    const safeEmail = email?.trim() || `${userId}@users.overlay.onboarding`
    const now = Date.now()
    await ctx.db.insert('subscriptions', {
      userId,
      email: safeEmail,
      name: safeEmail.split('@')[0] || 'User',
      lastLoginAt: now,
      hasSeenOnboarding: true,
    })
    return { ok: true as const, bootstrappedSubscription: true as const }
  },
})

/** Reset the onboarding flag so the tour replays on the next page load. */
export const resetOnboarding = mutation({
  args: { serverSecret: v.string(), userId: v.string() },
  handler: async (ctx, { serverSecret, userId }) => {
    requireServerSecret(serverSecret)
    const sub = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (!sub) return { ok: false as const }
    await ctx.db.patch(sub._id, { hasSeenOnboarding: false, onboardingSession: undefined })
    return { ok: true as const }
  },
})

/** Return whether the authenticated user has seen the onboarding tour. */
export const getOnboardingStatus = query({
  args: { serverSecret: v.string(), userId: v.string() },
  handler: async (ctx, { serverSecret, userId }) => {
    requireServerSecret(serverSecret)
    const sub = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (!sub) return { hasSeenOnboarding: false }
    return { hasSeenOnboarding: sub.hasSeenOnboarding ?? false }
  },
})

/** Server-only: persist starters after generation (one row per user in subscriptions). */
export const setChatStartersByServer = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.string(),
    prompts: v.array(v.string()),
    day: v.string(),
  },
  handler: async (ctx, { serverSecret, userId, prompts, day }) => {
    requireServerSecret(serverSecret)
    const trimmed = prompts.map((p) => p.trim()).filter(Boolean)
    if (trimmed.length !== 4) {
      throw new Error('setChatStartersByServer: expected exactly 4 non-empty prompts')
    }
    const sub = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    if (!sub) return { ok: false as const }
    await ctx.db.patch(sub._id, {
      chatStarterPrompts: trimmed,
      chatStarterDay: day.trim(),
    })
    return { ok: true as const }
  },
})

/**
 * Permanently delete every Convex row owned by `userId`, plus return the R2 keys
 * and Convex storage handles that the caller must purge afterwards.
 *
 * App Store guideline 5.1.1(v) requires in-app account deletion, so this is the
 * ground truth for "delete my account" on web, mobile, and desktop. Anything
 * keyed by userId in `convex/schema.ts` MUST be cleared here — adding a new
 * userId-scoped table without updating this mutation is a privacy bug.
 *
 * Server-secret-gated; never expose to the client.
 */
/** Enough to finish quickly, and few enough that a batch of the largest messages stays within Convex's limits. */
const DELETE_MESSAGES_BATCH = 100
const DELETE_CHATS_BATCH = 100
const DELETE_MESSAGES_BATCH_BYTES = 4 * 1024 * 1024

/**
 * Deletes the next batch of a person's messages, imported chats and synced thread copies. Call until `done`, then `deleteUserAccountByServer`, which could never
 * read them all at once. Each batch is saved on its own, so a deletion that was cut off continues where it stopped.
 */
export const deleteUserMessagesByServer = mutation({
  args: { serverSecret: v.string(), userId: v.string() },
  returns: v.object({ deletedRowCount: v.number(), done: v.boolean() }),
  handler: async (ctx, { serverSecret, userId }) => {
    requireServerSecret(serverSecret)
    if (!userId.trim()) throw new Error('userId is required')
    if (await hasLiveClosingPlan(ctx, { userId })) throw new Error('account_has_live_plan')
    const batch: Doc<'conversationMessages'>[] = []
    let bytes = 0
    let done = true
    for await (const message of ctx.db.query('conversationMessages').withIndex('by_userId', q => q.eq('userId', userId))) {
      const size = messageBytes(message)
      if (batch.length && (batch.length >= DELETE_MESSAGES_BATCH || bytes + size > DELETE_MESSAGES_BATCH_BYTES)) {
        done = false
        break
      }
      batch.push(message)
      bytes += size
    }
    for (const message of batch) {
      await deleteRemoteMessageText(ctx, message)
      await ctx.db.delete(message._id)
    }
    let deletedRowCount = batch.length
    // Their messages are also in rooms that stay, so those rooms' summaries go too.
    for (const id of new Set(batch.map(message => message.conversationId))) deletedRowCount += await forgetThreadSummaries(ctx, id)
    // Their text is deleted right after, by jobs of their own; nobody can read it from here on.
    if (done) {
      const imports = await discardImportsOf(ctx, userId, DELETE_CHATS_BATCH)
      const copies = await discardCopiesOf(ctx, userId, DELETE_CHATS_BATCH)
      deletedRowCount += imports + copies
      done = imports < DELETE_CHATS_BATCH && copies < DELETE_CHATS_BATCH
    }
    return { deletedRowCount, done }
  },
})

export const deleteUserAccountByServer = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.string(),
  },
  returns: v.object({
    r2Keys: v.array(v.string()),
    storageIds: v.array(v.string()),
    deletedRowCount: v.number(),
    email: v.optional(v.string()),
  }),
  handler: async (ctx, { serverSecret, userId }) => {
    requireServerSecret(serverSecret)

    if (!userId.trim()) throw new Error('userId is required')

    // The caller cancels them first; one that started since then must be canceled too, or nobody could stop its charges.
    if (await hasLiveClosingPlan(ctx, { userId })) throw new Error('account_has_live_plan')

    let deletedRowCount = 0
    const r2Keys: string[] = []
    const storageIds: string[] = []

    // Plans belong to workspaces, so a person has no subscription of their own to cancel; the check above covers
    // the plans nobody else could cancel.
    const subscription = await ctx.db
      .query('subscriptions')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first()
    const email = subscription?.email

    // Helper: delete every row returned by a query.
    async function deleteIndexed(
      runQuery: () => Promise<Array<{ _id: Id<TableNames> }>>,
    ): Promise<void> {
      const rows = await runQuery()
      await Promise.all(rows.map((row) => ctx.db.delete(row._id)))
      deletedRowCount += rows.length
    }

    // 1. Tables with a `by_userId` (or compound) index — single-key lookup.
    await deleteIndexed(() => ctx.db.query('pushTokens').withIndex('by_user', q => q.eq('userId', userId)).collect())
    await deleteIndexed(() =>
      ctx.db
        .query('userUiSettings')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('budgetTopUps')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('privateThreadAllowances')
        .withIndex('by_userId_period', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('tokenUsage')
        .withIndex('by_userId_period', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('toolInvocations')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('dailyUsage')
        .withIndex('by_userId_date', (q) => q.eq('userId', userId))
        .collect(),
    )
    // Growth analytics keeps only anonymous totals once a person leaves.
    await deleteIndexed(() =>
      ctx.db
        .query('growthUsers')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('growthUserDays')
        .withIndex('by_userId_day', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('apiKeys')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('budgetReservations')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('usageOperations')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('usageDays')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('usageSourceDays')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('administrativePrincipals')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    const actorAuditRows = await ctx.db
      .query('auditEvents')
      .withIndex('by_actorUserId_createdAt', (q) => q.eq('actorUserId', userId))
      .collect()
    await Promise.all(actorAuditRows.map((row) => ctx.db.patch(row._id, { actorUserId: undefined })))
    await deleteIndexed(() =>
      ctx.db
        .query('skills')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('automations')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('automationRuns')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('mcpToolExecutions')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('mcpServers')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(() =>
      ctx.db
        .query('conversationAgentRuns')
        .withIndex('by_userId_createdAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(async () => {
      const conversations = await ctx.db.query('conversations').withIndex('by_userId', q => q.eq('userId', userId)).collect()
      for (const conversation of conversations) deletedRowCount += await forgetThreadSummaries(ctx, conversation._id)
      return conversations
    })
    // Written before thread summaries; never read now, but they hold what the person wrote.
    await deleteIndexed(() =>
      ctx.db
        .query('conversationContextSummaries')
        .withIndex('by_userId_updatedAt', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(async () => {
      const messages = await ctx.db.query('conversationMessages')
        .withIndex('by_userId', q => q.eq('userId', userId)).collect()
      // Their messages are also in rooms that stay, so those rooms' summaries go too.
      for (const id of new Set(messages.map(message => message.conversationId))) deletedRowCount += await forgetThreadSummaries(ctx, id)
      await Promise.all(messages.map(message => deleteRemoteMessageText(ctx, message)))
      return messages
    })
    await deleteIndexed(() =>
      ctx.db
        .query('memories')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    await deleteIndexed(async () => {
      const imports = await ctx.db.query('memoryImports').withIndex('by_userId_requestId', q => q.eq('userId', userId)).collect()
      // The text still to be read can be long, so it is deleted a batch at a time.
      for (const row of imports) await ctx.scheduler.runAfter(0, internal.knowledge.memoryImports.dropPieces, { importId: row._id })
      return imports
    })
    await deleteIndexed(() => ctx.db.query('importedChatTotals').withIndex('by_userId', q => q.eq('userId', userId)).collect())
    await deleteIndexed(() => ctx.db.query('chatExportRequests').withIndex('by_userId', q => q.eq('userId', userId)).collect())
    await deleteIndexed(() =>
      ctx.db
        .query('knowledgeChunks')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )

    // 2. Files: collect R2 keys and Convex storage IDs before deletion so the
    //    API route can purge the underlying blobs after the DB write commits.
    const fileRows = await ctx.db
      .query('files')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .collect()
    for (const file of fileRows) {
      if (file.r2Key) r2Keys.push(file.r2Key)
      if (file.storageId) storageIds.push(file.storageId)
    }
    await Promise.all(fileRows.map((file) => ctx.db.delete(file._id)))
    deletedRowCount += fileRows.length

    // 3. Large user-scoped tables. These must use indexes; full scans can exceed
    //    Convex's per-function read limit on production-sized deployments.
    await deleteIndexed(() =>
      ctx.db
        .query('knowledgeChunkEmbeddings')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    )
    // 4. Their place in each workspace, for good. A session that is still open can write their own row below again,
    //    and some sign-in providers keep the account, so nothing may link this user id to their old workspaces. If
    //    they return, they start fresh. What they wrote keeps its author.
    const principals = await ctx.db.query('workspacePrincipals').withIndex('by_userId', (q) => q.eq('userId', userId)).collect()
    const now = Date.now()
    await Promise.all(principals.map(async (row) => {
      const membership = await ctx.db.query('workspaceMemberships').withIndex('by_workspaceId_principalId', (q) =>
        q.eq('workspaceId', row.workspaceId).eq('principalId', row.principalId)).unique()
      if (membership?.status === 'active') await ctx.db.patch(membership._id, { status: 'suspended', updatedAt: now })
      await ctx.db.patch(row._id, { userId: undefined, archivedAt: row.archivedAt ?? now, updatedAt: now })
    }))
    const personal = await ctx.db.query('workspaces').withIndex('by_personalOwnerUserId', (q) => q.eq('personalOwnerUserId', userId)).collect()
    await Promise.all(personal.map((row) => ctx.db.patch(row._id, { personalOwnerUserId: undefined, updatedAt: now })))

    // 5. The person's own row last. After this, the user has no rows left in Convex.
    if (subscription) {
      await ctx.db.delete(subscription._id)
      deletedRowCount += 1
    }

    return {
      r2Keys,
      storageIds,
      deletedRowCount,
      email,
    }
  },
})
