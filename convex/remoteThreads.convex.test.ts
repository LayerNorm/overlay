import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

/** Your computers: remove, reconnect, match Chrome, and continue a thread from a browser (internal/develop/local-computer.md). */

const modules = import.meta.glob('./**/*.ts')
const secret = 'remote-secret'
const workspaceId = 'workspace-work'
const fn = (path: string, type: 'mutation' | 'query') => makeFunctionReference<typeof type>(path)
const mark = (letter: string) => letter.repeat(64)

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
afterEach(() => { vi.useRealTimers() })

async function seed() {
  const convex = convexTest(schema, modules)
  const now = Date.now()
  await convex.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'Work', slug: 'work', status: 'active', createdAt: now, updatedAt: now })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId, principalId: `p-${userId}`, role: 'member', status: 'active', joinedAt: now, updatedAt: now })
    }
    for (const [environmentId, owner, kind] of [['mac-alice', 'alice', 'local'], ['chrome-alice', 'alice', 'browser'], ['mac-bob', 'bob', 'local']] as const) {
      await ctx.db.insert('agentEnvironments', {
        environmentId, workspaceId, kind, name: environmentId, status: 'online', publicKey: `key-${owner}-${kind}`, approvedAt: now, approvedByUserId: owner,
        lastSeenAt: now, capabilities: {}, filesystemGrant: kind === 'local' ? { mode: 'selected_roots', roots: [`/Users/${owner}/Overlay Files`] } : { mode: 'none' },
        createdAt: now, updatedAt: now,
      })
      await ctx.db.insert('agentEnvironmentCredentials', {
        credentialId: `credential-${environmentId}`, workspaceId, environmentId, tokenHash: `hash-${environmentId}`, audience: 'overlay-agent-control-plane',
        methods: [], tokenNonce: 'nonce', expiresAt: now + 60_000, createdAt: now,
      })
    }
  })
  const copyId = await convex.run(ctx => ctx.db.insert('localThreadCopies', {
    workspaceId, userId: 'alice', agentId: 'atlas', localThreadId: 'private_abcdefgh', title: 'Thread', environmentId: 'mac-alice', folderMode: 'thread',
    messageCount: 0, createdAt: now, updatedAt: now,
  } as never))
  const as = (subject: string) => convex.withIdentity({ subject })
  const row = (environmentId: string) => convex.run(ctx => ctx.db.query('agentEnvironments').withIndex('by_environmentId', q => q.eq('environmentId', environmentId)).unique())
  const open = (marks: string[] = []) => as('alice').mutation(fn('agents/computers:reportOpen', 'mutation'), { workspaceId, environmentId: 'mac-alice', threadMarks: marks })
  const send = (commandId: string, input: unknown, who = 'alice') => as(who).mutation(fn('agents/remoteThreads:send', 'mutation'), { workspaceId, copyId, commandId, input })
  const claim = (commandId: string) => as('alice').mutation(fn('agents/remoteThreads:claim', 'mutation'), { workspaceId, commandId })
  const state = (who = 'alice') => as(who).query(fn('agents/remoteThreads:state', 'query'), { workspaceId, copyId })
  const waiting = (who = 'alice', environmentId = 'mac-alice') => as(who).query(fn('agents/remoteThreads:waiting', 'query'), { workspaceId, environmentId })
  return { convex, as, copyId, row, open, send, claim, state, waiting }
}

const message = { kind: 'message', id: 'message-1', text: 'Hello' }

