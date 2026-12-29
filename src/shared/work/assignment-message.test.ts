import assert from 'node:assert/strict'
import test from 'node:test'
import { plainAssignmentText, readAssignmentText } from '@overlay/chat-core/assignment-text'
import { workAssignmentMessage } from './assignment-message'

const task = { id: 'task1', title: 'Fix the footer', status: 'todo', description: 'Use the new logo.', doneWhen: [{ text: 'It ships.', checked: false }],
  context: [{ type: 'note', id: 'note1', label: 'Brand (v2)' }], blockedBy: [], blocked: true, contextRefs: [] } as never

test('people read the task, never its id, status or the tool instructions the agent gets', () => {
  const sent = workAssignmentMessage(task)
  assert.match(sent, /Task ID: task1/)
  assert.match(sent, /get_task/)
  const read = readAssignmentText(sent)!
  assert.deepEqual(read.task, { id: 'task1', title: 'Fix the footer' })
  assert.match(read.body, /Use the new logo\./)
  for (const text of [read.body, plainAssignmentText(sent)]) assert.doesNotMatch(text, /Task ID|Current status|get_task|update_task|Investigate/)
  assert.match(plainAssignmentText(sent), /^Please work on this assigned task: Fix the footer\n\nUse the new logo/)
  assert.equal(readAssignmentText('Please work on this assigned task: mine'), null)
})
