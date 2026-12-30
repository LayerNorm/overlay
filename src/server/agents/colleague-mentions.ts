import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { addressedPrincipalIds, resolveMentionedPrincipalIds } from '@/shared/mentions/principal-mentions'

/**
 * What an agent is told when the person's message in its thread names other agents: ask them here, wait, and finish with
 * the answer. Empty when it names none. Agents named further in did not get the message
 * (`resolveMentionFirstInvocations`), so nobody else will act on it.
 */
export function colleagueMentionInstructions(args: {
  text: string
  conversationId: string
  selfPrincipalId: string
  agents: readonly WorkspaceAgentDirectoryItem[]
}): string {
  const agents = args.agents.filter((agent) => !agent.archivedAt && agent.principalId !== args.selfPrincipalId)
  const named = new Set(resolveMentionedPrincipalIds(args.text, agents.map((agent) => ({
    principalId: agent.principalId, displayName: agent.name, principalType: 'agent' as const,
  }))))
  // Whoever the message opens by naming got it too and answers for itself.
  const addressed = addressedPrincipalIds(args.text, args.agents.map((agent) => ({ principalId: agent.principalId, displayName: agent.name })))
  const names = agents.filter((agent) => named.has(agent.principalId) && !addressed.includes(agent.principalId)).map((agent) => `"${agent.name}"`)
  if (!names.length) return ''
  return [
    `The person's latest message names ${names.join(', ')}, who can work with you in this thread but did not get the message.`,
    `If they want something from another agent, ask it here: call post_message with conversationId "${args.conversationId}", mentions naming the agent, and text that opens with @ and its name and asks the question in your own words. Do this instead of ask_agent, and do not write the question as your reply.`,
    'Ask without saying first that you will: the thread already shows your question.',
    'Then call harness_read_child with each childRunId it returns, which waits for the answer. The person sees the question and the answer in the thread, so finish with what the answer means for them instead of repeating it.',
    'If you do not have post_message, say so and tell the person to start a message with @ and the agent\'s name instead.',
    'If the result is too short to use, read the whole answer with read_agent_reply and its turnId. If no childRunId comes back, say that the answer will appear here. If the message only talks about the agent, answer without asking it.',
  ].join('\n')
}
