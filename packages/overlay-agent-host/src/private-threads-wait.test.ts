import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LocalToolExecutor } from './local-tools'
import { privateComputerTools } from './private-threads-tools'

const options = { toolCallId: 'call', messages: [] } as never

async function thread() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-private-wait-')))
  const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [base] }) })
  const stop = new AbortController()
  const tools = privateComputerTools({ executor, approvalMode: 'auto', abortSignal: stop.signal })
  const run = async (name: string, input: unknown) => await tools[name]!.execute!(input, options) as Record<string, unknown>
  return { run, stop, close: async () => { await executor.shutdown(); await rm(base, { recursive: true, force: true }) } }
}

test('a private thread waits for its own command and reads how it ended', { skip: process.platform === 'win32' }, async () => {
  const t = await thread()
  try {
    const { id } = await t.run('computer_terminal', { action: 'start', command: 'sleep 1; echo done; exit 3' })
    assert.deepEqual(await t.run('computer_terminal', { action: 'status', id }), { running: true, exitCode: null })
    const result = await t.run('harness_wait', { seconds: 60, terminalId: id })
    assert.deepEqual([result.status, result.exitCode], ['job_ended', 3])
    assert.ok(Number(result.waitedSeconds) < 20)
    assert.equal((await t.run('harness_wait', { seconds: 60, terminalId: 't-000000000000' })).status, 'job_not_found')
  } finally { await t.close() }
})

test('Stop ends a private wait at once', { skip: process.platform === 'win32' }, async () => {
  const t = await thread()
  try {
    const startedAt = Date.now()
    setTimeout(() => t.stop.abort(), 200)
    assert.equal((await t.run('harness_wait', { seconds: 3600 })).status, 'stopped')
    assert.ok(Date.now() - startedAt < 3_000)
  } finally { await t.close() }
})
