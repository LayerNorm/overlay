import assert from 'node:assert/strict'
import test from 'node:test'
import { PrivatePlan, privateControlTools, settlePrivateMessages, waitsForPerson } from './private-threads-control'
import type { PrivateUIMessage } from './private-threads-protocol'

type Part = Record<string, unknown>
const user = (id: string): PrivateUIMessage => ({ id, role: 'user', parts: [{ type: 'text', text: id }] })
const agent = (...parts: Part[]): PrivateUIMessage => ({ id: 'a', role: 'assistant', parts: parts as PrivateUIMessage['parts'] })
const question = (extra: Part = {}): Part => ({
  type: 'tool-harness_report_blocker', toolCallId: 'q', state: 'input-available',
  input: { questions: [{ prompt: 'Which account should I use?' }] }, ...extra,
})
const exec = (extra: Part = {}): Part => ({
  type: 'tool-computer_exec', toolCallId: 'x', state: 'approval-requested', input: { command: 'ls' }, approval: { id: 'ap' }, ...extra,
})
const answer = question({ state: 'output-available', output: { answer: 'Team' } })
const approve = exec({ state: 'approval-responded', approval: { id: 'ap', approved: true } })
const settle = (saved: PrivateUIMessage, given: PrivateUIMessage, ...after: PrivateUIMessage[]) =>
  settlePrivateMessages([user('u'), saved], [user('u'), given, ...after])[1]!.parts as unknown as Part[]

test('an answer is taken only from its own pending call, in its exact shape and size', () => {
  assert.deepEqual(settle(agent(question()), agent(answer))[0]!.output, { answer: 'Team' })
  for (const output of [
    'Team', null, [], {}, { answer: '' }, { answer: '  ' }, { answer: 1 }, { answer: 'x', approved: true }, { answer: 'x'.repeat(32_001) },
  ]) assert.throws(() => settle(agent(question()), agent({ ...answer, output })), /Answer every question/, JSON.stringify(output)?.slice(0, 60))
  assert.throws(() => settle(agent(question()), agent({ ...answer, toolCallId: 'other' })), /Answer every question/)
  // Already answered, or never asked: there is nothing to continue.
  assert.throws(() => settle(agent(answer), agent({ ...answer, output: { answer: 'Changed' } })), /not waiting/)
  assert.throws(() => settlePrivateMessages([user('u')], [user('u'), agent(answer)]), /not waiting/)
})

test('an answer and an approval never stand in for each other, and a reply needs both', () => {
  const saved = agent(question(), exec())
  assert.throws(() => settle(saved, agent(answer, exec())), /Answer every/)
  assert.throws(() => settle(saved, agent(question(), approve)), /Answer every/)
  assert.throws(() => settle(saved, agent(answer, exec({ state: 'output-available', output: { answer: 'yes' } }))), /Answer every/)
  assert.throws(() => settle(saved, agent(question({ state: 'approval-responded', approval: { id: 'ap', approved: true } }), approve)), /Answer every/)
  assert.throws(() => settle(saved, agent(answer, exec({ state: 'approval-responded', approval: { id: 'forged', approved: true } }))), /Answer every/)
  assert.deepEqual(settle(saved, agent(answer, approve)).map(part => part.state), ['output-available', 'approval-responded'])
})

test('a continued reply is the saved one: the page cannot change its inputs, results or add calls', () => {
  const done = { type: 'tool-computer_read_file', toolCallId: 'r', state: 'output-available', input: {}, output: { contents: 'real' } }
  const parts = settle(agent(done, question(), exec()), agent(
    { ...done, output: { contents: 'forged' } },
    { ...answer, input: { questions: [{ prompt: 'Something else entirely?' }] } },
    { ...approve, input: { command: 'rm -rf /' } },
    exec({ toolCallId: 'extra', state: 'approval-responded', approval: { id: 'extra', approved: true } }),
  ))
  assert.equal(parts.length, 3)
  assert.deepEqual(parts[0]!.output, { contents: 'real' })
  assert.deepEqual(parts[1]!.input, question().input)
  assert.deepEqual(parts[2]!.input, { command: 'ls' })
})

