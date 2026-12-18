#!/usr/bin/env node
import { messageContext, selectAgent, openThread, sendAgentTurn, readAgentReply } from './agent'
import { credentials } from './login'
import { respond, type Question } from './decisions'
import { setTimeout as delay } from 'node:timers/promises'
import { Writable } from 'node:stream'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { createOverlayAppClient, ApiRequestError } from '@overlay/api-client'
import { CliError, readTurn } from './stream'

const help = `Overlay · Run work on your connected Overlay server

  overlay login                        Sign in through the browser, using the OS keychain
  overlay logout                       Forget this server's stored CLI session
  overlay respond ID [TURN]            Review a pending approval or question
  overlay fixture                      Evaluate a simulated product turn via JSON lines
  overlay harbor                       Run the Harbor JSON transport on stdin and stdout
  overlay private --workspace ID --agent ID [--thread ID] [prompt]
                                       Run a saved agent here with desktop tools
  --mcp-server /path/to/program        Start a trusted stdio server for private turns
  overlay local [prompt]               Work in the current directory with direct Sol
  overlay chat [prompt]                 Start a chat, or enter an interactive session
  overlay chat --thread ID [prompt]     Continue a conversation
  overlay chats                         List personal chats
  overlay history ID                    Read messages
  overlay status ID [TURN]              Inspect the latest run
  overlay stop ID                       Stop the current turn in a conversation
  overlay workspaces                    List workspaces and active ID
  overlay agents                        List agents in the selected workspace
  overlay threads AGENT                 List agent threads
  overlay new AGENT                     Create a hosted agent thread
  overlay chat --agent AGENT            Talk to a saved agent. Use --new or --thread ID
  First message: --include-file ID  --include-automation ID  --tab-url URL
  Agent options: --detach  --no-memory  --tool web_search|browser|memory|media
  overlay ask AGENT [prompt]            Ask an agent in its thread
  overlay reply CONVERSATION TURN       Check a pending agent answer
  overlay automations                   List automations
  overlay run AUTOMATION [--wait]       Trigger a real automation and optionally await its result
  overlay runs AUTOMATION               Inspect automation runs
  overlay server                        Check server discovery without credentials

Pass text on stdin instead of a prompt. In interactive chat use /exit to leave.
Chat options: --model ID  --effort LEVEL  --thread ID
Common options: --json  --workspace ID  --timeout SECONDS  --help
Use --email EMAIL for an interactive password prompt and in-memory session.
Set OVERLAY_TOKEN to an Overlay access token or scoped REST API key.
OVERLAY_URL defaults to https://overlay.works. Change it for a trusted test instance.
Commands use the selected account's permissions and may incur charges.
Interrupting detaches the client. Use stop to cancel the server run.`

