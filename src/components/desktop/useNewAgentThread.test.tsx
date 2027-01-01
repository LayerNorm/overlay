import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'
import { useNewAgentThread, useRememberThreadPlace } from './useNewAgentThread'

const { create } = createRequire(import.meta.url)('react-test-renderer')
const cloud = vi.fn(async () => ({ conversationId: 'remote', title: 'New thread' }))
const call = vi.fn()
const desktop = { info: { capabilities: ['localThreads', 'localComputer'] }, bridge: { call } }
vi.mock('convex/react', () => ({ useMutation: () => cloud }))
vi.mock('./DesktopProvider', () => ({ useDesktopBridge: () => desktop }))
let tier: 'free' | 'paid' = 'paid'
vi.mock('@/hooks/use-workspace-scope', () => ({ useWorkspacePlanTier: () => tier }))
vi.mock('./useLocalThreads', () => ({ useLocalThreadOwner: (workspaceId: string) => ({ workspaceId, userId: 'viewer' }) }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); tier = 'paid' })

const agent = { id: 'a', allowedToolIds: ['capability:local_computer'] } as Parameters<ReturnType<typeof useNewAgentThread>>[0]

test.each(['cloud', 'private_abcdefgh', 'denied', 'failure'])('direct creation: %s with blocked storage', async scenario => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { setItem() { throw new Error('blocked') }, getItem() { throw new Error('blocked') } })
  let start!: ReturnType<typeof useNewAgentThread>
  function Probe({ id }: { id: string }) {
    useRememberThreadPlace(scenario, id)
    const open = useNewAgentThread(scenario)
    React.useEffect(() => { start = open }, [open])
    return null
  }
  let view: ReturnType<typeof create>
  const local = scenario !== 'cloud'
  await act(() => { view = create(<Probe id={local ? 'cloud' : 'private_abcdefgh'} />) })
  try {
    await act(() => view.update(<Probe id={local ? 'private_abcdefgh' : 'cloud'} />))
    if (scenario === 'failure') {
      call.mockRejectedValueOnce(new Error('offline'))
      await expect(start(agent)).rejects.toThrow('offline')
      expect(cloud).not.toHaveBeenCalled()
    } else if (scenario === 'denied' || !local) {
      await start(scenario === 'denied' ? { ...agent, allowedToolIds: [] } : agent)
      expect(cloud).toHaveBeenCalledWith({ workspaceId: scenario, agentId: 'a' })
      expect(call).not.toHaveBeenCalled()
    } else {
      const { conversationId } = await start(agent)
      expect(conversationId).toMatch(/^private_/)
      expect(call).toHaveBeenCalledWith('localThreads.create', { owner: { userId: 'viewer', workspaceId: scenario }, threadId: conversationId, agentId: 'a', folder: null })
      expect(cloud).not.toHaveBeenCalled()
    }
  } finally { await act(() => view.unmount()) }
})

test('on Free a new thread starts on this computer, even after one in the cloud', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  tier = 'free'
  let start!: ReturnType<typeof useNewAgentThread>
  function Probe() {
    useRememberThreadPlace('free', 'cloud')
    const open = useNewAgentThread('free')
    React.useEffect(() => { start = open }, [open])
    return null
  }
  let view: ReturnType<typeof create>
  await act(() => { view = create(<Probe />) })
  try {
    expect((await start(agent)).conversationId).toMatch(/^private_/)
    expect(cloud).not.toHaveBeenCalled()
  } finally { await act(() => view.unmount()) }
})
