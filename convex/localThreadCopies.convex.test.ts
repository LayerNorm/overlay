import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import type { Id } from './_generated/dataModel'

/** Synced threads from a person's computer (internal/develop/private-threads.md, Sync). */

const modules = import.meta.glob('./**/*.ts')
const secret = 'copies-secret'
const now = 1_900_000_000_000
const workspaceId = 'workspace-work'
const fn = (path: string, type: 'mutation' | 'query') => makeFunctionReference<typeof type>(path)

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })

async function seed() {
  const convex = convexTest(schema, modules)
  const ids = await convex.run(async (ctx) => {
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'Work', slug: 'work', status: 'active', createdAt: now, updatedAt: now })
    for (const [userId, principalId] of [['alice', 'p-alice'], ['bob', 'p-bob']]) {
      await ctx.db.insert('workspacePrincipals', { principalId, workspaceId, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${principalId}`, workspaceId, principalId, role: 'member', status: 'active', joinedAt: now, updatedAt: now })
    }
    await ctx.db.insert('workspacePrincipals', { principalId: 'p-agent', workspaceId, type: 'agent', agentId: 'atlas', displayName: 'Atlas', createdAt: now, updatedAt: now })
    await ctx.db.insert('workspaceAgentDefinitions', {
      agentId: 'atlas', workspaceId, principalId: 'p-agent', name: 'Atlas', instructions: 'x', harness: 'overlay', visibility: 'workspace',
      modelId: 'm', allowedToolIds: [], invocationPolicy: 'mention', createdByPrincipalId: 'p-alice', createdAt: now, updatedAt: now,
    } as never)
    for (const [environmentId, owner] of [['mac-alice', 'alice'], ['mac-bob', 'bob']]) {
      await ctx.db.insert('agentEnvironments', {
        environmentId, workspaceId, kind: 'local', name: `${owner}'s Mac`, status: 'online', approvedAt: now, approvedByUserId: owner,
        lastSeenAt: now, capabilities: {}, filesystemGrant: { mode: 'selected_roots', roots: [`/Users/${owner}/code`] }, createdAt: now, updatedAt: now,
      } as never)
    }
    const conversationId = await ctx.db.insert('conversations', {
      userId: 'alice', workspaceId, conversationType: 'dm', title: 'Thread', agentId: 'atlas', lastModified: now, createdAt: now,
      lastMode: 'act', askModelIds: [], actModelId: 'm',
    } as never)
    for (const [principalId, principalType] of [['p-alice', 'human'], ['p-bob', 'human'], ['p-agent', 'agent']]) {
      await ctx.db.insert('conversationParticipants', {
        conversationId, workspaceId, principalId, principalType, role: 'member', status: 'active', notificationLevel: 'all', joinedAt: now, updatedAt: now,
      } as never)
    }
    const folderId = await ctx.db.insert('files', {
      userId: 'alice', workspaceId, scope: 'workspace', name: 'Launch', type: 'folder', kind: 'folder', createdAt: now, updatedAt: now,
    })
    const privateFolder = await ctx.db.insert('files', {
      userId: 'bob', workspaceId, scope: 'personal', name: 'Bob only', type: 'folder', kind: 'folder', createdAt: now, updatedAt: now,
    })
    await ctx.db.insert('files', { userId: 'alice', workspaceId, scope: 'workspace', name: 'Plan', type: 'file', kind: 'note', parentId: folderId, content: '# Plan', createdAt: now, updatedAt: now })
    return { conversationId, folderId, privateFolder }
  })
  const as = (subject: string) => convex.withIdentity({ subject })
  const args = { workspaceId, agentId: 'atlas', conversationId: ids.conversationId as Id<'conversations'> }
  return { convex, as, args, ...ids }
}

