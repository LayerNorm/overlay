import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { recordConversationEvent } from '../collaboration/events'
import { isNativeThreadReadOnly } from '../lib/nativeThreadCompatibility'
import { principalIdForUser } from '../lib/workItems'

type Rule = Doc<'automationEventRules'>
type Scope = Pick<Rule, 'ownerId' | 'agentId' | 'workspaceId' | 'conversationId'>

export async function privateDestination(ctx: QueryCtx, rule: Scope) {
  const { conversationId, ownerId, workspaceId, agentId } = rule
  if (!conversationId) return null
  const room = await ctx.db.get(conversationId)
  if (!room || room.deletedAt || room.userId !== ownerId || room.agentId !== agentId || room.workspaceId !== workspaceId
    || room.conversationType !== 'dm' || room.scope === 'workspace' || room.shareVisibility === 'public'
    || room.externalPlatform || room.surfaceBindingId || room.origin || room.movedToComputer || room.isAutomation) return null
  const agent = await ctx.db.query('workspaceAgentDefinitions').withIndex('by_agentId', q => q.eq('agentId', agentId)).unique()
  if (!agent || agent.workspaceId !== workspaceId || agent.deletedAt || agent.archivedAt) return null
  const owner = await principalIdForUser(ctx, workspaceId, ownerId)
  const shared = await ctx.db.query('workspaceResourceGrants').withIndex('by_workspaceId_resource',
    q => q.eq('workspaceId', workspaceId).eq('resourceType', 'conversation').eq('resourceId', conversationId)).first()
  if (shared) return null
  const participants = await ctx.db.query('conversationParticipants').withIndex('by_conversationId_status',
    q => q.eq('conversationId', conversationId).eq('status', 'active')).take(3)
  if (participants.length !== 2 || !participants.some(p => p.principalType === 'human' && p.principalId === owner)
    || !participants.some(p => p.principalType === 'agent' && p.principalId === agent.principalId)
    || await isNativeThreadReadOnly(ctx, room)) return null
  return { conversationId, agent }
}

type Outcome = 'drafted' | 'review' | 'blocked' | 'ignored'
type Report = { draftId?: string; response?: string; subject?: string; sender?: string; modelId?: string; reason?: string }

// Quote untrusted mail fields and generated text literally, including Markdown links and images.
function literal(value: string) {
  const fence = '`'.repeat(Math.max(3, ...(value.match(/`+/g) ?? []).map(run => run.length + 1)))
  return fence + 'text\n' + value + '\n' + fence
}

function receipt(rule: Rule, row: Doc<'automationEventDeliveries'>, outcome: Outcome, report: Report) {
  const title = { drafted: 'Gmail draft saved', blocked: 'Gmail automation stopped', ignored: 'Email skipped', review: 'Gmail draft needs review' }
  const context = [report.sender, report.subject].filter(Boolean).join(' · ')
  const link = 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(rule.email) + '#all/' + encodeURIComponent(row.threadId)
  return [
    '**' + title[outcome] + '**',
    context && literal(context.slice(0, 500)),
    report.reason || (outcome === 'drafted' ? 'I checked the original conversation and saved a reply without sending it.'
      : outcome === 'blocked' ? 'The automation or its access changed. No draft was requested.'
      : outcome === 'ignored' ? 'This message was not eligible for a new inbox reply.'
      : 'Check the conversation in Gmail before trying again. I could not confirm a new draft.'),
    report.response && literal(report.response),
    '[Open conversation in Gmail](' + link + ')',
  ].filter(Boolean).join('\n\n')
}

// The lease and delivery state are checked in the same transaction as the message insert.
export async function finishEvent(ctx: MutationCtx, row: Doc<'automationEventDeliveries'>, rule: Rule | null,
  outcome: Outcome, report: Report = {}) {
  await ctx.db.patch(row._id, { state: outcome, draftId: report.draftId })
  if (!rule) return
  const destination = await privateDestination(ctx, rule)
  if (!destination) return
  const { conversationId, agent } = destination
  const now = Date.now()
  const content = receipt(rule, row, outcome, report)
  const turnId = 'gmail-event:' + row._id
  const messageId: Id<'conversationMessages'> = await ctx.db.insert('conversationMessages', {
    conversationId, userId: rule.ownerId, authorKind: 'agent', authorPrincipalId: agent.principalId,
    role: 'assistant', mode: 'act', contentType: 'text', content, parts: [{ type: 'text', text: content }],
    clientNonce: turnId, turnId, status: 'completed', modelId: report.modelId ?? agent.modelId, createdAt: now, updatedAt: now,
  })
  await ctx.db.patch(conversationId, { lastMode: 'act', lastModified: now, updatedAt: now })
  await recordConversationEvent(ctx, { conversationId, workspaceId: rule.workspaceId, userId: rule.ownerId, type: 'message.created', messageId })
}
