import type { DesktopBridge, LocalComputerStatus, LocalThread } from '@overlay/desktop-bridge'
import { applyFolderChoice, type ThreadWork } from '../../../../../../src/shared/agents/thread-work'
import { VIEWER_PRINCIPAL } from '../../fixtures/agents'
import { defineMutations, defineQueries, notifyFixtures } from '../../fixtures/convex'
import { route } from '../../fixtures/fetch'
import { MIN, ROOMS, agentRoom, message } from '../../fixtures/rooms'
import { installPrivateThreadFixtures } from '../private-thread/fixtures'

/**
 * New threads on this computer for every composer menu, beside the private-thread feature's samples. A new private
 * thread answers after three seconds and gets a written title, which the desktop app does not do yet.
 */
const HOME = '/Users/mercedes'
const ENVIRONMENT_ID = 'env_macbook_pro'
const OWNER = { userId: 'user_mercedes', workspaceId: 'ws_northwind' }
const NEW = { agent_atlas: 'k17convmenusworkspace00000000000', agent_chief: 'k17convmenuspersonal000000000000' } as const
const START = `/w/northwind/workspace/agents?id=${NEW.agent_atlas}&agent=agent_atlas`

const roots = [`${HOME}/Overlay Files`, `${HOME}/code/archive/northwind-web`, `${HOME}/code/northwind-web`, `${HOME}/Documents/Launch plan`]
let environment = {
  id: ENVIRONMENT_ID, workspaceId: OWNER.workspaceId, kind: 'local', name: 'Mercedes’s MacBook Pro', status: 'online',
  lastSeenAt: Date.now() + 365 * 24 * 60 * MIN, capabilities: { localTools: { version: 1 } },
  filesystemGrant: { mode: 'selected_roots', roots }, approvedByUserId: OWNER.userId, createdAt: Date.now(), updatedAt: Date.now(),
}
const work = new Map<string, ThreadWork>()

/** Stands in for the model that would write the title. */
function titleFor(text: string): string {
  if (/^(hi|hey|hello)\b[\s!.]*$/i.test(text.trim())) return 'Quick Hello'
  const words = text.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/)
    .filter((word) => word && !/^(a|an|the|can|could|you|please|to|and|me|my|is|are|for|of|in|on|it|i|we|this|that)$/i.test(word))
  return words.slice(0, 5).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ') || 'New Conversation'
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function installThreadWork() {
  defineQueries({
    'agents/threadWork:get': ({ conversationId }: Record<string, unknown>) => work.get(String(conversationId)) ?? { folders: [] },
    'agents/threadWork:options': () => ({
      cloud: { status: 'ready', name: null }, localComputer: true, githubConnected: false,
      macs: [{ environmentId: ENVIRONMENT_ID, name: environment.name, status: 'online', lastSeenAt: environment.lastSeenAt, roots: environment.filesystemGrant.roots, allFiles: false }],
      folders: [{ fileId: 'k17folderlaunch00000000000000000', name: 'Launch Videos', path: 'Launch Videos', scope: 'personal' }],
    }),
    'agents/environmentsBrowse:list': () => [environment],
  })
  defineMutations({
    'agents/threadWork:set': ({ conversationId, work: next }: { conversationId: string; work: ThreadWork }) => {
      work.set(conversationId, next)
      return next
    },
    'agents/threads:remove': ({ conversationId }: { conversationId: string }) => {
      const index = ROOMS.findIndex((room) => room.id === conversationId)
      if (index >= 0) ROOMS.splice(index, 1)
      return null
    },
  })
  route('GET', /^\/api\/v1\/agent-environments$/, () => ({ environments: [environment] }))
  route('PATCH', /^\/api\/v1\/agent-environments\/[^/]+\/roots$/, ({ body }) => {
    environment = { ...environment, filesystemGrant: (body as { filesystemGrant: typeof environment.filesystemGrant }).filesystemGrant }
    notifyFixtures()
    return { environment }
  })
  route('POST', /^\/api\/v1\/generate-title$/, ({ body }) => ({ title: titleFor((body as { text: string }).text) }))
  route('PATCH', /^\/api\/v1\/conversations$/, ({ body }) => {
    const { conversationId, title } = body as { conversationId: string; title?: string }
    const room = ROOMS.find((entry) => entry.id === conversationId)
    if (room && title) room.title = title
    notifyFixtures()
    return { success: true }
  })
  route('POST', /^\/api\/v1\/conversations\/message$/, ({ body }) => {
    const sent = body as { conversationId: string; content: string; turnId?: string; messageId?: string; clientNonce?: string }
    const room = ROOMS.find((entry) => entry.id === sent.conversationId)
    if (!room) return { success: false }
    const mine = message(room.id, VIEWER_PRINCIPAL, 0, sent.content)
    if (sent.turnId) mine.turnId = sent.turnId
    if (sent.messageId) mine.id = sent.messageId
    // The app replaces its own copy of a sent message by this.
    if (sent.clientNonce) Object.assign(mine, { clientNonce: sent.clientNonce })
    mine.createdAt = mine.updatedAt = Date.now()
    room.messages.push(mine)
    notifyFixtures()
    void wait(2_500).then(() => {
      const answer = message(room.id, room.participants[1]!, 0, 'Hi! What would you like to work on?')
      answer.createdAt = answer.updatedAt = Date.now()
      room.messages.push(answer)
      notifyFixtures()
    })
    return { success: true, conversationId: room.id, turnId: mine.turnId, messageId: mine.id }
  })
}

