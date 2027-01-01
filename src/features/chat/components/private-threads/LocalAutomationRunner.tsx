'use client'

import { useEffect, useMemo, useState } from 'react'
import { useConvex, useQueries, type RequestForQueries } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages } from '@/components/desktop/useLocalThreads'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { localAutomationThreadId } from '@/shared/agents/private-threads'
import { runLocalAutomation, settleLocalAutomation, type LocalAutomationDeps } from './local-automation-run'
import { privateApprovalMode } from './private-thread-view'
import { privateTurnSettings, usePrivateThreadFeatures } from './private-turn'
import { usePrivateModel } from '@/components/desktop/usePrivateModel'

type Automation = FunctionReturnType<typeof api.automations.local.waiting>[number]
type Due = { key: string; automation: Automation; runId?: Id<'automationRuns'> }
type Deps = Omit<LocalAutomationDeps, 'claim'> & { claim(due: Due): Promise<string | null> }

/** A timer stops while the computer sleeps, so the clock is looked at least this often. */
const LOOK_MS = 30_000
/** Another window of the app may be starting this run right now. */
const ANOTHER_WINDOW_MS = 60_000

/** What this page is doing. Runs outlive the component, so switching workspaces doesn't end them. */
const taken = new Set<string>()
const take = (key: string, work: () => Promise<unknown>) => {
  if (taken.has(key)) return
  taken.add(key)
  void work().catch((error: unknown) => console.error('An automation on this computer failed.', error))
    // One that couldn't be taken, such as offline, is tried again.
    .then(() => window.setTimeout(() => taken.delete(key), LOOK_MS))
}

/** In the desktop app's window: runs this computer's automations when they are due. */
export function LocalAutomationRunner({ workspaceId, environmentId }: { workspaceId: string; environmentId: string }) {
  const convex = useConvex()
  const bridge = useLocalThreadPages()
  const owner = useLocalThreadOwner(workspaceId)
  // `useQueries` returns errors, so a server from before this never breaks the app.
  const waiting: unknown = useQueries(useMemo((): RequestForQueries => ({
    waiting: { query: api.automations.local.waiting, args: { workspaceId, environmentId } },
  }), [environmentId, workspaceId])).waiting
  const automations = useMemo(() => (Array.isArray(waiting) ? waiting as Automation[] : []), [waiting])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!automations.length) return
    const next = Math.min(...automations.map(({ nextRunAt }) => nextRunAt ?? Infinity))
    const wait = next > Date.now() ? Math.min(LOOK_MS, next - Date.now()) : LOOK_MS
    const timer = window.setTimeout(() => setNow(Date.now()), wait)
    return () => window.clearTimeout(timer)
  }, [automations, now])

  const deps = useMemo((): Deps | null => {
    if (!bridge || !owner) return null
    const { claim, finish } = api.automations.local
    return {
      bridge, owner,
      claim: ({ automation, runId }) => convex.mutation(claim, { workspaceId, environmentId, automationId: automation.id, ...(runId ? { runId } : {}) }),
      finish: (runId, result) => convex.mutation(finish, { workspaceId, runId: runId as Id<'automationRuns'>, ...result }),
    }
  }, [bridge, convex, environmentId, owner, workspaceId])

  useEffect(() => {
    if (!deps) return
    for (const { id, runs } of automations) {
      for (const run of runs) {
        if (run.status === 'queued') continue
        if (run.status === 'cancel_requested') {
          take(`stop:${run.id}`, () => deps.bridge.call('localThreads.stop', { owner: deps.owner, threadId: localAutomationThreadId(id) }))
        }
        if ((run.startedAt ?? 0) < now - ANOTHER_WINDOW_MS) take(run.id, () => settleLocalAutomation(id, run.id, deps))
      }
    }
  }, [automations, deps, now])

  const due = automations.flatMap((automation): Due[] => {
    // One at a time in a thread. What is open ends first.
    if (automation.runs.some(({ status }) => status !== 'queued')) return []
    const queued = automation.runs.toSorted((a, b) => a.createdAt - b.createdAt)[0]
    if (queued) return [{ key: queued.id, automation, runId: queued.id }]
    return automation.nextRunAt !== null && automation.nextRunAt <= now ? [{ key: `${automation.id}:${automation.nextRunAt}`, automation }] : []
  })
  return deps && due.length ? <Runs due={due} deps={deps} now={now} /> : null
}

function Runs({ due, deps, now }: { due: Due[]; deps: Deps; now: number }) {
  const { agents } = useAgentDirectory()
  if (!agents) return null
  return due.map((item) => {
    const { agentId } = item.automation
    const agent = agents.find((entry) => (agentId ? entry.id === agentId : entry.isDefault))
    return agent ? <Run key={item.key} due={item} agent={agent} deps={deps} now={now} /> : <MissingAgent key={item.key} due={item} deps={deps} now={now} />
  })
}

function start(due: Due, agentId: string, settings: Parameters<typeof runLocalAutomation>[1], deps: Deps) {
  const { id, name, instructions } = due.automation
  // The run's own id once it is claimed, so the same page never also reports it as one left open.
  const claim = async () => {
    const runId = await deps.claim(due)
    if (runId) taken.add(runId)
    return runId
  }
  take(due.key, () => runLocalAutomation({ id, name, agentId, instructions }, settings, { ...deps, claim }))
}

function MissingAgent({ due, deps, now }: { due: Due; deps: Deps; now: number }) {
  useEffect(() => start(due, '', 'The agent this automation runs as is no longer available.', deps), [deps, due, now])
  return null
}

function Run({ due, agent, deps, now }: { due: Due; agent: WorkspaceAgentDirectoryItem; deps: Deps; now: number }) {
  const { keys } = useLocalModelKeys()
  const { chromeLocal, localMcp, questions } = usePrivateThreadFeatures(true)
  const { automation } = due
  const model = usePrivateModel(deps.bridge, keys, (automation.agentId ? null : automation.modelId) ?? agent.modelId, deps.owner.workspaceId)
  useEffect(() => {
    if (model.loading) return
    const settings = privateTurnSettings({
      model: model.resolved, agent, approvalMode: privateApprovalMode(agent), chromeLocal, localMcp, questions, memoryOff: false,
    })
    start(due, agent.id, settings ?? (model.free && !model.keyProblem
      ? 'Connect your own AI to work free on this computer.' : `${automation.name} uses ${model.modelName}. ${model.notice}`), deps)
  }, [agent, automation.name, chromeLocal, deps, due, localMcp, model, now, questions])
  return null
}
