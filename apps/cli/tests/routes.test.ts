import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { beforeAll, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createOverlayAppClient } from '@overlay/api-client'
import { humanThreadMessage, agentReplyTurnId } from '@/shared/agents/thread-message'
import type { AppApiRouteContext } from '@/server/app-api/bff-context'
import { GET } from '@/server/app-api/v1/conversations/route'
import { POST } from '@/server/app-api/v1/conversations/message/route'
import { GET as agents } from '@/server/app-api/v1/agents/route'
import { GET as threads, POST as create } from '@/server/app-api/v1/agents/[agentId]/threads/route'
import { POST as main } from '@/server/app-api/v1/agents/[agentId]/threads/resolve/route'
import { GET as currentRun } from '@/server/app-api/v1/conversations/run/route'
import { saveCliSession } from '@/server/auth/native-cli-session'

beforeAll(async () => {
  await promisify(execFile)('bun', ['run', 'binary'], { cwd: resolve('apps/cli') })
}, 60000)

const mocks = vi.hoisted(() => ({ server: {}, start: vi.fn(), save: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {},
}))
vi.mock('@/server/app-api/bff-context', () => ({ getAuthorizedResourceUserId: () => 'user' }))
vi.mock('@/server/bootstrap', () => ({ getOverlayServerContext: () => mocks.server }))
vi.mock('@/server/auth/workos-auth', () => ({ createSession: mocks.save }))
vi.mock('@/server/agents/start-agent-turns', () => ({ acceptAgentMessage: async () => [], startWorkspaceAgentTurns: mocks.start }))
vi.mock('@/server/integrations/slack/slack-outbound', () => ({ mirrorWebMessageToSlack: vi.fn() }))
vi.mock('@/server/app-api/v1/agents/shared', () => ({
  agentErrorResponse: () => Response.json({}, { status: 500 }),
}))
vi.mock('@/server/agents', () => ({ WorkspaceAgentServiceError: Error }))

test('only opted-in native exchanges save a browser session', async () => {
  const session = {} as Parameters<typeof saveCliSession>[1]
  for (const headers of [
    new Headers(),
    new Headers({ 'x-overlay-cli-session': '1', origin: 'https://example.org' }),
    new Headers({ 'x-overlay-cli-session': '1', 'sec-fetch-site': 'same-origin' }),
  ]) {
    await saveCliSession(new Request('https://example.org', { headers }), session)
  }
  expect(mocks.save).not.toHaveBeenCalled()
  await saveCliSession(new Request('https://example.org', { headers: { 'x-overlay-cli-session': '1' } }), session)
  expect(mocks.save).toHaveBeenCalledWith(session)
})

