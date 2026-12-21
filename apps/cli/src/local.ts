import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path'
import type { SandboxCall } from '../../../benchmarks/harness/tools'
import { CliError } from './stream'
import type { Question } from './decisions'

const execute = promisify(execFile)

export function localAccess(root: string, ask: Question): SandboxCall {
  let pending: Promise<unknown> = Promise.resolve()
  async function inside(path: string) {
    const canonical = await realpath(resolve(root, path))
    const suffix = relative(root, canonical)
    if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith('../') || suffix.startsWith('..\\')) {
      throw new CliError('Path outside the working folder.')
    }
    return canonical
  }
  async function perform(action: string, args: Record<string, unknown>) {
    if (action === 'exec') {
      const cwd = await inside(String(args.cwd ?? '.'))
      const command = String(args.command)
      const detail = JSON.stringify({ cwd, command })
      if ((await ask(detail + '\nRun this unsandboxed shell command as your OS user? Type yes › ')) !== 'yes') {
        throw new CliError('Command denied.')
      }
      try {
        const { stdout, stderr } = await execute('/bin/sh', ['-c', command], {
          cwd,
          timeout: Number(args.timeoutMs),
          maxBuffer: 4 * 1024 * 1024,
          env: {
            NODE_ENV: process.env.NODE_ENV ?? 'production',
            PATH: process.env.PATH,
            LANG: process.env.LANG,
            HOME: process.env.HOME,
          },
        })
        return { success: true, exitCode: 0, stdout, stderr }
      } catch (error) {
        const e = error as { code?: number; stdout?: string; stderr?: string }
        return {
          success: false,
          exitCode: typeof e.code === 'number' ? e.code : 1,
          stdout: e.stdout ?? '',
          stderr: e.stderr ?? 'Command failed',
        }
      }
    }
    if (action !== 'read' && action !== 'write') throw new CliError('Unsupported local operation.')
    const requested = resolve(root, String(args.path))
    const parent = await inside(dirname(requested))
    const path = join(parent, basename(requested))
    const bytes = action === 'write' ? Buffer.from(String(args.bytes), 'base64') : undefined
    const detail = JSON.stringify({ action, path, contents: bytes?.toString('utf8') })
    if ((await ask(detail + '\nAllow this file operation? Type yes › ')) !== 'yes')
      throw new CliError('File operation denied.')
    if ((await inside(dirname(requested))) !== parent) throw new CliError('Parent directory changed.')
    const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(
      path,
      flags |
        (bytes
          ? args.expectedRevision
            ? constants.O_RDWR
            : constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY
          : constants.O_RDONLY),
      0o600,
    )
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.nlink !== 1) throw new CliError('Expected a regular file without links.')
      if (!bytes) {
        const buffer = Buffer.alloc(Math.min(stat.size, Number(args.maxBytes)))
        const { bytesRead } = await handle.read(buffer)
        return { bytes: buffer.subarray(0, bytesRead).toString('base64'), totalBytes: stat.size }
      }
      if (args.expectedRevision) {
        const digest = createHash('sha256')
          .update(await handle.readFile())
          .digest('hex')
        if (digest !== args.expectedRevision) return false
      }
      for (let offset = 0; offset < bytes.length;) {
        const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset, offset)
        if (!bytesWritten) throw new CliError('Incomplete file write.')
        offset += bytesWritten
      }
      await handle.truncate(bytes.length)
      return true
    } finally {
      await handle.close()
    }
  }
  return (action, args) => {
    const result = pending.then(() => perform(action, args))
    pending = result.catch(() => {})
    return result
  }
}

export async function localTurn(instruction: string, timeoutSeconds: number, ask: Question) {
  if (!process.env.OPENAI_API_KEY) throw new CliError('Local execution requires OPENAI_API_KEY.')
  const { instructionsFor } = await import('../../../packages/overlay-agent-host/src/private-threads-instructions')
  const { runIsolated } = await import('../../../benchmarks/harness/isolated')
  const { benchmarkTools } = await import('../../../benchmarks/harness/tools')
  const { HARNESS_CONTROL_TOOLS } = await import('@overlay/agent-runtime/harness-store')
  const root = await realpath(process.cwd())
  const access = localAccess(root, ask)
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    calls: 0,
    estimatedCostMicros: 0,
  }
  const result = await runIsolated(
    { instruction, modelId: 'gpt-6.2-sol', timeoutSeconds, effort: 'medium' },
    access,
    (event) => {
      if (event.type !== 'model') return
      usage.calls++
      for (const key of [
        'inputTokens',
        'outputTokens',
        'cacheReadTokens',
        'cacheWriteTokens',
        'reasoningTokens',
      ] as const) {
        usage[key] += Number(event[key] ?? 0)
      }
      // Fixed Sol benchmark pricing. The provider invoice is authoritative.
      const input = Number(event.inputTokens)
      const read = Number(event.cacheReadTokens)
      const written = Number(event.cacheWriteTokens)
      const fresh = Math.max(0, input - read - written)
      usage.estimatedCostMicros +=
        Math.ceil(((fresh * 20 + written * 25 + read) * (input > 272000 ? 2 : 1)) / 10) +
        Number(event.outputTokens) * (input > 272000 ? 15 : 10)
    },
    instructionsFor({
      request: { agent: { name: 'Overlay' }, roots: [root] }, overlay: null, localMcp: null, project: '',
      tools: Object.keys(benchmarkTools(access, true)), runTools: HARNESS_CONTROL_TOOLS, runnerAddsRunInstructions: true,
    }),
    undefined,
    { ask },
  )
  return {
    status: result.snapshot.status,
    text: result.snapshot.resultSummary,
    usage,
    model: 'openai/gpt-6.2-sol',
    effort: 'medium',
  }
}
