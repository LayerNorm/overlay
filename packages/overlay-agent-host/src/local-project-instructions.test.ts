import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { localProjectInstructions } from './local-project-instructions'

test('AGENTS.md is read from the repo root down, only inside the approved folders', { skip: process.platform === 'win32' }, async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-agents-md-')))
  const repo = join(base, 'repo')
  const web = join(repo, 'web')
  const linked = join(base, 'linked')
  try {
    await mkdir(join(repo, '.git'), { recursive: true }); await mkdir(web); await mkdir(linked)
    await writeFile(join(base, 'AGENTS.md'), 'OUTSIDE')
    await writeFile(join(repo, 'RULES.md'), 'ROOT RULES')
    // Many projects link AGENTS.md to another file. A link inside the approved folders works.
    await symlink(join(repo, 'RULES.md'), join(repo, 'AGENTS.md'))
    await writeFile(join(web, 'AGENTS.md'), 'WEB RULES')
    await symlink(join(base, 'AGENTS.md'), join(linked, 'AGENTS.md'))

    const both = await localProjectInstructions([web, repo])
    assert.ok(both.indexOf('ROOT RULES') > 0 && both.indexOf('ROOT RULES') < both.indexOf('WEB RULES'))
    assert.equal(both.match(/ROOT RULES/g)?.length, 1)

    const only = await localProjectInstructions([web])
    assert.ok(only.includes('WEB RULES') && !only.includes('ROOT RULES'))
    assert.equal(await localProjectInstructions([linked]), '')
    assert.equal(await localProjectInstructions([join(base, 'missing')]), '')
  } finally { await rm(base, { recursive: true, force: true }) }
})
