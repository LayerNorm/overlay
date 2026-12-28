import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'
import { deleteAgentThread } from './agents/agentThreads'
import { placeBodies } from './agents/threadChain'

/** Chats imported from other AI apps (internal/develop/chat-import.md). */

const modules = import.meta.glob('./**/*.ts')
const secret = 'imports-secret'
const now = 1_900_000_000_000
const workspaceId = 'workspace-work'
const fn = (path: string, type: 'mutation' | 'query') => makeFunctionReference<typeof type>(path)
const save = fn('chat/importedChats:save', 'mutation')
const list = fn('chat/importedChats:list', 'query')
const search = fn('chat/importedChats:search', 'query')
const get = fn('chat/importedChats:get', 'query')
const messages = fn('chat/importedChats:messages', 'query')
const overview = fn('chat/importedChats:overview', 'query')
const known = fn('chat/importedChats:known', 'query')
const remove = fn('chat/importedChats:remove', 'mutation')
const removeAll = fn('chat/importedChats:removeAll', 'mutation')
const continueInCloud = fn('chat/importedChats:continueInCloud', 'mutation')
const attach = fn('chat/importedChats:attach', 'mutation')
const requestExport = fn('chat/importedChats:requestExport', 'mutation')
const dismissExports = fn('chat/importedChats:dismissExports', 'mutation')
const transcript = fn('agents/localThreadCopies:transcriptByServer', 'query')
const start = fn('agents/localThreadCopies:start', 'mutation')
const append = fn('agents/localThreadCopies:append', 'mutation')
const stop = fn('agents/localThreadCopies:stop', 'mutation')
const moveToCloud = fn('agents/localThreadCopies:moveToCloud', 'mutation')
const earlierText = fn('agents/threadMoves:earlierTextByServer', 'query')
const history = fn('agents/threadMoves:history', 'query')
const ownWords = fn('chat/importedChats:ownWordsByServer', 'query')
const forConversation = fn('agents/threadMoves:forConversation', 'query')
const page = { paginationOpts: { numItems: 50, cursor: null } }

beforeAll(() => { process.env.INTERNAL_API_SECRET = secret })
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