describe('your computers', () => {
  test('only its owner removes a computer, and its credentials stop working', async () => {
    const { convex, as, row } = await seed()
    const remove = fn('agents/computers:remove', 'mutation')
    await expect(as('bob').mutation(remove, { workspaceId, environmentIds: ['mac-alice'] })).rejects.toThrow(/COMPUTER_NOT_FOUND/)
    // One that isn't theirs refuses the whole request.
    await expect(as('alice').mutation(remove, { workspaceId, environmentIds: ['mac-alice', 'mac-bob'] })).rejects.toThrow(/COMPUTER_NOT_FOUND/)
    expect((await row('mac-alice'))!.status).toBe('online')
    await as('alice').mutation(remove, { workspaceId, environmentIds: ['mac-alice', 'chrome-alice'] })
    for (const id of ['mac-alice', 'chrome-alice']) expect((await row(id))!.revokedAt).toBeTypeOf('number')
    const credentials = await convex.run(ctx => ctx.db.query('agentEnvironmentCredentials').collect())
    expect(credentials.filter(credential => credential.revokedAt).map(credential => credential.environmentId).sort()).toEqual(['chrome-alice', 'mac-alice'])
    expect((await row('mac-bob'))!.status).toBe('online')
  })

  test('a computer can still check in after it reports open, and so can the Chrome matched to it', async () => {
    const { convex, as, open } = await seed()
    await open([mark('a')])
    await as('alice').mutation(fn('agents/computers:matchBrowser', 'mutation'), { workspaceId, environmentId: 'chrome-alice', threadMarks: [mark('a')] })
    await convex.run(async ctx => {
      for (const row of await ctx.db.query('agentEnvironments').collect()) await ctx.db.patch(row._id, { replacedByEnvironmentId: 'other' })
    })
    for (const id of ['mac-alice', 'chrome-alice']) {
      const found = await convex.query(fn('agents/environmentControlPlane:findEnvironmentCredentialByServer', 'query'), { serverSecret: secret, tokenHash: `hash-${id}` })
      expect((found as unknown as { environment: { id: string } }).environment.id).toBe(id)
    }
  })

  test('Chrome is matched only to its owner’s computer with the same threads', async () => {
    const { as, row, open } = await seed()
    const match = (who: string, marks: string[], environmentId = 'chrome-alice') => as(who)
      .mutation(fn('agents/computers:matchBrowser', 'mutation'), { workspaceId, environmentId, threadMarks: marks })
    await as('bob').mutation(fn('agents/computers:reportOpen', 'mutation'), { workspaceId, environmentId: 'mac-bob', threadMarks: [mark('b')] })
    await open([mark('a')])
    await expect(match('bob', [mark('a')])).rejects.toThrow()
    expect(await match('alice', [mark('b')])).toBe(false)
    expect(await match('alice', [mark('c'), mark('a')])).toBe(true)
    expect((await row('chrome-alice'))!.computerEnvironmentId).toBe('mac-alice')
  })

  test('with no threads yet, Chrome is matched only to the one open computer that has none either', async () => {
    const { as, open } = await seed()
    const match = () => as('alice').mutation(fn('agents/computers:matchBrowser', 'mutation'), { workspaceId, environmentId: 'chrome-alice', threadMarks: [] })
    expect(await match()).toBe(false)
    await open([mark('a')])
    expect(await match()).toBe(false)
    await open([])
    expect(await match()).toBe(true)
  })

  test('the same app connecting again takes its old entry’s place and keeps its choices', async () => {
    const { convex, row, as, copyId, state } = await seed()
    const now = Date.now()
    await convex.run(async ctx => {
      const old = await ctx.db.query('agentEnvironments').withIndex('by_environmentId', q => q.eq('environmentId', 'mac-alice')).unique()
      await ctx.db.patch(old!._id, { pausedAt: 5, automationAgentIds: ['atlas'], filesystemGrant: { mode: 'selected_roots', roots: ['/Users/alice/Overlay Files', '/Users/alice/code'] } })
      const chrome = await ctx.db.query('agentEnvironments').withIndex('by_environmentId', q => q.eq('environmentId', 'chrome-alice')).unique()
      await ctx.db.patch(chrome!._id, { computerEnvironmentId: 'mac-alice' })
      await ctx.db.insert('agentEnvironments', { environmentId: 'mac-alice-2', workspaceId, kind: 'local', name: 'mac-alice', status: 'pending', publicKey: 'key-alice-local', capabilities: {}, createdAt: now, updatedAt: now })
      await ctx.db.insert('agentEnrollmentSessions', { enrollmentSessionId: 'session-2', workspaceId, createdByUserId: 'alice', codeHash: 'x', verificationPhrase: 'x', status: 'redeemed', environmentId: 'mac-alice-2', expiresAt: now + 60_000, createdAt: now, updatedAt: now })
    })
    const approved = await convex.mutation(fn('agents/environmentControlPlane:approveEnvironmentByServer', 'mutation'), {
      serverSecret: secret, workspaceId, environmentId: 'mac-alice-2', approvedByUserId: 'alice', filesystemGrant: { mode: 'selected_roots', roots: ['/Users/alice/Overlay Files'] }, now,
    })
    expect(approved).toMatchObject({ pausedAt: 5, automationAgentIds: ['atlas'], filesystemGrant: { roots: ['/Users/alice/Overlay Files', '/Users/alice/code'] } })
    expect(await row('mac-alice')).toMatchObject({ status: 'revoked', replacedByEnvironmentId: 'mac-alice-2' })
    expect((await row('chrome-alice'))!.computerEnvironmentId).toBe('mac-alice-2')
    expect((await row('mac-bob'))!.status).toBe('online')
    // A thread that names the old entry finds the computer.
    expect((await state()).computer).toMatchObject({ removed: false, off: true })
    expect(await as('alice').query(fn('agents/localThreadCopies:forThread', 'query'), { workspaceId, localThreadId: 'private_abcdefgh' }))
      .toMatchObject({ copyId, computerName: 'mac-alice' })
  })
})

