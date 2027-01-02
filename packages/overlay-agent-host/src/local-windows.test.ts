import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { LocalToolRequest } from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolExecutor } from './local-tools'
import { LocalMcpServers } from './private-threads-local-mcp'
import { searchTools } from './search-tools'

/** The local tools on a real Windows computer: PowerShell commands, terminal sessions, search tools and MCP servers. */
const skip = process.platform === 'win32' ? false : 'Windows only'

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'overlay windows ')))
  const root = join(base, 'my project')
  await mkdir(root)
  const executor = new LocalToolExecutor({ stateDirectory: join(base, 'state'), grant: () => ({ mode: 'selected_roots', roots: [root] }) })
  const run = async (request: LocalToolRequest) => {
    const outcome = await executor.execute({
      protocolVersion: 1, callId: 'call', environmentId: 'env', workspaceId: 'ws', issuedAt: Date.now(), deadlineAt: Date.now() + 60_000, request,
    })
    if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.message}`)
    return outcome.result as Record<string, unknown>
  }
  const exec = async (command: string, timeoutMs = 60_000) => await run({ kind: 'exec', command, timeoutMs }) as { stdout: string; stderr: string; exitCode: number }
  const terminal = (command: string, args: Record<string, unknown>) => run({ kind: 'driver', command, args } as LocalToolRequest)
  const cleanup = async () => {
    await executor.terminals.stopAll()
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  return { base, root, executor, exec, terminal, cleanup }
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('commands keep quotes, new lines and Unicode, and return their exit code', { skip }, async () => {
  const f = await fixture()
  try {
    const written = await f.exec(`$name = "a 'quoted' name"\nSet-Content -Encoding UTF8 'out file.txt' "$name → ü"\nGet-Content -Encoding UTF8 'out file.txt'\n(Get-Location).Path`)
    assert.equal(written.exitCode, 0, written.stderr)
    assert.deepEqual(written.stdout.trim().split(/\r?\n/), ["a 'quoted' name → ü", f.root])
    assert.equal((await f.exec('cmd /c exit 7')).exitCode, 7)
    assert.equal((await f.exec('exit 3')).exitCode, 3)
    assert.equal((await f.exec('cmd /c exit 7; Write-Output fine')).exitCode, 0)
    const missing = await f.exec('Get-Item no-such-file')
    assert.equal(missing.exitCode, 1)
    assert.match(missing.stderr, /no-such-file/)
    assert.match((await f.exec('(Get-FileHash -LiteralPath "out file.txt").Hash')).stdout.trim(), /^[0-9A-F]{64}$/, 'commands from modules load')
    assert.equal((await f.exec('$env:AI_AGENT + $env:OVERLAY_COMMAND_FILE')).stdout.trim(), 'overlay')
    assert.equal((await f.exec(`# ${'x'.repeat(60_000)}\nWrite-Output long`)).stdout.trim(), 'long')
  } finally { await f.cleanup() }
})

test('files written and read by commands are UTF-8', { skip }, async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.root, 'plain.txt'), 'café ✓')
    const { stdout } = await f.exec("Get-Content plain.txt; 'naïve ✓' > made.txt; Set-Content set.txt 'über'; Add-Content set.txt '✓'")
    assert.equal(stdout.trim(), 'café ✓')
    assert.equal((await readFile(join(f.root, 'made.txt'), 'utf8')).trim(), 'naïve ✓')
    assert.deepEqual((await readFile(join(f.root, 'set.txt'), 'utf8')).trim().split(/\r?\n/), ['über', '✓'])
  } finally { await f.cleanup() }
})

test('a timeout ends the command and what it started', { skip }, async () => {
  const f = await fixture()
  try {
    const result = await f.exec("$p = Start-Process -NoNewWindow -PassThru ping '-n 120 127.0.0.1'; Set-Content child.txt $p.Id; Start-Sleep 120", 8_000)
    assert.match(result.stderr, /timed out/)
    const child = Number((await readFile(join(f.root, 'child.txt'), 'utf8')).trim())
    assert.ok(child > 0)
    await new Promise(resolve => setTimeout(resolve, 1_000))
    assert.equal(alive(child), false)
  } finally { await f.cleanup() }
})

test('terminal sessions stream output, end with their exit code, and stop', { skip }, async () => {
  const f = await fixture()
  try {
    const { id } = await f.terminal('terminal_start', { command: 'Write-Output ready; Start-Sleep 2; Write-Output done; exit 5' })
    let output = ''
    let offset = 0
    let last: Record<string, unknown> = { running: true }
    for (const deadline = Date.now() + 40_000; last.running && Date.now() < deadline;) {
      last = await f.terminal('terminal_read', { id, offset, waitMs: 1_000 })
      output += String(last.output)
      offset = Number(last.nextOffset)
    }
    assert.match(output, /ready\s+done/)
    assert.equal(last.running, false)
    assert.equal(last.exitCode, 5)

    const server = await f.terminal('terminal_start', { command: 'ping -n 120 127.0.0.1' })
    assert.equal(alive(Number(server.pid)), true)
    const cancelled = await f.terminal('terminal_cancel', { id: server.id })
    assert.equal(cancelled.running, false)
    assert.equal(alive(Number(server.pid)), false)
  } finally { await f.cleanup() }
})

test('Windows offers a browser and no typed terminal input, and explains the shell', { skip }, async () => {
  const f = await fixture()
  try {
    const { os, features } = await f.executor.capability()
    assert.equal(os, 'win32')
    assert.ok(features.includes('browser'), 'Edge comes with Windows')
    assert.ok(!features.includes('terminal_input') && !features.includes('computer_use'))
  } finally { await f.cleanup() }
})

test('the pinned rg and fd install from their zip files and run', { skip }, async () => {
  const f = await fixture()
  try {
    const { directory, problem } = await searchTools(join(f.base, 'state'))
    assert.ok(directory, problem)
    await writeFile(join(f.root, 'notes.md'), 'needle')
    const found = await f.exec(`& '${join(directory, 'rg.exe')}' -l needle; & '${join(directory, 'fd.exe')}' notes`)
    assert.deepEqual(found.stdout.trim().split(/\r?\n/), ['notes.md', 'notes.md'])
  } finally { await f.cleanup() }
})

test('a local MCP server starts through a .cmd launcher, like npx', { skip }, async () => {
  const f = await fixture()
  const servers = new LocalMcpServers()
  try {
    await writeFile(join(f.root, 'server.cjs'), `
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { id, method, params } = JSON.parse(line)
        const reply = result => id !== undefined && console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
        if (method === 'initialize') reply({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } })
        else if (method === 'tools/list') reply({ tools: [{ name: 'hello', description: 'Says hello', inputSchema: { type: 'object', properties: {} } }] })
        else reply({})
      })`)
    const launcher = join(f.root, 'launch.cmd')
    await writeFile(launcher, `@"${process.execPath}" "%~dp0server.cjs" %*\r\n`)
    const { tools } = await servers.check({ id: 'demo', name: 'Demo', command: launcher, args: ['--flag', 'two words'], env: {} } as never)
    assert.deepEqual(tools.map(tool => tool.name), ['hello'])
  } finally { await servers.shutdown(); await f.cleanup() }
})
