import { useEffect, useState } from 'react'
import { liveStep } from '../lib/liveLabel'
import { watchAgentMessages } from '../services/agentThreadService'

/** Each one follows a whole reply, so only the first few rows say what they are doing. */
const MOST = 4

/** What each working conversation is doing at this moment, for lists. */
export function useLiveSteps(workspaceId: string | null, conversationIds: readonly string[]): ReadonlyMap<string, string> {
  const key = conversationIds.slice(0, MOST).sort().join(',')
  const [steps, setSteps] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    if (!workspaceId || !key) return
    const stops = key.split(',').map((id) => watchAgentMessages(workspaceId, id, (loaded) => {
      const step = loaded && liveStep(loaded.messages)
      // Words arrive many times a second, but the step seldom changes.
      setSteps((current) => (current.get(id) ?? null) === (step ?? null) ? current : new Map([...current].filter(([other]) => other !== id).concat(step ? [[id, step]] : [])))
    }, () => undefined).stop)
    return () => {
      stops.forEach((stop) => stop())
      setSteps(new Map())
    }
  }, [key, workspaceId])
  return steps
}