describe('connecting again', () => {
  async function connectAgain(old: Array<Record<string, unknown>>) {
    const { convex, state, row } = await seed()
    const now = Date.now()
    await convex.run(async ctx => {
      const first = await ctx.db.query('agentEnvironments').withIndex('by_environmentId', q => q.eq('environmentId', 'mac-alice')).unique()
      const { _id, _creationTime, ...copy } = first!
      void _creationTime
      for (const [index, change] of old.entries()) {
        if (index === 0) await ctx.db.patch(_id, change)
        else await ctx.db.insert('agentEnvironments', { ...copy, environmentId: `mac-alice-old-${index}`, ...change } as never)
      }
      await ctx.db.insert('agentEnvironments', { environmentId: 'mac-new', workspaceId, kind: 'local', name: 'mac-alice', status: 'pending', publicKey: 'key-alice-local', capabilities: {}, createdAt: now, updatedAt: now })
      await ctx.db.insert('agentEnrollmentSessions', { enrollmentSessionId: 'session-new', workspaceId, createdByUserId: 'alice', codeHash: 'x', verificationPhrase: 'x', status: 'redeemed', environmentId: 'mac-new', expiresAt: now + 60_000, createdAt: now, updatedAt: now })
    })
    await convex.mutation(fn('agents/environmentControlPlane:approveEnvironmentByServer', 'mutation'), {
      serverSecret: secret, workspaceId, environmentId: 'mac-new', approvedByUserId: 'alice', filesystemGrant: { mode: 'selected_roots', roots: ['/Users/alice/Overlay Files'] }, now,
    })
    return { state, connected: (await row('mac-new'))! }
  }
  const folders = (...names: string[]) => ({ filesystemGrant: { mode: 'selected_roots', roots: ['/Users/alice/Overlay Files', ...names] } })

  test('keeps the folders and automations of every old entry it replaces', async () => {
    const { connected } = await connectAgain([{ ...folders('/a'), automationAgentIds: ['one'] }, { ...folders('/b'), automationAgentIds: ['two'] }, folders()])
    expect(new Set((connected.filesystemGrant as { roots: string[] }).roots)).toEqual(new Set(['/Users/alice/Overlay Files', '/a', '/b']))
    expect(connected.automationAgentIds?.sort()).toEqual(['one', 'two'])
  })

  test('takes over an entry removed to make room at the limit, but never one its owner removed', async () => {
    const limited = await connectAgain([{ ...folders('/a'), status: 'revoked', revokedAt: Date.now() - 500 }])
    expect((limited.connected.filesystemGrant as { roots: string[] }).roots).toContain('/a')
    expect((await limited.state()).computer.removed).toBe(false)
    const removed = await connectAgain([{ ...folders('/a'), status: 'revoked', revokedAt: Date.now() - 60_000 }])
    expect((removed.connected.filesystemGrant as { roots: string[] }).roots).not.toContain('/a')
  })
})

