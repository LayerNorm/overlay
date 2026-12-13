'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useConvexAuth, useQueries } from 'convex/react'
import { withLocalActivity, type LocalThreadActivityList } from './local-thread-activity'
import type { ThreadActivity } from '@/shared/agents/thread-activity'
import { api } from '../../../../convex/_generated/api'

const ActivityContext = createContext<Record<string, ThreadActivity[]>>({})

export function useAgentThreadActivity(agentId: string) {
  return useContext(ActivityContext)[agentId]
}

export function useAgentActivityMap() {
  return useContext(ActivityContext)
}

type Props = { workspaceId: string | null; agentIds: string[]; children: ReactNode; localThreads: LocalThreadActivityList }

export function AgentThreadActivityProvider({ workspaceId, agentIds, localThreads, children }: Props) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const queries = useMemo(() => Object.fromEntries(
    isAuthenticated && !isLoading && workspaceId ? agentIds.map(agentId => [agentId, {
      query: api.agents.threads.activity,
      args: { workspaceId, agentId },
    }]) : [],
  ), [isAuthenticated, isLoading, workspaceId, agentIds])
  const results = useQueries(queries)
  const activity: Record<string, ThreadActivity[]> = {}
  for (const agentId of agentIds) {
    if (!workspaceId) { activity[agentId] = []; continue }
    const result = results[agentId]
    if (result instanceof Error) throw result
    if (result !== undefined) activity[agentId] = result ?? []
  }
  return <ActivityContext.Provider value={withLocalActivity(activity, localThreads)}>{children}</ActivityContext.Provider>
}
