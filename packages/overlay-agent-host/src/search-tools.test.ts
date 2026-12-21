import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { cloudAgentCommand, searchToolArchives, searchToolTarget, SEARCH_TOOLS_FOLDER } from '@layernorm/overlay-agent-bridge-protocol'
import { pathWithSearchTools, resetSearchToolsForTests, searchTools, searchToolsDirectory, SKIP_DOWNLOAD_ENV } from './search-tools'
import { LocalToolExecutor } from './local-tools'

const run = promisify(execFile)
const posixOnly = process.platform === 'win32' ? 'POSIX shell tests' : false

/** Archives shaped like the real releases, holding shell scripts instead of the binaries. */
async function fakeReleases(base: string, target: 'linux-x64') {
  const files = new Map<string, Buffer>()
  for (const archive of searchToolArchives(target)) {
    const folder = join(base, 'src', archive.folder)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, archive.tool), `#!/bin/sh\necho fake-${archive.tool}\n`, { mode: 0o755 })
    for (const license of archive.licenses) await writeFile(join(folder, license), `license ${license}`)
    await writeFile(join(folder, 'README.md'), 'not extracted')
    const file = join(base, `${archive.tool}.tar.gz`)
    await run('tar', ['-czf', file, '-C', join(base, 'src'), archive.folder])
    files.set(archive.url, await readFile(file))
  }
  return files
}

function fakeFetch(files: Map<string, Buffer>, requested: string[]): typeof fetch {
  return (async (url: string) => {
    requested.push(String(url))
    const body = files.get(String(url))
    return body ? new Response(new Uint8Array(body)) : new Response('missing', { status: 404 })
  }) as typeof fetch
}

/** The real pins don't match fake archives, so the fakes are pinned by their own checksums. */
function fakePins(files: Map<string, Buffer>) {
  return searchToolArchives('linux-x64').map(archive => ({ ...archive, sha256: createHash('sha256').update(files.get(archive.url)!).digest('hex') }))
}

test('pins cover macOS and Linux on both architectures, and Windows on x64', () => {
  assert.equal(searchToolTarget('darwin', 'arm64'), 'darwin-arm64')
  assert.equal(searchToolTarget('linux', 'x64'), 'linux-x64')
  assert.equal(searchToolTarget('win32', 'x64'), 'win32-x64')
  assert.equal(searchToolTarget('win32', 'arm64'), null)
  assert.equal(searchToolTarget('linux', 'ia32'), null)
  for (const target of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64'] as const) {
    const archives = searchToolArchives(target)
    assert.deepEqual(archives.map(archive => archive.tool), ['rg', 'fd'])
    for (const archive of archives) {
      assert.match(archive.sha256, /^[0-9a-f]{64}$/)
      assert.match(archive.url, /^https:\/\/github\.com\/(BurntSushi\/ripgrep|sharkdp\/fd)\/releases\/download\//)
      if (target.startsWith('linux')) assert.match(archive.url, /musl/)
    }
  }
})

test('the tools folder goes at the end of PATH, once', () => {
  assert.equal(pathWithSearchTools(['/usr/bin', '/bin'].join(delimiter), '/state/tools'), ['/usr/bin', '/bin', '/state/tools'].join(delimiter))
  assert.equal(pathWithSearchTools(['/usr/bin', '/state/tools'].join(delimiter), '/state/tools'), ['/usr/bin', '/state/tools'].join(delimiter))
  assert.equal(pathWithSearchTools('/usr/bin', null), '/usr/bin')
})

test('installs checked archives once, keeps only the binary and licenses, and refuses a changed download', { skip: posixOnly }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'overlay-search-tools-'))
  try {
    const files = await fakeReleases(base, 'linux-x64')
    const archives = fakePins(files)
    {
      const requested: string[] = []
      resetSearchToolsForTests()
      const state = join(base, 'state')
      const [first, second] = await Promise.all([
        searchTools(state, { platform: 'linux', arch: 'x64', archives, fetch: fakeFetch(files, requested), env: {} }),
        searchTools(state, { platform: 'linux', arch: 'x64', archives, fetch: fakeFetch(files, requested), env: {} }),
      ])
      assert.equal(first.directory, searchToolsDirectory(state))
      assert.equal(second.directory, first.directory)
      assert.equal(requested.length, 2, 'concurrent callers share one install')
      assert.ok(first.directory!.endsWith(SEARCH_TOOLS_FOLDER))
      assert.equal((await run(join(first.directory!, 'rg'))).stdout.trim(), 'fake-rg')
      assert.equal(await readFile(join(first.directory!, 'licenses', 'fd', 'LICENSE-MIT'), 'utf8'), 'license LICENSE-MIT')
      await assert.rejects(readFile(join(first.directory!, 'README.md')))

      // A later start finds the install without downloading.
      resetSearchToolsForTests()
      const again = await searchTools(state, { platform: 'linux', arch: 'x64', archives, fetch: fakeFetch(files, requested), env: {} })
      assert.equal(again.directory, first.directory)
      assert.equal(requested.length, 2)

      // A download that doesn't match its pin is never installed.
      resetSearchToolsForTests()
      const tampered = new Map([...files].map(([url, bytes]) => [url, Buffer.concat([bytes, Buffer.from('x')])]))
      const other = join(base, 'other')
      const refused = await searchTools(other, { platform: 'linux', arch: 'x64', archives, fetch: fakeFetch(tampered, []), env: {} })
      assert.equal(refused.directory, null)
      assert.match(refused.problem ?? '', /pinned checksum/)
      await assert.rejects(readFile(join(searchToolsDirectory(other), 'rg')))

      resetSearchToolsForTests()
      const skipped = await searchTools(join(base, 'skipped'), { platform: 'linux', arch: 'x64', archives, fetch: fakeFetch(files, requested), env: { [SKIP_DOWNLOAD_ENV]: '1' } })
      assert.equal(skipped.directory, null)
      assert.equal(requested.length, 2)
    }
  } finally {
    resetSearchToolsForTests()
    await rm(base, { recursive: true, force: true })
  }
})