describe('continuing a thread from a browser', () => {
  test('a message runs once, shows its reply as it comes, and ends', async () => {
    const { as, open, send, claim, state, waiting } = await seed()
    await expect(send('command-1', message)).rejects.toThrow(/COMPUTER_OFFLINE/)
    await open()
    await send('command-1', message)
    await send('command-1', message)
    await expect(send('command-2', message)).rejects.toThrow(/THREAD_BUSY/)
    expect(await waiting()).toMatchObject([{ id: 'command-1', status: 'pending', localThreadId: 'private_abcdefgh', input: message }])
    expect(await claim('command-1')).toBe(true)
    expect(await claim('command-1')).toBe(false)
    await as('alice').mutation(fn('agents/remoteThreads:progress', 'mutation'), { workspaceId, commandId: 'command-1', bodies: ['{"id":"r"}'] })
    expect((await state()).command).toMatchObject({ status: 'claimed', bodies: ['{"id":"r"}'] })
    // Stop goes through while the turn runs.
    await send('command-stop', { kind: 'stop' })
    await as('alice').mutation(fn('agents/remoteThreads:finish', 'mutation'), { workspaceId, commandId: 'command-1' })
    expect((await state()).command).toBeNull()
    await send('command-3', message)
  })

  test('a computer that went away mid-turn does not block the thread for good', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { open, send, claim } = await seed()
    await open()
    await send('command-1', message)
    await claim('command-1')
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await open()
    await send('command-2', message)
  })

  test('Stop before the computer picks the message up keeps it from running', async () => {
    const { open, send, claim, state } = await seed()
    await open()
    await send('command-1', message)
    await send('command-stop', { kind: 'stop' })
    expect(await claim('command-1')).toBe(false)
    expect((await state()).command).toMatchObject({ status: 'failed', error: 'STOPPED' })
  })

  test('a turn that went well settles an older failure, and a stop is never the last turn', async () => {
    const { as, open, send, claim, state } = await seed()
    const finish = (commandId: string, result = {}) => as('alice').mutation(fn('agents/remoteThreads:finish', 'mutation'), { workspaceId, commandId, ...result })
    vi.useFakeTimers({ toFake: ['Date'] })
    await open()
    for (const [id, result] of [['command-1', { error: 'THREAD_BUSY', unsent: true }], ['command-2', {}]] as const) {
      vi.setSystemTime(Date.now() + 10)
      await send(id, message)
      await claim(id)
      await finish(id, result)
      if (id === 'command-1') expect((await state()).command).toMatchObject({ status: 'failed', input: message })
    }
    vi.setSystemTime(Date.now() + 10)
    await send('command-stop', { kind: 'stop' })
    await claim('command-stop')
    await finish('command-stop', { error: 'x' })
    expect((await state()).command).toBeNull()
  })

  test('no one else can send, read or run it', async () => {
    const { as, open, send, state, waiting } = await seed()
    await open()
    await expect(send('command-1', message, 'bob')).rejects.toThrow(/THREAD_NOT_FOUND/)
    await send('command-1', message)
    expect(await state('bob')).toBeNull()
    expect(await waiting('bob')).toEqual([])
    expect(await waiting('alice', 'mac-bob')).toEqual([])
    await expect(as('bob').mutation(fn('agents/remoteThreads:claim', 'mutation'), { workspaceId, commandId: 'command-1' })).rejects.toThrow(/COMMAND_NOT_FOUND/)
    await expect(as('bob').mutation(fn('agents/remoteThreads:setComputer', 'mutation'), { workspaceId, environmentId: 'mac-alice', localThreadIds: ['private_abcdefgh'] })).rejects.toThrow(/COMPUTER_NOT_FOUND/)
  })

  test('a computer turned off or removed after the message was sent does not run it', async () => {
    const { as, open, send, claim, state } = await seed()
    await open()
    await send('command-1', message)
    await as('alice').mutation(fn('agents/computers:setPaused', 'mutation'), { workspaceId, environmentId: 'mac-alice', paused: true })
    expect(await claim('command-1')).toBe(false)
    expect((await state()).command).toMatchObject({ status: 'failed', error: 'COMPUTER_OFF', input: message })
    await expect(send('command-2', message)).rejects.toThrow(/COMPUTER_OFF/)
    await as('alice').mutation(fn('agents/computers:remove', 'mutation'), { workspaceId, environmentIds: ['mac-alice'] })
    await expect(send('command-3', message)).rejects.toThrow(/COMPUTER_NOT_FOUND/)
  })

  test('a message nobody picked up in time never runs later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { open, send, claim, state } = await seed()
    await open()
    await send('command-1', message)
    vi.setSystemTime(Date.now() + 31_000)
    expect(await claim('command-1')).toBe(false)
    expect((await state()).command).toMatchObject({ status: 'failed', error: 'COMPUTER_OFFLINE' })
    vi.setSystemTime(Date.now() + 200_000)
    await expect(send('command-2', message)).rejects.toThrow(/COMPUTER_OFFLINE/)
  })
})