test('web client and packaged CLI use the same hosted thread in both directions', { timeout: 60000 }, async () => {
  const messages: {
    conversationId: string
    turnId: string
    content: string
    role: string
    authorKind: string
    status?: string
    _id: string
    createdAt: number
  }[] = []
  const agent = { id: 'agent', name: 'Example', workspaceId: 'ws', modelId: 'demo' }
  const thread = { conversationId: 'shared', title: 'Shared' }
  const fresh = { conversationId: 'new-thread', title: 'Fresh' }
  let readOnly = false
  const mark = vi.fn(async () => true)
  mocks.server = {
    workspaceAgentService: {
      list: async () => ({ agents: [agent] }),
      listBundle: async () => ({ threads: [thread, fresh, { conversationId: 'archived', archivedAt: 5 }] }),
      createThread: async () => fresh,
      resolveMainThread: async () => thread,
    },
    workspaceGovernanceService: { assertWithinLimits: async () => {} },
    appData: {
      repositories: {
        conversations: {
          getLatestAgentRun: async ({ conversationId, turnId }: { conversationId: string; turnId?: string }) => ({
            id: turnId ? 'expected' : 'unrelated',
            conversationId,
            turnId: turnId ?? 'newer',
            status: 'waiting_for_approval',
            approval: { token: 'sensitive', requests: [{ toolName: 'file', input: {} }] },
          }),
          getConversationById: async () => ({ conversationType: 'dm' }),
          getNativeThreadCompatibility: async () => ({ readOnly }),
        },
        conversationCollaboration: {
          recordMessageActivity: async () => {},
          markSentDirectly: mark,
          addMessage: async (m: (typeof messages)[number]) => {
            const id = 'm' + messages.length
            messages.push({ ...m, _id: id, authorKind: 'human', role: 'user', createdAt: Date.now() })
            return id
          },
          listMessages: async ({ conversationId }: { conversationId: string }) =>
            messages.filter((m) => m.conversationId === conversationId),
        },
      },
    },
  }
  mocks.start.mockImplementation(async ({ conversationId, messageId, prompt }) => {
    if (prompt === 'no dispatch') return []
    const turnId = agentReplyTurnId(messageId, agent.id)
    messages.push({
      conversationId,
      turnId,
      authorKind: 'agent',
      role: 'assistant',
      _id: 'a' + messageId,
      content: 'reply ' + prompt,
      createdAt: Date.now(),
      status: prompt === 'pending' ? 'generating' : 'completed',
    })
    return [{ turnId }]
  })
  const routes: Record<string, (request: NextRequest, ctx: AppApiRouteContext) => Promise<Response>> = {
    'GET /api/v1/conversations/run': currentRun,
    'GET /api/v1/conversations': GET,
    'POST /api/v1/conversations/message': POST,
    'GET /api/v1/agents': agents,
    'GET /api/v1/agents/agent/threads': threads,
    'POST /api/v1/agents/agent/threads': create,
    'POST /api/v1/agents/agent/threads/resolve': main,
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.headers['x-overlay-workspace-id'] !== 'ws') throw Error('wrong scope')
      const url = new URL(req.url!, 'http://localhost')
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const body = chunks.length ? Buffer.concat(chunks).toString() : undefined
      const handler = routes[req.method + ' ' + url.pathname]
      if (!handler) throw Error('unexpected route ' + url.pathname)
      const response = await handler(new NextRequest(url, { method: req.method, body }), {
        auth: { userId: 'user', authType: req.headers.cookie ? 'session' : 'access-token' },
        workspace: { workspace: { id: 'ws' }, principal: { id: 'p' } },
        parsedJson: body ? JSON.parse(body) : {},
        params: Promise.resolve({ agentId: 'agent' }),
      } as unknown as AppApiRouteContext)
      res.writeHead(response.status, { 'content-type': 'application/json' })
      res.end(await response.text())
    } catch (error) {
      console.error(error)
      res.writeHead(500)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error()
    const baseUrl = 'http://127.0.0.1:' + address.port
    const web = createOverlayAppClient({
      baseUrl,
      getAuthHeaders: () => new Headers({ 'x-overlay-workspace-id': 'ws', cookie: 'overlay_session=test' }),
    })
    const cli = async (...args: string[]) =>
      JSON.parse(
        (
          await promisify(execFile)(
            resolve('apps/cli/dist/overlay'),
            ['--workspace', 'ws', '--json', ...args],
            { env: { PATH: process.env.PATH, OVERLAY_URL: baseUrl, OVERLAY_TOKEN: 'fixture' }, timeout: 10000 },
          )
        ).stdout,
      )
    const sendWeb = async (conversationId: string, content: string) =>
      web.conversations.addMessage(
        humanThreadMessage({ conversationId, content, mentionedPrincipalIds: [], memoryEnabled: true }),
      )
    await sendWeb('shared', 'from web')
    expect((await cli('threads', 'Example')).threads[0]).toMatchObject(thread)
    expect((await cli('history', 'shared')).messages[0].content).toBe('from web')
    expect(
      await cli(
        'chat',
        '--agent',
        'agent',
        '--thread',
        'shared',
        '--tool',
        'web_search',
        '--no-memory',
        '--include-file',
        'file1',
        '--include-automation',
        'auto1',
        '--tab-url',
        'https://example.org/page#private',
        'from terminal',
      ),
    ).toMatchObject({ reply: 'reply from terminal', conversationId: 'shared' })
    expect(mocks.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ memoryEnabled: false, requestedToolIds: ['web_search'], prompt: 'from terminal' }),
    )
    expect(messages[2]).toMatchObject({
      includedItems: [
        { type: 'file', id: 'file1' },
        { type: 'automation', id: 'auto1' },
      ],
      currentTab: { url: 'https://example.org/page' },
    })
    expect(mark).toHaveBeenCalledTimes(1)
    const history = await web.conversations.get<{ messages: { content?: string }[] }>({
      conversationId: 'shared',
      messages: true,
    })
    expect(history.messages[2].content).toBe('from terminal')
    const freshReply = await cli('ask', 'agent', '--new', 'new message')
    expect(freshReply.conversationId).toBe('new-thread')
    await sendWeb(freshReply.conversationId, 'follow up')
    expect((await cli('history', 'new-thread')).messages[2].content).toBe('follow up')
    expect((await cli('reply', 'new-thread', freshReply.turnId)).reply).toBe('reply new message')
    expect((await cli('ask', 'agent', 'main thread')).conversationId).toBe('shared')
    const waiting = await cli('ask', 'agent', 'pending').then(
      () => {
        throw Error('expected pending')
      },
      (error) => {
        expect(error.code).toBe(2)
        return JSON.parse(error.stdout)
      },
    )
    expect(waiting.waitingFor).toBe('waiting_for_approval')
    const status = await cli('status', 'shared', waiting.turnId)
    expect(status.run.id).toBe('expected')
    expect(JSON.stringify(status)).not.toContain('sensitive')
    expect((await cli('status', 'shared')).run.id).toBe('unrelated')
    const count = messages.length
    for (const id of ['foreign', 'archived'])
      await expect(cli('ask', 'agent', '--thread', id, 'blocked')).rejects.toThrow()
    readOnly = true
    await expect(cli('ask', 'agent', 'read only')).rejects.toThrow()
    expect(messages.length).toBe(count)
    readOnly = false
    await expect(cli('ask', 'agent', 'no dispatch')).rejects.toThrow()
    expect(messages.length).toBe(count + 1)
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
