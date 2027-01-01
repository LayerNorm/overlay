import { fallbackChatTitle } from '@/shared/chat/chat-title'
import type { DesktopBridge, LocalThread } from '@overlay/desktop-bridge'
import { AGENTS, VIEWER_PRINCIPAL } from '../../fixtures/agents'
import { defineQueries, notifyFixtures } from '../../fixtures/convex'
import { route } from '../../fixtures/fetch'
import { MIN, ROOMS, agentRoom, message, text, tool } from '../../fixtures/rooms'

/**
 * A stand-in for the desktop app's private threads. Sending waits three seconds before the reply starts, like a real
 * turn connecting its tools. Every reply asks to run a command; answering continues it. Nothing is saved, so opening
 * a thread again starts it over. Workspace (Atlas) and Personal (the viewer's chief) have the same threads.
 */
const OWNER = { userId: 'user_mercedes', workspaceId: 'ws_northwind' }
const FOLDER = '/Users/mercedes/code/northwind-web'
const REPLY_DELAY_MS = 3_000

type Part = Record<string, unknown>
type Message = { id: string; role: 'user' | 'assistant'; parts: Part[] }
type Chunk = Record<string, unknown>

const LONG_COMMAND = [
  'set -e',
  ...Array.from({ length: 14 }, (_, index) => `npx playwright test tests/checkout-${index + 1}.spec.ts --reporter=line`),
  'rm -rf test-results',
].join('\n')

const done = (id: string, command: string): Part => ({
  type: 'tool-computer_exec', toolCallId: id, state: 'output-available', input: { command }, output: { success: true, exitCode: 0 },
})
const waiting = (id: string, name: string, input: unknown): Part => ({
  type: `tool-${name}`, toolCallId: id, state: 'approval-requested', input, approval: { id: `approval_${id}` },
})
const exchange = (question: string, parts: Part[]): Message[] => [
  { id: `u_${question.length}`, role: 'user', parts: [{ type: 'text', text: question }] },
  { id: `a_${question.length}`, role: 'assistant', parts: [{ type: 'step-start' }, ...parts] },
]
const intro: Message[] = exchange('Which tests are slow?', [
  done('i1', 'npx playwright test --list'),
  { type: 'text', text: 'Checkout is the slowest group. It takes **4 minutes**, mostly waiting for totals to load:\n\n- The cart tests each sign in again.\n- Two tests wait a fixed 10 seconds.\n- Screenshots run even when a test passes.', state: 'done' },
])

const SAMPLES: Array<[id: string, title: string, messages: Message[]]> = [
  ['private_one00001', 'Investigate checkout delays', [...intro, ...exchange('Look at how checkout loads its totals.', [
    done('o1', 'git status --short'),
    waiting('o2', 'computer_exec', { command: 'rg -n "loadTotals" src/checkout | head -40', cwd: FOLDER }),
  ])]],
  ['private_many0001', 'Several actions', [...intro, ...exchange('Run every checkout test, then file an issue with the results.', [
    waiting('m1', 'computer_exec', { command: LONG_COMMAND, timeoutMs: 300_000 }),
    waiting('m2', 'computer_use', { app: 'Notes', actions: [{ do: 'type', text: 'Checkout tests are slow' }] }),
    waiting('m3', 'linear__create_issue', { title: 'Checkout tests are slow', teamId: 'WEB', labels: ['tests', 'checkout'], priority: 2 }),
  ])]],
  ['private_new00001', 'Send a message', intro],
]

const THREADS = (['agent_atlas', 'agent_chief'] as const).flatMap((agentId) => SAMPLES.map(([id, title, messages], index) => ({
  thread: {
    id: agentId === 'agent_chief' ? `${id}p` : id, ...OWNER, agentId, title, folder: FOLDER, model: 'openrouter/anthropic/claude-opus-5.5',
    createdAt: Date.now() - (index + 2) * MIN, updatedAt: Date.now() - (index + 1) * MIN,
  } as unknown as LocalThread,
  messages,
})))

