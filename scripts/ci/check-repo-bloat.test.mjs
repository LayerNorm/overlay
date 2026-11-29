import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { findBloat, MAX_HTML_BYTES } from './check-repo-bloat.mjs'

const script = fileURLToPath(new URL('./check-repo-bloat.mjs', import.meta.url))

function repo(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'repo-bloat-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  // Git hooks set GIT_* variables that would point these commands at the real repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', ...args,
  ], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    writeFileSync(path.join(cwd, file), content)
  }
  const commit = (message) => {
    git('add', '-A', '-f')
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  write('README.md', 'base')
  return { cwd, env, git, write, commit, base: commit('base') }
}

const large = 'x'.repeat(MAX_HTML_BYTES + 1)

test('allows normal files and HTML at the size limit', (t) => {
  const r = repo(t)
  r.write('mockups/small.html', 'x'.repeat(MAX_HTML_BYTES))
  r.write('src/data.json', large)
  r.write('src/next/page.ts', 'ok')
  r.commit('normal files')
  assert.deepEqual(findBloat({ base: r.base, cwd: r.cwd }), [])
})

test('finds a cache and a large page that a later commit deleted', (t) => {
  const r = repo(t)
  r.write('apps/admin/.next/cache/00001.sst', 'cache')
  r.write('mockups/página grande.HTML', large)
  const added = r.commit('add')
  r.git('rm', '-rq', 'apps', 'mockups')
  r.commit('delete')
  const problems = findBloat({ base: r.base, cwd: r.cwd })
  assert.deepEqual(problems.map((p) => [p.commit, p.path]), [
    [added, 'apps/admin/.next/cache/00001.sst'], [added, 'mockups/página grande.HTML'],
  ])
})

test('allows deleting an old large page but not adding it back', (t) => {
  const r = repo(t)
  r.write('old.html', large)
  const base = r.commit('old page')
  r.git('rm', '-q', 'old.html')
  const removed = r.commit('delete it')
  assert.deepEqual(findBloat({ base, cwd: r.cwd }), [])
  r.write('old.html', large)
  r.commit('add it back')
  assert.equal(findBloat({ base: removed, cwd: r.cwd }).length, 1)
})

test('checks what a merge itself adds, not files already on the base branch', (t) => {
  const r = repo(t)
  r.git('checkout', '-q', '-b', 'feature')
  r.write('feature.txt', 'feature')
  r.commit('feature')
  r.git('checkout', '-q', 'main')
  r.write('old.html', large)
  const main = r.commit('old page already on main')
  r.git('checkout', '-q', 'feature')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'main')
  r.commit('clean merge')
  assert.deepEqual(findBloat({ base: main, cwd: r.cwd }), [])
  r.write('.turbo/cache.bin', 'cache')
  r.git('add', '-A', '-f')
  r.git('commit', '-q', '--amend', '--no-edit')
  assert.deepEqual(findBloat({ base: main, cwd: r.cwd }).map((p) => p.path), ['.turbo/cache.bin'])
})

test('the command fails on problems, missing commits or a missing head', (t) => {
  const r = repo(t)
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: r.cwd, env: r.env, encoding: 'utf8' })
  assert.equal(run(r.base, 'HEAD').status, 0)
  assert.notEqual(run('f'.repeat(40), 'HEAD').status, 0)
  assert.notEqual(run(r.base).status, 0)
  r.write('.next/trace', 'cache')
  r.commit('cache')
  for (const args of [[r.base, 'HEAD'], ['0'.repeat(40), 'HEAD'], []]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /\.next\/trace/)
  }
})
