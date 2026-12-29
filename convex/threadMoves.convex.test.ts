import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import type { Id } from './_generated/dataModel'
import { deleteAgentThread, listAgentThreads } from './agents/agentThreads'

/** Moving a thread between the cloud and a person's computer (internal/develop/private-threads.md, "Moving a thread"). */

const modules = import.meta.glob('./**/*.ts')
const secret = 'moves-secret'
const backendUrl = 'https://fixture.convex.cloud'
const now = 1_900_000_000_000
const workspaceId = 'workspace-work'
const fn = (path: string, type: 'mutation' | 'query') => makeFunctionReference<typeof type>(path)
const moveToComputer = fn('agents/threadMoves:moveToComputer', 'mutation')
const forConversation = fn('agents/threadMoves:forConversation', 'query')
const earlierText = fn('agents/threadMoves:earlierTextByServer', 'query')
const cloudAllowed = fn('agents/threadMoves:cloudAllowed', 'query')
const start = fn('agents/localThreadCopies:start', 'mutation')
const append = fn('agents/localThreadCopies:append', 'mutation')
const setFilesFolder = fn('agents/localThreadCopies:setFilesFolder', 'mutation')
const moveToCloud = fn('agents/localThreadCopies:moveToCloud', 'mutation')
const list = fn('agents/localThreadCopies:list', 'query')

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
afterEach(() => { vi.unstubAllEnvs() })

async function seed(options: { free?: boolean } = {}) {
  const convex = convexTest(schema, modules)
  const ids = await convex.run(async (ctx) => {
    if (options.free) {
      // Billing on and no paid plan: Free.
      await ctx.db.insert('nativeDeploymentPolicies', {
        key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
        snapshot: {
          version: 1, backendUrl, revision: 'a'.repeat(64), features: { billing: true },
          rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
        },
      } as never)
    }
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
    for (const [index, [role, content]] of [['user', 'Draft the launch plan'], ['assistant', 'Here is a draft.']].entries()) {
      await ctx.db.insert('conversationMessages', {
        conversationId, userId: 'alice', turnId: `t${index}`, role, authorKind: role === 'user' ? 'human' : 'agent',
        authorPrincipalId: role === 'user' ? 'p-alice' : 'p-agent', mode: 'act', content, contentType: 'text', createdAt: now + index,
      } as never)
    }
    return { conversationId, folderId, privateFolder }
  })
  const as = (subject: string) => convex.withIdentity({ subject })
  const args = { workspaceId, agentId: 'atlas', conversationId: ids.conversationId as Id<'conversations'> }
  return { convex, as, args, ...ids }
}


const listed = async (convex: Awaited<ReturnType<typeof seed>>['convex']) =>
  await convex.run(async (ctx) => (await listAgentThreads(ctx, { workspaceId, agentId: 'atlas', userId: 'alice' })).map(thread => String(thread.conversationId)))

