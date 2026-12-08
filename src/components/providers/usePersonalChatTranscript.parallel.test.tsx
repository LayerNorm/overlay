import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'
import { getFunctionName } from 'convex/server'

const mocks = vi.hoisted(() => ({
  summary: undefined as unknown,
  paginate: vi.fn(),
  conversationId: 'a'.repeat(32),
  workspaceId: 'workspace',
  activeStreams: undefined as unknown,
  execution: undefined as unknown,
  queryCalls: [] as { name: string; args: unknown }[],
}))
vi.mock('./usePersonalChatRouteSelection', () => ({
  usePersonalChatRouteSelection: () => ({
    selectedConversationId: mocks.conversationId, conversationId: mocks.conversationId,
    viewerUserId: 'viewer', setPendingTranscriptConversation: () => false,
  }),
  canSetPendingTranscript: vi.fn(), pendingIntentMatches: vi.fn(), pendingTranscriptInvalid: vi.fn(),
  selectedChatIdFromRouteEvent: vi.fn(),
}))
/** Turns a test's list of rows into the page the window reads, keeping its identity between renders as Convex does. */
const pages = new WeakMap<object, unknown>()
function pageOf(result: { results: unknown[]; status: string }) {
  if (result.status === 'LoadingFirstPage') return undefined
  if (!pages.has(result)) {
    pages.set(result, {
      messages: result.results, complete: result.status === 'Exhausted',
      positions: result.results.map((_, index) => ({ createdAt: 1_000 - index, insertedAt: 1_000 - index })),
    })
  }
  return pages.get(result)
}
vi.mock('./usePublicStreamMetrics', () => ({ usePublicStreamMetrics: () => {} }))
vi.mock('convex/react', () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query)
    mocks.queryCalls.push({ name, args })
    if (name === 'chat/personal:getSummary') return mocks.summary
    if (name === 'platform/uiSettings:mine') return {}
    if (name === 'chat/personal:activePublicStreams') return mocks.activeStreams
    if (name === 'chat/personal:getExecution') return mocks.execution
    return undefined
  },
  useConvex: () => ({}),
  useQueries: (queries: Record<string, { query: unknown; args: Record<string, unknown> }>) => Object.fromEntries(
    Object.entries(queries).map(([key, { query, args: { direction: _direction, limit, newest: _newest, oldest: _oldest, ...args } }]) => (
      [key, pageOf(mocks.paginate(query, args, { limit }))]
    )),
  ),
}))

import { usePersonalChatTranscript } from './usePersonalChatTranscript'
import { NO_TIMELINE_PAGING } from './timeline-paging'
import { useNativePersonalExecution } from './native-personal-execution'

const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): { update(element: React.ReactElement): void; unmount(): void }
}
afterEach(() => {
  vi.unstubAllGlobals()
  mocks.activeStreams = undefined
  mocks.execution = undefined
  mocks.queryCalls.length = 0
})

test('message subscription starts before summary, but rows stay hidden until current scope is authorized', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.summary = undefined
  mocks.conversationId = 'a'.repeat(32)
  const message = { _id: 'message', conversationId: mocks.conversationId, status: 'completed', content: 'Authorized content' }
  mocks.paginate.mockReturnValue({ results: [{ message, contextUser: null, outputs: [] }], status: 'Exhausted' })
  let observed!: ReturnType<typeof usePersonalChatTranscript>
  function Consumer() {
    const result = usePersonalChatTranscript({ workspaceId: 'workspace', canQuery: true, canRead: true, pathname: '/app/chat', routeId: mocks.conversationId })
    React.useEffect(() => { observed = result }, [result])
    return null
  }
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<Consumer />) })
    expect(mocks.paginate.mock.lastCall?.[1]).toEqual({ workspaceId: 'workspace', conversationId: mocks.conversationId })
    expect(observed.transcript.rows).toEqual([])
    expect(observed.transcript.status).toBe('loading')
    mocks.summary = { _id: mocks.conversationId, workspaceId: 'workspace' }
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toHaveLength(1)
    expect(observed.transcript.status).toBe('ready')
    mocks.summary = null
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(observed.transcript.status).toBe('unavailable')
    mocks.conversationId = 'b'.repeat(32)
    mocks.summary = { _id: mocks.conversationId, workspaceId: 'workspace' }
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
  } finally {
    if (renderer) await act(() => renderer.unmount())
  }
})

