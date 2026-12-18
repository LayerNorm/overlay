import { runQuestionToolInputSchema, encodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol'
import { answerQuestions } from './questions'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { realpath } from 'node:fs/promises'
import type { OverlayAppClient } from '@overlay/api-client'
import { requestAccess, TurnRenewals, type AccessServer } from '@overlay/desktop-bridge/private-threads-access'
import { PrivateThreadService, privateThreadsDatabasePath } from '../../../packages/overlay-agent-host/src/private-threads'
import { PrivateThreadStore } from '../../../packages/overlay-agent-host/src/private-threads-store'
import { AccessRefusedError } from '../../../packages/overlay-agent-host/src/private-threads-access'
import {
  pendingApprovals,
  pendingQuestions,
  toolPart,
  toolName,
} from '../../../packages/overlay-agent-host/src/private-threads-messages'
import type { PrivateTurnInput, PrivateEvent } from '../../../packages/overlay-agent-host/src/private-threads-protocol'
import { agentAllowsLocalComputer, agentToolCapabilities } from '../../../src/shared/agents/tool-groups'
import { CliError } from './stream'

export async function privateTurn(options: {
  client: OverlayAppClient
  workspaceId: string
  agentId: string
  threadId?: string
  programs: string[]
  text: string
  timeout: number
  ask: (q: string, signal: AbortSignal) => Promise<string>
  started: (id: string) => void
  transport: typeof fetch
  server: AccessServer
}) {
  const { client, workspaceId, agentId, server, ask } = options
  const session = await client.account.session()
  if (!session.authenticated || !session.user?.id) throw new CliError('Sign in for private threads.')
  const owner = { userId: session.user.id, workspaceId }
  const identity = { ...owner, agentId }
  const root = await realpath(process.cwd())
  const programs = options.programs
  if (programs.length > 20 || programs.some((program) => !isAbsolute(program)))
    throw new CliError('Specify up to 20 trusted absolute MCP program paths.')
  const localMcp = await Promise.all(
    programs.map(async (path, index) => {
      const command = await realpath(path)
      return { id: 'cli-' + index, name: 'Local' + (index + 1), command, args: [], env: {}, cwd: root }
    }),
  )
  async function getAgent() {
    const { agent } = await client.agents.get(workspaceId, agentId)
    if (agent.id !== agentId || agent.workspaceId !== workspaceId) throw new CliError('Agent identity mismatch.')
    if (!agentAllowsLocalComputer(agent))
      throw new CliError('This agent lacks permission to use the local computer.')
    if (localMcp.length && !agentToolCapabilities(agent.allowedToolIds ?? []).has('mcp'))
      throw new CliError('This agent lacks permission to use local MCP servers.')
    return agent
  }
  let agent = await getAgent()
  const threadId = options.threadId ?? randomUUID()
  const origin = server.origin()
  const scope = createHash('sha256')
    .update(JSON.stringify([origin, owner, agentId, root, ...localMcp.map((s) => s.command)]))
    .digest('hex')
  const stateDirectory = join(homedir(), '.overlay', 'private', scope)
  const renewals = new TurnRenewals(server)
  let seq = 0
  const store = new PrivateThreadStore(privateThreadsDatabasePath(stateDirectory))
  let settled: (event: Extract<PrivateEvent, { kind: 'turn' }>) => void = () => {}
  const service = new PrivateThreadService({
    accessFetch: options.transport,
    store,
    stateDirectory,
    emit(event) {
      if (event.kind === 'turn' && event.threadId === threadId && event.state !== 'running') settled(event)
    },
    async renewAccess({ turnId, kind }, signal) {
      const requestId = ++seq
      const cancel = () => renewals.cancel(requestId)
      signal.throwIfAborted()
      signal.addEventListener('abort', cancel, { once: true })
      try {
        const response = await renewals.renew(requestId, turnId, kind)
        if (response?.ok) return response
        if (response?.refused) throw new AccessRefusedError('Access refused.')
        throw new Error('Access renewal unavailable.')
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    },
  })
  const stop = () => {
    void service.handle({ method: 'stop', owner, threadId }).catch(() => {})
  }
  const interrupt = new AbortController()
  const cancel = () => interrupt.abort()
  const deadline = AbortSignal.any([AbortSignal.timeout(options.timeout), interrupt.signal])
  deadline.addEventListener('abort', stop, { once: true })
  process.once('SIGINT', cancel)
  try {
    const existing = store.get(owner, threadId)
    if (options.threadId && (!existing || existing.agentId !== agentId || existing.folder !== root))
      throw new CliError('No matching private thread for this account, agent and folder.')
    if (!existing)
      await service.handle({
        method: 'create',
        owner,
        threadId,
        agentId,
        title: 'CLI thread',
        folder: root,
        model: agent.modelId,
      })
    options.started(threadId)
    const prior = store.latest(threadId)
    if (
      options.text &&
      prior?.role === 'assistant' &&
      (pendingApprovals(prior).length || pendingQuestions(prior).length)
    )
      throw new CliError('Resume this thread without a prompt to resolve the pending request first.')
    let input: PrivateTurnInput | undefined = options.text
      ? { message: { id: randomUUID(), text: options.text } }
      : undefined
    for (;;) {
      deadline.throwIfAborted()
      if (input) {
        if ('approvals' in input) agent = await getAgent()
        const [model, tools] = await Promise.all([
          requestAccess('model', identity, server, { signal: deadline }),
          requestAccess('tools', identity, server, { signal: deadline }),
        ]).catch(() => {
          throw new CliError('Could not obtain private model and tool access.')
        })
        const turnId = randomUUID()
        const done = new Promise<Extract<PrivateEvent, { kind: 'turn' }>>((resolve) => {
          settled = (event) => {
            if (event.turnId === turnId) resolve(event)
          }
        })
        renewals.start(turnId, { ...identity, kinds: new Set(['tools', 'model']), tier: tools.tier })
        try {
          await service.handle({
            method: 'send',
            owner,
            threadId,
            turnId,
            input,
            agent: { name: agent.name, instructions: agent.instructions },
            roots: [root],
            approvalMode: 'ask',
            localMcp,
            questions: true,
            model: {
              provider: 'overlay',
              modelId: agent.modelId,
              contextWindow: model.model?.id === agent.modelId ? model.model.contextWindow : undefined,
              relay: {
                url: origin + '/api/private-threads/model',
                token: model.token,
                expiresAt: model.expiresAt,
              },
            },
            overlay: { url: origin + '/api/mcp', token: tools.token, expiresAt: tools.expiresAt },
          })
          const end = await done
          if (end.state !== 'finished')
            throw new CliError('Private turn ' + end.state + '. Inspect the thread before retrying.')
        } finally {
          renewals.end(turnId)
        }
      }
      const latest = store.latest(threadId)
      if (!latest || latest.role !== 'assistant') throw new CliError('No saved assistant reply.')
      const { approvals, answers } = await reviewDecisions(latest, ask, deadline)
      if (!approvals.length && !answers.length)
        return {
          threadId,
          status: 'completed',
          text: latest.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
        }
      input = { approvals, answers }
    }
  } finally {
    process.off('SIGINT', cancel)
    deadline.removeEventListener('abort', stop)
    renewals.endAll()
    await service.shutdown()
    store.close()
  }
}

async function reviewDecisions(
  latest: NonNullable<ReturnType<PrivateThreadStore['latest']>>,
  ask: Parameters<typeof privateTurn>[0]['ask'],
  deadline: AbortSignal,
) {
  const approvals = [],
    answers = []
  const pending = new Set(pendingApprovals(latest)),
    questions = new Set(pendingQuestions(latest))
  for (const part of latest.parts) {
    const call = toolPart(part)
    if (!call) continue
    const detail = JSON.stringify({ tool: toolName(call), input: call.input })
    if (call.approval && pending.has(call.approval.id)) {
      const answer = await ask(detail + '\nAllow this action? Type yes or no › ', deadline)
      if (answer !== 'yes' && answer !== 'no') throw new CliError('Approval left pending.')
      approvals.push({ id: call.approval.id, approved: answer === 'yes' })
    }
    if (questions.has(call.toolCallId)) {
      const encoded = encodeRunQuestions(runQuestionToolInputSchema.parse(call.input).questions)
      const answer = await answerQuestions(encoded, prompt => ask(prompt, deadline))
      answers.push({ toolCallId: call.toolCallId, answer })
    }
  }
  return { approvals, answers }
}
