import { expect, test, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { benchmarkState } from './state'
import { runArtifacts } from './artifacts'
import { finishHarness, createHarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import type { HarnessRunnerCheckpoint } from '@/server/harness/ports'

const options = {
  goal: 'fixture',
  toolNames: ['read'],
  modelId: 'openai/gpt-6.2-sol',
  trace: () => {},
  deadlineAt: Date.now() + 120000,
}
const checkpoint: HarnessRunnerCheckpoint = {
  version: 1,
  messages: [{ role: 'user', content: 'start' }],
  invocation: 1,
  modelCall: 5,
  stagnantSegments: 0,
  finalAnswerRequired: false,
  truncatedResponse: false,
  segmentStartedAt: Date.now(),
}

test('persist a settled handoff, claim it once and keep operation identity', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'overlay-check-'))
  try {
    const first = benchmarkState({ ...options, directory })
    await first.ports.claim()
    await first.ports.apply('step', { type: 'checkpoint', summary: 'verified' })
    await first.ports.continueExecution(checkpoint)
    const next = benchmarkState({ ...options, directory })
    expect(next.continuation()).toEqual(checkpoint)
    expect(() => benchmarkState({ ...options, directory })).toThrow()
    const original = await next.ports.read()
    expect((await next.ports.apply('step', { type: 'checkpoint', summary: 'replayed' })).revision).toBe(
      original.revision,
    )
    await next.ports.apply('reserve', { type: 'reserve_model', id: 'model:6', maxCostMicros: 0 })
    await expect(next.ports.continueExecution(checkpoint)).rejects.toThrow()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
test('denied operations, scoped delegation, one settlement and isolated results', async () => {
  let executions = 0
  const { ports } = benchmarkState({
    ...options,
    child: async (req, id, parent) => {
      executions++
      const child = createHarnessSnapshot(
        {
          runId: id,
          goal: req.goal,
          constraints: req.constraints,
          parentRunId: parent.runId,
          rootRunId: parent.rootRunId,
          depth: parent.depth + 1,
          policy: { ...parent.policy, allowedToolIds: req.allowedToolIds },
        },
        Date.now(),
      )
      return finishHarness(child, Date.now(), 'finished')
    },
  })
  await ports.claim()
  await expect(ports.authorizeTool('write')).rejects.toThrow()
  await ports.authorizeTool('read')
  await ports.apply('plan', {
    type: 'replace_plan',
    steps: [
      { id: 'step', title: 'read', dependsOn: [], acceptanceCriteria: ['check'], requiresVerification: false },
    ],
  })
  const request = { stepId: 'step', goal: 'look up', constraints: [], allowedToolIds: ['read'] }
  expect(await ports.delegate({ ...request, allowedToolIds: ['write'] }, 'bad')).toMatchObject({ rejected: true })
  const accepted = await ports.delegate(request, 'good')
  expect(accepted).toMatchObject({ status: 'completed', summary: 'finished' })
  expect(await ports.delegate(request, 'good')).toEqual(accepted)
  expect(executions).toBe(1)
  await expect(ports.readChild('outside')).rejects.toThrow()
})
test('artifact excerpts survive handoff and recheck original access', async () => {
  let granted = true
  const authorize = async (name: string) => {
    if (!granted || name !== 'read') throw new Error('denied')
  }
  const store = runArtifacts('id', options.deadlineAt, authorize)
  const result = await store.prepare([
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'one',
          toolName: 'read',
          output: { type: 'text', value: 'hello'.repeat(24000) },
        },
      ],
    },
    { role: 'user', content: [{ type: 'text', text: 'continue' }] },
  ])
  const rows = store.save()
  const artifactId = rows[0].metadata.artifactId
  expect(JSON.stringify(result)).toContain(artifactId)
  const restored = runArtifacts('id', options.deadlineAt, authorize)
  restored.restore(rows)
  expect(await restored.readArtifact({ artifactId, start: 0, end: 5 })).toMatchObject({
    kind: 'text',
    text: expect.stringContaining('hello'),
  })
  granted = false
  await expect(restored.readArtifact({ artifactId })).rejects.toThrow('denied')
  expect(() => runArtifacts('other', options.deadlineAt, authorize).restore(rows)).toThrow()
})
test('compacts older messages through production context preparation', async () => {
  let calls = 0
  const { ports } = benchmarkState({
    ...options,
    contextWindow: 32000,
    summarize: async () => {
      calls++
      return 'kept the earlier evidence. '.repeat(18)
    },
  })
  await ports.claim()
  const messages = Array.from({ length: 70 }, (_, i) => ({
    role: 'user' as const,
    content: [{ type: 'text' as const, text: i + ' ' + 'evidence '.repeat(i < 35 ? 720 : 2) }],
  }))
  const prepared = await ports.prepareModel({
    state: await ports.read(),
    messages,
    toolNames: ['read'],
    toolDefinitions: [],
    receiptId: 'model:1',
    settings: {},
    instructionContext: { instructions: 'fixture', continuation: false, truncatedResponse: false },
  })
  expect(calls).toBeGreaterThan(0)
  expect(prepared.messages.length).toBeLessThan(messages.length)
  expect((await ports.read()).workingSummary).toContain('earlier evidence')
})
test('terminal decisions are explicit and headless waits never consent', async () => {
  const requests = [{ approvalId: 'one', toolCallId: 'id', toolName: 'read', input: {} }]
  expect(await benchmarkState(options).ports.waitForApproval(requests)).toBeNull()
  for (const answer of ['yes', 'no', '']) {
    const { ports } = benchmarkState({ ...options, ask: async () => answer })
    expect(await ports.waitForApproval(requests)).toEqual(
      answer ? [{ approvalId: 'one', approved: answer === 'yes' }] : null,
    )
  }
})
