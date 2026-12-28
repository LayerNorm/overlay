import React from 'react'
import { AgentDirectoryScreen as AgentsScreenView } from '../../../components/agents/AgentThreadScreen'
import { PickFromSidebar } from '../../../components/shell/PickFromSidebar'
import { useIsSidebarPermanent } from '../../../contexts/DrawerContext'

export default function AgentsScreen(): React.ReactElement {
  if (useIsSidebarPermanent()) return <PickFromSidebar />
  return <AgentsScreenView />
}