const START = '/w/northwind/workspace/agents?id=private_one00001&agent=agent_atlas'

/** Opens on an approval, also when the address has no page or names a thread its agent doesn't have. */
function openOnThread() {
  const href = globalThis.location.hash.slice(1)
  const params = new URLSearchParams(href.split('?')[1] ?? '')
  const id = params.get('id')
  const agentId = params.get('agent')
  const known = THREADS.some(({ thread }) => thread.id === id && thread.agentId === agentId)
    || ROOMS.some((room) => room.id === id && (!agentId || room.agentId === agentId))
  if (!href.startsWith('/') || (id && !known)) window.history.replaceState(null, '', `#${START}`)
}

const listeners = new Map<string, Set<(event: never) => void>>()
const emit = (name: string, event: unknown) => listeners.get(name)?.forEach((listener) => listener(event as never))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function reply(input: { threadId: string; turnId: string; input: { message?: { text: string }; approvals?: { id: string; approved: boolean }[] }; approvalMode: string }) {
  const send = (chunk: Chunk) => emit('localThreads.chunk', { threadId: input.threadId, turnId: input.turnId, chunk })
  const answers = !input.input.message
  const entry = THREADS.find(({ thread }) => thread.id === input.threadId)
  if (entry?.thread.title === 'New thread' && input.input.message?.text) {
    entry.thread.title = fallbackChatTitle(input.input.message.text)
    emit('localThreads.threads', OWNER)
  }
  await wait(REPLY_DELAY_MS)
  send({ type: 'start' })
  if (answers) {
    for (const { id, approved } of input.input.approvals ?? []) {
      const part = { toolCallId: id.replace(/^approval_/, '') }
      send(approved
        ? { type: 'tool-output-available', toolCallId: part.toolCallId, output: { success: true, exitCode: 0 } }
        : { type: 'tool-output-denied', toolCallId: part.toolCallId })
    }
  }
  send({ type: 'start-step' })
  send({ type: 'text-start', id: 't' })
  const words = answers || input.approvalMode === 'auto'
    ? `Done. This turn ran in ${input.approvalMode === 'auto' ? 'Auto' : 'Ask'} mode. ${'The totals load once, and every checkout test waits for them. '.repeat(24)}`
    : 'I’ll check the repository first.'
  for (const word of words.split(' ')) {
    send({ type: 'text-delta', id: 't', delta: `${word} ` })
    await wait(25)
  }
  send({ type: 'text-end', id: 't' })
  if (!answers) {
    const toolCallId = `call_${input.turnId}`
    send({ type: 'tool-input-available', toolCallId, toolName: 'computer_exec', input: { command: 'git log --oneline -5' } })
    if (input.approvalMode === 'auto') send({ type: 'tool-output-available', toolCallId, output: { success: true, exitCode: 0 } })
    else send({ type: 'tool-approval-request', approvalId: `approval_${toolCallId}`, toolCallId })
  }
  send({ type: 'finish-step' })
  send({ type: 'finish' })
  emit('localThreads.turn', { threadId: input.threadId, turnId: input.turnId, state: 'finished' })
}

