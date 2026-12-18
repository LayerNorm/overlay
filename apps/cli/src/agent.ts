import type { OverlayAppClient } from '@overlay/api-client'
import { setTimeout as delay } from 'node:timers/promises'
import { humanThreadMessage, agentReplyTurnId } from '../../../src/shared/agents/thread-message'
import { nativeThreadSafetyStatus } from '../../../src/shared/chat/native-thread-safety'
import { parseIncludedItems } from '../../../src/shared/agents/included-items'
import { parseCurrentTab } from '../../../src/shared/chat/current-tab'
import { isChatToolRequestId } from '../../../src/shared/chat/tool-requests'
import { CliError } from './stream'
import { respond, type Question } from './decisions'

type Message = {
  turnId: string
  authorKind?: string
  status?: string
  parts?: { type: string; text?: string }[]
}
type Transcript = {
  conversationId: string
  conversationType: string
  nativeThreadCompatibility: unknown
  externalPlatform?: string
  hasMore?: boolean
  earliestCreatedAt?: number
  messages: Message[]
}

export function messageContext(
  files: string[] = [],
  automations: string[] = [],
  url?: string,
  tools: string[] = [],
) {
  if (!tools.every(isChatToolRequestId)) throw new CliError('Unknown tool selection.')
  const items = [
    ...files.map((id) => ({ type: 'file', id })),
    ...automations.map((id) => ({ type: 'automation', id })),
  ]
  const includedItems = parseIncludedItems(items)
  if (includedItems.length !== items.length) throw new CliError('Select up to ten distinct Overlay item IDs.')
  const currentTab = parseCurrentTab({ url })
  if (url !== undefined && !currentTab) throw new CliError('Share an HTTP or HTTPS page.')
  return { ...(includedItems.length ? { includedItems } : {}), ...(currentTab ? { currentTab } : {}) }
}

export async function selectAgent(client: OverlayAppClient, workspaceId: string, selector: string) {
  const { agents } = await client.agents.list(workspaceId, { includePersonal: true })
  const scoped = agents.filter((a) => a.workspaceId === workspaceId)
  const exact = scoped.find((a) => a.id === selector)
  if (exact) return exact
  const matches = scoped.filter((a) => a.name.toLowerCase() === selector.toLowerCase())
  if (matches.length !== 1) throw new CliError('Choose a unique agent ID from overlay agents in this workspace.')
  return matches[0]
}

export async function openThread(
  client: OverlayAppClient,
  workspaceId: string,
  agentId: string,
  threadId?: string,
  fresh = false,
) {
  if (threadId) {
    const { threads } = await client.agents.listThreads(workspaceId, agentId)
    const thread = threads.find((t) => t.conversationId === threadId)
    if (!thread || thread.archivedAt != null || thread.synced)
      throw new CliError('Select an active hosted thread belonging to this agent.')
    return threadId
  }
  const { thread } = fresh
    ? await client.agents.createThread(workspaceId, agentId, {})
    : await client.agents.resolveMainThread(workspaceId, agentId)
  if (!thread?.conversationId) throw new CliError('The server did not return a thread.')
  return thread.conversationId
}

async function transcript(client: OverlayAppClient, conversationId: string, signal?: AbortSignal, beforeCreatedAt?: number) {
  const data = await client.conversations.get<Transcript>(
    { conversationId, messages: true, beforeCreatedAt, compactToolPayloads: true, limit: 50 },
    { signal },
  )
  if (data.conversationId !== conversationId || data.conversationType !== 'dm' || !Array.isArray(data.messages))
    throw new CliError('Expected the selected direct conversation.')
  return data
}

export async function readAgentReply(
  client: OverlayAppClient,
  conversationId: string,
  turnId: string,
  signal?: AbortSignal,
) {
  let cursor: number | undefined
  let row: Message | undefined
  for (;;) {
    const page = await transcript(client, conversationId, signal, cursor)
    row = page.messages.find((message) => message.turnId === turnId && message.authorKind === 'agent')
    if (row || !page.hasMore) break
    const next = page.earliestCreatedAt
    if (typeof next !== 'number' || !Number.isFinite(next) || (cursor !== undefined && next >= cursor))
      throw new CliError('Conversation history did not advance.')
    cursor = next
  }
  const handle = { conversationId, turnId }
  const reply =
    row?.parts
      ?.filter((p) => p.type === 'text' || p.type === 'output-text')
      .map((p) => p.text ?? '')
      .join('\n') ?? ''
  if (row?.status === 'error') return { ...handle, status: 'failed' as const, error: reply }
  if (row?.status === 'completed') return { ...handle, status: 'completed' as const, reply }
  return { ...handle, status: 'working' as const }
}

export async function sendAgentTurn(
  client: OverlayAppClient,
  options: {
    conversationId: string
    agentId: string
    text: string
    memory: boolean
    context: ReturnType<typeof messageContext>
    tools: string[]
    detach: boolean
    seconds: number
    ask?: Question
    started: (id: string) => void
  },
) {
  const { agentId, conversationId, text, tools, ask } = options
  if (!text.trim() || !tools.every(isChatToolRequestId))
    throw new CliError('Provide a message and valid tool selections.')
  const current = await transcript(client, conversationId)
  if (current.externalPlatform || nativeThreadSafetyStatus(current.nativeThreadCompatibility) !== 'writable')
    throw new CliError('Thread is read-only or its compatibility could not be verified.')
  const body = humanThreadMessage({
    conversationId,
    content: text.trim(),
    memoryEnabled: options.memory,
    mentionedPrincipalIds: [],
  })
  options.started(body.turnId)
  const saved = await client.conversations.addMessage({
    ...body,
    ...options.context,
    ...(tools.length ? { requestedToolIds: tools } : {}),
  })
  if (
    !saved.success ||
    saved.conversationId !== conversationId ||
    saved.turnId !== body.turnId ||
    !saved.messageId
  )
    throw new CliError('Unconfirmed message. Check history before retrying.')
  const turnId = agentReplyTurnId(saved.messageId, agentId)
  options.started(turnId)
  if (saved.agentTurnIds && !saved.agentTurnIds.includes(turnId))
    throw new CliError('Message saved but the selected agent did not start. Check history before retrying.')
  const pending = { conversationId, turnId, status: 'working' as const }
  if (options.detach) return pending
  const until = Date.now() + options.seconds * 1000
  const signal = AbortSignal.timeout(options.seconds * 1000)
  try {
    while (!signal.aborted) {
      const result = await readAgentReply(client, conversationId, turnId, signal)
      if (result.status !== 'working') return result
      const { run } = await client.conversations.currentRun(conversationId, { signal }, turnId)
      if (run?.turnId === turnId && run.conversationId === conversationId) {
        if (['failed', 'cancelled'].includes(run.status)) return { ...pending, status: run.status }
        if (['waiting_for_approval', 'waiting_for_input', 'waiting_for_authorization'].includes(run.status)) {
          if (
            !ask ||
            run.status === 'waiting_for_authorization' ||
            !(await respond(client.conversations, conversationId, ask, run.id, signal, turnId))
          )
            return { ...pending, waitingFor: run.status }
        }
      }
      await delay(Math.max(0, Math.min(1800, until - Date.now())))
    }
  } catch (error) {
    if (!signal.aborted) throw error
  }
  return pending
}