test('agent commands see AI_AGENT, and tests never download the tools', { skip: posixOnly }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'overlay-search-env-'))
  try {
    const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [base] }), platform: 'linux' })
    const outcome = await executor.execute({
      protocolVersion: 1, callId: 'call-env', environmentId: 'env', workspaceId: 'ws', issuedAt: Date.now(), deadlineAt: Date.now() + 30_000,
      request: { kind: 'exec', command: 'printf "%s" "$AI_AGENT"', cwd: base, timeoutMs: 10_000 },
    })
    assert.equal(outcome.ok && (outcome.result as { stdout: string }).stdout, 'overlay')
    await assert.rejects(readFile(join(searchToolsDirectory(join(base, 'state')), '.verified')))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('a cloud archive with the wrong checksum is never extracted, and the command still runs', { skip: posixOnly }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'overlay-prelude-sum-'))
  try {
    const bin = join(base, 'bin')
    await mkdir(bin)
    const log = join(base, 'log')
    // A download that "succeeds" with the wrong bytes, a sha256sum that refuses them, and a tar that records being run.
    await writeFile(join(bin, 'curl'), `#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done; echo bad > "$2"\n`)
    await writeFile(join(bin, 'sha256sum'), `#!/bin/sh\nexit 1\n`)
    await writeFile(join(bin, 'tar'), `#!/bin/sh\necho tar >> ${JSON.stringify(log)}\n`)
    await writeFile(join(bin, 'uname'), `#!/bin/sh\necho x86_64\n`)
    for (const name of ['curl', 'sha256sum', 'tar', 'uname']) await run('chmod', ['755', join(bin, name)])
    const { stdout } = await run('/bin/sh', ['-c', cloudAgentCommand('echo ran')], { env: { HOME: base, PATH: `${bin}:/bin:/usr/bin` } })
    assert.equal(stdout, 'ran\n')
    await assert.rejects(readFile(log, 'utf8'))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('the cloud prelude is valid sh and leaves the command unchanged', { skip: posixOnly }, async () => {
  const command = 'printf "%s|%s" "$AI_AGENT" "$1"'
  const script = cloudAgentCommand(command)
  assert.ok(script.endsWith(`\n${command}`))
  await run('/bin/sh', ['-n', '-c', script])
  // Runs where there are no tools and no network: the command still runs.
  const home = await mkdtemp(join(tmpdir(), 'overlay-prelude-'))
  try {
    const { stdout } = await run('/bin/sh', ['-c', script], { env: { HOME: home, PATH: '/nonexistent' } }).catch(error => error as { stdout: string })
    assert.equal(stdout, 'overlay|')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