/** The private-thread stand-in, plus this computer and new private threads that keep their messages and get a title. */
function installDesktopApp() {
  const samples = (window as unknown as { overlayDesktop: DesktopBridge }).overlayDesktop as unknown as {
    call(method: string, input: unknown): Promise<unknown>
    on(name: string, listener: (event: never) => void): () => void
  }
  type Message = { id: string; role: string; parts: Array<{ type: string; text?: string }> }
  const threads = new Map<string, { thread: LocalThread; messages: Message[]; running: boolean }>()
  const listeners = new Map<string, Set<(event: never) => void>>()
  const emit = (name: string, event: unknown) => listeners.get(name)?.forEach((listener) => listener(event as never))
  const changed = () => emit('localThreads.threads', OWNER)
  const find = (threadId: string) => threads.get(threadId)

  async function reply(threadId: string, turnId: string) {
    const entry = find(threadId)!
    const send = (chunk: Record<string, unknown>) => emit('localThreads.chunk', { threadId, turnId, chunk })
    const text = 'Hi! I work on the Northwind product, mostly the web app, in `~/code/northwind-web`.\n\nWhat would you like to work on? For example, I could fix a bug, build a feature or review some code.'
    if (entry.thread.title === 'New thread') {
      const first = entry.messages[0]!.parts.map((part) => part.text ?? '').join(' ')
      void wait(1_200).then(() => { entry.thread = { ...entry.thread, title: titleFor(first) }; changed() })
    }
    await wait(3_000)
    send({ type: 'start' }); send({ type: 'start-step' }); send({ type: 'text-start', id: 't' })
    for (const word of text.split(/(?<= )/)) { send({ type: 'text-delta', id: 't', delta: word }); await wait(25) }
    send({ type: 'text-end', id: 't' }); send({ type: 'finish-step' }); send({ type: 'finish' })
    entry.messages = [...entry.messages, { id: `a_${turnId}`, role: 'assistant', parts: [{ type: 'text', text }] }]
    entry.running = false
    emit('localThreads.turn', { threadId, turnId, state: 'finished' })
  }

  const status = (): LocalComputerStatus => ({
    hostState: 'running', localTools: true, verificationPhrase: null, keepAvailable: true, homeDirectory: HOME,
    computerName: environment.name, environmentId: ENVIRONMENT_ID, workFolder: roots[0]!,
    permissions: { accessibility: true, screenRecording: true },
  })
  const own: Record<string, (input: never) => unknown> = {
    'localComputer.status': status,
    'localComputer.chooseFolder': () => ({ path: `${HOME}/code/northwind-api` }),
    'agentHost.status': () => ({ state: 'running', pid: 1, logTail: [] }),
    'localThreads.create': ({ threadId, agentId, folder }: { threadId: string; agentId: string; folder: string | null }) => {
      const now = Date.now()
      const thread = { id: threadId, ...OWNER, agentId, title: 'New thread', folder, model: null, createdAt: now, updatedAt: now } as unknown as LocalThread
      threads.set(threadId, { thread, messages: [], running: false })
      changed()
      return { thread }
    },
  }
  const ownThread: Record<string, (input: never) => unknown> = {
    'localThreads.get': ({ threadId }: { threadId: string }) => ({ ...find(threadId)! }),
    'localThreads.update': ({ threadId, folder }: { threadId: string; folder?: string | null }) => {
      const entry = find(threadId)!
      entry.thread = { ...entry.thread, ...(folder === undefined ? {} : { folder }) }
      return { thread: entry.thread }
    },
    'localThreads.delete': ({ threadId }: { threadId: string }) => { threads.delete(threadId); changed(); return {} },
    'localThreads.send': ({ threadId, turnId, messages }: { threadId: string; turnId: string; messages: Message[] }) => {
      Object.assign(find(threadId)!, { messages, running: true })
      void reply(threadId, turnId)
      return { turnId }
    },
  }
  const bridge = {
    handshake: async () => ({ bridgeVersion: 1, appVersion: '0.7.1', platform: 'darwin', surface: 'main', capabilities: ['window', 'localThreads', 'modelRelay', 'localComputer', 'agentHost'] }),
    call: async (method: string, input: never) => {
      if (method === 'localThreads.list') {
        const listed = await samples.call(method, input) as { threads: LocalThread[] }
        return { threads: [...[...threads.values()].map((entry) => entry.thread), ...listed.threads], running: [] }
      }
      const id = (input as { threadId?: string } | undefined)?.threadId
      const answer = own[method] ?? (id && threads.has(id) ? ownThread[method] : undefined)
      return answer ? answer(input) : samples.call(method, input)
    },
    on: (name: string, listener: (event: never) => void) => {
      const set = listeners.get(name) ?? new Set()
      listeners.set(name, set.add(listener))
      const off = samples.on(name, listener)
      return () => { set.delete(listener); off() }
    },
  }
  ;(window as unknown as { overlayDesktop: DesktopBridge }).overlayDesktop = bridge as unknown as DesktopBridge
}

export function installComposerMenuFixtures() {
  const opened = globalThis.location.hash
  for (const [agentId, id] of Object.entries(NEW)) {
    ROOMS.push(agentRoom(id, agentId, 'New thread', 0, 'idle', () => []))
    work.set(id, applyFolderChoice({ computer: { kind: 'mac', environmentId: ENVIRONMENT_ID }, folders: [] }, null))
  }
  installPrivateThreadFixtures()
  installThreadWork()
  installDesktopApp()
  // The private-thread samples open on an approval when the address is missing or unknown; this opens on a new thread.
  if (globalThis.location.hash !== opened) window.history.replaceState(null, '', `#${START}`)
}