describe('moving a cloud thread to a computer', () => {
  test('only its owner can move it, to their own computer, and the computer gets what was said', async () => {
    const { convex, as, conversationId } = await seed()
    const args = { workspaceId, conversationId: conversationId as Id<'conversations'> }
    await expect(as('bob').mutation(moveToComputer, args)).rejects.toThrow()
    await expect(as('alice').mutation(moveToComputer, { ...args, environmentId: 'mac-bob' })).rejects.toThrow(/THREAD_WORK_MAC_UNAVAILABLE/)
    await expect(convex.query(earlierText, { serverSecret: 'wrong', ...args, userId: 'alice' })).rejects.toThrow()
    await expect(convex.query(earlierText, { serverSecret: secret, ...args, userId: 'bob' })).resolves.toBeNull()
    const earlier = await convex.query(earlierText, { serverSecret: secret, ...args, userId: 'alice' }) as { agentId: string; text: string }
    expect(earlier.agentId).toBe('atlas')
    expect(earlier.text).toContain('Draft the launch plan')
    expect(earlier.text).toContain('Here is a draft.')

    expect(await listed(convex)).toContain(String(conversationId))
    await as('alice').mutation(moveToComputer, { ...args, environmentId: 'mac-alice', computerName: 'Studio' })
    // It is listed on the computer now, not here.
    expect(await listed(convex)).not.toContain(String(conversationId))
    await expect(as('alice').query(forConversation, args)).resolves.toMatchObject({ agentId: 'atlas', movedToComputer: { computerName: 'Studio', localThreadId: null } })
    // An old link still finds it; an id from the address bar that isn't a thread answers null, never an error.
    await expect(as('alice').query(forConversation, { workspaceId, conversationId: 'private_9' })).resolves.toBeNull()

    // Sync, on by default, links the computer's thread so the moved cloud thread can open it.
    await expect(as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_9', title: 'T', folderMode: 'thread', continuesConversationId: conversationId }))
      .resolves.toBeTruthy()
    await expect(as('alice').query(forConversation, args)).resolves.toMatchObject({ movedToComputer: { localThreadId: 'private_9' } })
    const page = await as('alice').query(fn('agents/threadMoves:earlierMessages', 'query'), { ...args, paginationOpts: { numItems: 10, cursor: null } }) as { page: Array<{ text: string }> }
    expect(page.page.map(message => message.text)).toEqual(['Draft the launch plan', 'Here is a draft.'])
    // Each comes as the cloud thread showed it, so the page draws it with the cloud thread's own row.
    expect(page.page.map(message => (message as unknown as { message: { authorKind: string; content: string } }).message))
      .toMatchObject([{ authorKind: 'human', content: 'Draft the launch plan' }, { authorKind: 'agent', content: 'Here is a draft.' }])
    // Its replies can still be branched from: the new thread is an ordinary cloud one, and this one stays where it is.
    const lastReply = (page.page as unknown as Array<{ id: string }>).at(-1)!.id
    const branch = await as('alice').mutation(fn('agents/threads:branch', 'mutation'), { ...args, agentId: 'atlas', messageId: lastReply }) as { conversationId: string }
    expect(await listed(convex)).toContain(String(branch.conversationId))
    const branched = await as('alice').query(forConversation, { workspaceId, conversationId: branch.conversationId }) as { movedToComputer?: unknown }
    expect(branched.movedToComputer ?? null).toBeNull()
    await expect(as('alice').query(forConversation, args)).resolves.toMatchObject({ movedToComputer: { localThreadId: 'private_9' } })
  })

  test('Sync can link only a moved thread of the same person', async () => {
    const { as, conversationId } = await seed()
    await expect(as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_8', title: 'T', folderMode: 'thread', continuesConversationId: conversationId }))
      .rejects.toThrow()
    await as('alice').mutation(moveToComputer, { workspaceId, conversationId })
    await expect(as('bob').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_8', title: 'T', folderMode: 'thread', continuesConversationId: conversationId }))
      .rejects.toThrow()
  })
})

async function startTurn(convex: Awaited<ReturnType<typeof seed>>['convex'], conversationId: Id<'conversations'>) {
  const userMessageId = await convex.run(async (ctx) => await ctx.db.insert('conversationMessages', {
    conversationId, userId: 'alice', turnId: 'next', role: 'user', authorKind: 'human', authorPrincipalId: 'p-alice',
    mode: 'act', content: 'Keep going', contentType: 'text', createdAt: now + 10,
  } as never))
  return await convex.mutation(fn('collaboration/directMessages:startAgentTurn', 'mutation'), {
    serverSecret: secret, actorUserId: 'alice', workspaceId, conversationId, agentId: 'atlas', authorPrincipalId: 'p-agent',
    initiatorPrincipalId: 'p-alice', clientNonce: 'next-atlas', turnId: 'next-atlas', userMessageId, modelId: 'openrouter/free',
    executionEngine: 'overlay_harness',
  })
}

describe('cloud turns', () => {
  test('a paid cloud thread that stayed takes turns', async () => {
    const { convex, conversationId } = await seed()
    await expect(startTurn(convex, conversationId)).resolves.toMatchObject({ runId: expect.anything() })
  })

  test('a thread that moved to a computer takes no more cloud turns', async () => {
    const { convex, as, conversationId } = await seed()
    await as('alice').mutation(moveToComputer, { workspaceId, conversationId })
    await expect(startTurn(convex, conversationId)).rejects.toThrow(/THREAD_MOVED_TO_COMPUTER/)
  })

  test('Free runs no cloud agent turns', async () => {
    vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
    vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
    vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
    const { convex, conversationId } = await seed({ free: true })
    await expect(startTurn(convex, conversationId)).rejects.toThrow(/workspace_execution_required/)
  })
})

describe('moving a computer thread to the cloud', () => {
  test('makes a cloud thread in its Files folder that shows the computer part, once', async () => {
    const { convex, as, folderId } = await seed()
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_1', title: 'Launch', environmentId: 'mac-alice', folderMode: 'folder', folderName: 'Launch' }) as Id<'localThreadCopies'>
    await as('alice').mutation(append, { workspaceId, copyId, messages: [
      { position: 0, messageId: 'm1', body: JSON.stringify({ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Check the numbers' }] }) },
    ] })
    // A folder on the computer has to reach Files first.
    await expect(as('alice').mutation(moveToCloud, { workspaceId, copyId, requireFolder: true })).rejects.toThrow(/THREAD_MOVE_FOLDER_UNSYNCED/)
    await expect(as('bob').mutation(moveToCloud, { workspaceId, copyId })).rejects.toThrow(/THREAD_NOT_FOUND/)
    await as('alice').mutation(setFilesFolder, { workspaceId, copyId, filesFolderId: String(folderId), manifest: '{}' })
    const moved = await as('alice').mutation(moveToCloud, { workspaceId, copyId, requireFolder: true }) as { conversationId: Id<'conversations'> }
    await expect(as('alice').mutation(moveToCloud, { workspaceId, copyId, requireFolder: true })).resolves.toMatchObject({ conversationId: moved.conversationId })

    const conversation = await convex.run(async (ctx) => await ctx.db.get(moved.conversationId))
    expect(conversation?.work).toMatchObject({ computer: { kind: 'cloud' }, folders: [{ source: 'overlay', fileId: String(folderId) }] })
    await expect(as('alice').query(forConversation, { workspaceId, conversationId: moved.conversationId }))
      .resolves.toMatchObject({ earlier: { copyId, computerName: "alice's Mac" } })
    // The copy is the cloud thread's start now, so it isn't listed as a synced thread of its own.
    await expect(as('alice').query(list, { workspaceId })).resolves.toEqual([])
    const transcript = await convex.query(fn('agents/localThreadCopies:transcriptByServer', 'query'), { serverSecret: secret, conversationId: moved.conversationId }) as { text: string }
    expect(transcript.text).toContain('Check the numbers')
  })

  test('Free has no cloud threads', async () => {
    vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
    vi.stubEnv('CONVEX_CLOUD_URL', backendUrl)
    vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
    const { as } = await seed({ free: true })
    await expect(as('alice').query(cloudAllowed, { workspaceId })).resolves.toBe(false)
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_2', title: 'T', folderMode: 'thread' })
    await expect(as('alice').mutation(moveToCloud, { workspaceId, copyId })).rejects.toThrow(/CLOUD_THREADS_NEED_PLAN/)
  })

  test('paid workspaces have cloud threads', async () => {
    const { as } = await seed()
    await expect(as('alice').query(cloudAllowed, { workspaceId })).resolves.toBe(true)
  })
})

describe('a thread that moves more than once', () => {
  const body = (id: string, role: 'user' | 'assistant', text: string) => ({ position: Number(id.slice(1)), messageId: id, body: JSON.stringify({ id, role, parts: [{ type: 'text', text }] }) })

  test('stays one thread: every place shows and hands on all of it, and old links open the newest', async () => {
    const { convex, as } = await seed()
    // 1. Started on the computer.
    const first = await as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_a', title: 'Trip', environmentId: 'mac-alice', folderMode: 'thread' }) as Id<'localThreadCopies'>
    await as('alice').mutation(append, { workspaceId, copyId: first, messages: [body('m0', 'user', 'Remember copper-lynx')] })
    // 2. To the cloud.
    const { conversationId: cloud } = await as('alice').mutation(moveToCloud, { workspaceId, copyId: first }) as { conversationId: Id<'conversations'> }
    await convex.run(async (ctx) => { await ctx.db.insert('conversationMessages', {
      conversationId: cloud, userId: 'alice', turnId: 'tc', role: 'user', authorKind: 'human', authorPrincipalId: 'p-alice', mode: 'act',
      content: 'Book the train', contentType: 'text', createdAt: now,
    } as never) })
    // 3. Back to the computer, synced.
    await as('alice').mutation(moveToComputer, { workspaceId, conversationId: cloud, environmentId: 'mac-alice' })
    const second = await as('alice').mutation(start, { workspaceId, agentId: 'atlas', localThreadId: 'private_b', title: 'Trip', environmentId: 'mac-alice', folderMode: 'thread', continuesConversationId: cloud }) as Id<'localThreadCopies'>
    await as('alice').mutation(append, { workspaceId, copyId: second, messages: [body('m0', 'user', 'Pack the bags')] })

    // The computer's agent gets everything said before it, from both earlier places.
    const handed = await convex.query(earlierText, { serverSecret: secret, workspaceId, userId: 'alice', conversationId: cloud }) as { text: string }
    expect(handed.text).toContain('Remember copper-lynx')
    expect(handed.text).toContain('Book the train')
    // The computer shows both earlier places, oldest first, each with where it went next.
    await expect(as('alice').query(fn('agents/threadMoves:history', 'query'), { workspaceId, kind: 'computer', id: String(second) })).resolves.toEqual([
      { kind: 'computer', id: String(first), computerName: "alice's Mac", folderName: null, folderChanges: [] },
      { kind: 'cloud', id: String(cloud), computerName: "alice's Mac", folderName: null, folderChanges: [] },
      { kind: 'computer', id: String(second), computerName: "alice's Mac", folderName: null, folderChanges: [] },
    ])
    await expect(as('bob').query(fn('agents/threadMoves:history', 'query'), { workspaceId, kind: 'computer', id: String(second) })).resolves.toBeNull()

    // 4. To the cloud again: the new cloud thread's agent reads all three earlier places.
    const { conversationId: again } = await as('alice').mutation(moveToCloud, { workspaceId, copyId: second }) as { conversationId: Id<'conversations'> }
    const transcript = await convex.query(fn('agents/localThreadCopies:transcriptByServer', 'query'), { serverSecret: secret, conversationId: again }) as { text: string }
    for (const said of ['Remember copper-lynx', 'Book the train', 'Pack the bags']) expect(transcript.text).toContain(said)
    // The first cloud thread's link opens the newest one.
    await expect(as('alice').query(forConversation, { workspaceId, conversationId: cloud }))
      .resolves.toMatchObject({ movedToComputer: { localThreadId: null, conversationId: again } })
    // Only the newest place is listed.
    expect(await listed(convex)).not.toContain(String(cloud))
    expect(await listed(convex)).toContain(String(again))

    // Deleting the thread deletes every place it ran.
    await convex.run(async (ctx) => { await deleteAgentThread(ctx, { conversationId: again, agentId: 'atlas', userId: 'alice' }) })
    const left = await convex.run(async (ctx) => ({
      cloud: await ctx.db.get(cloud), first: await ctx.db.get(first), second: await ctx.db.get(second),
    }))
    expect(left.cloud?.deletedAt).toBeDefined()
    expect(left.first?.userId).toBe('deleted:alice')
    expect(left.second?.userId).toBe('deleted:alice')
  })
})
