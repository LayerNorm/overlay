'use client'

import { useEffect, useMemo } from 'react'
import { useConvex, useQueries, type RequestForQueries } from 'convex/react'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { api } from '../../../../../convex/_generated/api'
import { useLocalModelKeys, useLocalThreadOwner, useLocalThreadPages } from '@/components/desktop/useLocalThreads'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { uploadLocalThread } from './local-thread-upload'
import { privateApprovalMode } from './private-thread-view'
import { privateTurnSettings, usePrivateThreadFeatures } from './private-turn'
import { resumeRemoteTurn, runRemoteTurn, stopRemoteTurn, type RemoteCommand, type RemoteTurnDeps } from './remote-turn'
import { usePrivateModel } from './usePrivateModel'

/** Commands this page already took up. Turns outlive the component, so switching workspaces doesn't end them. */
const taken = new Set<string>()
const take = (id: string, work: () => Promise<unknown>) => {
  if (taken.has(id)) return
  taken.add(id)
  void work().catch((error: unknown) => console.error('A turn sent from a browser failed.', error))
}

/** In the desktop app's window: runs what the person sends to this computer's threads from a browser. */
export function RemoteThreadRunner({ workspaceId, environmentId }: { workspaceId: string; environmentId: string }) {
  const convex = useConvex()
  const bridge = useLocalThreadPages()
  const owner = useLocalThreadOwner(workspaceId)
  // `useQueries` returns errors, so a server from before this never breaks the app.
  const queues = useQueries(useMemo((): RequestForQueries => ({
    waiting: { query: api.agents.remoteThreads.waiting, args: { workspaceId, environmentId } },
    local: { query: api.mcp.localTurns.waiting, args: { workspaceId, environmentId } },
  }), [environmentId, workspaceId]))
  const waiting: unknown = queues.waiting
  const commands = useMemo(() => (Array.isArray(waiting) ? waiting as RemoteCommand[] : []), [waiting])
  const deps = useMemo((): RemoteTurnDeps | null => {
    if (!bridge || !owner) return null
    const { claim, progress, finish } = api.agents.remoteThreads
    return {
      bridge, owner,
      claim: (commandId) => convex.mutation(claim, { workspaceId, commandId }),
      progress: (commandId, bodies) => convex.mutation(progress, { workspaceId, commandId, ...(bodies ? { bodies } : {}) }),
      finish: (commandId, result) => convex.mutation(finish, { workspaceId, commandId, ...result }),
      upload: (thread) => uploadLocalThread({ convex, bridge, owner, thread, environmentId }),
    }
  }, [bridge, convex, environmentId, owner, workspaceId])

  useEffect(() => {
    if (!deps) return
    for (const command of commands) {
      if (command.input.kind === 'stop') {
        if (command.status === 'pending') take(command.id, () => stopRemoteTurn(command, deps))
      } else if (command.status === 'claimed') take(command.id, () => resumeRemoteTurn(command, deps))
    }
  }, [commands, deps])

  const turns = commands.filter(({ status, input }) => status === 'pending' && input.kind !== 'stop')
  if (!deps) return null
  return <>
    {turns.length > 0 && <Turns turns={turns} deps={deps} />}
    {Array.isArray(queues.local) && queues.local.length > 0 &&
      <LocalAssignments pending={queues.local} environmentId={environmentId} desktop={deps} />}
  </>
}

function LocalAssignments({ pending, environmentId, desktop }: {
  pending: RemoteCommand[]; environmentId: string; desktop: RemoteTurnDeps
}) {
  const convex = useConvex()
  const deps = useMemo((): RemoteTurnDeps => {
    const { claim, report } = api.mcp.localTurns
    const key = (id: string) => ({ workspaceId: desktop.owner.workspaceId, environmentId, turnId: id as Id<'mcpLocalTurns'> })
    return {
      bridge: desktop.bridge, owner: desktop.owner,
      claim: id => convex.mutation(claim, key(id)),
      progress: id => convex.mutation(report, key(id)),
      upload: async () => { throw new Error('Desktop assignments do not enable Sync.') },
      finish: (id, { error }) => convex.mutation(report, {
        ...key(id), outcome: 'failed', result: error && /^(AGENT_NOT_FOUND|LOCAL_NOT_ALLOWED|MODEL_UNAVAILABLE|THREAD_CHANGED|THREAD_BUSY|THREAD_NOT_FOUND|STOPPED|TURN_FAILED)$/.test(error)
          ? error : 'CHECK_DESKTOP',
      }),
      mcp: { reply: (id, text) => convex.mutation(report, { ...key(id), outcome: 'done', result: text.slice(0, 16000) }) },
    }
  }, [convex, desktop, environmentId])
  return <Turns turns={pending} deps={deps} />
}

function Turns({ turns, deps }: { turns: RemoteCommand[]; deps: RemoteTurnDeps }) {
  const { agents } = useAgentDirectory()
  if (!agents) return null
  return turns.map((command) => {
    const agent = agents.find(({ id }) => id === command.agentId)
    return agent ? <Turn key={command.id} command={command} agent={agent} deps={deps} /> : <MissingAgent key={command.id} command={command} deps={deps} />
  })
}

function MissingAgent({ command, deps }: { command: RemoteCommand; deps: RemoteTurnDeps }) {
  useEffect(() => take(command.id, () => runRemoteTurn(command, 'AGENT_NOT_FOUND', deps)), [command, deps])
  return null
}

function Turn({ command, agent, deps }: { command: RemoteCommand; agent: WorkspaceAgentDirectoryItem; deps: RemoteTurnDeps }) {
  const { keys } = useLocalModelKeys()
  const { chromeLocal, localMcp, questions } = usePrivateThreadFeatures(true)
  const model = usePrivateModel(deps.bridge, keys, agent.modelId, deps.owner.workspaceId)
  useEffect(() => {
    if (deps.mcp && (!agentAllowsLocalComputer(agent) || agent.harness !== 'overlay')) {
      take(command.id, () => runRemoteTurn(command, 'LOCAL_NOT_ALLOWED', deps))
      return
    }
    if (model.loading) return
    const settings = privateTurnSettings({
      model: model.resolved, agent, approvalMode: privateApprovalMode(agent), chromeLocal, localMcp, questions, memoryOff: false,
    })
    take(command.id, () => runRemoteTurn(command, settings ?? (deps.mcp ? 'MODEL_UNAVAILABLE' : `${agent.name} uses ${model.modelName}. ${model.notice}`), deps))
  }, [agent, chromeLocal, command, deps, localMcp, model, questions])
  return null
}
