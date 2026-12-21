import assert from 'node:assert/strict'
import test from 'node:test'
import { isFullLocalPath, isInsideLocalPath, joinLocalPath, localPathName, trimLocalPath } from './local-paths'

test('full paths on every system are accepted, and network and relative paths are not', () => {
  for (const path of ['/Users/sam', '/', 'C:\\Users\\sam', 'd:/work']) assert.equal(isFullLocalPath(path), true, path)
  for (const path of ['work', '~/work', '', 'C:', 'C:work', '\\\\server\\share', '//server/share']) assert.equal(isFullLocalPath(path), false, path)
})

test('names, joins and trimming use the computer’s own separator', () => {
  assert.equal(localPathName('C:\\Users\\sam\\My Work\\'), 'My Work')
  assert.equal(localPathName('/Users/sam/a\\b'), 'a\\b')
  assert.equal(joinLocalPath('C:\\Users\\sam', 'notes', 'a/b.md'), 'C:\\Users\\sam\\notes\\a\\b.md')
  assert.equal(joinLocalPath('/home/sam/', 'notes', '', 'a.md'), '/home/sam/notes/a.md')
  assert.equal(trimLocalPath('C:\\work\\'), 'C:\\work')
  assert.equal(trimLocalPath('C:\\'), 'C:\\')
  assert.equal(trimLocalPath('//'), '/')
})

test('a folder contains itself and what is under it, never a sibling with the same start', () => {
  assert.equal(isInsideLocalPath('C:\\Work', 'c:\\work\\app'), true)
  assert.equal(isInsideLocalPath('C:\\', 'C:\\work'), true)
  assert.equal(isInsideLocalPath('C:\\Work', 'C:\\Workshop'), false)
  assert.equal(isInsideLocalPath('/home/sam', '/home/sam'), true)
  assert.equal(isInsideLocalPath('/home/sam', '/home/samuel'), false)
  assert.equal(isInsideLocalPath('/home/sam', '/home/Sam/x'), false)
})
