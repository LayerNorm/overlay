import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  OVERLAY_AGENT_PROTOCOL_VERSION,
  localToolCallSchema,
  type FilesystemGrant,
  type LocalToolCall,
  type LocalToolRequest,
  type LocalToolResult,
} from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolExecutor, LocalToolLoop, type LocalToolClient } from './local-tools'
import { jpegSize } from './local-tools-macos'
import { resolveLocalToolPath } from './local-tools-paths'
import { processIdentity } from './process-identity'

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay-local-tools-')))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  await mkdir(root); await mkdir(outside)
  await writeFile(join(outside, 'secret.txt'), 'outside')
  const grant: FilesystemGrant = { mode: 'selected_roots', roots: [root] }
  const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => grant, platform: 'linux' })
  return { base, root, outside, grant, executor, cleanup: () => rm(base, { recursive: true, force: true }) }
}

function call(request: LocalToolRequest, overrides: Partial<LocalToolCall> = {}): LocalToolCall {
  return localToolCallSchema.parse({
    protocolVersion: OVERLAY_AGENT_PROTOCOL_VERSION, callId: `call-${Math.random().toString(16).slice(2)}`,
    environmentId: 'env', workspaceId: 'ws', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000, request, ...overrides,
  })
}

// These use a POSIX shell (pwd, LF output). `local-windows.test.ts` covers Windows PowerShell.
const posixShellOnly = process.platform === 'win32' ? 'POSIX shell tests' : false

test('paths resolve against the first root and cannot leave the approved folders, including through a symlink', async () => {
  const f = await fixture()
  try {
    assert.equal(await resolveLocalToolPath(f.grant, 'notes.md', 'write'), join(f.root, 'notes.md'))
    assert.equal(await resolveLocalToolPath(f.grant, 'new/dir/file.txt', 'write'), join(f.root, 'new/dir/file.txt'))
    await assert.rejects(resolveLocalToolPath(f.grant, join(f.outside, 'secret.txt'), 'read'), /outside the folders/)
    await assert.rejects(resolveLocalToolPath(f.grant, '../outside/secret.txt', 'read'), /outside the folders/)
    await symlink(f.outside, join(f.root, 'escape'))
    await assert.rejects(resolveLocalToolPath(f.grant, 'escape/secret.txt', 'read'), /outside the folders/)
    await assert.rejects(resolveLocalToolPath(f.grant, 'escape/new.txt', 'write'), /outside the folders/)
    const all = await resolveLocalToolPath({ mode: 'all_user_files' }, join(f.outside, 'secret.txt'), 'read')
    assert.equal(all, join(f.outside, 'secret.txt'))
  } finally { await f.cleanup() }
})

test('exec runs in an approved folder with output, exit code and timeout', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    const ok = await f.executor.execute(call({ kind: 'exec', command: 'pwd; echo err >&2; exit 3', timeoutMs: 10_000 }))
    assert.equal(ok.ok, true)
    if (!ok.ok) return
    assert.equal(String(ok.result.stdout).trim(), f.root)
    assert.equal(String(ok.result.stderr).trim(), 'err')
    assert.equal(ok.result.exitCode, 3)
    const slow = await f.executor.execute(call({ kind: 'exec', command: 'sleep 5', timeoutMs: 1_000 }))
    assert.equal(slow.ok, true)
    if (slow.ok) assert.match(String(slow.result.stderr), /timed out/)
    const denied = await f.executor.execute(call({ kind: 'exec', command: 'pwd', cwd: f.outside, timeoutMs: 5_000 }))
    assert.deepEqual(denied.ok ? null : denied.error.code, 'outside_approved_folders')
  } finally { await f.cleanup() }
})

