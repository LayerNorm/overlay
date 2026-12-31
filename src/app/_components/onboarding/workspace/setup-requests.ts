import type { ConvexReactClient } from 'convex/react'
import { api } from '../../../../../convex/_generated/api'
import type { ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { byokConnectionsToChatModels } from '@/shared/ai/gateway/byok-model-conversion'
import { NEW_AGENT_DEFAULT_MODEL_ID } from '@/shared/ai/gateway/model-types'
import { suggestedModel, workKindOf, type WorkKind } from '@/shared/ai/gateway/model-suggestions'
import { AGENT_TOOL_PRESETS } from '@/shared/agents/tool-groups'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { buildWorkspaceAgentInput } from '@/features/agents/lib/agent-editor-input'
import type { SetupAgent, SetupAgentRecord } from './setup-content'

/**
 * The requests setup makes. Tasks and the list of agents are native; creating agents, assigning a task (which starts a
 * run) and inviting are server work, each with a key that stays the same, so trying again never makes a second one.
 */

const request = (workspaceId: string, operation: string): RequestInit => ({
  headers: { 'x-overlay-workspace-id': workspaceId, 'idempotency-key': `workspace-setup:${workspaceId}:${operation}` },
})

/** This workspace's agents that the person can see, with Overlay made first if it is not there yet. */
async function agentsHere(convex: ConvexReactClient, workspaceId: string) {
  await convex.mutation(api.agents.directory.ensureChiefs, { workspaceId })
  const directory = await convex.query(api.agents.directory.list, { workspaceId })
  if (!directory) throw new Error('This workspace’s agents could not be loaded. Please try again.')
  return directory.agents
}

/** Brings the chosen agents in, only for this person until the workspace is on Teams. One that is already here is kept. */
export async function addAgents(convex: ConvexReactClient, workspaceId: string, chosen: readonly SetupAgent[]): Promise<SetupAgentRecord[]> {
  const present = await agentsHere(convex, workspaceId)
  return Promise.all(chosen.map(async (agent) => {
    const here = present.find((item) => item.name === agent.name && !item.isDefault)
    const { id } = here ?? (await overlayAppClient.agents.create(workspaceId, {
      ...buildWorkspaceAgentInput({
        name: agent.name, description: agent.does, instructions: agent.does, modelId: NEW_AGENT_DEFAULT_MODEL_ID, avatarColor: agent.color, avatarShape: agent.shape,
        enabledToolGroups: new Set(AGENT_TOOL_PRESETS.everything), visibility: 'creator',
      }),
      teamIds: [],
    }, request(workspaceId, `agent-${agent.name.toLowerCase()}`))).agent
    return { id, ...agent }
  }))
}

/** Sets Overlay and the new agents to what suits them best on the AI this workspace has just connected. */
export async function giveAgentsWorkspaceAi(convex: ConvexReactClient, workspaceId: string, connections: readonly ByokConnectionRow[], agents: readonly SetupAgentRecord[], kind: WorkKind): Promise<void> {
  const models = byokConnectionsToChatModels(connections.filter((connection) => connection.scope === 'workspace' && !connection.isDefault))
  const present = await agentsHere(convex, workspaceId)
  const lead = present.find((item) => item.isDefault)
  await Promise.all([...(lead ? [{ id: lead.id, kind }] : []), ...agents.map((agent) => ({ id: agent.id, kind: workKindOf(agent.does) }))].map(async (agent) => {
    const model = suggestedModel(models, agent.kind)
    if (model) await overlayAppClient.agents.update(workspaceId, agent.id, { modelId: model.id })
  }))
}

/** Saves the first task on Work, or changes the one already saved. Returns its id. */
export async function saveTask(convex: ConvexReactClient, workspaceId: string, task: string, taskId: string | undefined): Promise<string> {
  const content = { title: task.slice(0, 200), description: task }
  const item = taskId
    ? await convex.mutation(api.work.browse.update, { workspaceId, id: taskId, ...content })
    : await convex.mutation(api.work.browse.create, { workspaceId, scope: 'personal', ...content })
  if (!item) throw new Error('The task could not be saved. Please try again.')
  return item.id
}

/** Assigns the first task to Overlay, which starts it. */
export async function startTask(convex: ConvexReactClient, workspaceId: string, taskId: string): Promise<void> {
  const present = await agentsHere(convex, workspaceId)
  const lead = present.find((item) => item.isDefault)
  if (!lead) throw new Error('Overlay isn’t ready in this workspace yet. Please try again.')
  await overlayAppClient.work.update(taskId, { assigneePrincipalId: lead.principalId }, request(workspaceId, 'start-first-task'))
}

/** With Teams on, shares the new agents with everyone and sends the invitations. Returns the addresses that could not be invited. */
export async function openToTeam(workspaceId: string, agents: readonly SetupAgentRecord[], emails: readonly string[]): Promise<string[]> {
  await Promise.all(agents.map((agent) => overlayAppClient.agents.update(workspaceId, agent.id, { visibility: 'workspace' })))
  const sent = await Promise.allSettled(emails.map((email) => overlayAppClient.workspaces.invite(workspaceId, { email, role: 'member' }, request(workspaceId, `invite-${email.toLowerCase()}`))))
  return emails.filter((_, index) => sent[index]!.status === 'rejected')
}
