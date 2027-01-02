import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { COMPUTER_USE_UNTRUSTED } from '@layernorm/overlay-agent-bridge-protocol'
import type { LocalToolCall, LocalToolOutcome, LocalToolRequest } from '@layernorm/overlay-agent-bridge-protocol'
import type { AgentEnvironment } from '@overlay/workspace-contracts'
import { LocalToolExecutor, LocalToolLoop, type LocalToolsOptions } from '../../../../packages/overlay-agent-host/src/local-tools'
import { ComputerUse } from '../../../../packages/overlay-agent-host/src/computer-use'
import { getOverlayServerContext } from '@/server/bootstrap'
import { ComputerServiceError } from '@/server/computers/ComputerService'
import { ComputerDesktopDriverError, runBrowserAction, runComputerDriverCommand } from '@/server/computers/ComputerDesktopDriver'
import { executeComputerExec, executeComputerListFiles, executeComputerReadFile, executeComputerTerminal, executeComputerUse, executeComputerWriteFile, localComputerUnavailableMessage } from '@/server/tools/tools/overlay-executes'
import { isCompleteListing, listingScript, parseListing } from '@/server/agents/thread-work/folder-copy'
import { LocalComputerError, LocalComputerService, type LocalToolCallRepository } from './LocalComputerService'
import { LocalHostSandboxInstance } from './LocalHostSandboxInstance'

/** Same rules as convex/agents/localToolCalls.ts, in memory. */
class MemoryRepository implements LocalToolCallRepository {
  calls = new Map<string, { workspaceId: string; environmentId: string; request: LocalToolRequest; status: string; deadlineAt: number; createdAt: number; outcome?: LocalToolOutcome }>()
  async enqueue(input: Parameters<LocalToolCallRepository['enqueue']>[0]) {
    this.calls.set(input.callId, { workspaceId: input.workspaceId, environmentId: input.environmentId, request: input.request, status: 'pending', deadlineAt: input.deadlineAt, createdAt: input.now })
  }
  async claim(input: Parameters<LocalToolCallRepository['claim']>[0]) {
    const claimed: Array<Omit<LocalToolCall, 'protocolVersion'>> = []
    for (const [callId, call] of this.calls) {
      if (call.status !== 'pending' || call.environmentId !== input.environmentId) continue
      if (call.deadlineAt <= input.now) { call.status = 'expired'; continue }
      call.status = 'claimed'
      claimed.push({ callId, workspaceId: call.workspaceId, environmentId: call.environmentId, issuedAt: call.createdAt, deadlineAt: call.deadlineAt, request: call.request })
    }
    return claimed
  }
  async complete(input: Parameters<LocalToolCallRepository['complete']>[0]) {
    const call = this.calls.get(input.callId)
    if (!call || call.status !== 'claimed') return { accepted: call?.status === 'completed' }
    call.status = 'completed'; call.outcome = input.outcome
    return { accepted: true }
  }
  async get(input: Parameters<LocalToolCallRepository['get']>[0]) {
    const call = this.calls.get(input.callId)
    return call ? { status: call.status, ...(call.outcome ? { outcome: call.outcome } : {}) } : null
  }
  async expire(input: Parameters<LocalToolCallRepository['expire']>[0]) {
    const call = this.calls.get(input.callId)
    if (!call) return null
    if (call.status === 'pending' || call.status === 'claimed') call.status = 'expired'
    return { status: call.status, ...(call.outcome ? { outcome: call.outcome } : {}) }
  }
}

function macEnvironment(overrides: Partial<AgentEnvironment> = {}): AgentEnvironment {
  return {
    id: 'env-mac', workspaceId: 'ws-1', kind: 'local', name: 'Dev MacBook', status: 'online', approvedByUserId: 'user-1',
    approvedAt: 1, lastSeenAt: Date.now(), createdAt: 1, updatedAt: 1,
    capabilities: { localTools: { version: 1, os: 'linux', features: ['exec', 'files', 'terminal'], homeDirectory: '/home/dev' } },
    ...overrides,
  }
}

