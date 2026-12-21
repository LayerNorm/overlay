import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { FilesystemGrant } from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolFailure } from './local-tools-errors.js'
import { resolveLocalToolPath } from './local-tools-paths.js'

export const SEARCH_RESULT_DEFAULT = 200
export const SEARCH_RESULT_MAX = 1_000
const SEARCH_TIMEOUT_MS = 30_000
const LINE_MAX_CHARS = 300

export type LocalSearchInput = {
  path: string
  /** A regular expression (Rust syntax) to find in files. Without it, the files themselves are listed. */
  pattern?: string
  /** Only files whose path matches this glob, such as `*.ts` or `src/**`. */
  glob?: string
  caseSensitive?: boolean
  limit?: number
}

export type LocalSearchResult = {
  /** `path:line:text` for a pattern, or one path per line for a list. */
  matches: string[]
  /** More matched than were returned. */
  truncated: boolean
}

/**
 * Searches inside an approved folder with ripgrep, using only arguments built here, so it can't run anything else:
 * no `--pre`, no `--search-zip` (both start other programs) and no config file (`--no-config`). It skips ignored,
 * hidden and binary files and doesn't follow links, like `rg` does by default. That makes it safe to run without
 * approval, unlike a shell command.
 */
export async function searchLocalFiles(
  grant: FilesystemGrant,
  input: LocalSearchInput,
  rg: string,
  signal?: AbortSignal,
): Promise<LocalSearchResult> {
  const path = await resolveLocalToolPath(grant, input.path, 'read')
  const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? SEARCH_RESULT_DEFAULT)), SEARCH_RESULT_MAX)
  if (input.pattern !== undefined && (!input.pattern || input.pattern.length > 1_000)) {
    throw new LocalToolFailure('invalid_input', 'pattern must have between 1 and 1000 characters.')
  }
  if (input.glob !== undefined && (!input.glob || input.glob.length > 500)) {
    throw new LocalToolFailure('invalid_input', 'glob must have between 1 and 500 characters.')
  }
  const args = ['--no-config', '--color', 'never', '--no-messages']
  if (input.glob) args.push('--glob', input.glob)
  if (input.pattern === undefined) {
    args.push('--files', '--', path)
  } else {
    args.push(
      input.caseSensitive === false ? '--ignore-case' : '--case-sensitive',
      '--line-number', '--with-filename', '--no-heading',
      '--max-columns', String(LINE_MAX_CHARS), '--max-columns-preview',
      '--regexp', input.pattern, '--', path,
    )
  }
  const lines = await collectLines(rg, args, limit + 1, signal)
  if (lines.error) throw new LocalToolFailure('invalid_input', `The search failed: ${lines.error}`)
  return { matches: lines.lines.slice(0, limit), truncated: lines.lines.length > limit }
}

/** Runs rg with a minimal environment and stops it once enough lines arrived. */
function collectLines(rg: string, args: string[], wanted: number, signal?: AbortSignal): Promise<{ lines: string[]; error?: string }> {
  return new Promise((resolvePromise, reject) => {
    const environment: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/', LANG: process.env.LANG ?? 'C.UTF-8' }
    const child = spawn(rg, args, { stdio: ['ignore', 'pipe', 'pipe'], env: environment as NodeJS.ProcessEnv, signal })
    const lines: string[] = []
    let rest = ''
    let stderr = ''
    let stopped = false
    const timer = setTimeout(() => child.kill('SIGKILL'), SEARCH_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (stopped) return
      const parts = (rest + chunk).split('\n')
      rest = parts.pop() ?? ''
      for (const line of parts) {
        if (lines.length >= wanted) break
        lines.push(line)
      }
      if (lines.length >= wanted) { stopped = true; child.kill('SIGTERM') }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { if (stderr.length < 2_000) stderr += chunk })
    child.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      if (error.name === 'AbortError') reject(new LocalToolFailure('cancelled', 'The search was stopped.'))
      else reject(new LocalToolFailure('search_unavailable', 'ripgrep could not be started on this computer.'))
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (!stopped && rest && lines.length < wanted) lines.push(rest)
      // 1 means nothing matched; 2 is an error, unless some files matched and others couldn't be read.
      if (!stopped && code === 2 && lines.length === 0) {
        resolvePromise({ lines, error: stderr.trim().split('\n')[0]?.slice(0, 300) || 'ripgrep reported an error.' })
        return
      }
      resolvePromise({ lines })
    })
  })
}

/** The rg binary to use: the pinned one when installed, else whatever `rg` is on PATH. */
export function ripgrepBinary(toolsDirectory: string | null): string {
  return toolsDirectory ? join(toolsDirectory, process.platform === 'win32' ? 'rg.exe' : 'rg') : 'rg'
}
