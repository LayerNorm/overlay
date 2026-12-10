import assert from 'node:assert/strict'
import test from 'node:test'
import type { RunPlanItem } from '@layernorm/overlay-agent-bridge-protocol'
import { PrivatePlan, privateControlTools } from './private-threads-control'

test('the plan keeps step status when revised, refuses bad updates and saves every change', async () => {
  let saved: readonly RunPlanItem[] = []
  const save = (steps: readonly RunPlanItem[]) => { saved = structuredClone(steps) }
  const plan = new PrivatePlan([], save)
  assert.equal(plan.note(), '')
  const tools = privateControlTools({ plan, questions: false })
  assert.equal('harness_report_blocker' in tools, false)
  const call = async (name: string, input: unknown) =>
    await tools[name]!.execute!(input as never, { toolCallId: name, messages: [], context: {} } as never) as Record<string, unknown>
  await call('harness_set_plan', { steps: [{ id: 'a', title: 'Read' }, { id: 'b', title: 'Write' }] })
  await call('harness_update_step', { id: 'a', status: 'done' })
  assert.equal((await call('harness_update_step', { id: 'zzz', status: 'done' })).success, false)
  assert.equal((await call('harness_set_plan', { steps: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }] })).success, false)
  assert.deepEqual(saved, [{ id: 'a', title: 'Read', status: 'done' }, { id: 'b', title: 'Write', status: 'pending' }])

  const reopened = new PrivatePlan([...saved], save)
  assert.match(reopened.note(), /"Write","status":"pending"/)
  reopened.set([{ id: 'a', title: 'Read again' }])
  assert.deepEqual(saved, [{ id: 'a', title: 'Read again', status: 'done' }])
  assert.equal(reopened.note(), '')
})

test('a new plan after a finished one starts fresh, but a finished step keeps its status when the plan grows', () => {
  const plan = new PrivatePlan([], () => undefined)
  plan.set([{ id: '1', title: 'Read the code' }, { id: '2', title: 'Fix it' }])
  plan.update('1', 'done')
  assert.deepEqual(plan.set([{ id: '1', title: 'Read all the code' }, { id: '2', title: 'Fix it' }]).map(step => step.status), ['done', 'pending'])
  plan.update('2', 'done')
  assert.deepEqual(plan.set([{ id: '2', title: 'Fix it' }, { id: '3', title: 'Test it' }]).map(step => step.status), ['done', 'pending'])
  plan.update('3', 'skipped')
  assert.deepEqual(plan.set([{ id: '2', title: 'Design billing' }, { id: '3', title: 'Test it' }]).map(step => step.status), ['pending', 'pending'])
})

test('a batch applies its successful prefix with one durable plan write', async () => {
  const writes: Array<readonly RunPlanItem[]> = []
  const plan = new PrivatePlan([], steps => { writes.push(structuredClone(steps)) })
  plan.set([{ id: 'first', title: 'First' }, { id: 'last', title: 'Last' }])
  const update = privateControlTools({ plan, questions: false }).harness_update_step
  const result = await update!.execute!({ updates: [
    { id: 'first', status: 'running' },
    { id: 'missing', status: 'done' },
    { id: 'last', status: 'done' },
  ] } as never, { toolCallId: 'batch', messages: [], context: {} } as never)
  assert.deepEqual(result, {
    success: false, applied: [{ id: 'first', status: 'running' }], failedStepId: 'missing',
    error: 'There is no step with that ID.', plan: writes[1],
  })
  assert.equal(writes.length, 2)
  assert.deepEqual(plan.current.map(step => step.status), ['running', 'pending'])
})
