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