/** A real host executor answering through the same service methods the host routes call. */
async function connectedMac(environments: AgentEnvironment[] = [macEnvironment()], host: Partial<LocalToolsOptions> = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-local-computer-')))
  const root = join(base, 'project')
  await mkdir(root)
  const repository = new MemoryRepository()
  const service = new LocalComputerService({ repository, listEnvironments: async () => environments, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))) })
  const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [root] }), platform: 'linux', ...host })
  const controller = new AbortController()
  const loop = new LocalToolLoop({
    pollLocalToolCalls: async ({ waitMs }) => ({ calls: await service.pollForHost({ workspaceId: 'ws-1', environmentId: 'env-mac', waitMs: Math.min(waitMs, 200), signal: controller.signal }) }),
    submitLocalToolResult: async (result) => { await service.submitFromHost({ workspaceId: 'ws-1', environmentId: 'env-mac', body: result }) },
  }, executor).run(controller.signal)
  return {
    root, service, repository,
    async close() { controller.abort(); await loop; await rm(base, { recursive: true, force: true }) },
  }
}

test('a Computer tool call reaches the Mac through the host channel and comes back', async () => {
  const mac = await connectedMac()
  try {
    const computer = await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' })
    assert.ok(computer)
    const instance = new LocalHostSandboxInstance(computer, mac.service, { userId: 'user-1', toolName: 'computer_exec' })
    const run = await (await instance.runCommand({ command: 'echo hello from the mac && pwd', timeoutMs: 10_000 })).wait()
    assert.equal(run.exitCode, 0)
    assert.equal(run.stdout, `hello from the mac\n${mac.root}\n`)
    await instance.writeFiles([{ path: 'notes/plan.md', contents: new TextEncoder().encode('# Plan\n') }])
    assert.equal(await readFile(join(mac.root, 'notes/plan.md'), 'utf8'), '# Plan\n')
    assert.equal(new TextDecoder().decode((await instance.readFile('notes/plan.md'))!), '# Plan\n')
    assert.equal(await instance.readFile('notes/missing.md'), null)
    assert.deepEqual((await instance.listFiles('notes')).map((entry) => entry.kind), ['file'])
    const started = await runComputerDriverCommand(instance, 'terminal_start', { command: 'echo terminal-ok' }, { requireDesktop: false })
    let output = ''
    for (let attempt = 0; attempt < 50 && !output.includes('terminal-ok'); attempt++) {
      output = String((await runComputerDriverCommand(instance, 'terminal_read', { id: started.id }, { requireDesktop: false })).output)
    }
    assert.match(output, /terminal-ok/)
    await assert.rejects(instance.readFile('/etc/hosts'), (error: unknown) => error instanceof LocalComputerError && error.code === 'outside_approved_folders')
    assert.ok([...mac.repository.calls.values()].every((call) => call.status === 'completed'))
  } finally { await mac.close() }
})

