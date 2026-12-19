type ScopedAgent = { agentRole?: string; visibility?: string }

/**
 * The scope an agent works in: a Personal Chief and creator-only agents are Personal, everything else (Overlay, the
 * workspace chief, workspace-visible agents) is Workspace. Agents reach only colleagues in their own scope: personal
 * agents find, ask and mention personal agents, and workspace agents workspace agents.
 */
export function agentScope(agent: ScopedAgent): 'personal' | 'workspace' {
  return agent.agentRole === 'personal_chief' || agent.visibility === 'creator' ? 'personal' : 'workspace'
}

export function sameAgentScope(a: ScopedAgent, b: ScopedAgent): boolean {
  return agentScope(a) === agentScope(b)
}
