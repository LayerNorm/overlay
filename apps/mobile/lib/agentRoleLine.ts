import type { AgentRecord } from '../services/agentThreadService'

/** The line under an agent's name: what the chief of staff is, otherwise the agent's own description (or nothing). */
export function agentRoleLine(agent: Pick<AgentRecord, 'agentRole' | 'isDefault' | 'description'>): string | undefined {
  if (agent.agentRole === 'personal_chief') return 'Your personal chief of staff'
  if (agent.agentRole === 'workspace_chief' || agent.isDefault) return 'Workspace chief of staff'
  return agent.description?.trim() || undefined
}

/** The same in a word or two, for the tag beside the name in a list. */
export function agentRoleTag(agent: Pick<AgentRecord, 'agentRole' | 'isDefault' | 'description'>): string | undefined {
  if (agent.agentRole === 'personal_chief') return 'Personal'
  if (agent.agentRole === 'workspace_chief' || agent.isDefault) return 'Workspace'
  return agentRoleLine(agent)
}
