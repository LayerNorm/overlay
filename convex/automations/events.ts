import { privateDestination, finishEvent } from './eventThread'
import { startTasksOnEmail } from '../work/workItems'
import { createAgentThread } from '../agents/agentThreads'
import { v } from 'convex/values'
import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { requireServerSecret } from '../lib/auth'
import { paidWorkspaceAccountFor } from '../billing/workspacePayer'
import { principalIdForUser } from '../lib/workItems'
import { normalizeAgentToolGrant } from '@/shared/agents/tool-groups'

const actor = { serverSecret: v.string(), ownerId: v.string(), workspaceId: v.string(), agentId: v.string() }
type Actor = { ownerId: string; workspaceId: string; agentId: string }
type Rule = Doc<'automationEventRules'>
type Delivery = Doc<'automationEventDeliveries'>

async function allowed(ctx: QueryCtx, scope: Actor) {
  const { ownerId, workspaceId, agentId } = scope
  const workspace = await ctx.db.query('workspaces').withIndex('by_workspaceId', q => q.eq('workspaceId', workspaceId)).unique()
  if (workspace?.kind !== 'personal' || workspace.personalOwnerUserId !== ownerId || workspace.status !== 'active') return false
  const principal = await principalIdForUser(ctx, workspaceId, ownerId)
  const member = await ctx.db.query('workspaceMemberships').withIndex('by_workspaceId_principalId',
    q => q.eq('workspaceId', workspaceId).eq('principalId', principal)).unique()
  const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', agentId)).unique()
  if (member?.status !== 'active' || !agent || agent.harness !== 'overlay' || agent.archivedAt || agent.deletedAt
    || agent.workspaceId !== workspaceId || (agent.visibility === 'creator' && agent.createdByPrincipalId !== principal)) return false
  const grants = normalizeAgentToolGrant(agent.allowedToolIds)
  const granted = (agent.isDefault && !grants.length) || (grants.includes('create_automation') && grants.includes('capability:integrations'))
  return Boolean(granted && await paidWorkspaceAccountFor(ctx, ownerId, workspaceId))
}

function owns(rule: Rule, actor: Actor) {
  return rule.ownerId === actor.ownerId && rule.workspaceId === actor.workspaceId && rule.agentId === actor.agentId
}

export const list = query({
  args: actor,
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    if (!await allowed(ctx, args)) throw new Error('Personal paid agent required')
    const rules = await ctx.db.query('automationEventRules').withIndex('by_agent',
      q => q.eq('ownerId', args.ownerId).eq('workspaceId', args.workspaceId).eq('agentId', args.agentId)).take(25)
    return { configured: Boolean(process.env.COMPOSIO_WEBHOOK_SECRET?.trim()), rules: await Promise.all(rules.map(async rule => {
      const history = await ctx.db.query('automationEventDeliveries').withIndex('by_rule', q => q.eq('ruleId', rule._id)).order('desc').take(5)
      return { email: rule.email, connectionId: rule.connectionId, instructions: rule.instructions, state: rule.state, delivery: rule.delivery,
        recent: history.map(d => ({ at: d._creationTime, result: d.state })) }
    })) }
  },
})

// One owner-approved drafting rule per mailbox. A second agent cannot replace it.
export const configure = mutation({
  args: { ...actor, email: v.string(), connectionId: v.string(), operation: v.union(v.literal('begin'), v.literal('activate'), v.literal('pause')),
    conversationId: v.optional(v.id('conversations')), revision: v.optional(v.number()), instructions: v.optional(v.string()), triggerId: v.optional(v.string()), delivery: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const { ownerId, workspaceId, agentId, connectionId } = args
    const rule = await ctx.db.query('automationEventRules').withIndex('by_connection', q => q.eq('connectionId', connectionId)).unique()
    if (rule && !owns(rule, args)) throw new Error('Account already bound')
    const revision = (rule?.revision ?? 0) + 1
    const updatedAt = Math.max(Date.now(), (rule?.updatedAt ?? rule?.enabledAt ?? 0) + 1)
    if (args.operation === 'pause') {
      if (args.revision !== undefined && rule?.revision !== args.revision) throw new Error('Rule changed')
      if (!rule || rule.email !== args.email) throw new Error('Rule not found')
      await ctx.db.patch(rule._id, { state: 'paused', revision, updatedAt })
      return { revision, triggerId: rule.triggerId }
    }
    if (!process.env.COMPOSIO_WEBHOOK_SECRET?.trim() || !await allowed(ctx, args)) throw new Error('Event automation unavailable')
    if (args.operation === 'activate') {
      if (!rule || rule.state !== 'pending' || rule.revision !== args.revision || !args.triggerId) throw new Error('Rule changed')
      await ctx.db.patch(rule._id, { state: 'active', updatedAt, enabledAt: Date.now(), triggerId: args.triggerId, delivery: args.delivery })
      return { revision: rule.revision }
    }
    if (!args.email || !args.instructions?.trim() || args.instructions.length > 4000) throw new Error('Missing instructions')
    const conversationId = rule?.conversationId ?? args.conversationId
    if (!await privateDestination(ctx, { ownerId, workspaceId, agentId, conversationId })) throw new Error('Private agent thread required')
    const fields = { conversationId, updatedAt, ownerId, workspaceId, agentId, connectionId, email: args.email, revision, state: 'pending' as const,
      enabledAt: Date.now(), instructions: args.instructions }
    if (rule) await ctx.db.patch(rule._id, fields)
    else await ctx.db.insert('automationEventRules', fields)
    return { revision }
  },
})