test('long output keeps its end, and only the saved log can be read outside the approved folders', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    // Over 1 MB, so the middle is dropped while the command runs.
    const command = 'echo FIRST; i=0; while [ $i -lt 20000 ]; do echo "line $i ........................................"; i=$((i+1)); done; echo "1 test failed"; echo oops >&2; exit 1'
    const long = await f.executor.execute(call({ kind: 'exec', command, timeoutMs: 60_000, maxOutputChars: 4_000 }))
    assert.ok(long.ok)
    const { stdout, stderr, exitCode, truncated, outputPath } = long.result as { stdout: string; stderr: string; exitCode: number; truncated: boolean; outputPath: string }
    assert.ok(stdout.startsWith('FIRST\n') && stdout.endsWith('1 test failed\n') && stdout.includes('left out'))
    assert.ok(stdout.length + stderr.length <= 4_000)
    assert.deepEqual([stderr, exitCode, truncated], ['oops\n', 1, true])
    const log = await readFile(outputPath, 'utf8')
    assert.ok(log.includes('line 10000 ') && log.includes('1 test failed') && log.includes('oops'))
    assert.equal((await stat(outputPath)).mode & 0o777, 0o600)

    const read = await f.executor.execute(call({ kind: 'read_file', path: outputPath, maxBytes: 5 }))
    assert.equal(read.ok && read.result.found, true)
    const directory = join(outputPath, '..')
    for (const path of [join(directory, 'other.txt'), `${directory}/../../secret.log`, directory]) {
      const denied = await f.executor.execute(call({ kind: 'read_file', path, maxBytes: 5 }))
      assert.equal(denied.ok ? null : denied.error.code, 'outside_approved_folders', path)
    }
    const linked = join(directory, '00000000-0000-0000-0000-000000000000.log')
    await symlink(join(f.outside, 'secret.txt'), linked)
    const escaped = await f.executor.execute(call({ kind: 'read_file', path: linked, maxBytes: 5 }))
    assert.equal(escaped.ok ? null : escaped.error.code, 'outside_approved_folders')
    const overwritten = await f.executor.execute(call({ kind: 'write_file', path: outputPath, contentsBase64: '' }))
    assert.equal(overwritten.ok ? null : overwritten.error.code, 'outside_approved_folders')
    await rm(linked)

    // Short output leaves nothing behind.
    const short = await f.executor.execute(call({ kind: 'exec', command: 'echo hi', timeoutMs: 5_000, maxOutputChars: 4_000 }))
    assert.ok(short.ok && !('outputPath' in short.result))
    assert.equal((await readdir(directory)).length, 1)
  } finally { await f.cleanup() }
})

test('without a limit, output is its first 256 KB, so an end marker only arrives with all of it', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    const run = async (lines: number) => {
      const ran = await f.executor.execute(call({
        kind: 'exec', command: `i=0; while [ $i -lt ${lines} ]; do echo "line $i ........................................"; i=$((i+1)); done; echo END`, timeoutMs: 60_000,
      }))
      assert.ok(ran.ok)
      return ran.result as { stdout: string; truncated: boolean; outputPath?: string }
    }
    // Over the 40,000 characters agents see, but not cut.
    const whole = await run(1_200)
    assert.equal(whole.stdout.split('\n').length, 1_202)
    assert.ok(whole.stdout.endsWith('END\n'))
    assert.deepEqual([whole.truncated, whole.outputPath], [false, undefined])
    // Cut while still under what the host keeps of a stream, and far beyond it.
    for (const lines of [7_000, 20_000]) {
      const cut = await run(lines)
      assert.equal(Buffer.byteLength(cut.stdout), 256 * 1024)
      assert.ok(cut.stdout.startsWith('line 0 ') && !cut.stdout.includes('END') && !cut.stdout.includes('left out'))
      assert.deepEqual([cut.truncated, cut.outputPath], [true, undefined])
    }
  } finally { await f.cleanup() }
})

test('old command logs are removed', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    for (let index = 0; index < 23; index++) {
      await f.executor.execute(call({ kind: 'exec', command: `head -c 5000 /dev/zero | tr '\\0' x`, timeoutMs: 10_000, maxOutputChars: 2_000 }))
    }
    assert.equal((await readdir(join(f.base, 'state', 'local-tools', 'command-output'))).length, 20)
  } finally { await f.cleanup() }
})

test('expired logs are removed from every folder, even where no other command runs', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  const root = join(f.base, 'state', 'local-tools', 'command-output')
  const thread = join(root, 'a'.repeat(64))
  const name = (digit: string) => `${digit.repeat(8)}-0000-0000-0000-000000000000.log`
  try {
    await mkdir(thread, { recursive: true })
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000)
    for (const folder of [root, thread]) {
      for (const digit of ['1', '2']) await writeFile(join(folder, name(digit)), 'x')
      await utimes(join(folder, name('1')), old, old)
    }
    f.executor.keepLogsPruned()()
    for (let n = 0; n < 100 && (await readdir(thread)).length > 1; n++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(await readdir(thread), [name('2')])
    assert.deepEqual((await readdir(root)).sort(), [name('2'), 'a'.repeat(64)])
  } finally { await f.cleanup() }
})

