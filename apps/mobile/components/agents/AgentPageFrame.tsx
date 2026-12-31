import type { useAgentRecord } from '../../hooks/useAgentRecord'
import type { AgentRecord } from '../../services/agentThreadService'

/** What every page of one agent is given. */
export type SectionProps = {
  workspaceId: string
  agent: AgentRecord
  save: ReturnType<typeof useAgentRecord>['save']
}

/** One part of an agent, on a page of its own. */
export { SettingsPage as Page } from '../ui/SettingsPage'