function valid(rule: Rule | null, row: Delivery): rule is Rule {
  return rule?.state === 'active' && rule.revision === row.revision
}

async function dispatch(ctx: MutationCtx, id: Id<'automationEventDeliveries'>, ownerId: string, delay = 0) {
  await ctx.scheduler.runAfter(delay, internal.automations.automationRunner.runEvent, { id, ownerId })
}

export const enqueue = internalMutation({
  args: {
    ownerId: v.string(), triggerId: v.string(), connectionId: v.string(), messageId: v.string(), threadId: v.string(),
    sender: v.optional(v.string()), subject: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Tasks waiting for an email to this mailbox start first; a reply-drafting rule on it runs as before.
    await startTasksOnEmail(ctx, { ...args, sender: args.sender ?? '', subject: args.subject ?? '' })
    const rule = await ctx.db.query('automationEventRules').withIndex('by_trigger', q => q.eq('triggerId', args.triggerId)).unique()
    if (!rule || rule.state !== 'active' || rule.ownerId !== args.ownerId || rule.connectionId !== args.connectionId) return
    const existing = await ctx.db.query('automationEventDeliveries').withIndex('by_message',
      q => q.eq('ruleId', rule._id).eq('messageId', args.messageId)).first()
    if (existing) return
    // A pre-binding rule has no trustworthy source thread. Allocate exactly one private destination.
    if (!rule.conversationId && await allowed(ctx, rule)) {
      const { conversationId } = await createAgentThread(ctx, { userId: rule.ownerId, workspaceId: rule.workspaceId,
        agentId: rule.agentId, title: rule.name || 'Gmail reply drafts' })
      await ctx.db.patch(rule._id, { conversationId })
    }
    const id = await ctx.db.insert('automationEventDeliveries', { ruleId: rule._id, revision: rule.revision,
      threadId: args.threadId, messageId: args.messageId, state: 'queued', attempts: 0 })
    await dispatch(ctx, id, rule.ownerId)
  },
})

const delivery = { serverSecret: v.string(), ownerId: v.string(), id: v.id('automationEventDeliveries'), lease: v.string() }
async function busy(ctx: QueryCtx, row: Delivery) {
  for (const state of ['running', 'writing']) {
    const other = await ctx.db.query('automationEventDeliveries').withIndex('by_thread',
      q => q.eq('ruleId', row.ruleId).eq('threadId', row.threadId).eq('state', state)).first()
    if (other) return true
  }
  return false
}

export const claim = mutation({
  args: delivery,
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const row = await ctx.db.get(args.id)
    if (!row || row.state !== 'queued') return null
    const rule = await ctx.db.get(row.ruleId)
    if (rule?.ownerId !== args.ownerId) return null
    if (!valid(rule, row) || !await allowed(ctx, rule) || !await privateDestination(ctx, rule)) {
      await finishEvent(ctx, row, rule, 'blocked')
      return null
    }
    if (await busy(ctx, row)) {
      await dispatch(ctx, row._id, rule.ownerId, 15_000)
      return null
    }
    await ctx.db.patch(row._id, { state: 'running', lease: args.lease, attempts: row.attempts + 1 })
    await ctx.scheduler.runAfter(240_000, internal.automations.events.recover, { id: row._id, lease: args.lease })
    return { ...rule, automationId: rule._id, messageId: row.messageId, threadId: row.threadId }
  },
})

