import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyComputerChoice, applyFolderChoice, isExcludedWorkPath, localWorkBase, sameThreadWork, threadWorkProblem,
  threadWorkErrorText, workDirectoryName,
  type ThreadFolder,
} from './thread-work'

const launch: ThreadFolder = { source: 'overlay', fileId: 'f1', name: 'Launch' }
const repo: ThreadFolder = { source: 'github', repository: 'northwind/web', installationId: 7 }
const macFolder: ThreadFolder = { source: 'mac', environmentId: 'env-a', path: '/Users/me/code/site' }

test('a folder on a computer pins the thread to that computer', () => {
  assert.equal(threadWorkProblem({ computer: { kind: 'cloud' }, folders: [macFolder] }), 'A folder on a computer can only be used by a thread that runs on that computer.')
  assert.equal(threadWorkProblem({ computer: { kind: 'mac', environmentId: 'env-b' }, folders: [macFolder] }), 'A folder on a computer can only be used by a thread that runs on that computer.')
  assert.equal(threadWorkProblem({ computer: { kind: 'mac', environmentId: 'env-a' }, folders: [macFolder] }), null)
})

test('repositories are cloned only on the cloud computer', () => {
  assert.equal(threadWorkProblem({ folders: [repo] }), null)
  assert.match(threadWorkProblem({ computer: { kind: 'mac', environmentId: 'env-a' }, folders: [repo] }) ?? '', /cloned in the cloud/)
  assert.equal(threadWorkProblem({ folders: [{ ...repo, repository: '../etc' }] }), 'That repository name isn’t valid.')
})

test('folders are unique and limited', () => {
  assert.equal(threadWorkProblem({ folders: [launch, launch] }), 'A folder is listed twice.')
  const many = Array.from({ length: 6 }, (_, index) => ({ ...launch, fileId: `f${index}` }))
  assert.match(threadWorkProblem({ folders: many }) ?? '', /at most 5/)
})

test('choosing a folder or computer keeps the combination valid', () => {
  assert.deepEqual(applyFolderChoice({ folders: [] }, macFolder), { computer: { kind: 'mac', environmentId: 'env-a' }, folders: [macFolder] })
  assert.deepEqual(applyFolderChoice({ computer: { kind: 'mac', environmentId: 'env-a' }, folders: [] }, repo), { computer: { kind: 'cloud' }, folders: [repo] })
  assert.deepEqual(applyComputerChoice({ computer: { kind: 'mac', environmentId: 'env-a' }, folders: [macFolder, launch] }, { kind: 'cloud' }),
    { computer: { kind: 'cloud' }, folders: [launch] })
  assert.deepEqual(applyComputerChoice({ folders: [repo, launch] }, { kind: 'mac', environmentId: 'env-a' }),
    { computer: { kind: 'mac', environmentId: 'env-a' }, folders: [launch] })
})

test('dependencies, git internals and secrets are never copied', () => {
  for (const path of ['node_modules/a.js', 'src/.git/HEAD', '.env', 'app/.env.local', 'dist/app.js']) assert.equal(isExcludedWorkPath(path), true, path)
  for (const path of ['README.md', '.env.example', 'docs/build-notes.md', 'environment.md']) assert.equal(isExcludedWorkPath(path), false, path)
})

test('folder names are safe path segments', () => {
  assert.equal(workDirectoryName('Q4/Launch: plan'), 'Q4-Launch- plan')
  assert.equal(workDirectoryName('..hidden'), 'hidden')
  assert.equal(workDirectoryName('   '), 'folder')
})

test('Overlay Files copies go in the desktop app’s work folder, or inside the first folder of other computers', () => {
  assert.equal(localWorkBase('/Users/sam/Overlay Files', '/Users/sam'), '/Users/sam/Overlay Files')
  assert.equal(localWorkBase('/Users/sam/code/', '/Users/sam'), '/Users/sam/code/Overlay Files')
  assert.equal(localWorkBase(undefined, '/Users/sam'), '/Users/sam/Overlay Files')
})

test('the same computer and folders compare equal, whatever the cloud default looks like', () => {
  const folder = { source: 'overlay' as const, fileId: 'f1', name: 'Launch' }
  assert.equal(sameThreadWork({ folders: [folder] }, { computer: { kind: 'cloud' }, folders: [{ ...folder, name: 'Renamed' }] }), true)
  assert.equal(sameThreadWork({ folders: [] }, { computer: { kind: 'mac', environmentId: 'env-a' }, folders: [] }), false)
  assert.equal(sameThreadWork({ folders: [folder] }, { folders: [] }), false)
})

test('a refused choice says why, even when production Convex hides the message', () => {
  const production = Object.assign(new Error('[CONVEX M(agents/threadWork:set)] [Request ID: x] Server Error'), { data: 'THREAD_WORK_MAC_UNAVAILABLE' })
  assert.equal(threadWorkErrorText(production, 'fallback'), 'That computer isn’t connected to your account anymore.')
  const locked = Object.assign(new Error('Server Error'), { data: 'A thread’s computer and folder can’t be changed after its first message.' })
  assert.equal(threadWorkErrorText(locked, 'fallback'), 'A thread’s computer and folder can’t be changed after its first message.')
  assert.equal(threadWorkErrorText(new Error('Uncaught ConvexError: THREAD_NOT_FOUND\n  at handler'), 'fallback'), 'This thread isn’t available to you.')
  assert.equal(threadWorkErrorText(new Error('[Request ID: x] Server Error'), 'fallback'), 'fallback')
  assert.equal(threadWorkErrorText(Object.assign(new Error('x'), { data: 'SOMETHING_NEW' }), 'fallback'), 'fallback')
})