export function installPrivateThreadFixtures() {
  const find = (threadId: string) => {
    const entry = THREADS.find(({ thread }) => thread.id === threadId)
    if (!entry) throw new Error('This private thread is not on this computer.')
    return entry
  }
  const answers: Record<string, (input: never) => unknown> = {
    'localThreads.create': ({ threadId, agentId }: { threadId: string; agentId: string }) => {
      const thread = { ...THREADS[0]!.thread, id: threadId, agentId, folder: null, title: 'New thread', updatedAt: Date.now() }
      THREADS.unshift({ thread, messages: [] })
      emit('localThreads.threads', OWNER)
      return { thread }
    },
    'localComputer.status': () => ({ running: false }),
    'localThreads.list': () => ({ threads: THREADS.map((entry) => entry.thread), running: [] }),
    'localThreads.get': ({ threadId }: { threadId: string }) => ({ ...find(threadId), running: false }),
    'localThreads.activity': () => ({ plan: null, totals: { calls: 0, files: 0, added: 0, removed: 0 }, calls: [], older: null }),
    'localThreads.edits': () => ({ edits: [], next: null }),
    'localThreads.keys': () => ({ anthropic: false, openai: false, google: false, openrouter: true }),
    'localThreads.models': () => ({ models: [{ id: 'anthropic/claude-opus-5.5', name: 'Claude Opus 5.5' }] }),
    'localThreads.send': (input: Parameters<typeof reply>[0]) => { void reply(input); return { turnId: input.turnId } },
    'localThreads.stop': () => ({}),
  }
  const bridge = {
    handshake: async () => ({ bridgeVersion: 1, appVersion: '0.7.1', platform: 'darwin', surface: 'main', capabilities: ['window', 'localComputer', 'agentHost', 'localThreads', 'modelRelay', 'localThreadPages', 'threadComposer'] }),
    call: async (method: string, input: never) => {
      const answer = answers[method]
      if (!answer) throw new Error(`Not available in the mockup: ${method}`)
      return answer(input)
    },
    on: (name: string, listener: (event: never) => void) => {
      const set = listeners.get(name) ?? new Set()
      listeners.set(name, set.add(listener))
      return () => { set.delete(listener) }
    },
  }
  ;(window as unknown as { overlayDesktop: DesktopBridge }).overlayDesktop = bridge as unknown as DesktopBridge

  // Saving the agent updates the live directory, so a changed setting reaches the next turn as it does in the app.
  // The editor saves only agents with instructions, which every real agent has.
  let agents = AGENTS.map((entry) => ({ ...entry, allowedToolIds: ['capability:local_computer'], instructions: entry.instructions || 'Ship small, tested changes.' }))
  defineQueries({
    'agents/threadWork:get': () => ({ folders: [] }),
    'agents/threadWork:options': () => ({ localComputer: true, macs: [], folders: [], githubConnected: false }),
    'agents/directory:list': () => ({ agents, canCreate: true, viewerPrincipalId: VIEWER_PRINCIPAL }),
    'agents/directory:get': ({ agentId }: { agentId: string }) => agents.find((entry) => entry.id === agentId) ?? null,
  })
  route('PATCH', /^\/api\/v1\/agents\/[^/]+$/, ({ path, body }) => {
    const id = path.split('/').at(-1)
    agents = agents.map((entry) => (entry.id === id ? { ...entry, ...(body as object) } : entry))
    notifyFixtures()
    return { agent: agents.find((entry) => entry.id === id) }
  })

  // The same approval in a synced thread, where one decision covers every action.
  ROOMS.push(agentRoom('k17convsyncedapproval00000000000', 'agent_atlas', 'Synced approval', MIN, 'needs_input', (room, atlas) => [
    message(room, VIEWER_PRINCIPAL, 4 * MIN, 'Check the deploy and open the status page.'),
    message(room, atlas, MIN, '', [
      tool('s1', 'computer_read_file', { path: '~/deploy.log' }),
      text('The log looks healthy. I need to run one more check.'),
      {
        type: 'data-native-agent-approval',
        data: {
          runId: 'run_1', conversationId: room, userId: 'user_mercedes', token: 'token_1', requestedAt: Date.now(),
          requests: [
            { approvalId: 'x1', toolCallId: 'x1', toolName: 'computer_exec', input: { command: 'curl -fsS https://status.northwind.example/health', target: 'cloud' } },
            { approvalId: 'x2', toolCallId: 'x2', toolName: 'chrome_browser', input: { action: 'click', ref: 'e14', confirm: true } },
          ],
        },
      },
    ], { status: 'generating' }),
  ]))
  openOnThread()
}
