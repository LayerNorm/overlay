import { beforeEach, expect, test, vi } from 'vitest'
import type { NativeHarnessAccess, NativeHarnessContext } from './native-access'
import { prepareThreadWork } from './thread-work-steps'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), copy: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('./native-access', () => ({ refreshNativeHarnessAccess: mocks.refresh }))
vi.mock('@/server/agents/thread-work/thread-work-service', () => ({ prepareThreadWork: mocks.copy }))

const access = { actorUserId: 'user', workspaceId: 'workspace', agentId: 'agent', runId: 'workspace:run' } as NativeHarnessAccess
const withFolders = { work: { folders: [] }, agentName: 'Atlas' } as unknown as NativeHarnessContext

beforeEach(() => {
  vi.resetAllMocks()
  mocks.copy.mockResolvedValue('Copied.')
})

test('access is checked in full right before folders are copied', async () => {
  await expect(prepareThreadWork(access, withFolders, true)).resolves.toBe('Copied.')
  expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith(access, withFolders, undefined, { renewalMode: true, renewLease: true })
  expect(mocks.refresh.mock.invocationCallOrder[0]).toBeLessThan(mocks.copy.mock.invocationCallOrder[0]!)
})

test('access lost after the run started stops it before anything is copied', async () => {
  mocks.refresh.mockRejectedValue(new Error('Native harness permission was revoked.'))
  await expect(prepareThreadWork(access, withFolders, true)).rejects.toThrow('permission was revoked')
  expect(mocks.copy).not.toHaveBeenCalled()
})

test('a failed copy becomes a note for the agent and never ends the run', async () => {
  mocks.copy.mockRejectedValue(new Error('The computer is offline.'))
  await expect(prepareThreadWork(access, withFolders, true)).resolves.toBe('Folder setup failed: The computer is offline.')
})

test('runs without folders, and runs that do not own the reply, add no check', async () => {
  await expect(prepareThreadWork(access, {} as NativeHarnessContext, true)).resolves.toBe('')
  await expect(prepareThreadWork(access, withFolders, false)).resolves.toBe('')
  expect(mocks.refresh).not.toHaveBeenCalled()
  expect(mocks.copy).not.toHaveBeenCalled()
})