async function seed(options: { free?: boolean } = {}) {
  const convex = convexTest(schema, modules)
  await convex.run(async (ctx) => {
    if (options.free) {
      await ctx.db.insert('nativeDeploymentPolicies', {
        key: 'web', sequence: 1, challenge: 'c', sourceOrigin: 'https://app.example.test', expiresAt: Date.now() + 600_000,
        snapshot: {
          version: 1, backendUrl: 'https://fixture.convex.cloud', revision: 'a'.repeat(64), features: { billing: true },
          rollout: { stage: 'general', internalWorkspaceIds: '', invitedWorkspaceIds: '' },
        },
      } as never)
    }
    await ctx.db.insert('workspaces', { workspaceId, kind: 'organization', name: 'Work', slug: 'work', status: 'active', createdAt: now, updatedAt: now })
    for (const userId of ['alice', 'bob']) {
      await ctx.db.insert('workspacePrincipals', { principalId: `p-${userId}`, workspaceId, type: 'human', userId, displayName: userId, createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceMemberships', { membershipId: `m-${userId}`, workspaceId, principalId: `p-${userId}`, role: 'owner', status: 'active', joinedAt: now, updatedAt: now })
      await ctx.db.insert('workspacePrincipals', { principalId: `p-chief-${userId}`, workspaceId, type: 'agent', agentId: `chief-${userId}`, displayName: 'Overlay', createdAt: now, updatedAt: now })
      await ctx.db.insert('workspaceAgentDefinitions', {
        agentId: `chief-${userId}`, workspaceId, principalId: `p-chief-${userId}`, name: 'Overlay', instructions: 'x', harness: 'overlay', visibility: 'creator',
        modelId: 'm', allowedToolIds: [], invocationPolicy: 'mention', createdByPrincipalId: `p-${userId}`, agentRole: 'personal_chief', chiefOwnerUserId: userId,
        createdAt: now, updatedAt: now,
      } as never)
    }
  })
  return { convex, as: (subject: string) => convex.withIdentity({ subject }) }
}

const chat = (id: string, words: string[] = ['Where in Lisbon?', 'Graça.'], extra: object = {}) => ({
  source: 'chatgpt' as const, sourceId: id, title: `Chat ${id}`, createdAt: 1_000, updatedAt: 2_000, messageCount: words.length, from: 0,
  messages: words.map((text, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text, at: 1_000 + index })), ...extra,
})
const count = async (convex: Awaited<ReturnType<typeof seed>>['convex'], table: 'importedChats' | 'importedChatMessages') =>
  await convex.run(async ctx => (await ctx.db.query(table).collect()).length)
const storage = async (convex: Awaited<ReturnType<typeof seed>>['convex'], userId = 'alice') =>
  await convex.run(async ctx => (await ctx.db.query('subscriptions').withIndex('by_userId', q => q.eq('userId', userId)).first())?.overlayStorageBytesUsed ?? 0)

describe('imported chats', () => {
  test('only their owner can list, find, read, continue or remove them', async () => {
    const { as } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('a')] })
    const [mine] = (await as('alice').query(list, { workspaceId, ...page })).page
    expect(mine).toMatchObject({ title: 'Chat a', source: 'chatgpt', messageCount: 2 })
    expect((await as('bob').query(list, { workspaceId, ...page })).page).toEqual([])
    expect(await as('bob').query(search, { workspaceId, query: 'Lisbon' })).toEqual([])
    expect(await as('alice').query(search, { workspaceId, query: 'Lisbon' })).toHaveLength(1)
    expect(await as('bob').query(get, { workspaceId, chatId: mine.chatId })).toBeNull()
    expect((await as('bob').query(messages, { workspaceId, chatId: mine.chatId, ...page })).page).toEqual([])
    await expect(as('bob').mutation(continueInCloud, { workspaceId, chatId: mine.chatId })).rejects.toThrow(/CHAT_NOT_FOUND/)
    await as('bob').mutation(remove, { workspaceId, chatId: mine.chatId })
    expect(await as('alice').query(get, { workspaceId, chatId: mine.chatId })).not.toBeNull()
    expect(await as('alice').query(get, { workspaceId, chatId: 'not-an-id' })).toBeNull()
  })

  test('importing twice adds nothing, a newer export adds what is new, and an older one changes nothing', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    const first = await as('alice').mutation(save, { workspaceId, chats: [chat('a'), chat('b')] })
    expect(first).toMatchObject({ added: 2, updated: 0, unchanged: [] })
    const used = await storage(convex)
    expect(used).toBeGreaterThan(0)
    expect(await as('alice').mutation(save, { workspaceId, chats: [chat('a'), chat('b')] })).toMatchObject({ added: 0, updated: 0, unchanged: ['a', 'b'] })
    expect(await storage(convex)).toBe(used)
    const grown = chat('a', ['Where in Lisbon?', 'Graça.', 'And food?', 'Tasca.'], { updatedAt: 3_000 })
    expect(await as('alice').mutation(save, { workspaceId, chats: [grown] })).toMatchObject({ added: 0, updated: 1 })
    expect(await as('alice').mutation(save, { workspaceId, chats: [chat('a')] })).toMatchObject({ unchanged: ['a'] })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await count(convex, 'importedChatMessages')).toBe(6)
    expect((await as('alice').query(overview, { workspaceId })).sources).toMatchObject([{ source: 'chatgpt', chats: 2 }])
    expect(await as('alice').query(known, { workspaceId, source: 'chatgpt' })).toHaveLength(2)
    // A shorter version of the chat, from an edited message, leaves nothing of the longer one.
    await as('alice').mutation(save, { workspaceId, chats: [chat('a', ['Hi'], { updatedAt: 4_000 })] })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await count(convex, 'importedChatMessages')).toBe(3)
  })

  test('a newer copy takes over only once it is whole, and nothing of a longer old one is left', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    const words = async () => {
      const { page: chats } = await as('alice').query(list, { workspaceId, ...page })
      expect(chats).toHaveLength(1)
      const read = await as('alice').query(messages, { workspaceId, chatId: chats[0].chatId, paginationOpts: { numItems: 2_000, cursor: null } })
      return read.page.map((row: { text: string }) => row.text)
    }
    const old = chat('a', Array.from({ length: 1_202 }, (_, index) => `old ${index}`))
    for (const from of [0, 400, 800, 1_200]) await as('alice').mutation(save, { workspaceId, chats: [{ ...old, from, messages: old.messages.slice(from, from + 400) }] })
    const used = await storage(convex)
    const next = chat('a', ['new 0', 'new 1', 'new 2'], { updatedAt: 3_000 })
    await as('alice').mutation(save, { workspaceId, chats: [{ ...next, messages: next.messages.slice(0, 2) }] })
    expect(await words()).toHaveLength(1_202)
    expect((await words()).every((text: string) => text.startsWith('old'))).toBe(true)
    // Never finished: the old chat stays whole, and the storage of the part is given back.
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await words()).toHaveLength(1_202)
    expect(await storage(convex)).toBe(used)

    await as('alice').mutation(save, { workspaceId, chats: [{ ...next, messages: next.messages.slice(0, 2) }] })
    // A still newer export meanwhile: the unfinished part of the last one isn't mixed in.
    const newest = chat('a', ['newest 0', 'newest 1'], { updatedAt: 4_000 })
    expect(await as('alice').mutation(save, { workspaceId, chats: [newest] })).toMatchObject({ added: 0, updated: 1 })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await words()).toEqual(['newest 0', 'newest 1'])
    expect([await count(convex, 'importedChats'), await count(convex, 'importedChatMessages')]).toEqual([1, 2])
    expect((await as('alice').query(overview, { workspaceId })).sources).toEqual([{ source: 'chatgpt', chats: 1, sizeBytes: 16 }])
    expect(await storage(convex)).toBe(16)
  })

  test('a thread keeps the version it continued when a newer one is imported', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('a', ['heron'])] })
    const [{ chatId }] = (await as('alice').query(list, { workspaceId, ...page })).page
    const { conversationId } = await as('alice').mutation(continueInCloud, { workspaceId, chatId })
    await as('alice').mutation(save, { workspaceId, chats: [chat('a', ['egret'], { updatedAt: 3_000 })] })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect((await convex.query(transcript, { serverSecret: secret, conversationId })).text).toBe('Person: heron')
    expect((await as('alice').query(list, { workspaceId, ...page })).page).toHaveLength(1)
  })

  test('a very long chat is read from its end, and only as much as the agent gets', async () => {
    const { as, convex } = await seed()
    const long = chat('a', Array.from({ length: 12 }, (_, index) => `${index}:`.padEnd(90_000, 'x')))
    await as('alice').mutation(save, { workspaceId, chats: [long] })
    const row = await convex.run(async ctx => (await ctx.db.query('importedChats').first())!)
    const bodies = await convex.run(async ctx => await placeBodies(ctx, { kind: 'import', chat: row }, 400))
    expect(bodies.map(body => JSON.parse(body).parts[0].text.split(':')[0])).toEqual(['9', '10', '11'])
  })

  test('deleting the account deletes every import and synced copy, also what threads kept', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: Array.from({ length: 100 }, (_, index) => chat(`c${index}`)) })
    await as('alice').mutation(save, { workspaceId, chats: [{ ...chat('half'), messages: chat('half').messages.slice(0, 1) }] })
    const [{ chatId }] = (await as('alice').query(list, { workspaceId, ...page })).page
    await as('alice').mutation(continueInCloud, { workspaceId, chatId })
    await as('alice').mutation(remove, { workspaceId, chatId })
    await as('alice').mutation(requestExport, { workspaceId, source: 'claude' })
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'chief-alice', localThreadId: 'private_1', title: 'Fix', folderMode: 'thread' })
    await as('alice').mutation(attach, { workspaceId, copyId, chat: { ...chat('s'), source: 'codex' as const } })
    await as('alice').mutation(append, { workspaceId, copyId, messages: [{ position: 0, messageId: 'm', body: '{}' }] })
    await as('bob').mutation(save, { workspaceId, chats: [chat('b')] })

    const who = { serverSecret: secret, userId: 'alice' }
    let calls = 0
    while (!(await convex.mutation(fn('auth/users:deleteUserMessagesByServer', 'mutation'), who)).done) calls++
    expect(calls).toBeGreaterThan(0)
    await convex.mutation(fn('auth/users:deleteUserAccountByServer', 'mutation'), who)
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    const left = await convex.run(async ctx => await Promise.all((['importedChats', 'importedChatMessages', 'importedChatTotals', 'chatExportRequests', 'localThreadCopies', 'localThreadCopyMessages'] as const)
      .map(async table => (await ctx.db.query(table).collect()).length)))
    // Only Bob's chat.
    expect(left).toEqual([1, 2, 1, 0, 0, 0])
  })

  test('a synced thread never changes a chat listed in Imported, or its storage', async () => {
    const { as, convex } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('a')] })
    const [{ chatId }] = (await as('alice').query(list, { workspaceId, ...page })).page
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'chief-alice', localThreadId: 'private_1', title: 'Trip', folderMode: 'thread' })
    await convex.run(async ctx => { await ctx.db.patch(copyId, { continuesImportId: chatId }) })
    const before = [await storage(convex), await count(convex, 'importedChatMessages'), await convex.run(async ctx => await ctx.db.get(chatId))]
    expect(await as('alice').mutation(attach, { workspaceId, copyId, chat: { ...chat('a', ['x'.repeat(5_000), 'y'.repeat(5_000)]), from: 2, messageCount: 4 } })).toEqual({ messageCount: 4 })
    expect([await storage(convex), await count(convex, 'importedChatMessages'), await convex.run(async ctx => await ctx.db.get(chatId))]).toEqual(before)
  })

  test('a chat shows once all of it has arrived, and one that never finishes is discarded', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    const whole = chat('long', ['1', '2', '3', '4'])
    await as('alice').mutation(save, { workspaceId, chats: [{ ...whole, messages: whole.messages.slice(0, 2) }] })
    expect((await as('alice').query(list, { workspaceId, ...page })).page).toEqual([])
    await as('alice').mutation(save, { workspaceId, chats: [{ ...whole, from: 2, messages: whole.messages.slice(2) }] })
    const [saved] = (await as('alice').query(list, { workspaceId, ...page })).page
    expect((await as('alice').query(messages, { workspaceId, chatId: saved.chatId, ...page })).page.map((row: { text: string }) => row.text)).toEqual(['1', '2', '3', '4'])
    const half = chat('half', ['1', '2', '3'])
    await as('alice').mutation(save, { workspaceId, chats: [{ ...half, messages: half.messages.slice(0, 1) }] })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await count(convex, 'importedChats')).toBe(1)
    expect(await count(convex, 'importedChatMessages')).toBe(4)
    await expect(as('alice').mutation(save, { workspaceId, chats: [{ ...half, from: 1, messages: half.messages.slice(1) }] })).rejects.toThrow(/IMPORT_REMOVED/)
  })

  test('removing gives the storage back and deletes the text', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: Array.from({ length: 80 }, (_, index) => chat(`c${index}`)) })
    await as('alice').mutation(save, { workspaceId, chats: [{ ...chat('k'), source: 'claude' as const }] })
    const [one] = (await as('alice').query(list, { workspaceId, source: 'claude', ...page })).page
    await as('alice').mutation(removeAll, { workspaceId, source: 'chatgpt' })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect((await as('alice').query(overview, { workspaceId })).sources).toMatchObject([{ source: 'claude', chats: 1 }])
    await as('alice').mutation(remove, { workspaceId, chatId: one.chatId })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect([await count(convex, 'importedChats'), await count(convex, 'importedChatMessages'), await storage(convex)]).toEqual([0, 0, 0])
  })

  test('over the storage limit, nothing is saved', async () => {
    const { as, convex } = await seed()
    await convex.run(async ctx => { await ctx.db.insert('subscriptions', { userId: 'alice', overlayStorageBytesUsed: 10 ** 13 }) })
    await expect(as('alice').mutation(save, { workspaceId, chats: [chat('a')] })).rejects.toThrow(/storage_limit_exceeded/)
    expect(await count(convex, 'importedChats')).toBe(0)
  })

  test('Continue starts a thread whose agent reads the chat, which outlives removing the import', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('a', ['My code word is heron', 'Noted.'])] })
    const [{ chatId }] = (await as('alice').query(list, { workspaceId, ...page })).page
    const { conversationId, agentId } = await as('alice').mutation(continueInCloud, { workspaceId, chatId })
    expect(agentId).toBe('chief-alice')
    const read = { serverSecret: secret, conversationId }
    expect(await convex.query(transcript, read)).toMatchObject({ importedFrom: 'ChatGPT', text: 'Person: My code word is heron\n\nYou: Noted.' })
    expect(await as('alice').query(history, { workspaceId, kind: 'cloud', id: conversationId })).toMatchObject([{ kind: 'import', source: 'chatgpt' }, { kind: 'cloud' }])
    await as('alice').mutation(remove, { workspaceId, chatId })
    expect((await as('alice').query(list, { workspaceId, ...page })).page).toEqual([])
    expect(await storage(convex)).toBe(0)
    expect((await convex.query(transcript, read)).text).toContain('heron')
    // Importing it again is a new copy; the thread keeps its own.
    await as('alice').mutation(save, { workspaceId, chats: [chat('a', ['My code word is heron', 'Noted.'])] })
    expect(await count(convex, 'importedChats')).toBe(2)
    await as('alice').mutation(continueInCloud, { workspaceId, chatId: (await as('alice').query(list, { workspaceId, ...page })).page[0].chatId })
    await convex.run(async ctx => { await deleteAgentThread(ctx, { conversationId, agentId, userId: 'alice' }) })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    // The thread's own copy went with it. The one in Imported stays.
    expect(await count(convex, 'importedChats')).toBe(1)
    expect((await as('alice').query(list, { workspaceId, ...page })).page).toHaveLength(1)
  })

  test('on Free, Continue needs the person’s computer, which gets the words', async () => {
    vi.stubEnv('OVERLAY_BFF_URL', 'https://app.example.test')
    vi.stubEnv('CONVEX_CLOUD_URL', 'https://fixture.convex.cloud')
    vi.stubEnv('OVERLAY_DEPLOYMENT_ENV', 'test')
    const { as, convex } = await seed({ free: true })
    await as('alice').mutation(save, { workspaceId, chats: [chat('a')] })
    const [{ chatId }] = (await as('alice').query(list, { workspaceId, ...page })).page
    await expect(as('alice').mutation(continueInCloud, { workspaceId, chatId })).rejects.toThrow(/PLAN/)
    const ask = { serverSecret: secret, workspaceId, conversationId: chatId }
    expect(await convex.query(earlierText, { ...ask, userId: 'alice' })).toMatchObject({ agentId: 'chief-alice', text: expect.stringContaining('Graça.') })
    expect(await convex.query(earlierText, { ...ask, userId: 'bob' })).toBeNull()
  })

  test('a synced thread brings the coding chat it continues, to the cloud and back out', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    const copyId = await as('alice').mutation(start, { workspaceId, agentId: 'chief-alice', localThreadId: 'private_1', title: 'Fix', folderMode: 'thread' })
    const coding = { ...chat('s-1', ['Fix the build', 'Done.', 'Thanks']), source: 'codex' as const, folder: '~/code/site' }
    await expect(as('bob').mutation(attach, { workspaceId, copyId, chat: coding })).rejects.toThrow(/THREAD_NOT_FOUND/)
    expect(await as('alice').mutation(attach, { workspaceId, copyId, chat: { ...coding, messages: coding.messages.slice(0, 2) } })).toEqual({ messageCount: 2 })
    expect(await as('alice').mutation(attach, { workspaceId, copyId, chat: { ...coding, from: 2, messages: coding.messages.slice(2) } })).toEqual({ messageCount: 3 })
    expect((await as('alice').query(list, { workspaceId, ...page })).page).toEqual([])
    await as('alice').mutation(append, { workspaceId, copyId, messages: [{ position: 0, messageId: 'm', body: JSON.stringify({ id: 'm', role: 'user', parts: [{ type: 'text', text: 'Carry on' }] }) }] })
    const { conversationId } = await as('alice').mutation(moveToCloud, { workspaceId, copyId })
    expect((await convex.query(transcript, { serverSecret: secret, conversationId })).text).toMatch(/Fix the build[\s\S]*Carry on/)
    expect(await as('alice').query(history, { workspaceId, kind: 'cloud', id: conversationId })).toMatchObject([{ kind: 'import', folderName: '~/code/site' }, { kind: 'computer' }, { kind: 'cloud' }])

    const other = await as('alice').mutation(start, { workspaceId, agentId: 'chief-alice', localThreadId: 'private_2', title: 'Fix', folderMode: 'thread' })
    await as('alice').mutation(attach, { workspaceId, copyId: other, chat: coding })
    expect(await count(convex, 'importedChats')).toBe(2)
    await as('alice').mutation(stop, { workspaceId, copyId: other })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await count(convex, 'importedChats')).toBe(1)
  })

  test('one reminder, for what is still missing', async () => {
    vi.useFakeTimers()
    const { as, convex } = await seed()
    const emails = async () => await convex.run(async ctx => (await ctx.db.query('emailOutbox').collect()).map(row => JSON.parse(row.payloadJson)))
    for (const source of ['chatgpt', 'claude', 'gemini']) await as('alice').mutation(requestExport, { workspaceId, source })
    expect((await as('alice').query(overview, { workspaceId })).requests).toHaveLength(3)
    await as('alice').mutation(save, { workspaceId, chats: [{ ...chat('k'), source: 'claude' as const }] })
    await as('alice').mutation(dismissExports, { workspaceId, source: 'gemini' })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await emails()).toMatchObject([{ name: 'chats.export_reminder', userId: 'alice', attributes: { sources: 'chatgpt' } }])
    await as('alice').mutation(requestExport, { workspaceId, source: 'claude' })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await emails()).toHaveLength(1)
    await as('bob').mutation(requestExport, { workspaceId, source: 'chatgpt' })
    await as('bob').mutation(dismissExports, { workspaceId })
    await convex.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await emails()).toHaveLength(1)
  })
})

describe('for memories and continued threads', () => {
  test('memory suggestions read only what the person wrote themselves, in their own chats', async () => {
    const { convex, as } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('one', ['I run a bakery', 'Nice.', 'Keep replies short'])] })
    const read = (userId: string) => convex.query(ownWords, { serverSecret: secret, workspaceId, userId, maxCharacters: 1_000 })
    expect(await read('alice')).toMatchObject({ modelId: 'm', chats: [{ title: 'Chat one', messages: ['I run a bakery', 'Keep replies short'] }] })
    expect(await read('bob')).toMatchObject({ chats: [] })
    await expect(convex.query(ownWords, { serverSecret: 'wrong', workspaceId, userId: 'alice', maxCharacters: 1_000 })).rejects.toThrow()
  })

  test('a cloud thread says which imported chat it continues', async () => {
    const { as } = await seed()
    await as('alice').mutation(save, { workspaceId, chats: [chat('one')] })
    const [saved] = (await as('alice').query(list, { workspaceId, ...page })).page
    const { conversationId } = await as('alice').mutation(continueInCloud, { workspaceId, chatId: saved.chatId })
    expect(await as('alice').query(forConversation, { workspaceId, conversationId })).toMatchObject({ importId: saved.chatId, earlier: null })
  })
})
