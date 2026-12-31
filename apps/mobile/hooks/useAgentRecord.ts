import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import type { WorkspaceAgentUpdateInput } from '@overlay/workspace-contracts'
import { agentSaveErrorMessage } from '../lib/agentEditorInput'
import { updateAgent } from '../services/agentsService'
import { watchAgent, type AgentRecord } from '../services/agentThreadService'
import { errorText } from '../lib/errorText'

/**
 * One agent, kept up to date, with edits that show at once and save by themselves. A failed save puts the old value
 * back and says why. `agent` is undefined while it loads and null when it can't be opened.
 */
export function useAgentRecord(workspaceId: string | null, agentId: string | null) {
  const [saved, setSaved] = useState<AgentRecord | null | undefined>()
  const [edits, setEdits] = useState<Partial<AgentRecord>>({})
  const [error, setError] = useState('')
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (!workspaceId || !agentId) return
    let active = true
    let stop: (() => void) | undefined
    const fail = (reason: unknown) => { if (active) setError(errorText(reason, 'Unable to open this agent.')) }
    try {
      stop = watchAgent(workspaceId, agentId, (value) => { if (active) setSaved(value) }, fail)
    } catch (reason) {
      void Promise.resolve().then(() => fail(reason))
    }
    return () => { active = false; stop?.() }
  }, [workspaceId, agentId])
  /** Resolves to whether it was saved. */
  const save = useCallback(async (input: WorkspaceAgentUpdateInput): Promise<boolean> => {
    if (!workspaceId || !agentId) return false
    setEdits((current) => ({ ...current, ...input } as Partial<AgentRecord>))
    // One at a time, so two quick taps are saved in the order they were made.
    const run = queue.current.catch(() => undefined).then(() => updateAgent(workspaceId, agentId, input))
    queue.current = run
    try {
      await run
      return true
    } catch (reason) {
      setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in input))))
      Alert.alert('Not saved', agentSaveErrorMessage(reason, 'Check your connection and try again.'))
      return false
    }
  }, [workspaceId, agentId])
  return { agent: saved ? { ...saved, ...edits } as AgentRecord : saved, save, error }
}