test('shutdown stops its own commands, never a program that got an old session\'s number', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  const root = join(f.base, 'state', 'local-tools', 'terminals')
  const alive = (pid: number) => { try { process.kill(-pid, 0); return true } catch { return false } }
  const zone = process.env.TZ
  const other = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  // Its first process has ended, but the one it left running keeps the group.
  const leaderless = spawn('/bin/sh', ['-c', 'sleep 30 & exit'], { detached: true, stdio: 'ignore' })
  const oldSession = async (id: string, pid: number, files: Record<string, string>) => {
    await mkdir(join(root, id), { recursive: true })
    for (const [name, text] of Object.entries({ pid: String(pid), started_at: '1', ...files })) await writeFile(join(root, id, name), text)
    if ('exit' in files) await utimes(join(root, id, 'exit'), new Date(1_000), new Date(1_000))
  }
  try {
    await Promise.all([new Promise(resolve => other.once('spawn', resolve)), new Promise(resolve => leaderless.once('exit', resolve))])
    const now = await processIdentity(other.pid!)
    assert.ok(now.boot && now.start)
    await oldSession('t-000000000001', other.pid!, { identity: JSON.stringify({ ...now, start: 'earlier' }) })
    await oldSession('t-000000000002', other.pid!, { identity: JSON.stringify({ ...now, boot: 'earlier' }) })
    await oldSession('t-000000000003', other.pid!, { exit: '0' })
    await oldSession('t-000000000004', leaderless.pid!, { exit: '0', identity: JSON.stringify({ ...now, start: 'earlier' }) })

    const start = async (command: string) => {
      const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command } }))
      assert.ok(started.ok)
      return Number(started.result.pid)
    }
    process.env.TZ = 'America/New_York'
    const own = [await start('sleep 30'), await start('sleep 30 > /dev/null 2>&1 & exit 0')]
    process.env.TZ = 'Asia/Tokyo'
    await new Promise(resolve => setTimeout(resolve, 1_500))
    assert.deepEqual(own.map(alive), [true, true])
    await f.executor.shutdown()
    assert.deepEqual(own.map(alive), [false, false], 'its own commands, and what one left running')
    assert.deepEqual([other.pid!, leaderless.pid!].map(alive), [true, true], 'other programs')
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
    for (const child of [other, leaderless]) try { process.kill(-child.pid!, 'SIGKILL') } catch { /* already gone */ }
    await f.executor.shutdown()
    await f.cleanup()
  }
})

test('stopping named sessions also ends what they started after their command ended', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  const alive = (pid: number) => { try { process.kill(-pid, 0); return true } catch { return false } }
  let pid = 0
  try {
    const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: {
      command: '( sleep 2; sleep 30 & ) > /dev/null 2>&1 & exit 0',
    } }))
    assert.ok(started.ok)
    pid = Number(started.result.pid)
    await new Promise(resolve => setTimeout(resolve, 3_500))
    assert.equal(alive(pid), true)
    await f.executor.terminals.stopAll([String(started.result.id)])
    assert.equal(alive(pid), false)
  } finally {
    if (pid) try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ }
    await f.executor.shutdown()
    await f.cleanup()
  }
})

test('files are written atomically, read back with limits and listed', async () => {
  const f = await fixture()
  try {
    const written = await f.executor.execute(call({ kind: 'write_file', path: 'src/a.txt', contentsBase64: Buffer.from('hello world').toString('base64') }))
    assert.equal(written.ok, true)
    assert.equal(await readFile(join(f.root, 'src/a.txt'), 'utf8'), 'hello world')
    const read = await f.executor.execute(call({ kind: 'read_file', path: 'src/a.txt', maxBytes: 5 }))
    assert.deepEqual(read.ok && read.result, { found: true, contentsBase64: Buffer.from('hello').toString('base64'), bytes: 11, truncated: true })
    const missing = await f.executor.execute(call({ kind: 'read_file', path: 'src/none.txt', maxBytes: 5 }))
    assert.deepEqual(missing.ok && missing.result, { found: false })
    const listed = await f.executor.execute(call({ kind: 'list_files', path: 'src' }))
    assert.deepEqual(listed.ok && listed.result, { entries: [{ path: join(f.root, 'src/a.txt'), kind: 'file', size: 11 }] })
    const outside = await f.executor.execute(call({ kind: 'read_file', path: join(f.outside, 'secret.txt'), maxBytes: 100 }))
    assert.equal(outside.ok ? '' : outside.error.code, 'outside_approved_folders')
  } finally { await f.cleanup() }
})

