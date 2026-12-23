import { useEffect, useState } from 'react'
import { subscribeAgentThreads, type AgentActivity, type AgentThreads } from '../services/shellService'

export type AgentSummary = {
  /** The thread you were last in, which is the one its row opens. */
  latest?: { conversationId: string; title: string; at: number }
  status: 'needs' | 'failed' | 'working' | 'ready' | null
  /** Threads that wait on you: a question, a failure or finished work. */
  waiting: number
}

export function summarizeAgent(threads: AgentThreads, activity: AgentActivity): AgentSummary {
  // A thread someone else started and you haven't joined isn't yours to land on.
  const latest = threads.filter((thread) => !('startedBy' in thread) || thread.joined)
    .reduce<AgentThreads[number] | undefined>((best, thread) => !best || thread.lastModified > best.lastModified ? thread : best, undefined)
  const states = new Set(activity.map((item) => item.status))
  return {
    ...(latest ? { latest: { conversationId: latest.conversationId, title: latest.title, at: latest.lastModified } } : {}),
    status: states.has('needs_input') ? 'needs' : states.has('failed') ? 'failed' : states.has('working') ? 'working' : states.has('ready') ? 'ready' : null,
    waiting: activity.filter((item) => item.status === 'needs_input' || item.status === 'failed' || item.status === 'ready').length,
  }
}

/** The newest thread and state of each agent, live. */
export function useAgentThreads(workspaceId: string | null, agentIds: readonly string[]): ReadonlyMap<string, AgentSummary> {
  const key = [...agentIds].sort().join(',')
  const [state, setState] = useState<{ workspaceId: string | null; rows: ReadonlyMap<string, AgentSummary> }>({ workspaceId, rows: new Map() })
  useEffect(() => {
    if (!workspaceId || !key) return
    let active = true
    const stops = key.split(',').map((agentId) => {
      let threads: AgentThreads | undefined
      let activity: AgentActivity = []
      const emit = () => {
        if (!active || !threads) return
        const summary = summarizeAgent(threads, activity)
        setState((current) => ({ workspaceId, rows: new Map(current.workspaceId === workspaceId ? current.rows : []).set(agentId, summary) }))
      }
      try {
        return subscribeAgentThreads(workspaceId, agentId, (value) => { threads = value; emit() }, (value) => { activity = value; emit() }, () => undefined)
      } catch {
        return () => undefined
      }
    })
    return () => {
      active = false
      stops.forEach((stop) => stop())
    }
  }, [workspaceId, key])
  return state.workspaceId === workspaceId ? state.rows : new Map()
}