test('an older host refuses edits and typed input before anything is sent, and never reads part of a file as all of it', async () => {
  const mac = await connectedMac()
  try {
    const computer = (await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
    const old = new LocalHostSandboxInstance(computer, mac.service, { userId: 'user-1', toolName: 'computer_edit_file' })
    const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected
    const contents = new TextEncoder().encode('new')
    const expectedRevision = createHash('sha256').update('old').digest('hex')
    const path = join(mac.root, 'a.txt')
    await writeFile(path, 'old')
    await assert.rejects(old.replaceFile({ path, contents, expectedRevision }), code('edit_unsupported'))
    for (const [command, args] of [['terminal_start', { command: 'cat', interactive: true }], ['terminal_write', { id: 't-0123456789ab', text: 'x', inputOffset: 0 }]] as const) {
      await assert.rejects(runComputerDriverCommand(old, command, args, { requireDesktop: false }), code('terminal_input_unsupported'))
    }
    assert.equal(mac.repository.calls.size, 0)

    const updated = new LocalHostSandboxInstance(
      { ...computer, capability: { ...computer.capability, features: [...computer.capability.features, 'file_replace', 'terminal_input'] } },
      mac.service, { userId: 'user-1', toolName: 'computer_edit_file' },
    )
    await updated.replaceFile({ path, contents, expectedRevision })
    assert.equal(await readFile(path, 'utf8'), 'new')
    await assert.rejects(updated.replaceFile({ path, contents, expectedRevision }), code('stale_revision'))
    const { id } = await runComputerDriverCommand(updated, 'terminal_start', { command: 'read x; echo "got $x"', interactive: true }, { requireDesktop: false })
    await runComputerDriverCommand(updated, 'terminal_write', { id, text: 'hi\n', inputOffset: 0 }, { requireDesktop: false })
    const read = await runComputerDriverCommand(updated, 'terminal_read', { id, waitMs: 5_000 }, { requireDesktop: false })
    assert.equal(read.output, 'got hi\n')

    await writeFile(path, 'x'.repeat(513 * 1024))
    const part = (await updated.readFilePart(path))!
    assert.deepEqual([part.bytes.length, part.totalBytes], [512 * 1024, 513 * 1024])
    await assert.rejects(updated.readFile(path), code('file_too_large'))
  } finally { await mac.close() }
})

test('only a host that can shorten output is asked to, and the server shortens the rest', async () => {
  const mac = await connectedMac()
  try {
    const computer = (await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
    const run = { command: `head -c 5000 /dev/zero | tr '\\0' x`, timeoutMs: 10_000, maxOutputChars: 2_000 }
    const sent = () => [...mac.repository.calls.values()].at(-1)!.request as Record<string, unknown>
    const old = new LocalHostSandboxInstance(computer, mac.service, { userId: 'user-1', toolName: 'computer_exec' })
    assert.equal((await old.exec(run)).stdout.length, 5_000)
    assert.equal('maxOutputChars' in sent(), false)
    const updated = new LocalHostSandboxInstance(
      { ...computer, capability: { ...computer.capability, features: [...computer.capability.features, 'exec_output'] } },
      mac.service, { userId: 'user-1', toolName: 'computer_exec' },
    )
    const limited = await updated.exec(run)
    assert.equal(sent().maxOutputChars, 2_000)
    assert.equal(limited.stdout.length, 2_000)
    const log = await updated.readFile(limited.outputPath!)
    assert.equal(log?.length, 5_000)
  } finally { await mac.close() }
})

test('a folder listing longer than agents see still arrives whole, or says that it did not', async () => {
  const mac = await connectedMac()
  try {
    const computer = (await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
    const features = [...computer.capability.features, 'exec_output' as const]
    const instance = new LocalHostSandboxInstance({ ...computer, capability: { ...computer.capability, features } }, mac.service, { userId: 'user-1', toolName: 'computer_exec' })
    const run = async (script: string) =>
      await (await instance.runCommand({ command: 'sh', args: ['-c', script], cwd: mac.root, timeoutMs: 60_000 })).wait()
    const names = Array.from({ length: 300 }, (_, n) => `${String(n).padStart(3, '0')}-${'long name '.repeat(10)}.txt`)
    await Promise.all(names.map(name => writeFile(join(mac.root, name), 'x')))
    const listed = await run(listingScript())
    assert.ok(listed.stdout.length > 40_000)
    assert.equal(isCompleteListing(listed), true)
    assert.deepEqual([...parseListing(listed.stdout).keys()].sort(), names)

    const cut = await run(`head -c 300000 /dev/zero | tr '\\0' x; ${listingScript()}`)
    assert.equal(cut.truncated, true)
    assert.equal(isCompleteListing(cut), false)
  } finally { await mac.close() }
})

test('an older Mac host is never sent a browser debugging action, or started for one', async () => {
  const mac = await connectedMac()
  try {
    const computer = (await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
    const features = computer.capability.features.filter(feature => feature !== 'browser_debug')
    const old = new LocalHostSandboxInstance({ ...computer, capability: { ...computer.capability, features } },
      mac.service, { userId: 'user-1', toolName: 'computer_browser' })
    for (const action of ['console', 'network', 'viewport']) {
      await assert.rejects(runBrowserAction(old, action), (error: unknown) => error instanceof ComputerDesktopDriverError
        && error.code === 'browser_debug_unsupported' && /update Overlay Desktop/.test(error.message))
      await assert.rejects(old.driver('browser', { action }), /update Overlay Desktop/)
    }
    assert.equal(mac.repository.calls.size, 0)
  } finally { await mac.close() }
})

test('only the approving user, an online machine and a local-tools host count as the user\'s Mac', async () => {
  const service = (environments: AgentEnvironment[]) => new LocalComputerService({ repository: new MemoryRepository(), listEnvironments: async () => environments })
  assert.equal(await service([macEnvironment({ approvedByUserId: 'someone-else' })]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal(await service([macEnvironment({ lastSeenAt: Date.now() - 10 * 60_000 })]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal(await service([macEnvironment({ capabilities: {} })]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal(await service([macEnvironment({ kind: 'vps' })]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal(await service([macEnvironment({ status: 'revoked', revokedAt: 2 })]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal((await service([macEnvironment()]).findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))?.name, 'Dev MacBook')
})

test('an unusable Mac reports why, so the agent can tell the user what to turn on', async () => {
  const now = Date.UTC(2026, 10, 23, 12)
  const reason = (environments: AgentEnvironment[]) => new LocalComputerService({ repository: new MemoryRepository(), listEnvironments: async () => environments, now: () => now })
    .unavailableReason({ workspaceId: 'ws-1', userId: 'user-1' })
  const twoDaysAgo = now - 2 * 24 * 60 * 60_000
  assert.deepEqual(await reason([macEnvironment({ lastSeenAt: twoDaysAgo })]), { kind: 'offline', name: 'Dev MacBook', lastSeenAt: twoDaysAgo })
  assert.deepEqual(await reason([macEnvironment({ lastSeenAt: now, capabilities: {} })]), { kind: 'computer_control_off', name: 'Dev MacBook' })
  assert.deepEqual(await reason([macEnvironment({ approvedByUserId: 'someone-else' })]), { kind: 'not_set_up' })
  assert.deepEqual(await reason([macEnvironment({ status: 'revoked', revokedAt: 2 })]), { kind: 'not_set_up' })
  assert.deepEqual(await reason([]), { kind: 'not_set_up' })

  const message = localComputerUnavailableMessage({ kind: 'offline', name: 'Dev MacBook', lastSeenAt: twoDaysAgo }, now)
  assert.match(message, /"Dev MacBook" is offline: it last checked in with Overlay 2 days ago/)
  assert.match(message, /Settings → Desktop → This computer/)
  assert.match(message, /Let agents run threads on this computer/)
  assert.doesNotMatch(message, /Keep this computer available/)
  assert.match(message, /Do not retry with target "local"/)
  assert.match(message, /Computer panel in Overlay shows the cloud Computer/)
})

test('a Mac that never answers fails the call with a clear message and expires it', async () => {
  let clock = 0
  const repository = new MemoryRepository()
  const service = new LocalComputerService({ repository, listEnvironments: async () => [macEnvironment({ lastSeenAt: 0 })], now: () => clock, sleep: async (ms) => { clock += ms } })
  const computer = await service.findForUser({ workspaceId: 'ws-1', userId: 'user-1', includeOffline: true })
  await assert.rejects(service.execute({ computer: computer!, userId: 'user-1', toolName: 'computer_exec', request: { kind: 'exec', command: 'ls', timeoutMs: 5_000 }, actionTimeoutMs: 5_000 }),
    (error: unknown) => error instanceof LocalComputerError && error.code === 'local_computer_unreachable' && /did not answer/.test(error.message))
  assert.equal([...repository.calls.values()][0]?.status, 'expired')
})

function serverContext() {
  const previous = process.env.NEXT_PHASE
  process.env.NEXT_PHASE = 'phase-production-build'
  try { return getOverlayServerContext() } finally {
    if (previous === undefined) delete process.env.NEXT_PHASE
    else process.env.NEXT_PHASE = previous
  }
}

test('computer tools fall back to the user\'s Mac without a cloud Computer, honor an explicit target and keep automations off the Mac', async () => {
  const mac = await connectedMac()
  const context = serverContext()
  const original = { computerService: context.computerService, workspaceService: context.workspaceService, localComputerService: context.localComputerService }
  let cloudLookups = 0
  context.workspaceService = { ...original.workspaceService, listForUser: async () => [{ workspace: { id: 'ws-1' }, principal: { id: 'p-1' }, membership: { role: 'member' } }] } as unknown as typeof context.workspaceService
  context.computerService = { ...original.computerService, getForOwner: async () => { cloudLookups++; throw new ComputerServiceError('not_found', 'Computer not found', 404) } } as unknown as typeof context.computerService
  context.localComputerService = mac.service
  const options = { userId: 'user-1', workspaceId: 'ws-1', computerApprovalContext: 'work' as const }
  try {
    const written = await executeComputerWriteFile(options, { path: 'hello.txt', contents: 'one\ntwo\n' })
    assert.deepEqual({ ...written, path: undefined }, { success: true, path: undefined, bytes: 8, created: true, linesAdded: 2, linesRemoved: 0, computerId: 'local:env-mac' })
    const exec = await executeComputerExec(options, { command: 'cat hello.txt' })
    assert.equal(exec.success, true)
    assert.equal((exec as { stdout: string }).stdout, 'one\ntwo\n')
    assert.equal((exec as { computerName?: string }).computerName, 'Dev MacBook')
    const listed = await executeComputerListFiles(options, { path: mac.root, target: 'local' })
    assert.equal(listed.success, true)
    assert.equal(cloudLookups, 2, 'an explicit local target skips the cloud lookup')
    const read = await executeComputerReadFile(options, { path: 'hello.txt', target: 'local' })
    assert.equal((read as { contents?: string }).contents, 'one\ntwo\n')
    const terminal = await executeComputerTerminal(options, { action: 'list', target: 'local' })
    assert.equal(terminal.success, true)
    const cloudOnly = await executeComputerExec(options, { command: 'ls', target: 'cloud' })
    assert.equal(cloudOnly.success, false)
    const automation = await executeComputerExec({ ...options, computerApprovalContext: 'automation' }, { command: 'ls', target: 'local' })
    assert.deepEqual(automation, { success: false, error: "Automations cannot use the user's computer. Use the cloud Computer instead." })
    const other = await executeComputerExec({ ...options, userId: 'someone-else' }, { command: 'ls', target: 'local' })
    assert.equal(other.success, false)
    assert.match(String((other as { error: string }).error), /not connected/)
  } finally {
    Object.assign(context, original)
    await mac.close()
  }
})

/** A fake Mac helper, so these tests never touch the real screen. */
function fakeHelper() {
  const acted: unknown[] = []
  return {
    acted,
    onEvent() {}, stop() {},
    async call(method: string, args: Record<string, unknown> = {}) {
      const window = { id: 7, app: 'Mail', title: 'New Message', width: 800, height: 600, onScreen: true, others: [] }
      if (method === 'find') return window
      if (method === 'look') return { window, nodes: [{ depth: 1, role: 'button', name: 'Send', ref: 'e1' }], hidden: 0, cut: false }
      if (method === 'act') { acted.push(args.action); return { method: 'control', changed: true } }
      return {}
    },
  }
}

test('computer_use works an app on the Mac, holds risky clicks, and stays off it in rooms and automations', async () => {
  const helper = fakeHelper()
  const stateDirectory = await mkdtemp(join(tmpdir(), 'overlay-cloud-use-'))
  const environment = macEnvironment({ capabilities: { localTools: { version: 1, os: 'darwin', features: ['exec', 'files', 'terminal', 'computer_use'], homeDirectory: '/Users/dev' } } })
  const mac = await connectedMac([environment], { platform: 'darwin', computerUse: new ComputerUse({ stateDirectory, helper }) })
  const context = serverContext()
  const original = { computerService: context.computerService, workspaceService: context.workspaceService, localComputerService: context.localComputerService }
  context.workspaceService = { ...original.workspaceService, listForUser: async () => [{ workspace: { id: 'ws-1' }, principal: { id: 'p-1' }, membership: { role: 'member' } }] } as unknown as typeof context.workspaceService
  context.computerService = { ...original.computerService, getForOwner: async () => { throw new ComputerServiceError('not_found', 'Computer not found', 404) } } as unknown as typeof context.computerService
  context.localComputerService = mac.service
  const options = { userId: 'user-1', workspaceId: 'ws-1', turnId: 'turn-1', computerApprovalContext: 'work' as const }
  try {
    const look = await executeComputerUse(options, { app: 'Mail' }) as Record<string, unknown>
    assert.equal(look.success, true)
    assert.ok(String(look.text).startsWith(COMPUTER_USE_UNTRUSTED))
    assert.match(String(look.text), /button "Send" e1/)
    assert.equal(look.computerId, 'local:env-mac')

    const click = { app: 'Mail', actions: [{ do: 'click' as const, ref: 'e1' }] }
    const held = await executeComputerUse(options, click) as Record<string, unknown>
    assert.equal(held.success, false)
    assert.equal(held.error, 'approval_required')
    assert.equal(helper.acted.length, 0)
    assert.equal((await executeComputerUse(options, { ...click, confirm: true })).success, true)
    assert.equal((await executeComputerUse({ ...options, approvalMode: 'auto' }, click)).success, true)
    assert.equal(helper.acted.length, 2)

    const automation = await executeComputerUse({ ...options, computerApprovalContext: 'automation' }, { app: 'Mail', target: 'local' })
    assert.deepEqual(automation, { success: false, error: "Automations cannot use the user's computer. Use the cloud Computer instead." })
    const room = await executeComputerUse({ ...options, sharedRoom: true, agentId: 'agent-1' }, { app: 'Mail', target: 'local' })
    assert.equal(room.success, false)
    assert.equal(helper.acted.length, 2)
  } finally {
    Object.assign(context, original)
    await mac.close()
    await rm(stateDirectory, { recursive: true, force: true })
  }
})

test('an older Mac host is never sent computer_use', async () => {
  const mac = await connectedMac([macEnvironment({ capabilities: { localTools: { version: 1, os: 'darwin', features: ['exec', 'files', 'browser', 'screenshot', 'input', 'desktop_ui'], homeDirectory: '/Users/dev' } } })])
  try {
    const computer = (await mac.service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
    const old = new LocalHostSandboxInstance(computer, mac.service, { userId: 'user-1', toolName: 'computer_use' })
    await assert.rejects(runComputerDriverCommand(old, 'use', { app: 'Finder' }), (error: unknown) => error instanceof ComputerDesktopDriverError
      && error.code === 'computer_use_unsupported' && /update Overlay Desktop/.test(error.message))
    assert.equal(mac.repository.calls.size, 0)
  } finally { await mac.close() }
})

test('with signals, a call reaches the Mac and its answer comes back without waiting for a check', async () => {
  const repository = new MemoryRepository()
  const answered = new Map<string, () => void>(), waiting = new Set<() => void>()
  const service = new LocalComputerService({
    repository, listEnvironments: async () => [macEnvironment()],
    // A check by itself never comes, so only the signals can finish this.
    sleep: () => new Promise(() => {}),
    signals: {
      watchCall: ({ callId }, heard) => { answered.set(callId, () => heard({ status: 'completed', outcome: repository.calls.get(callId)!.outcome! })); return () => { answered.delete(callId) } },
      watchPending: (_, heard) => { waiting.add(heard); return () => { waiting.delete(heard) } },
    },
  })
  const computer = (await service.findForUser({ workspaceId: 'ws-1', userId: 'user-1' }))!
  const polled = service.pollForHost({ workspaceId: 'ws-1', environmentId: 'env-mac', waitMs: 20_000 })
  const result = service.execute({ computer, userId: 'user-1', toolName: 'computer_exec', request: { kind: 'exec', command: 'ls', timeoutMs: 5_000 }, actionTimeoutMs: 5_000 })
  while (!repository.calls.size || !waiting.size) await new Promise(resolve => setImmediate(resolve))
  for (const ring of waiting) ring()
  const [call] = await polled
  assert.ok(call)
  assert.equal(waiting.size, 0, 'a finished request stops listening')
  repository.calls.get(call.callId)!.status = 'completed'
  repository.calls.get(call.callId)!.outcome = { ok: true, result: { exitCode: 0 } }
  while (!answered.has(call.callId)) await new Promise(resolve => setImmediate(resolve))
  answered.get(call.callId)!()
  assert.deepEqual(await result, { exitCode: 0 })
  assert.equal(answered.size, 0)
})

test('a recently seen Mac gets a short grace period to reconnect before it counts as offline', async () => {
  let now = Date.UTC(2026, 11, 12, 12)
  let environments = [macEnvironment({ lastSeenAt: now - 60_000 })]
  const service = new LocalComputerService({
    repository: new MemoryRepository(),
    listEnvironments: async () => environments,
    now: () => now,
    sleep: async (ms) => {
      now += ms
      // The desktop app restarts its host and checks in a few seconds later.
      if (now >= Date.UTC(2026, 11, 12, 12) + 4_000) environments = [macEnvironment({ lastSeenAt: now })]
    },
  })
  assert.equal((await service.findForUserWithGrace({ workspaceId: 'ws-1', userId: 'user-1' }))?.name, 'Dev MacBook')

  const start = now
  environments = [macEnvironment({ lastSeenAt: now - 60_000 })]
  const silent = new LocalComputerService({ repository: new MemoryRepository(), listEnvironments: async () => environments, now: () => now, sleep: async (ms) => { now += ms } })
  assert.equal(await silent.findForUserWithGrace({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.ok(now - start <= 15_000 + 2_000, 'it gives up after the grace period')

  const longGone = now
  environments = [macEnvironment({ lastSeenAt: now - 2 * 24 * 60 * 60_000 })]
  assert.equal(await silent.findForUserWithGrace({ workspaceId: 'ws-1', userId: 'user-1' }), null)
  assert.equal(now, longGone, 'a Mac gone for days fails at once')
})