test('rapid route and workspace switches fence retained rows, stream/execution scopes, and pagination', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const conversationA = 'a'.repeat(32)
  const conversationB = 'b'.repeat(32)
  const conversationC = 'c'.repeat(32)
  const workspaceA = 'workspace-a'
  const workspaceB = 'workspace-b'
  const messageA = { _id: 'message-a', conversationId: conversationA, status: 'generating', content: 'A' }
  const messageB = { _id: 'message-b', conversationId: conversationB, status: 'generating', content: 'B' }
  const messageC = { _id: 'message-c', conversationId: conversationC, status: 'generating', content: 'C' }
  const row = (message: typeof messageA) => ({ message, contextUser: null, outputs: [] })
  const executionA = {
    conversationId: conversationA, workspaceId: workspaceA, userId: 'viewer',
    compatibility: { readOnly: false }, run: null,
  }
  const executionB = {
    conversationId: conversationB, workspaceId: workspaceA, userId: 'viewer',
    compatibility: { readOnly: false }, run: null,
  }
  const executionC = {
    conversationId: conversationC, workspaceId: workspaceB, userId: 'viewer',
    compatibility: { readOnly: false }, run: null,
  }
  mocks.queryCalls.length = 0
  mocks.workspaceId = workspaceA
  mocks.conversationId = conversationA
  mocks.summary = { _id: conversationA, workspaceId: workspaceA }
  mocks.execution = executionA
  mocks.paginate.mockReturnValue({ results: [row(messageA)], status: 'CanLoadMore' })

  let observed!: ReturnType<typeof usePersonalChatTranscript>
  let executionQuery!: ReturnType<typeof useNativePersonalExecution>
  function Consumer() {
    const result = usePersonalChatTranscript({
      workspaceId: mocks.workspaceId, canQuery: true, canRead: true, pathname: '/app/chat',
      routeId: mocks.conversationId,
    })
    const execution = useNativePersonalExecution({
      enabled: true,
      canQuery: true,
      workspaceId: mocks.workspaceId,
      viewerUserId: 'viewer',
      conversationId: result.transcript.conversationId,
      summaryConversationId: result.selectedSummary?._id ?? null,
      transcriptConversationId: result.transcript.conversationId,
      transcriptStatus: result.transcript.status,
    })
    React.useEffect(() => {
      observed = result
      executionQuery = execution
    }, [execution, result])
    return null
  }
  const lastQueryArgs = (name: string) => {
    const calls = mocks.queryCalls.filter(call => call.name === name)
    return calls[calls.length - 1]?.args
  }
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<Consumer />) })
    expect(observed.transcript.rows.map(({ message }) => message._id)).toEqual([messageA._id])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toEqual({
      workspaceId: workspaceA, conversationId: conversationA, messageIds: [messageA._id],
    })
    expect(lastQueryArgs('chat/personal:getExecution')).toEqual({ workspaceId: workspaceA, conversationId: conversationA })
    expect(executionQuery).toMatchObject({ status: 'ready', value: executionA })
    expect(observed.transcript.paging.hasOlder).toBe(true)

    mocks.conversationId = conversationB
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(observed.transcript.conversationId).toBeNull()
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toBe('skip')
    expect(executionQuery.value).toBeNull()
    expect(mocks.paginate.mock.lastCall?.[1]).toEqual({
      workspaceId: workspaceA, conversationId: conversationB,
    })
    // Nothing to page until the new chat is authorized.
    expect(observed.transcript.paging).toBe(NO_TIMELINE_PAGING)

    mocks.summary = { _id: conversationB, workspaceId: workspaceA }
    mocks.paginate.mockReturnValue({ results: [row(messageA)], status: 'CanLoadMore' })
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.conversationId).toBe(conversationB)
    expect(observed.transcript.rows).toEqual([])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toEqual({ workspaceId: workspaceA, conversationId: conversationB })
    expect(executionQuery.value).toBeNull()
    expect(observed.transcript.paging.hasOlder).toBe(true)

    mocks.paginate.mockReturnValue({ results: [row(messageB)], status: 'CanLoadMore' })
    mocks.execution = executionB
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows.map(({ message }) => message._id)).toEqual([messageB._id])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toEqual({
      workspaceId: workspaceA, conversationId: conversationB, messageIds: [messageB._id],
    })
    expect(executionQuery).toMatchObject({ status: 'ready', value: executionB })

    mocks.conversationId = conversationA
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(observed.transcript.conversationId).toBeNull()
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toBe('skip')
    expect(executionQuery.value).toBeNull()

    mocks.summary = { _id: conversationA, workspaceId: workspaceA }
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toEqual({ workspaceId: workspaceA, conversationId: conversationA })
    expect(executionQuery.value).toBeNull()
    mocks.paginate.mockReturnValue({ results: [row(messageA)], status: 'CanLoadMore' })
    mocks.execution = executionA
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows.map(({ message }) => message._id)).toEqual([messageA._id])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toEqual({
      workspaceId: workspaceA, conversationId: conversationA, messageIds: [messageA._id],
    })
    expect(executionQuery).toMatchObject({ status: 'ready', value: executionA })

    mocks.workspaceId = workspaceB
    mocks.conversationId = conversationC
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(observed.transcript.conversationId).toBeNull()
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toBe('skip')
    expect(executionQuery.value).toBeNull()

    mocks.summary = { _id: conversationC, workspaceId: workspaceB }
    mocks.paginate.mockReturnValue({ results: [row(messageA)], status: 'CanLoadMore' })
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows).toEqual([])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toBe('skip')
    expect(lastQueryArgs('chat/personal:getExecution')).toEqual({ workspaceId: workspaceB, conversationId: conversationC })
    expect(executionQuery.value).toBeNull()
    expect(observed.transcript.paging.hasOlder).toBe(true)

    mocks.paginate.mockReturnValue({ results: [row(messageC)], status: 'CanLoadMore' })
    mocks.execution = executionC
    await act(() => renderer.update(<Consumer />))
    expect(observed.transcript.rows.map(({ message }) => message._id)).toEqual([messageC._id])
    expect(lastQueryArgs('chat/personal:activePublicStreams')).toEqual({
      workspaceId: workspaceB, conversationId: conversationC, messageIds: [messageC._id],
    })
    expect(lastQueryArgs('chat/personal:getExecution')).toEqual({ workspaceId: workspaceB, conversationId: conversationC })
    expect(executionQuery).toMatchObject({ status: 'ready', value: executionC })
  } finally {
    if (renderer) await act(() => renderer.unmount())
  }
})
