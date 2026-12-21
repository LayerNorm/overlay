import { describe, expect, it } from 'vitest'
import { createLocalHelperEnvironment } from './local-helper-process'

describe('local helper process security', () => {
  it('passes only the minimal runtime environment to native helpers', () => {
    expect(
      createLocalHelperEnvironment({
        HOME: '/Users/test',
        PATH: '/usr/bin:/bin',
        TMPDIR: '/tmp/test',
        LANG: 'en_US.UTF-8',
        OPENAI_API_KEY: 'must-not-leak',
        INTERNAL_API_SECRET: 'must-not-leak',
        DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib'
      }, 'darwin')
    ).toEqual({
      HOME: '/Users/test',
      PATH: '/usr/bin:/bin',
      TMPDIR: '/tmp/test',
      LANG: 'en_US.UTF-8'
    })
  })

  it('adds what Windows and Linux need and still leaves secrets out', () => {
    const source = { PATH: 'p', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\sam', DISPLAY: ':0', SHELL: '/bin/bash', LD_PRELOAD: 'evil', NODE_OPTIONS: '--require evil', OPENAI_API_KEY: 'secret' }
    expect(createLocalHelperEnvironment(source, 'win32')).toEqual({ PATH: 'p', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\sam', NODE_USE_SYSTEM_CA: '1' })
    expect(createLocalHelperEnvironment(source, 'linux')).toEqual({ PATH: 'p', DISPLAY: ':0', SHELL: '/bin/bash', NODE_USE_SYSTEM_CA: '1' })
  })
})
