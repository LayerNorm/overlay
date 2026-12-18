import { createHash } from 'node:crypto'
import { tool } from 'ai'
import { z } from 'zod/v3'
import {
  HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS,
  limitCommandOutput,
} from '@layernorm/overlay-agent-bridge-protocol/command-output-text'
import {
  COMPUTER_EDIT_FILE_DESCRIPTION,
  computerEditFileFields,
  computerReadFileFields,
  editComputerTextFile,
  readComputerTextFile,
  type ComputerFileAccess,
} from '@layernorm/overlay-agent-bridge-protocol'

export type SandboxCall = (action: string, args: Record<string, unknown>) => Promise<unknown>

type CommandOutput = { stdout: string; stderr: string; success: boolean; exitCode: number; outputPath?: string }

export function benchmarkTools(call: SandboxCall, compactCommandOutput = false) {
  const defaultOutputChars = compactCommandOutput ? HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS : 40_000
  const fileAccess: ComputerFileAccess = {
    sha256: (contents) => createHash('sha256').update(contents).digest('hex'),
    read: async (path, maxBytes) => {
      const file = (await call('read', { path, maxBytes })) as { bytes: string; totalBytes: number } | null
      return file && { bytes: Buffer.from(file.bytes, 'base64'), totalBytes: file.totalBytes }
    },
    replace: async ({ path, contents, expectedRevision }) => {
      const saved = await call('write', {
        path,
        bytes: Buffer.from(contents).toString('base64'),
        expectedRevision,
      })
      if (!saved) throw Object.assign(new Error('File changed before saving.'), { code: 'stale_revision' })
    },
  }
  return {
    computer_exec: tool({
      description:
        'Run a shell command in the task container. Use it to search, build, run tests, and inspect outputs.' +
        (compactCommandOutput
          ? ' Long output keeps both ends. Read selected lines from outputPath to inspect the omitted output.'
          : ''),
      inputSchema: z.object({
        command: z.string(),
        cwd: z.string().optional(),
        timeoutMs: z.number().int().min(5_000).max(300_000).default(60_000),
        maxOutputChars: z.number().int().min(1_000).max(100_000).default(defaultOutputChars),
      }),
      execute: async (input) => {
        const maxOutputChars = input.maxOutputChars ?? defaultOutputChars
        const output = (await call('exec', {
          ...input,
          timeoutMs: input.timeoutMs ?? 60_000,
          maxOutputChars,
          ...(compactCommandOutput ? { keepOutputTail: true } : {}),
        })) as CommandOutput
        if (!compactCommandOutput) return output
        const { outputPath, ...result } = output
        const excerpt = limitCommandOutput(result, maxOutputChars)
        return { ...result, ...excerpt, ...(excerpt.truncated && outputPath ? { outputPath } : {}) }
      },
    }),
    computer_read_file: tool({
      description: 'Read text from an absolute path, optionally by line range, and return its revision.',
      inputSchema: z.object(computerReadFileFields),
      execute: (input) => readComputerTextFile(fileAccess, input),
    }),
    computer_edit_file: tool({
      description: COMPUTER_EDIT_FILE_DESCRIPTION,
      inputSchema: z.object(computerEditFileFields).strict(),
      execute: (input) => editComputerTextFile(fileAccess, input),
    }),
    computer_write_file: tool({
      description: 'Write a new text file at an absolute path. Use computer_edit_file for partial changes.',
      inputSchema: z.object({ path: z.string(), contents: z.string() }).strict(),
      execute: async ({ path, contents }) => {
        const bytes = Buffer.from(contents)
        await call('write', { path, bytes: bytes.toString('base64') })
        return { success: true, path, bytes: bytes.length }
      },
    }),
  }
}