export const transition = mutation({
  args: { ...delivery, action: v.union(v.literal('check'), v.literal('reserve'), v.literal('drafted'),
    v.literal('ignored'), v.literal('review'), v.literal('blocked')), draftId: v.optional(v.string()),
    response: v.optional(v.string()), subject: v.optional(v.string()), sender: v.optional(v.string()),
    modelId: v.optional(v.string()), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const row = await ctx.db.get(args.id)
    if (!row || row.lease !== args.lease || !['running', 'writing'].includes(row.state)) return false
    const rule = await ctx.db.get(row.ruleId)
    if (rule?.ownerId !== args.ownerId) return false
    if (args.action === 'check' || args.action === 'reserve') {
      if (row.state !== 'running' || !valid(rule, row) || !await allowed(ctx, rule) || !await privateDestination(ctx, rule)) return false
      if (args.action === 'reserve') await ctx.db.patch(row._id, { state: 'writing' })
      return true
    }
    if (args.action === 'drafted' && (!args.draftId || row.state !== 'writing')) return false
    await finishEvent(ctx, row, rule, args.action, args)
    return true
  },
})

export const recover = internalMutation({
  args: { id: v.id('automationEventDeliveries'), lease: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id)
    if (!row || row.lease !== args.lease || !['queued', 'running', 'writing'].includes(row.state)) return
    const rule = await ctx.db.get(row.ruleId)
    if (!valid(rule, row) || row.state === 'writing' || row.attempts >= 3) {
      await finishEvent(ctx, row, rule, 'review')
      return
    }
    await ctx.db.patch(row._id, { state: 'queued', lease: undefined, attempts: row.attempts + Number(row.state === 'queued') })
    await dispatch(ctx, row._id, rule.ownerId, 30_000 * (row.attempts + 1))
  },
})

// The authenticated app supplies the actor. Provider IDs and the mailbox always come from the rule.
export const manage = mutation({
  args: {
    serverSecret: v.string(), ownerId: v.string(), workspaceId: v.string(), id: v.id('automationEventRules'),
    operation: v.union(v.literal('edit'), v.literal('pause'), v.literal('resume'), v.literal('delete')),
    expectedUpdatedAt: v.number(), name: v.optional(v.string()), instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret)
    const rule = await ctx.db.get(args.id)
    if (!rule || rule.ownerId !== args.ownerId || rule.workspaceId !== args.workspaceId) return null
    const previous = rule.updatedAt ?? rule.enabledAt
    if (args.expectedUpdatedAt !== previous) return null
    const updatedAt = Math.max(Date.now(), previous + 1)
    const revision = rule.revision + 1
    if (args.operation === 'delete') {
      await ctx.db.delete(rule._id)
      await ctx.scheduler.runAfter(0, internal.automations.events.clearHistory, { id: rule._id })
    } else if (args.operation === 'pause') {
      await ctx.db.patch(rule._id, { state: 'paused', updatedAt, revision })
    } else if (args.operation === 'resume') {
      if (rule.state !== 'paused' || !process.env.COMPOSIO_WEBHOOK_SECRET || !await allowed(ctx, rule)
        || (rule.conversationId && !await privateDestination(ctx, rule))) return null
      await ctx.db.patch(rule._id, { state: 'pending', revision, updatedAt })
    } else {
      if (rule.state === 'pending' || (!args.name && !args.instructions)) return null
      await ctx.db.patch(rule._id, { name: args.name ?? rule.name, instructions: args.instructions ?? rule.instructions,
        revision: args.instructions ? revision : rule.revision, updatedAt })
    }
    return { agentId: rule.agentId, email: rule.email, connectionId: rule.connectionId, triggerId: rule.triggerId, revision }
  },
})

export const clearHistory = internalMutation({
  args: { id: v.id('automationEventRules') },
  handler: async (ctx, { id }) => {
    const batch = await ctx.db.query('automationEventDeliveries').withIndex('by_rule', q => q.eq('ruleId', id)).take(100)
    for (const row of batch) await ctx.db.delete(row._id)
    if (batch.length === 100) await ctx.scheduler.runAfter(0, internal.automations.events.clearHistory, { id })
  },
})
