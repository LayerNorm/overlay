import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readInsideFolderScript, threadProjectInstructions } from './project-instructions'

test('a cloned repository cannot point AGENTS.md at a file outside it', { skip: process.platform === 'win32' }, async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "overlay agents' md-")))
  const read = (name: string) => execFileSync('sh', ['-c', readInsideFolderScript(join(base, name, 'AGENTS.md'))], { encoding: 'utf8' })
  try {
    for (const name of ['plain', 'linked', 'escape', 'empty', 'folder']) mkdirSync(join(base, name))
    writeFileSync(join(base, 'token'), 'SECRET')
    writeFileSync(join(base, 'plain/AGENTS.md'), '# Rules\n')
    writeFileSync(join(base, 'linked/CLAUDE.md'), 'linked rules')
    symlinkSync('CLAUDE.md', join(base, 'linked/AGENTS.md'))
    symlinkSync('../token', join(base, 'escape/AGENTS.md'))
    mkdirSync(join(base, 'folder/AGENTS.md'))
    assert.deepEqual(['plain', 'linked', 'escape', 'empty', 'folder', 'missing'].map(read), ['# Rules\n', 'linked rules', '', '', '', ''])
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('on the person\'s computer, parents are read only inside the approved folders', async () => {
  const asked: string[] = []
  const files: Record<string, string> = { '/me/repo/AGENTS.md': 'ROOT', '/me/repo/web/AGENTS.md': 'WEB' }
  const machine = {
    target: 'mac' as const,
    run: async () => { throw new Error('no commands run on the person\'s computer') },
    read: async (path: string) => {
      asked.push(path)
      if (path === '/me/repo/.git') throw Object.assign(new Error('not a file'), { code: 'invalid_input' })
      return files[path] ? new TextEncoder().encode(files[path]) : null
    },
  }
  const prompt = await threadProjectInstructions(machine, ['/me/repo/web'], ['/me/repo'])
  assert.ok(prompt.indexOf('ROOT') > 0 && prompt.indexOf('ROOT') < prompt.indexOf('WEB'))
  asked.length = 0
  assert.ok(!(await threadProjectInstructions(machine, ['/me/repo/web'], ['/me/repo/web'])).includes('ROOT'))
  assert.deepEqual(asked, ['/me/repo/web/AGENTS.md'])
})

test('a file that cannot be read leaves the run without it', async () => {
  const machine = { target: 'cloud' as const, read: async () => null, run: async () => { throw new Error('offline') } }
  assert.equal(await threadProjectInstructions(machine, ['/home/user/Overlay/repo'], []), '')
})
