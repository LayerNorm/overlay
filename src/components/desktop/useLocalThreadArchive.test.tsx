import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'
import { useLocalThreadDirectory } from './useLocalThreadArchive'

vi.mock('./useLocalThreads', () => ({
  useLocalThreadOwner: (workspaceId: string) => ({ workspaceId, userId: 'viewer' }),
  useLocalThreadList: () => ({
    threads: [{ id: 'private_abcdefgh', title: 'Private draft', agentId: 'a' }],
    running: ['private_abcdefgh'],
  }),
}))
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQueries: () => ({ copies: [
    { localThreadId: 'private_abcdefgh', title: 'Old copy', agentId: 'a' },
    { localThreadId: 'private_12345678', title: 'Other device', agentId: 'a' },
  ] }),
}))

const { create } = createRequire(import.meta.url)('react-test-renderer')
afterEach(() => vi.unstubAllGlobals())

test('archive hides a running thread and its synced copy only in this workspace and survives reopening', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const values = new Map<string, string>()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } }))
  let directory!: ReturnType<typeof useLocalThreadDirectory>
  function Probe({ workspace }: { workspace: string }) {
    const current = useLocalThreadDirectory(workspace)
    React.useEffect(() => { directory = current }, [current])
    return null
  }
  let view: ReturnType<typeof create>
  await act(() => { view = create(<Probe workspace="one" />) })
  try {
    expect(directory.threads.map(row => row.title)).toEqual(['Private draft', 'Other device'])
    await act(() => directory.setArchived('private_abcdefgh', true))
    expect(directory.active.threads).toEqual([])
    expect([...values.values()].join()).not.toContain('Private draft')
    await act(() => view.update(<Probe workspace="two" />))
    expect(directory.active.threads).toHaveLength(1)
    await act(() => view.update(<Probe workspace="one" />))
    expect(directory.threads.filter(row => row.archivedAt)).toHaveLength(1)
    await act(() => directory.setArchived('private_abcdefgh', false))
    expect(directory.active.threads).toHaveLength(1)
    expect(() => directory.setArchived('cloud', true)).toThrow()
  } finally {
    await act(() => view.unmount())
  }
})