test('a Mac stays awake only while a terminal command runs', { skip: process.platform !== 'darwin' && 'caffeinate is macOS only' }, async () => {
  const f = await fixture()
  const holders = (pid: number) => new Promise<string>(resolve =>
    execFile('pgrep', ['-f', `caffeinate -i -t 43200 -w ${pid}$`], (_error, stdout) => resolve(stdout.trim())))
  const until = async (check: () => Promise<boolean>) => {
    for (let attempt = 0; attempt < 50 && !await check(); attempt++) await new Promise(resolve => setTimeout(resolve, 100))
    return await check()
  }
  try {
    const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command: 'sleep 60' } }))
    assert.ok(started.ok)
    const pid = Number(started.result.pid)
    assert.ok(await until(async () => await holders(pid) !== ''))
    await f.executor.execute(call({ kind: 'driver', command: 'terminal_cancel', args: { id: started.result.id, signal: 'KILL' } }))
    assert.ok(await until(async () => await holders(pid) === ''))
  } finally { await f.executor.shutdown(); await f.cleanup() }
})

test('stopping sessions ends a command that ignores TERM', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command: `trap '' TERM; echo ready; while :; do sleep 1; done` } }))
    assert.ok(started.ok)
    const read = () => f.executor.terminals.read({ id: started.result.id, waitMs: 5_000 })
    assert.match(String((await read()).output), /ready/)
    await f.executor.terminals.stopAll([String(started.result.id)])
    assert.equal((await read()).running, false)
  } finally { await f.executor.shutdown(); await f.cleanup() }
})

test('a session whose exit code is still being saved counts as running, not as damaged', async () => {
  const f = await fixture()
  try {
    // `sleep` works in PowerShell too, so this also covers Windows.
    const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command: 'sleep 30' } }))
    assert.ok(started.ok)
    const id = String(started.result.id)
    const exit = join(f.base, 'state', 'local-tools', 'terminals', id, 'exit')
    const read = async () => {
      const { running, exitCode } = await f.executor.terminals.read({ id })
      return { running, exitCode }
    }
    for (const partial of ['', '1']) {
      await writeFile(exit, partial)
      assert.deepEqual(await read(), { running: true, exitCode: null }, JSON.stringify(partial))
    }
    await writeFile(exit, '15\n')
    assert.deepEqual(await read(), { running: false, exitCode: 15 })
    await writeFile(exit, 'damaged\n')
    await assert.rejects(read(), /exit status is invalid/)
    await rm(exit)
  } finally { await f.executor.terminals.stopAll(); await f.cleanup() }
})

test('terminal sessions start, stream output, list and cancel like the cloud driver', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    const started = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command: 'echo one; sleep 30' } }))
    assert.equal(started.ok, true)
    if (!started.ok) return
    const id = String(started.result.id)
    assert.match(id, /^t-[0-9a-f]{12}$/)
    let output = ''
    for (let attempt = 0; attempt < 40 && !output.includes('one'); attempt++) {
      const read = await f.executor.execute(call({ kind: 'driver', command: 'terminal_read', args: { id } }))
      if (read.ok) output = String(read.result.output)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.match(output, /one/)
    const listed = await f.executor.execute(call({ kind: 'driver', command: 'terminal_list', args: {} }))
    assert.equal(listed.ok && (listed.result.sessions as Array<{ running: boolean }>)[0]?.running, true)
    const cancelled = await f.executor.execute(call({ kind: 'driver', command: 'terminal_cancel', args: { id } }))
    assert.equal(cancelled.ok && cancelled.result.running, false)
    assert.ok(cancelled.ok && typeof cancelled.result.exitCode === 'number')
    const done = await f.executor.execute(call({ kind: 'driver', command: 'terminal_start', args: { command: 'exit 4' } }))
    assert.equal(done.ok, true)
    if (!done.ok) return
    let exitCode: unknown = null
    for (let attempt = 0; attempt < 40 && exitCode === null; attempt++) {
      const read = await f.executor.execute(call({ kind: 'driver', command: 'terminal_read', args: { id: done.result.id } }))
      if (read.ok) exitCode = read.result.exitCode
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.equal(exitCode, 4)
    const invalid = await f.executor.execute(call({ kind: 'driver', command: 'terminal_read', args: { id: '../etc' } }))
    assert.equal(invalid.ok ? '' : invalid.error.code, 'invalid_input')
  } finally { await f.executor.shutdown(); await f.cleanup() }
})

