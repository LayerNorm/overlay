import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { localFileAction, openLocalFile } from './local-file-open'

describe('localFileAction', () => {
  it('opens plain folders, media and documents', () => {
    expect(localFileAction('/Users/you/Ads/Output', true)).toBe('open')
    expect(localFileAction('/Users/you/Ads/B-Story-Vertical.MP4', false)).toBe('open')
    expect(localFileAction('/Users/you/report.pdf', false)).toBe('open')
  })

  it('only shows anything that could run a program', () => {
    for (const path of ['/Applications/Evil.app', '/tmp/x.pkg', '/tmp/x.workflow']) expect(localFileAction(path, true)).toBe('reveal')
    for (const path of ['/tmp/run.command', '/tmp/run.sh', '/tmp/tool', '/tmp/page.html', '/tmp/x.docm', '/tmp/x.dmg']) {
      expect(localFileAction(path, false)).toBe('reveal')
    }
  })
})

describe('openLocalFile', () => {
  const shell = () => ({ openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() })

  it('checks the file a link points to, not the link', async () => {
    const root = mkdtempSync(join(tmpdir(), 'local-file-open-'))
    const script = join(root, 'run.command')
    writeFileSync(script, 'echo hi')
    const disguised = join(root, 'video.mp4')
    symlinkSync(script, disguised)
    const calls = shell()
    await expect(openLocalFile(disguised, calls)).resolves.toEqual({ shown: 'revealed' })
    expect(calls.openPath).not.toHaveBeenCalled()
    expect(calls.showItemInFolder).toHaveBeenCalledWith(expect.stringMatching(/run\.command$/))
  })

  it('opens a folder and says when a file is gone', async () => {
    const root = mkdtempSync(join(tmpdir(), 'local-file-open-'))
    const folder = join(root, 'Output')
    mkdirSync(folder)
    const calls = shell()
    await expect(openLocalFile(folder, calls)).resolves.toEqual({ shown: 'opened' })
    expect(calls.openPath).toHaveBeenCalledOnce()
    await expect(openLocalFile(join(root, 'missing.mp4'), calls)).rejects.toThrow('isn’t on this computer')
  })
})
