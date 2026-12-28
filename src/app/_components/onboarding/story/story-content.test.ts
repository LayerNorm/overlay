import assert from 'node:assert/strict'
import test from 'node:test'
import { firstScreen, lastScreen, resumeScreen, screensFor } from './story-content'

const web = screensFor({ import: false, computer: false })
const desktop = screensFor({ import: true, computer: true })

test('the desktop app adds its two screens before the apps', () => {
  assert.deepEqual(web, ['name', 'role', 'uses', 'ai', 'memories', 'exports', 'apps', 'tour', 'task', 'plan'])
  assert.deepEqual(desktop, ['name', 'role', 'uses', 'ai', 'memories', 'exports', 'import', 'computer', 'apps', 'tour', 'task', 'plan'])
})

test('a step opens on its first screen, and Back lands on the last screen of the step before', () => {
  assert.equal(firstScreen(web, 'memories'), 'ai')
  assert.equal(lastScreen(web, 'memories'), 'memories')
  assert.equal(firstScreen(web, 'connections'), 'exports')
  assert.equal(firstScreen(desktop, 'connections'), 'exports')
  assert.equal(lastScreen(desktop, 'connections'), 'apps')
})

test('a saved session resumes at its step, and a saved task at the plan', () => {
  assert.equal(resumeScreen({ step: 'daily' }, web, false), 'uses')
  assert.equal(resumeScreen({ step: 'task' }, web, false), 'task')
  assert.equal(resumeScreen({ step: 'task', taskDraft: 'Plan my week' }, web, false), 'task')
  assert.equal(resumeScreen({ step: 'task', taskId: 'task-1', taskDraft: 'Plan my week' }, web, false), 'plan')
  assert.equal(resumeScreen({ step: 'task', taskId: 'task-1' }, web, true), 'plan')
})