describe('MCP desktop assignments', () => {
  async function setup() {
    const { convex, as, open } = await seed()
    const alice = as('alice')
    const device = { workspaceId, environmentId: 'mac-alice' }
    const grantId = await convex.run(ctx => ctx.db.insert('mcpGrants', {
      workspaceId, userId: 'alice', kind: 'token', access: 'full', clientName: 'Assistant', refreshVersion: 0, createdAt: Date.now(),
    }))
    const server = { workspaceId, userId: 'alice', serverSecret: secret, grantId }
    const api = (name: string) => fn('mcp/localTurns:' + name, 'mutation')
    const read = (name: string) => fn('mcp/localTurns:' + name, 'query')
    const permission = { ...device, agentId: 'atlas', grantId, enabled: true }
    const list = () => convex.query(read('listByServer'), server)
    expect(await list()).toEqual([])
    await alice.mutation(api('allow'), permission)
    const [{ targetId }] = await list()
    const input = { ...server, targetId, requestId: 'request-1', message: 'Hi' }
    const sendLocal = (extra = {}) => convex.mutation(api('sendByServer'), { ...input, ...extra })
    const take = (turnId: string) => alice.mutation(api('claim'), { ...device, turnId })
    return { convex, as, open, alice, device, grantId, server, permission, api, read, sendLocal, take }
  }

  test('a device claims once, returns only the turn result and accepts a single follow-up', async () => {
    const { convex, open, alice, device, server, api, read, sendLocal, take } = await setup()
    await open()
    const receipt = await sendLocal()
    expect(await sendLocal()).toEqual(receipt)
    await expect(sendLocal({ message: 'different' })).rejects.toThrow('REQUEST_CONFLICT')
    const [command] = await alice.query(read('waiting'), device)
    expect(command).toMatchObject({ create: true, id: receipt.turnId, agentId: 'atlas' })
    expect(command.localThreadId).toMatch(/^private_[a-f0-9]{24}$/)
    expect(await take(receipt.turnId)).toBe(true)
    expect(await take(receipt.turnId)).toBe(false)
    expect((await sendLocal()).status).toBe('running')
    await alice.mutation(api('report'), { ...device, turnId: receipt.turnId, outcome: 'done', result: 'Hi there' })
    const result = await convex.query(read('readByServer'), { ...server, turnId: receipt.turnId })
    expect(result).toEqual({ status: 'done', result: 'Hi there', turnId: receipt.turnId })
    await sendLocal({ previous: receipt.turnId, requestId: 'request-2' })
    await expect(sendLocal({ previous: receipt.turnId, requestId: 'request-3' })).rejects.toThrow('STALE_TURN')
    expect(await alice.query(read('waiting'), device)).toMatchObject([{ create: false, localThreadId: command.localThreadId }])
  })

  test('offline, paused and unclaimed requests cannot trigger a late execution', async () => {
    const { open, alice, device, sendLocal, take } = await setup()
    await expect(sendLocal()).rejects.toThrow('COMPUTER_OFFLINE')
    await open()
    const { turnId } = await sendLocal()
    await alice.mutation(fn('agents/computers:setPaused', 'mutation'), { ...device, paused: true })
    expect(await take(turnId)).toBe(false)
    await expect(sendLocal({ requestId: 'request-2' })).rejects.toThrow('COMPUTER_OFF')
    await alice.mutation(fn('agents/computers:setPaused', 'mutation'), { ...device, paused: false })
    const next = await sendLocal({ requestId: 'request-3' })
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 31_000)
    expect(await take(next.turnId)).toBe(false)
    expect((await sendLocal({ requestId: 'request-3' })).status).toBe('expired')
  })

  test('a target is bound to the owner, workspace, grant and exact computer', async () => {
    const { convex, as, open, alice, device, server, permission, api, read, sendLocal, take } = await setup()
    await open()
    await expect(sendLocal({ userId: 'bob' })).rejects.toThrow('LOCAL_ACCESS_DENIED')
    await expect(sendLocal({ workspaceId: 'other' })).rejects.toThrow('LOCAL_ACCESS_DENIED')
    await expect(as('bob').mutation(api('allow'), permission)).rejects.toThrow('LOCAL_ACCESS_DENIED')
    const { turnId } = await sendLocal()
    await expect(alice.mutation(api('claim'), { ...device, environmentId: 'mac-bob', turnId })).rejects.toThrow('LOCAL_ACCESS_DENIED')
    expect(await as('bob').query(read('waiting'), device)).toEqual([])
    await alice.mutation(api('allow'), { ...permission, enabled: false })
    await expect(take(turnId)).rejects.toThrow('LOCAL_ACCESS_DENIED')
    await expect(convex.query(read('readByServer'), { ...server, turnId })).rejects.toThrow('LOCAL_ACCESS_DENIED')
    await alice.mutation(api('allow'), permission)
    await expect(take(turnId)).rejects.toThrow('LOCAL_ACCESS_DENIED')
  })

  test('running and pending work share a five-turn device budget', async () => {
    const { open, sendLocal, take } = await setup()
    await open()
    for (let i = 0; i < 5; i++) {
      const { turnId } = await sendLocal({ requestId: 'request-' + i })
      if (i < 4) expect(await take(turnId)).toBe(true)
    }
    await expect(sendLocal({ requestId: 'request-6' })).rejects.toThrow('COMPUTER_BUSY')
  })

  test('an expired follow-up can be replaced without changing the completed parent', async () => {
    const { open, alice, device, api, sendLocal, take } = await setup()
    await open()
    const { turnId } = await sendLocal()
    expect(await take(turnId)).toBe(true)
    await alice.mutation(api('report'), { ...device, turnId, outcome: 'done', result: 'First' })
    const missed = await sendLocal({ previous: turnId, requestId: 'missed-1' })
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 31_000)
    const replacement = await sendLocal({ previous: turnId, requestId: 'replace-1' })
    expect(await take(missed.turnId)).toBe(false)
    expect(await take(replacement.turnId)).toBe(true)
  })

  test('older permissions remain visible after other grants rotate', async () => {
    const { convex, alice, read, device, grantId } = await setup()
    await convex.run(async ctx => {
      for (let i = 0; i < 101; i++) await ctx.db.insert('mcpGrants', {
        workspaceId, userId: 'alice', kind: 'token', access: 'full', clientName: 'Old',
        refreshVersion: 0, createdAt: Date.now(), revokedAt: Date.now(),
      })
    })
    expect(await alice.query(read('permissions'), device)).toMatchObject([{ id: grantId, agents: ['atlas'] }])
  })

  test('hourly cleanup schedules the remainder of a large expired batch', async () => {
    const { convex, grantId, open, sendLocal } = await setup()
    await open()
    const { turnId } = await sendLocal()
    await convex.run(async ctx => {
      const row = await ctx.db.get('mcpLocalTurns', turnId)
      if (!row) throw new Error('Missing request')
      for (let i = 0; i < 100; i++) await ctx.db.insert('mcpLocalTurns', {
        workspaceId, userId: row.userId, environmentId: row.environmentId, threadId: row.threadId, targetId: row.targetId,
        grantId, requestId: 'old-' + i, status: 'done', message: 'Hi', updatedAt: row.updatedAt,
      })
    })
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 86_401_000)
    await convex.mutation(fn('mcp/localTurns:cleanup', 'mutation'), {})
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await convex.run(ctx => ctx.db.query('mcpLocalTurns').withIndex('by_request', q => q.eq('grantId', grantId)).first())).toBeNull()
  })

  test('revocation after enqueue blocks dispatch', async () => {
    const { convex, grantId, open, sendLocal, take } = await setup()
    await open()
    const { turnId } = await sendLocal()
    await convex.run(ctx => ctx.db.patch(grantId, { revokedAt: Date.now() }))
    await expect(take(turnId)).rejects.toThrow('LOCAL_ACCESS_DENIED')
    await expect(sendLocal()).rejects.toThrow('LOCAL_ACCESS_DENIED')
  })
})
