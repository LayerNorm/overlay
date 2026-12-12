import type { WorkPerson } from '@overlay/app-core'

/**
 * Agents follow the scope of the page they are picked on: personal agents
 * (visibility 'creator') belong on personal work, workspace agents on workspace work.
 */
export function isAgentInWorkScope(person: Pick<WorkPerson, 'agentVisibility'>, scope: 'personal' | 'workspace'): boolean {
  return scope === 'personal' ? person.agentVisibility === 'creator' : person.agentVisibility !== 'creator'
}