describe('synced thread copies', () => {
  test('only the person who synced a thread can read it, and turning Sync off deletes it', async () => {
    const { convex, as } = await seed()
    const start = fn('agents/localThreadCopies:start', 'mutation')
    const append = fn('agents/localThreadCopies:append', 'mutation')
    const forThread = fn('agents/localThreadCopies:forThread', 'query')
    const list = fn('agents/localThreadCopies:list', 'query')
    const stop = fn('agents/localThreadCopies:stop', 'mutation')
    await expect(as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_1', title: 'T', environmentId: 'mac-bob', folderMode: 'thread' }))
      .rejects.toThrow(/COMPUTER_NOT_FOUND/)
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_1', title: 'T', environmentId: 'mac-alice', folderMode: 'thread' })
    const body = (id: string, text: string) => JSON.stringify({ id, role: 'user', parts: [{ type: 'text', text }] })
    await as('alice').mutation(append, { workspaceId, copyId, messages: [{ position: 0, messageId: 'm1', body: body('m1', 'Hi') }, { position: 1, messageId: 'm2', body: body('m2', 'Yo') }] })
    // A reply that grew is sent again at the same place.
    await as('alice').mutation(append, { workspaceId, copyId, messages: [{ position: 1, messageId: 'm2', body: body('m2', 'Yo there') }] })
    const copy = await as('alice').query(forThread, { workspaceId, localThreadId: 'private_1' })
    expect(copy).toMatchObject({ messageCount: 2, lastMessageId: 'm2', computerName: "alice's Mac" })
    await expect(as('bob').query(forThread, { workspaceId, localThreadId: 'private_1' })).resolves.toBeNull()
    await expect(as('bob').query(list, { workspaceId })).resolves.toEqual([])
    await expect(as('bob').mutation(append, { workspaceId, copyId, messages: [] })).rejects.toThrow(/THREAD_NOT_FOUND/)
    await expect(as('bob').mutation(stop, { workspaceId, copyId })).rejects.toThrow(/THREAD_NOT_FOUND/)
    await as('alice').mutation(stop, { workspaceId, copyId })
    await expect(as('alice').query(forThread, { workspaceId, localThreadId: 'private_1' })).resolves.toBeNull()
    const left = await convex.run(async (ctx) => (await ctx.db.query('localThreadCopyMessages').collect()).length)
    expect(left).toBe(0)
  })

  test('messages deleted on the computer leave the copy, and the next upload goes on after the last one left', async () => {
    const { as, convex } = await seed()
    const append = fn('agents/localThreadCopies:append', 'mutation')
    const removeMessages = fn('agents/localThreadCopies:removeMessages', 'mutation')
    const forThread = fn('agents/localThreadCopies:forThread', 'query')
    const copyId = await as('alice').mutation(fn('agents/localThreadCopies:start', 'mutation'),
      { workspaceId, agentId: 'atlas', localThreadId: 'private_3', title: 'T', folderMode: 'thread' })
    const rows = Array.from({ length: 30 }, (_, position) => ({
      position, messageId: `m${position}`, body: JSON.stringify({ id: `m${position}`, role: 'user', parts: [] }),
    }))
    await as('alice').mutation(append, { workspaceId, copyId, messages: rows })
    await expect(as('bob').mutation(removeMessages, { workspaceId, copyId, messageIds: ['m1'] })).rejects.toThrow(/THREAD_NOT_FOUND/)
    // One in the middle, the last, and one the copy never had.
    await expect(as('alice').mutation(removeMessages, { workspaceId, copyId, messageIds: ['m1', 'm29', 'gone'] }))
      .resolves.toEqual({ messageCount: 29, lastMessageId: 'm28', done: true })
    await expect(as('alice').query(forThread, { workspaceId, localThreadId: 'private_3' })).resolves.toMatchObject({ messageCount: 29, lastMessageId: 'm28' })
    // Everything from a place on, a batch at a time.
    let result = { done: false } as { done: boolean; messageCount?: number }
    let calls = 0
    while (!result.done) { result = await as('alice').mutation(removeMessages, { workspaceId, copyId, messageIds: [], from: 3 }); calls += 1 }
    expect(calls).toBe(2)
    expect(result).toEqual({ messageCount: 3, lastMessageId: 'm2', done: true })
    const left = await convex.run(async (ctx) => (await ctx.db.query('localThreadCopyMessages').collect()).map(row => row.messageId))
    expect(left).toEqual(['m0', 'm2'])
  })

  test('a cloud thread that continues a synced one reads it first, until Sync is turned off', async () => {
    const { as, convex } = await seed()
    const copyId = await as('alice').mutation(fn('agents/localThreadCopies:start', 'mutation'),
      { workspaceId, agentId: 'atlas', localThreadId: 'private_2', title: 'Plan', folderMode: 'thread' })
    await as('alice').mutation(fn('agents/localThreadCopies:append', 'mutation'), { workspaceId, copyId, messages: [
      { position: 0, messageId: 'm1', body: JSON.stringify({ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Draft the plan' }] }) },
    ] })
    const { conversationId } = await as('alice').mutation(fn('agents/localThreadCopies:continueInCloud', 'mutation'), { workspaceId, copyId }) as { conversationId: string }
    const transcript = fn('agents/localThreadCopies:transcriptByServer', 'query')
    await expect(convex.query(transcript, { serverSecret: secret, conversationId })).resolves.toMatchObject({ title: 'Plan', text: 'Person: Draft the plan' })
    await as('alice').mutation(fn('agents/localThreadCopies:stop', 'mutation'), { workspaceId, copyId })
    await expect(convex.query(transcript, { serverSecret: secret, conversationId })).resolves.toBeNull()
  })
})
