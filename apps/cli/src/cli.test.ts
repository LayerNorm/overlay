import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

const calls: { path: string; body: Record<string, unknown>; headers: Headers }[] = []
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    const body = ['POST', 'PATCH'].includes(request.method) && !path.endsWith('/resolve') ? await request.json() : null
    calls.push({ path, body, headers: request.headers })
    if (path === '/api/v1/discovery')
      return Response.json({ api: { currentVersion: 'v1' }, deployment: { id: 'test' } })
    if (request.headers.get('authorization') !== 'Bearer dummy')
      return new Response('private detail', { status: 401 })
    if (path === '/api/v1/workspaces')
      return Response.json({ activeWorkspaceId: 'ws', workspaces: [{ id: 'ws', name: 'Demo' }] })
    if (path === '/api/v1/agents')
      return Response.json({ agents: [{ workspaceId: 'ws', id: 'demo', name: 'Agent' }] })
    if (path === '/api/v1/agents/demo/threads/resolve') return Response.json({ thread: { conversationId: 'a' } })
    if (path === '/api/v1/conversations/message')
      return Response.json({
        success: true,
        conversationId: 'a',
        turnId: body.turnId,
        messageId: 'msg',
        agentTurnIds: ['agent_msg_demo'],
      })
    if (path === '/api/v1/conversations' && new URL(request.url).searchParams.get('conversationId') === 'a')
      return Response.json({
        conversationId: 'a',
        conversationType: 'dm',
        nativeThreadCompatibility: { readOnly: false },
        messages: [
          { authorKind: 'agent', turnId: 'done', status: 'completed', parts: [{ type: 'text', text: 'answer' }] },
        ],
      })
    if (path === '/api/v1/conversations') {
      const params = new URL(request.url).searchParams
      const id = params.get('conversationId')
      if (id === 'long' || id === 'stuck') {
        const older = id === 'long' && params.get('beforeCreatedAt') === '100'
        return Response.json({
          conversationId: id, conversationType: 'dm', hasMore: !older, earliestCreatedAt: 100,
          messages: older ? [
            { authorKind: 'agent', turnId: 'old', status: 'completed', parts: [{ type: 'text', text: 'earlier' }] },
            { authorKind: 'agent', turnId: 'bad', status: 'error', parts: [{ type: 'text', text: 'earlier error' }] },
          ] : [],
        })
      }
    }
    if (path === '/api/v1/conversations') return Response.json({ id: 'thread' })
    if (path === '/api/v1/conversations/act') {
      const key = body.conversationId
      if (key === 'redirect') return Response.redirect(server.url + 'forbidden', 307)
      const meta = (status: string) => ({
        harnessAccepted: { runId: 'run', status, usage: { cacheReadTokens: 32 } },
      })
      const chunks: unknown[] = [
        { type: 'message-metadata', messageMetadata: meta('running') },
        { type: 'text-delta', delta: 'superseded' },
        { type: 'reset-step' },
        { type: 'text-delta', delta: 'hello 🌍' },
        { type: 'data-harness-transcript-step', data: { receiptId: 'step' } },
        { type: 'finish-step' },
      ]
      if (key === 'failed') chunks.push({ type: 'error', errorText: 'private detail' })
      if (key !== 'dropped')
        chunks.push({
          type: 'finish',
          finishReason: 'stop',
          messageMetadata: meta(key === 'pending' ? 'running' : 'completed'),
        })
      const data = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n'
      return new Response(data, {
        headers: {
          'content-type': 'text/event-stream',
          'x-overlay-harness-run-id': key === 'mismatch' ? 'different' : 'run',
          'x-overlay-agent-run-id': 'ar',
        },
      })
    }
    if (path === '/api/v1/conversations/stop') return Response.json({ stopped: true })
    if (path === '/api/v1/automations') {
      if (request.method === 'POST') return Response.json({ success: true, id: 'created' })
      if (request.method === 'PATCH') return Response.json({ success: true })
      const query = new URL(request.url).searchParams
      const automationId = query.get('automationId')
      if (automationId?.startsWith('watch-'))
        return Response.json([
          { automationId, _id: 'unrelated', status: 'completed' },
          {
            automationId,
            _id: 'watched',
            status: automationId.slice(6),
            waitingForOwner: automationId === 'watch-running',
          },
        ])
      const runs = query.get('automationId') === 'demo' && query.get('includeRuns') === 'true'
      return Response.json([{ id: runs ? 'run-a' : 'demo' }])
    }
    if (path.startsWith('/api/v1/automations/watch-') && path.endsWith('/run'))
      return Response.json({ ok: true, runId: 'watched' })
    if (path === '/api/v1/automations/demo/run')
      return Response.json({ ok: true, runId: 'w', conversationId: 'tid' })
    if (path === '/api/v1/conversations/run')
      return Response.json({ run: { status: 'waiting_for_approval', approval: { token: 'private-token' } } })
    return new Response('unknown', { status: 404 })
  },
})
afterAll(() => server.stop(true))
async function run(args: string[], token = 'dummy', origin = server.url.href, input?: string) {
  const child = Bun.spawn([process.env.CLI_BINARY ?? join(import.meta.dir, '../dist/overlay.js'), ...args], {
    env: { PATH: process.env.PATH, OVERLAY_TOKEN: token, OVERLAY_URL: origin },
    stdin: input ? new Blob([input]) : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, out, err }
}
test('admission and committed text, without snapshot duplication', async () => {
  const result = await run([
    'chat',
    'hello',
    '--model',
    'openai/gpt-6.2-sol',
    '--effort',
    'medium',
    '--json',
    '--workspace',
    'w',
  ])
  expect(result.err).toBe('')
  expect(result.code).toBe(0)
  expect(JSON.parse(result.out)).toMatchObject({
    conversationId: 'thread',
    runId: 'run',
    agentRunId: 'ar',
    text: 'hello 🌍',
    receiptIds: ['step'],
    usage: { cacheReadTokens: 32 },
  })
  const act = calls.at(-1)!
  expect(act.headers.get('idempotency-key')).toBe('act:' + act.body.turnId + ':0')
  expect(act.headers.get('x-overlay-workspace-id')).toBe('w')
  expect(act.body.reasoning).toBe('medium')
  expect(act.body.modelId).toBe('openai/gpt-6.2-sol')
  expect(act.body.systemPrompt).toBeUndefined()
})
for (const name of ['failed', 'dropped', 'pending', 'redirect', 'mismatch']) {
  test('no false success or retry on ' + name, async () => {
    const before = calls.length
    const result = await run(['chat', '--thread', name, 'hi', '--json'])
    expect(result.code).toBe(1)
    expect(result.out).toBe('')
    expect(result.err).not.toContain('private detail')
    expect(calls.length).toBe(before + 1)
  })
}
test('public discovery has no auth, auth errors omit secrets and response bodies', async () => {
  expect((await run(['server'])).code).toBe(0)
  expect(calls.at(-1)?.headers.has('authorization')).toBe(false)
  const failed = await run(['chats'], 'secret-token')
  expect(failed.code).toBe(1)
  expect(failed.err).toContain('401')
  expect(failed.err).not.toContain('secret-token')
  expect(failed.err).not.toContain('private detail')
  expect((await run(['chats'], 'dummy', 'http://example.com')).code).toBe(1)
})
test('pending agent, durable automation and approval state are distinct', async () => {
  expect((await run(['ask', 'demo', 'hi', '--detach'])).code).toBe(2)
  expect(calls.at(-1)?.body).toMatchObject({ content: 'hi', role: 'user', conversationId: 'a' })
  expect((await run(['reply', 'a', 'b'])).code).toBe(2)
  expect(calls.at(-1)?.path).toBe('/api/v1/conversations')
  expect((await run(['run', 'demo'])).code).toBe(0)
  expect((await run(['status', 'thread'])).out).not.toContain('private-token')
  expect(JSON.parse((await run(['status', 'thread'])).out).run.status).toBe('waiting_for_approval')
})
test('hosted thread controls, agents and automation history', async () => {
  for (const args of [['chats'], ['history', 'thread']]) {
    expect(JSON.parse((await run(args)).out)).toEqual({ id: 'thread' })
  }
  expect(JSON.parse((await run(['stop', 'thread'])).out)).toEqual({ stopped: true })
  expect(calls.at(-1)?.body.conversationId).toBe('thread')
  expect(JSON.parse((await run(['agents'])).out)).toEqual({
    workspaceId: 'ws',
    agents: [{ id: 'demo', name: 'Agent' }],
  })
  expect((await run(['reply', 'a', 'done'])).out.trim()).toBe('answer')
  expect(JSON.parse((await run(['automations'])).out)).toEqual([{ id: 'demo' }])
  expect(JSON.parse((await run(['runs', 'demo'])).out)).toEqual([{ id: 'run-a' }])
}, 15000)
test('noninteractive input cannot authorize tools or run local commands', async () => {
  for (const args of [
    ['respond', 'thread'],
    ['local', 'do work'],
  ]) {
    expect((await run(args)).code).toBe(1)
  }
})

test('automation wait matches only the dispatched run and never re-triggers it', async () => {
  for (const [status, code] of [
    ['completed', 0],
    ['failed', 1],
    ['running', 2],
  ] as const) {
    const id = 'watch-' + status
    const result = await run(['run', id, '--wait', '--timeout', '3', '--json'])
    expect(result.code).toBe(code)
    expect(JSON.parse(result.out)).toMatchObject({ _id: 'watched', status })
    expect(calls.filter((c) => c.path === '/api/v1/automations/' + id + '/run')).toHaveLength(1)
  }
})

test('schedules preserve local times and require explicit activation', async () => {
  const data = { name: 'Check', instructions: 'Report', enabled: false, timezone: 'Asia/Kolkata',
    schedule: { kind: 'daily', hour: 1, minute: 7 } }
  const schedule = (body: unknown) => run(['schedule', '--workspace', 'ws'], 'dummy', server.url.href, JSON.stringify(body))
  expect((await schedule(data)).code).toBe(0)
  expect(calls.at(-1)?.body).toEqual({ ...data, scope: 'personal' })
  expect(calls.at(-1)?.headers.get('x-overlay-workspace-id')).toBe('ws')
  for (const action of ['pause', 'resume']) {
    expect((await run([action, 'created'])).code).toBe(0)
    expect(calls.at(-1)?.body).toEqual({ action, automationId: 'created' })
  }
  const count = calls.length
  expect((await schedule({ ...data, enabled: undefined })).code).toBe(1)
  expect((await schedule({ ...data, schedule: { kind: 'interval', intervalMinutes: 1 } })).code).toBe(1)
  expect(calls.length).toBe(count)
}, 20000)

test('reply searches earlier pages and rejects a repeated cursor', async () => {
  expect((await run(['reply', 'long', 'old'])).out.trim()).toBe('earlier')
  expect(JSON.stringify(await run(['reply', 'long', 'bad']))).toContain('earlier error')
  expect((await run(['reply', 'stuck', 'old'])).code).not.toBe(0)
})