test('screen control reports unsupported off macOS instead of guessing', async () => {
  const f = await fixture()
  try {
    const shot = await f.executor.execute(call({ kind: 'driver', command: 'screenshot', args: {} }))
    assert.equal(shot.ok ? '' : shot.error.code, 'desktop_unsupported')
    const capability = await f.executor.capability()
    assert.deepEqual(capability.features.filter((feature) => !feature.startsWith('browser')), ['exec', 'files', 'terminal', 'file_replace', 'exec_output', 'terminal_input'])
    assert.equal(capability.os, 'linux')
  } finally { await f.cleanup() }
})

test('the loop runs each call once, reports expired calls without running them and posts results', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    const marker = join(f.root, 'ran.txt')
    const results: LocalToolResult[] = []
    const queue: LocalToolCall[][] = [[
      call({ kind: 'exec', command: `echo ran >> ${marker}`, timeoutMs: 5_000 }, { callId: 'fresh' }),
      call({ kind: 'exec', command: `echo late >> ${marker}`, timeoutMs: 5_000 }, { callId: 'late', deadlineAt: Date.now() - 1 }),
    ]]
    const controller = new AbortController()
    const client: LocalToolClient = {
      async pollLocalToolCalls({ signal }) {
        const next = queue.shift()
        if (next) return { calls: next }
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (signal?.aborted) throw new Error('aborted')
        return { calls: [] }
      },
      async submitLocalToolResult(result) {
        results.push(result)
        if (results.length === 2) controller.abort()
      },
    }
    await new LocalToolLoop(client, f.executor).run(controller.signal)
    const byId = new Map(results.map((result) => [result.callId, result.outcome]))
    assert.equal(byId.get('fresh')?.ok, true)
    assert.deepEqual(byId.get('late'), { ok: false, error: { code: 'expired', message: 'The tool call expired before this computer received it.' } })
    assert.equal(await readFile(marker, 'utf8'), 'ran\n')
  } finally { await f.cleanup() }
})

test('JPEG frame size is read from the header', () => {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x3f, 0x05, 0x00, 0x03])
  assert.deepEqual(jpegSize(header), { width: 1280, height: 831 })
})

test('a folder approved a moment ago works on the next call, without waiting for the grant to renew', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  try {
    let grant: FilesystemGrant = { mode: 'selected_roots', roots: [f.root] }
    let refreshes = 0
    const executor = new LocalToolExecutor({
      stateDirectory: join(f.base, 'state-2'), grant: () => grant, platform: 'linux',
      // Overlay answers with the folders approved now, which include the one just added.
      refreshGrant: async () => { refreshes += 1; grant = { mode: 'selected_roots', roots: [f.root, f.outside] } },
    })
    const added = await executor.execute(call({ kind: 'read_file', path: join(f.outside, 'secret.txt'), maxBytes: 1_000 }))
    assert.equal(added.ok, true)
    assert.equal(refreshes, 1)
    // A path that is still outside is refused, and asking again is rate limited.
    const refused = await executor.execute(call({ kind: 'read_file', path: join(f.base, 'elsewhere.txt'), maxBytes: 1_000 }))
    assert.deepEqual(refused.ok ? null : refused.error.code, 'outside_approved_folders')
    assert.equal(refreshes, 1)
  } finally { await f.cleanup() }
})

