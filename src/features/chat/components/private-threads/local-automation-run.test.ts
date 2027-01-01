import assert from 'node:assert/strict'
import test from 'node:test'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { ensureAutomationThread, runLocalAutomation, settleLocalAutomation } from './local-automation-run'

const owner = { userId: 'sam', workspaceId: 'ws' }
const settings = { model: { provider: 'openai', modelId: 'm' }, agent: { name: 'Overlay' }, approvalMode: 'ask' } as never
const automation = { id: 'automation1', name: 'Digest', agentId: 'overlay', instructions: 'Say hi' }
const reply = { id: 'a', role: 'assistant', parts: [{ type: 'text', text: 'Hi' }] }

/** A desktop app in memory: each sent turn ends as `ends` says. */
function world({ exists = true, running = false, messages = [] as unknown[], ends = {} as { state?: string; error?: string }, claimed = 'run1' as string | null } = {}) {
  const log: string[] = []
  const finished: unknown[] = []
  const listeners = new Set<(value: never) => void>()
  const end = (turnId: string, state = 'finished', error?: string) => {
    running = false
    for (const listener of [...listeners]) listener({ threadId: 'private_autoautomation1', turnId, state, error } as never)
  }
  const bridge = {
    on(_event: string, listener: (value: never) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async call(method: string, input: { turnId: string }) {
      if (method !== 'localThreads.get') log.push(method.slice('localThreads.'.length))
      if (method === 'localThreads.get') {
        if (!exists) throw new Error('gone')
        return { thread: {}, messages, running }
      }
      if (method === 'localThreads.create') exists = true
      if (method === 'localThreads.send') { messages = [...messages, reply]; setTimeout(() => end(input.turnId, ends.state, ends.error)) }
      return {}
    },
  } as unknown as DesktopBridge
  const deps = {
    bridge, owner,
    claim: async () => { log.push('claim'); return claimed },
    finish: async (_id: string, result: unknown) => { finished.push(result) },
  }
  return { deps, log, finished, end, listening: () => listeners.size }
}

test('a run starts the automation’s thread the first time, sends its instructions and says it ended', async () => {
  const w = world({ exists: false })
  await runLocalAutomation(automation, settings, w.deps)
  assert.deepEqual(w.log, ['claim', 'create', 'send'])
  assert.deepEqual(w.finished, [{}])
  assert.equal(w.listening(), 0)
})

test('a failed turn, or no AI to run it, fails the run', async () => {
  const failed = world({ ends: { state: 'error', error: 'Rate limited' } })
  await runLocalAutomation(automation, settings, failed.deps)
  assert.deepEqual(failed.finished, [{ error: 'Rate limited' }])
  const none = world()
  await runLocalAutomation(automation, 'Connect your own AI to work free on this computer.', none.deps)
  assert.deepEqual([none.log, none.finished], [['claim'], [{ error: 'Connect your own AI to work free on this computer.' }]])
})

test('nothing is sent when another window took the run', async () => {
  const w = world({ claimed: null })
  await runLocalAutomation(automation, settings, w.deps)
  assert.deepEqual([w.log, w.finished], [['claim'], []])
})

test('it waits while its owner is talking to it', async () => {
  const w = world({ running: true })
  const run = runLocalAutomation(automation, settings, w.deps)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(w.log, [])
  w.end('theirs')
  await run
  assert.deepEqual(w.log, ['claim', 'send'])
})

test('a run left open is settled from its thread', async () => {
  const quit = world({ messages: [{ id: 'u', role: 'user', parts: [] }] })
  await settleLocalAutomation('automation1', 'run1', quit.deps)
  assert.deepEqual(quit.finished, [{ error: 'Overlay closed before this run finished.' }])
  const done = world({ messages: [reply] })
  await settleLocalAutomation('automation1', 'run1', done.deps)
  assert.deepEqual(done.finished, [{}])
})

test('its thread is started again when the desktop app was too busy, and a lasting failure says why', async () => {
  const busy = (refusals: number) => {
    let calls = 0
    let exists = false
    const bridge = {
      async call(method: string) {
        if (calls++ < refusals) throw new Error('Too many desktop operations.')
        if (method === 'localThreads.create') exists = true
        else if (!exists) throw new Error('gone')
        return {}
      },
    } as unknown as DesktopBridge
    return ensureAutomationThread({ bridge, owner }, automation, 0)
  }
  assert.equal(await busy(3), 'private_autoautomation1')
  await assert.rejects(busy(Infinity), /Too many desktop operations/)
})