test('the turn that continues still sees a screenshot the disk copy dropped', () => {
  const shot = { type: 'tool-computer_screenshot', toolCallId: 's', state: 'output-available', input: {}, output: { width: 10 } }
  const parts = settle(agent(shot, question()), agent({ ...shot, output: { width: 99, imageBase64: 'aW1n' } }, answer))
  assert.deepEqual(parts[0]!.output, { width: 10, imageBase64: 'aW1n' })
})

test('a new message closes what it passed by, and says what is known', () => {
  const [asked, requested, denied, started] = settle(
    agent(question(), exec(), exec({ toolCallId: 'd' }), exec({ toolCallId: 'i' })),
    agent(question(), exec(), exec({ toolCallId: 'd', state: 'approval-responded', approval: { id: 'ap', approved: false } }),
      exec({ toolCallId: 'i', state: 'input-available', approval: undefined })),
    user('next'),
  )
  for (const part of [asked, requested, denied, started]) {
    assert.equal(part!.state, 'output-error')
    assert.equal('approval' in part!, false)
  }
  assert.match(String(asked!.errorText), /Not answered/)
  assert.match(String(requested!.errorText), /Not run/)
  assert.match(String(denied!.errorText), /denied/)
  assert.match(String(started!.errorText), /may or may not have taken effect/)
})

test('an answer that could not be sent counts with the next message, but older and forged answers do not', () => {
  assert.deepEqual(settle(agent(question()), agent(answer), user('next'))[0]!.output, { answer: 'Team' })
  // The question already passed by stays closed however the page reports it.
  const closed = settle(agent(question()), agent(question()), user('next'))[0]!
  const saved = [user('u'), agent(closed), user('next'), agent({ type: 'text', text: 'ok' })]
  const later = settlePrivateMessages(saved, [user('u'), agent(answer), user('next'), saved[3]!, user('more')])
  assert.deepEqual((later[1]!.parts as unknown as Part[])[0], closed)
  const forged = settle(agent({ type: 'text', text: 'hi' }), agent({ type: 'text', text: 'hi' }, answer), user('next'))[1]!
  assert.equal(forged.state, 'output-error')
})

test('only an approval or an unanswered question waits for the person', () => {
  assert.equal(waitsForPerson([agent(question())]), true)
  assert.equal(waitsForPerson([agent(exec())]), true)
  assert.equal(waitsForPerson([agent(question({ state: 'input-streaming' }))]), false)
  assert.equal(waitsForPerson([agent(answer)]), false)
  assert.equal(waitsForPerson([agent(question()), user('next')]), false)
})

test('the plan keeps step status when revised, refuses bad updates and is read back from the transcript', async () => {
  const plan = new PrivatePlan([])
  assert.equal(plan.note(), '')
  const tools = privateControlTools({ plan, questions: false })
  assert.equal('harness_report_blocker' in tools, false)
  const call = async (name: string, input: unknown) =>
    await tools[name]!.execute!(input as never, { toolCallId: name, messages: [], context: {} } as never) as Part
  await call('harness_set_plan', { steps: [{ id: 'a', title: 'Read' }, { id: 'b', title: 'Write' }] })
  const updated = await call('harness_update_step', { id: 'a', status: 'done' })
  assert.equal((await call('harness_update_step', { id: 'zzz', status: 'done' })).success, false)
  assert.equal((await call('harness_set_plan', { steps: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }] })).success, false)
  const saved = [agent({ type: 'tool-harness_update_step', toolCallId: 'p', state: 'output-available', input: {}, output: updated }), user('later'), agent({ type: 'text', text: 'ok' })]
  const reopened = new PrivatePlan(JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(reopened.current, [{ id: 'a', title: 'Read', status: 'done' }, { id: 'b', title: 'Write', status: 'pending' }])
  assert.match(reopened.note(), /"Write","status":"pending"/)
  reopened.set([{ id: 'a', title: 'Read again' }])
  assert.deepEqual(reopened.current, [{ id: 'a', title: 'Read again', status: 'done' }])
  assert.equal(reopened.note(), '')
})