test('an edit saves only over the revision that was read and keeps the file safe', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const replace = (path: string, text: string, expectedRevision: string) =>
    f.executor.execute(call({ kind: 'replace_file', path, contentsBase64: Buffer.from(text).toString('base64'), expectedRevision }))
  const code = (outcome: Awaited<ReturnType<typeof replace>>) => outcome.ok ? 'ok' : outcome.error.code
  try {
    const path = join(f.root, 'run.sh')
    await writeFile(path, 'v1'); await chmod(path, 0o750)
    // Two edits of the same revision at once: either may reach the lock first, and exactly one wins.
    const both = await Promise.all([replace(path, 'v2', sha('v1')), replace(path, 'v3', sha('v1'))])
    assert.deepEqual(both.map(code).sort(), ['ok', 'stale_revision'])
    const winner = both[0].ok ? 'v2' : 'v3'
    assert.equal(await readFile(path, 'utf8'), winner)
    assert.equal((await stat(path)).mode & 0o777, 0o750)
    assert.equal(code(await replace(path, winner, sha('v1'))), 'stale_revision')
    assert.equal(await readFile(path, 'utf8'), winner)
    await writeFile(path, 'x'.repeat(300 * 1024))
    assert.equal(code(await replace(path, 'small', sha('x'.repeat(300 * 1024)))), 'stale_revision')

    await symlink(path, join(f.root, 'link.sh'))
    assert.equal(code(await replace(join(f.root, 'link.sh'), 'no', sha('v2'))), 'invalid_input')
    assert.equal(code(await replace(join(f.root, 'none'), 'no', sha('v2'))), 'not_found')
    assert.equal(code(await replace(f.root, 'no', sha('v2'))), 'invalid_input')
    assert.equal(code(await replace(join(f.outside, 'secret.txt'), 'no', sha('outside'))), 'outside_approved_folders')
    assert.equal(await readFile(join(f.outside, 'secret.txt'), 'utf8'), 'outside')
    assert.deepEqual((await readdir(f.root)).filter(name => name.endsWith('.tmp')), [])
    assert.ok((await f.executor.capability()).features.includes('file_replace'))
  } finally { await f.cleanup() }
})

test('an interactive session takes each input once', { skip: posixShellOnly }, async () => {
  const f = await fixture()
  const driver = async (command: 'terminal_start' | 'terminal_read' | 'terminal_write' | 'terminal_cancel', args: Record<string, unknown>) => {
    const outcome = await f.executor.execute(call({ kind: 'driver', command, args }))
    return outcome.ok ? outcome.result : { code: outcome.error.code, ...outcome.error.detail }
  }
  try {
    const { id } = await driver('terminal_start', { interactive: true, command: 'while read line; do echo "got $line"; [ "$line" = end ] && exit 3; done' })
    const typed = { id, text: 'one\n', inputOffset: 0 }
    const both = await Promise.all([driver('terminal_write', typed), driver('terminal_write', typed)])
    const [accepted, refused] = 'code' in both[0] ? [both[1], both[0]] : both
    assert.deepEqual(accepted, { id, acceptedBytes: 4, nextInputOffset: 4 })
    assert.deepEqual(refused, { code: 'stale_input_offset', inputOffset: 4 })
    const first = await driver('terminal_read', { id, waitMs: 5_000 })
    assert.deepEqual([first.output, first.inputOffset, first.running], ['got one\n', 4, true])
    await driver('terminal_write', { id, text: 'end\n', inputOffset: 4 })
    let last = await driver('terminal_read', { id, offset: first.nextOffset, waitMs: 5_000 })
    for (let attempt = 0; attempt < 40 && last.running; attempt++) last = await driver('terminal_read', { id, offset: last.nextOffset, waitMs: 250 })
    assert.equal(last.exitCode, 3)
    assert.equal((await driver('terminal_write', { id, text: 'x', inputOffset: 8 })).code, 'terminal_not_running')

    // A command that never reads fills the pipe: nothing more is sent, and the offset doesn't move.
    const full = await driver('terminal_start', { interactive: true, command: 'sleep 30' })
    let offset = 0
    let result: Record<string, unknown> = {}
    for (let attempt = 0; attempt < 400 && !result.code; attempt++) {
      result = await driver('terminal_write', { id: full.id, text: 'y'.repeat(512), inputOffset: offset })
      if (!result.code) offset = Number(result.nextInputOffset)
    }
    assert.deepEqual(result, { code: 'input_busy', inputOffset: offset })
    assert.equal((await driver('terminal_read', { id: full.id })).inputOffset, offset)
    assert.equal((await driver('terminal_cancel', { id: full.id })).running, false)

    const plain = await driver('terminal_start', { command: 'cat; sleep 30' })
    assert.equal((await driver('terminal_write', { id: plain.id, text: 'x', inputOffset: 0 })).code, 'terminal_not_interactive')
    const started = Date.now()
    assert.equal((await driver('terminal_read', { id: plain.id, waitMs: 300 })).output, '')
    assert.ok(Date.now() - started >= 250)
    assert.equal((await driver('terminal_write', { id: plain.id, text: 'é'.repeat(300), inputOffset: 0 })).code, 'invalid_input')
  } finally { await f.executor.shutdown(); await f.cleanup() }
})
