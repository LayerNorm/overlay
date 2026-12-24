import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { downloadToComputer } from './computer-import'

const bytes = Buffer.from([0, 255, 1, 2, 250, 10, 13])

async function withComputer(run: (context: { origin: string; folder: string; commands: string[]; written: string[]; instance: never }) => Promise<void>) {
  const folder = mkdtempSync(path.join(tmpdir(), 'overlay-import-test-'))
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/clip')) response.end(bytes)
    else { response.statusCode = 403; response.end('expired') }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const commands: string[] = []
  const written: string[] = []
  const instance = {
    async writeFiles(files: Array<{ path: string; contents: Uint8Array; mode?: number }>) {
      for (const file of files) { written.push(file.path); writeFileSync(file.path, file.contents, { mode: file.mode }) }
    },
    async runCommand({ command }: { command: string }) {
      commands.push(command)
      return { wait: () => new Promise(resolve => execFile('sh', ['-c', command], (error, stdout) => resolve({ exitCode: error ? 1 : 0, stdout }))) }
    },
  }
  try {
    await run({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, folder, commands, written, instance: instance as never })
  } finally {
    server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

test('a stored file lands whole on the computer and its address never reaches a command', () => withComputer(async ({ origin, folder, commands, written, instance }) => {
  const target = path.join(folder, "new folder/it's a clip.mp4")
  assert.deepEqual(await downloadToComputer(instance, { url: `${origin}/clip?X-Signature=secret`, path: target }), { ok: true, bytes: bytes.length })
  assert.deepEqual(readFileSync(target), bytes)
  assert.ok(commands.every(command => !command.includes('secret')))
  assert.ok(written.every(file => !existsSync(file)), 'the address file is removed')
  assert.deepEqual(readdirSync(path.dirname(target)), ["it's a clip.mp4"])
}))

test('a failed download keeps the file that was there and leaves nothing behind', () => withComputer(async ({ origin, folder, written, instance }) => {
  const target = path.join(folder, 'clip.mp4')
  writeFileSync(target, 'good')
  assert.deepEqual(await downloadToComputer(instance, { url: `${origin}/expired?X-Signature=secret`, path: target }), { ok: false })
  assert.equal(readFileSync(target, 'utf8'), 'good')
  assert.deepEqual(readdirSync(folder), ['clip.mp4'])
  assert.ok(written.every(file => !existsSync(file)))
  assert.deepEqual(await downloadToComputer(instance, { url: `${origin}/clip`, path: folder }), { ok: false }, 'a folder is never replaced')
}))
