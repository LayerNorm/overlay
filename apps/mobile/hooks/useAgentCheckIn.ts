import { useEffect, useRef } from 'react'
import { formatCheckInTime } from '../../../src/shared/agents/check-in'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { api, mutateConvex } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'

export function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

/** Whether the agent checks in every day, and when. `summary` is what its row shows. */
export function useAgentCheckIn(workspaceId: string, agentId: string) {
  const ready = useNativeDataReady()
  const { data: state, loading } = useLiveResource(api.agents.checkIns.get, ready ? { workspaceId, agentId } : null)
  const asked = useRef<string | null>(null)
  // On by default, as on the web: the first editor to open an agent that never had one turns it on at 9:00 their time.
  useEffect(() => {
    if (!state || state.exists || !state.canEdit || asked.current === agentId) return
    asked.current = agentId
    void mutateConvex(api.agents.checkIns.ensureDefault, { workspaceId, agentId, timeZone: deviceTimeZone() }).catch(() => undefined)
  }, [agentId, state, workspaceId])
  return { state, loading, summary: !state ? '' : state.enabled ? formatCheckInTime(state.hour, state.minute) : 'Off' }
}
