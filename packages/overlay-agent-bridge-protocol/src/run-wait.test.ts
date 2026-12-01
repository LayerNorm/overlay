import assert from 'node:assert/strict'
import test from 'node:test'
import { RUN_WAIT_CHECK_MAX_MS, runJobStatus, waitForRun, type RunJobStatus } from './index.js'

const terminalId = 't-0123456789ab'

function clock(statuses: RunJobStatus[] = [], stopAfter = Infinity) {
  let now = 1_000
  const pauses: number[] = []
  return { pauses, ports: {
    now: () => now,
    pause: async (ms: number) => { pauses.push(ms); now += ms },
    keepGoing: async () => pauses.length < stopAfter,
    job: async () => statuses.length > 1 ? statuses.shift()! : statuses[0]!,
  } }
}

test('a timed wait lasts exactly as long as asked, checking the run at least once a minute', async () => {
  const { ports, pauses } = clock()
  assert.deepEqual(await waitForRun({ seconds: 3600 }, ports), { status: 'time_passed', waitedSeconds: 3600 })
  assert.ok(pauses.every(ms => ms > 0 && ms <= RUN_WAIT_CHECK_MAX_MS) && pauses.length < 70)
})

test('a job that ends returns early, even if a check failed along the way', async () => {
  const { ports, pauses } = clock([{ state: 'running' }, { state: 'unavailable', message: 'asleep' }, { state: 'ended', exitCode: 1 }])
  const result = await waitForRun({ seconds: 3600, terminalId }, ports)
  assert.deepEqual([result.status, result.exitCode, result.waitedSeconds], ['job_ended', 1, 15])
  assert.equal(pauses.length, 2)
})

test('a finished job, a stopped computer and an unknown session all return at once', async () => {
  for (const [job, status] of [
    [{ state: 'ended', exitCode: 0 }, 'job_ended'], [{ state: 'computer_stopped' }, 'computer_stopped'], [{ state: 'not_found', message: 'gone' }, 'job_not_found'],
  ] as const) {
    const { ports, pauses } = clock([job])
    assert.equal((await waitForRun({ seconds: 60, terminalId }, ports)).status, status)
    assert.equal(pauses.length, 0)
  }
  const { job: _job, ...without } = clock().ports
  void _job
  assert.equal((await waitForRun({ seconds: 60, terminalId }, without)).status, 'job_not_found')
})

test('when time runs out, the result says whether the job is known to be running', async () => {
  const running = await waitForRun({ seconds: 30, terminalId }, clock([{ state: 'running' }]).ports)
  assert.deepEqual([running.status, running.jobRunning], ['time_passed', true])
  const unknown = await waitForRun({ seconds: 30, terminalId }, clock([{ state: 'unavailable', message: 'asleep' }]).ports)
  assert.deepEqual([unknown.status, 'jobRunning' in unknown], ['time_passed', false])
})

test('Stop ends the wait', async () => {
  const { ports, pauses } = clock([{ state: 'running' }], 2)
  assert.equal((await waitForRun({ seconds: 3600, terminalId }, ports)).status, 'stopped')
  assert.equal(pauses.length, 2)
})

test('a status that cannot be read is never taken for a finished job', () => {
  for (const output of [null, {}, { success: false, error: 'offline' }, { running: 'false' }, 'done']) assert.equal(runJobStatus(output).state, 'unavailable')
  assert.deepEqual(runJobStatus({ running: false, exitCode: null }), { state: 'ended', exitCode: null })
  assert.equal(runJobStatus({ success: false, code: 'terminal_not_found', error: 'x' }).state, 'not_found')
  assert.equal(runJobStatus({ error: 'terminal_not_found', message: 'x' }).state, 'not_found')
  assert.equal(runJobStatus({ success: true, running: false, computerStopped: true }).state, 'computer_stopped')
})