const {
  positionals: [command, ...args],
  values: flags,
} = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    json: { type: 'boolean' },
    wait: { type: 'boolean' },
    model: { type: 'string' },
    effort: { type: 'string' },
    thread: { type: 'string' },
    email: { type: 'string' },
    workspace: { type: 'string' },
    agent: { type: 'string' },
    new: { type: 'boolean' },
    detach: { type: 'boolean' },
    'no-memory': { type: 'boolean' },
    tool: { type: 'string', multiple: true },
    'include-file': { type: 'string', multiple: true },
    'include-automation': { type: 'string', multiple: true },
    'tab-url': { type: 'string' },
    'mcp-server': { type: 'string', multiple: true },
    timeout: { type: 'string' },
  },
})
const clean = (s: string) => stripVTControlCharacters(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
let conversationId = flags.thread
let turnId: string | undefined
const output = (data: unknown) => console.log(JSON.stringify(data, null, flags.json ? undefined : 2))
function fail(message: string): never {
  throw new CliError(message)
}
function check(response: Response) {
  if (!response.ok) throw new ApiRequestError('Request failed', response.status)
}
async function prompt(words: string[]) {
  if (words.length) return words.join(' ').trim() || fail('Empty prompt.')
  if (process.stdin.isTTY) fail('A prompt is required.')
  process.stdin.setEncoding('utf8')
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text.trim() || fail('Empty stdin.')
}
async function readPassword(origin: string) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) fail('Password login requires a terminal.')
  process.stderr.write('Password for ' + origin + ' (input hidden) › ')
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  rl.once('SIGINT', () => rl.close())
  try {
    return await rl.question('', { signal: AbortSignal.timeout(120000) })
  } finally {
    rl.close()
    process.stderr.write('\n')
  }
}
async function main() {
  if (command === 'fixture' && !flags.help) return (await import('../../../benchmarks/harness/fixture')).fixture()
  if (command === 'harbor' && !flags.help) return (await import('../../../benchmarks/harness/isolated')).harbor()
  if (flags.help || !command || command === 'help') return console.log(help)
  if (flags.wait && command !== 'run') fail('Use --wait with run.')
  if (flags['mcp-server'] && command !== 'private') fail('Local MCP servers require private.')
  const hostedAgent = command === 'ask' || (command === 'chat' && flags.agent !== undefined)
  if (flags.agent !== undefined && (!flags.agent.trim() || !['chat', 'private'].includes(command)))
    fail('Select an agent with chat or private.')
  if (
    (flags.new ||
      flags.detach ||
      flags['no-memory'] ||
      flags.tool ||
      flags['include-file'] ||
      flags['include-automation'] ||
      flags['tab-url'] !== undefined) &&
    !hostedAgent
  )
    fail('Agent options require ask or chat --agent.')
  if (hostedAgent && (flags.model || flags.effort || (flags.new && flags.thread)))
    fail('Saved agents use their configured model. Select either --new or --thread.')
  if (flags.thread !== undefined && !flags.thread.trim()) fail('Supply a thread ID.')
  if (flags.workspace !== undefined && !flags.workspace.trim()) fail('Supply a workspace ID.')
  if (command === 'local') {
    if (!process.stdin.isTTY || !process.stderr.isTTY)
      fail('Local tools require an interactive terminal for approvals.')
    if (!args.length || flags.workspace || flags.thread || flags.email || flags.model || flags.effort)
      fail('Use overlay local "task" with direct GPT-6.2 Sol medium.')
    const seconds = Number(flags.timeout ?? 900)
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2147483) fail('Invalid timeout.')
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
    try {
      const result = await (
        await import('./local')
      ).localTurn(await prompt(args), seconds, (q) => rl.question(clean(q)))
      if (flags.json) output(result)
      else {
        console.log(clean(result.text ?? result.status))
        console.error(JSON.stringify(result.usage))
      }
      if (result.status !== 'completed') process.exitCode = 1
    } finally {
      rl.close()
    }
    return
  }
  const counts = new Map(
    Object.entries({
      login: 0,
      logout: 0,
      respond: args.length === 2 ? 2 : 1,
      server: 0,
      chats: 0,
      history: 1,
      status: args.length === 2 ? 2 : 1,
      stop: 1,
      agents: 0,
      workspaces: 0,
      threads: 1,
      new: 1,
      reply: 2,
      automations: 0,
      run: 1,
      runs: 1,
    }),
  )
  if (
    command === 'ask' ? !args[0] : !['chat', 'private'].includes(command) && counts.get(command) !== args.length
  ) {
    fail('Invalid command or arguments. See overlay --help.')
  }
  if (
    command !== 'chat' &&
    (flags.model || flags.effort || (flags.thread && command !== 'private' && !hostedAgent))
  )
    fail('Model, effort and thread require chat.')
  if (
    flags.effort &&
    !['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(flags.effort)
  )
    fail('Invalid effort.')
  const seconds = Number(flags.timeout ?? 900)
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2147483) fail('Invalid timeout in seconds.')
  const url = new URL(process.env.OVERLAY_URL ?? 'https://overlay.works')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    fail('Use a trusted HTTPS origin or HTTP loopback.')
  let token =
    flags.email || ['login', 'logout', 'server'].includes(command) ? undefined : process.env.OVERLAY_TOKEN?.trim()
  let session: string | undefined
  const cookies: { session?: string } = {}
  if (token?.startsWith('ovmcu_')) fail('Set OVERLAY_TOKEN or use --email. MCP tokens cannot call this API.')
  const client = createOverlayAppClient({
    baseUrl: url.origin,
    getAuthHeaders: () => {
      const headers = new Headers()
      if (command !== 'server') {
        if (session) headers.set('Cookie', session)
        if (token) headers.set('Authorization', 'Bearer ' + token)
        if (flags.workspace) headers.set('x-overlay-workspace-id', flags.workspace)
      }
      return headers
    },
    fetch: (input, init) => {
      if (new URL(String(input)).origin !== url.origin) fail('Refusing a different origin.')
      const timeout = AbortSignal.timeout(seconds * 1000)
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
      const native = ['/api/auth/native/exchange', '/api/auth/native/refresh'].includes(
        new URL(String(input)).pathname,
      )
      const headers = new Headers(init?.headers)
      if (native) headers.set('x-overlay-cli-session', '1')
      return fetch(input, { ...init, headers, signal, redirect: 'error' }).then((response) => {
        if (native && response.ok)
          cookies.session = response.headers
            .getSetCookie()
            .map((s) => s.split(';')[0])
            .find((s) => /^overlay_session=.+/.test(s))
        return response
      })
    },
  })
  if (command === 'login' || command === 'logout') {
    await credentials(command, url.origin, client.account, undefined, undefined, cookies)
    return output({ origin: url.origin, saved: command === 'login' })
  }
  if (command !== 'server' && !flags.email && !token) {
    token = await credentials('load', url.origin, client.account, undefined, undefined, cookies)
    if (cookies.session) {
      session = cookies.session
      token = undefined
    }
  }
  if (flags.email && command !== 'server') {
    const response = await client.account.signInResponse(flags.email, await readPassword(url.origin))
    check(response)
    session = response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .find((cookie) => cookie.startsWith('overlay_session=') && cookie.length > 'overlay_session='.length)
    if (!session) fail('The server did not issue a session.')
  }
  if (command === 'private') {
    if (
      !process.stdin.isTTY ||
      !process.stderr.isTTY ||
      !flags.workspace ||
      !flags.agent ||
      (!args.length && !flags.thread)
    )
      fail('Private turns need a terminal, workspace, agent and either a prompt or an existing thread.')
    delete process.env.OVERLAY_TOKEN
    delete process.env.OPENAI_API_KEY
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
    try {
      const result = await (
        await import('./private')
      ).privateTurn({
        client,
        workspaceId: flags.workspace,
        agentId: flags.agent,
        programs: flags['mcp-server'] ?? [],
        threadId: flags.thread,
        text: args.length ? await prompt(args) : '',
        timeout: seconds * 1000,
        ask: (q, signal) => rl.question(clean(q), { signal }),
        started: (id) => {
          conversationId = id
          if (!flags.json) console.error('Private thread ' + clean(id))
        },
        server: {
          origin: () => url.origin,
          fetch: async (address, init) => {
            if (new URL(address).origin !== url.origin) fail('Refusing a different origin.')
            const headers = new Headers(init.headers)
            if (session) headers.set('Cookie', session)
            if (token) headers.set('Authorization', 'Bearer ' + token)
            return fetch(address, { ...init, headers, redirect: 'error' })
          },
        },
      })
      if (flags.json) return output(result)
      return console.log(clean(result.text))
    } finally {
      rl.close()
    }
  }
  const chat = client.conversations
  const [id, turn] = args
  switch (command) {
    case 'respond': {
      if (!process.stdin.isTTY) fail('Decisions require a terminal.')
      const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
      try {
        return output({
          submitted: await respond(chat, id, (question) => rl.question(question), undefined, undefined, turn),
        })
      } finally {
        rl.close()
      }
    }
    case 'server': {
      const info = await client.discovery.get()
      return output({ origin: url.origin, deployment: info.deployment.id, api: info.api.currentVersion })
    }
    case 'chats':
      return output(await chat.get({ view: 'personal' }))
    case 'history':
      return output(await chat.get({ conversationId: id, messages: true, compactToolPayloads: true }))
    case 'status': {
      const result = await chat.currentRun(id, undefined, turn)
      if (turn && result.run && result.run.turnId !== turn) fail('Unexpected run for this turn.')
      const run = result.run
      return output({
        ...result,
        run: run && {
          ...run,
          approval: run.approval && { ...run.approval, token: undefined },
          inputRequest: run.inputRequest && { ...run.inputRequest, token: undefined },
        },
      })
    }
    case 'stop': {
      const response = await chat.stopResponse({ conversationId: id })
      check(response)
      return output(await response.json())
    }
    case 'workspaces': {
      const { workspaces, activeWorkspaceId } = await client.workspaces.list()
      return output({ activeWorkspaceId, workspaces: workspaces.map(({ id, name }) => ({ id, name })) })
    }
    case 'agents':
    case 'threads':
    case 'new': {
      const ws = flags.workspace ?? (await client.workspaces.list()).activeWorkspaceId
      if (!ws) fail('Select a workspace with --workspace ID.')
      flags.workspace = ws
      if (command === 'agents') {
        const { agents } = await client.agents.list(ws, { includePersonal: true })
        return output({
          workspaceId: ws,
          agents: agents
            .filter((a) => a.workspaceId === ws)
            .map(({ id, name, modelId }) => ({ id, name, modelId })),
        })
      }
      const agent = await selectAgent(client, ws, id)
      if (command === 'threads') return output(await client.agents.listThreads(ws, agent.id))
      return output(await client.agents.createThread(ws, agent.id, {}))
    }
    case 'reply': {
      const result = await readAgentReply(client, id, turn)
      if (!flags.json && result.status === 'completed' && 'reply' in result && typeof result.reply === 'string')
        console.log(clean(result.reply ?? ''))
      else output(result)
      if (result.status !== 'completed') process.exitCode = result.status === 'working' ? 2 : 1
      return
    }
    case 'automations':
      return output(await client.automations.get())
    case 'runs':
      return output(await client.automations.getRuns(id))
    case 'run': {
      const result = await client.automations.runDurable(id)
      if (result.success === false || result.error || (!result.runId && !result.workflowRunId)) {
        process.exitCode = 1
        return output(result)
      }
      if (!flags.wait) return output(result)
      const end = Date.now() + seconds * 1000
      const signal = AbortSignal.timeout(seconds * 1000)
      const pending = () => {
        process.exitCode = 2
        output({ ...result, status: 'pending' })
      }
      while (Date.now() < end) {
        const runs = await client.automations.getRuns(id, { signal }).catch((error) => {
          if (signal.aborted) return []
          console.error(
            JSON.stringify({ automationId: id, runId: result.runId, workflowRunId: result.workflowRunId }),
          )
          throw error
        })
        const run = runs.find(
          (row) =>
            row.automationId === id &&
            (result.runId ? row._id === result.runId : row.workflowRunId === result.workflowRunId),
        )
        if (run && (!['queued', 'running', 'cancel_requested'].includes(run.status) || run.waitingForOwner)) {
          if (run.waitingForOwner) process.exitCode = 2
          else if (!['completed', 'succeeded'].includes(run.status)) process.exitCode = 1
          return output(run)
        }
        await delay(Math.min(2000, Math.max(0, end - Date.now())))
      }
      return pending()
    }
  }
  let context = messageContext(flags['include-file'], flags['include-automation'], flags['tab-url'], flags.tool)
  let selected: string | undefined
  if (hostedAgent) {
    const ws = flags.workspace ?? (await client.workspaces.list()).activeWorkspaceId
    if (!ws) fail('Select a workspace with --workspace ID.')
    flags.workspace = ws
    const agent = await selectAgent(client, ws, flags.agent ?? id)
    selected = agent.id
    if (command === 'ask') args.shift()
    conversationId = await openThread(client, ws, selected, flags.thread, flags.new)
    if (!flags.json) console.error(clean(agent.name + ' · Thread ' + conversationId))
  }
  const send = async (text: string, ask?: Question) => {
    if (selected && conversationId) {
      const result = await sendAgentTurn(client, {
        context,
        agentId: selected,
        conversationId,
        text,
        seconds,
        ask,
        tools: flags.tool ?? [],
        memory: !flags['no-memory'],
        detach: !!flags.detach,
        started: (id) => {
          turnId = id
        },
      })
      context = {}
      if (!flags.json && result.status === 'completed' && 'reply' in result && typeof result.reply === 'string')
        console.log(clean(result.reply ?? ''))
      else output(result)
      if (result.status !== 'completed') process.exitCode = result.status === 'working' ? 2 : 1
      return
    }
    const started = Date.now()
    if (!conversationId) {
      const created = await chat.create({ conversationType: 'personal', lastMode: 'act', actModelId: flags.model })
      conversationId = created.id
      if (!conversationId) fail('No conversation ID returned.')
    }
    turnId = crypto.randomUUID()
    if (!flags.json) console.error('Thread ' + clean(conversationId))
    const response = await chat.actResponse(
      {
        conversationId,
        turnId,
        mode: 'chat',
        modelId: flags.model,
        reasoning: flags.effort,
        messages: [{ id: turnId, role: 'user', parts: [{ type: 'text', text }] }],
      },
      { idempotencyKey: 'act:' + turnId + ':0' },
    )
    check(response)
    const serverThread = response.headers.get('x-overlay-conversation-id')
    if (serverThread && serverThread !== conversationId) fail('The server returned a different conversation.')
    const agentRunId = response.headers.get('x-overlay-agent-run-id') ?? undefined
    const requestId = response.headers.get('x-request-id') ?? undefined
    const decisions = new AbortController()
    const { signal } = decisions
    const watch = async (): Promise<never> => {
      while (true) {
        await delay(2500, undefined, { signal })
        if (ask && agentRunId && conversationId) await respond(chat, conversationId, ask, agentRunId, signal)
      }
    }
    const stream = readTurn(response, (step) => {
      if (!flags.json) console.log(clean(step))
    })
    const result = await (ask && agentRunId ? Promise.race([stream, watch()]) : stream).finally(() =>
      decisions.abort(),
    )
    if (!flags.json && result.usage) console.error(JSON.stringify({ usage: result.usage }))
    if (flags.json)
      output({
        ...result,
        conversationId,
        turnId,
        agentRunId,
        requestId,
        origin: url.origin,
        requestedModel: flags.model,
        requestedEffort: flags.effort,
        elapsedMs: Date.now() - started,
      })
  }
  if (!process.stdin.isTTY || flags.json) {
    if (flags.json && !args.length && process.stdin.isTTY) fail('Provide a prompt or stdin with --json.')
    return send(await prompt(args))
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
  const closed = new AbortController()
  rl.once('close', () => closed.abort())
  try {
    const ask = (q: string) => rl.question(q, { signal: closed.signal })
    if (args.length) return await send(await prompt(args), ask)
    while (!closed.signal.aborted) {
      const line = await rl.question('overlay › ', { signal: closed.signal }).catch((error) => {
        if (!closed.signal.aborted) throw error
        return '/exit'
      })
      const text = line.trim()
      if (text === '/exit') break
      if (text) await send(text, ask)
      if (selected && process.exitCode) break
    }
  } finally {
    rl.close()
  }
}
main()
  .catch((error: unknown) => {
    const message =
      error instanceof CliError
        ? error.message
        : error instanceof ApiRequestError
          ? 'Overlay returned HTTP ' + error.status
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'Request timed out. Check status before retrying.'
            : 'Request or stream failed. Check the server and status before retrying.'
    console.error(JSON.stringify({ error: message, conversationId, turnId }))
    process.exitCode = 1
  })
  .finally(async () => {
    // The compiled runtime can retain the terminal after closing readline.
    if (process.stdin.isTTY) {
      await Promise.all(
        [process.stdout, process.stderr]
          .filter((stream) => stream.writableNeedDrain)
          .map((stream) => new Promise<void>((resolve) => stream.once('drain', () => resolve()))),
      )
      process.exit(process.exitCode ?? 0)
    }
  })
