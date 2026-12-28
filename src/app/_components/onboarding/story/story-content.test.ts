import assert from 'node:assert/strict'
import test from 'node:test'
import { exportsTalk, firstScreen, lastScreen, RAIL, resumeScreen, screensFor, TOUR } from './story-content'

const web = screensFor({ import: false, computer: false })
const desktop = screensFor({ import: true, computer: true })

test('the desktop app adds its two steps before the apps', () => {
  assert.deepEqual(web, ['name', 'role', 'uses', 'ai', 'memories', 'exports', 'apps', 'tour', 'task', 'plan'])
  assert.deepEqual(desktop, ['name', 'role', 'uses', 'ai', 'memories', 'exports', 'import', 'computer', 'apps', 'tour', 'task', 'plan'])
})

test('a saved step opens on its first question, and Back lands on the last one of the step before', () => {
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

test('the answer about old chats says what came over and what is still on its way', () => {
  assert.deepEqual(exportsTalk({ imported: 0, waiting: [] }), { reply: 'Skip for now', lines: ['No problem. You can do this anytime in Settings → Import.'] })
  assert.equal(exportsTalk({ imported: 1, waiting: [] }).reply, 'Imported 1 chat')
  assert.deepEqual(exportsTalk({ imported: 0, waiting: ['ChatGPT', 'Gemini'] }), { reply: 'Requested ChatGPT and Gemini', lines: ['I’ll remind you when it’s time to add your ChatGPT and Gemini files.'] })
  assert.deepEqual(exportsTalk({ imported: 1210, waiting: ['Claude'] }).reply, 'Imported 1,210 chats, requested Claude')
})

test('everything on the tour lands somewhere in the sidebar, and every place gets something', () => {
  assert.deepEqual([...new Set(TOUR.map((place) => place.to))], RAIL.map((item) => item.key))
})
