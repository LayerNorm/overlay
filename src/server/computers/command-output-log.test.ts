import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import test from 'node:test'
import type { SandboxInstance } from '@overlay/sandbox-runtime'
import { COMMAND_OUTPUT_ROOT, saveCloudCommandOutput } from './command-output-log'

function machine(exitCode = 0) {
  const commands: string[] = []
  const files: Array<{ path: string; contents: Uint8Array }> = []
  const instance = {
    runCommand: async ({ command }: { command: string }) => {
      commands.push(command)
      return { wait: async () => ({ exitCode, stdout: '', stderr: '' }) }
    },
    writeFiles: async (written: typeof files) => { files.push(...written) },
  } as unknown as SandboxInstance
  return { instance, commands, files }
}

test('the whole output is saved in a private folder, with stderr after stdout', async () => {
  const { instance, commands, files } = machine()
  const path = await saveCloudCommandOutput(instance, { stdout: 'out', stderr: 'err' })
  assert.ok(path?.startsWith(`${COMMAND_OUTPUT_ROOT}/`))
  assert.deepEqual(files.map(file => [file.path, new TextDecoder().decode(file.contents)]), [[path, 'out\n--- stderr ---\nerr']])
  assert.match(commands[0]!, /chmod 700/)
  // The folder command must be valid in a plain POSIX shell.
  await new Promise<void>((resolve, reject) => execFile('sh', ['-n', '-c', commands[0]!], error => error ? reject(error) : resolve()))
})

test('a log that cannot be saved never fails the command', async () => {
  const refused = machine(1)
  assert.equal(await saveCloudCommandOutput(refused.instance, { stdout: 'x', stderr: '' }), undefined)
  assert.equal(refused.files.length, 0)
  const broken = { runCommand: async () => { throw new Error('gone') } } as unknown as SandboxInstance
  assert.equal(await saveCloudCommandOutput(broken, { stdout: 'x', stderr: '' }), undefined)
})
