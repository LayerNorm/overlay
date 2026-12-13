import { v } from 'convex/values'
import { mutation } from '../_generated/server'
import { requireAdminSecret } from '../lib/auth'

export const consume = mutation({
  args: {
    serverSecret: v.string(),
    stateHash: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireAdminSecret(args.serverSecret)
    // This runs before WorkOS authenticates the operator, so the admin secret is the only gate.
    if (!/^[A-Za-z0-9_-]{43}$/.test(args.stateHash)) throw new Error('Invalid auth state.')

    const now = Date.now()
    const expired = await ctx.db.query('adminAuthStateConsumptions')
      .withIndex('by_expiresAt', q => q.lt('expiresAt', now))
      .take(32)
    for (const row of expired) await ctx.db.delete(row._id)

    if (args.expiresAt <= now) return { consumed: false }

    const expiresAt = Math.min(args.expiresAt, now + 15 * 60 * 1000)
    const existing = await ctx.db.query('adminAuthStateConsumptions')
      .withIndex('by_stateHash', q => q.eq('stateHash', args.stateHash))
      .first()
    if (existing) return { consumed: false }

    await ctx.db.insert('adminAuthStateConsumptions', {
      stateHash: args.stateHash,
      consumedAt: now,
      expiresAt,
    })
    return { consumed: true }
  },
})
