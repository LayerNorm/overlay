'use client'

import dynamic from 'next/dynamic'
import { closeAgentModelChoice, useAgentModelChoice } from '@/features/agents/lib/agent-model-choice'

const AgentModelChoiceDialog = dynamic(
  () => import('./AgentModelChoiceDialog').then((module) => ({ default: module.AgentModelChoiceDialog })),
  { loading: () => null },
)

/** Shows the model choice over whatever page is open. */
export function AgentModelChoiceHost() {
  const choice = useAgentModelChoice()
  return choice ? <AgentModelChoiceDialog choice={choice} onClose={closeAgentModelChoice} /> : null
}
