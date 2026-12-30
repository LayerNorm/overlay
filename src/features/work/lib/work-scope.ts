import type { WorkPerson } from '@overlay/app-core'

/**
 * Agents follow the scope of the page they are picked on: personal agents
 * (visibility 'creator') belong on personal work, workspace agents on workspace work.
 */
export function isAgentInWorkScope(person: Pick<WorkPerson, 'agentVisibility'>, scope: 'personal' | 'workspace'): boolean {
  return scope === 'personal' ? person.agentVisibility === 'creator' : person.agentVisibility !== 'creator'
}

/** Who a task can be given to: on personal work, yourself and your own agents; on workspace work, everyone in it. */
export function assignablePeople(people: readonly WorkPerson[], scope: 'personal' | 'workspace', myPrincipalId: string | null) {
  return {
    humans: people.filter((person) => person.type === 'human' && (scope !== 'personal' || person.principalId === myPrincipalId)),
    agents: people.filter((person) => person.type === 'agent' && isAgentInWorkScope(person, scope)),
  }
}
