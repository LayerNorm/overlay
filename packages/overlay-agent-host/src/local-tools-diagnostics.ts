import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { FilesystemGrant } from '@layernorm/overlay-agent-bridge-protocol'
import { stopWindowsTree } from './local-shell.js'
import { LocalToolFailure } from './local-tools-errors.js'
import { resolveLocalToolPath } from './local-tools-paths.js'

export const DIAGNOSTICS_MAX_FILES = 50
export const DIAGNOSTICS_MAX_RESULTS = 100
const CHECK_TIMEOUT_MS = 180_000
const OUTPUT_MAX_BYTES = 8 * 1024 * 1024
const CHECKED_EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/

export type Diagnostic = {
  file: string
  line: number
  column: number
  severity: 'error' | 'warning'
  source: 'typescript' | 'eslint'
  code?: string
  message: string
}

export type CheckRun = {
  source: 'typescript' | 'eslint'
  project: string
  /** Whole seconds, so the agent can judge whether to check again. */
  seconds: number
  timedOut?: boolean
  /** The checker couldn't run or its output couldn't be read. */
  failed?: string
}

export type DiagnosticsResult = {
  diagnostics: Diagnostic[]
  /** Problems in the checked files that weren't returned, past the limit. */
  omitted: number
  /** TypeScript errors in other files of the same projects, counted but not listed. */
  elsewhere: number
  runs: CheckRun[]
  /** Files that no project's TypeScript or ESLint covers, so they weren't checked. */
  unchecked: string[]
}

type Project = { root: string; tsconfig: string | null; tsc: string | null; eslint: string | null; files: string[] }

async function exists(path: string, mode = constants.F_OK): Promise<boolean> {
  try { await access(path, mode); return true } catch { return false }
}

/** The nearest folder with a package.json, inside the approved folder, and the project's own tsc and eslint. */
async function projectFor(file: string, grant: FilesystemGrant): Promise<Omit<Project, 'files'> | null> {
  let folder = dirname(file)
  for (;;) {
    if (await exists(join(folder, 'package.json'))) {
      const inside = await resolveLocalToolPath(grant, folder, 'read').then(() => true, () => false)
      if (!inside) return null
      const tsconfig = await exists(join(folder, 'tsconfig.json')) ? join(folder, 'tsconfig.json') : null
      const tsc = await findUp(folder, join('node_modules', 'typescript', 'bin', 'tsc'), grant)
      const eslint = await findUp(folder, join('node_modules', 'eslint', 'bin', 'eslint.js'), grant)
      return { root: folder, tsconfig, tsc: tsconfig ? tsc : null, eslint }
    }
    const parent = dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
}

/** A workspace package may get its tools from the repository's root node_modules. */
async function findUp(from: string, child: string, grant: FilesystemGrant): Promise<string | null> {
  let folder = from
  for (;;) {
    const candidate = join(folder, child)
    if (await exists(candidate)) {
      return await resolveLocalToolPath(grant, candidate, 'read').then(() => candidate, () => null)
    }
    const parent = dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
}

/**
 * Runs the project's own TypeScript and ESLint for some files, the way `tsc --noEmit` and `eslint` would in a
 * terminal, and returns only the problems in those files. It runs project code (ESLint configs and plugins, and
 * TypeScript plugins), so it needs the same approval as a shell command.
 */
export async function checkLocalFiles(
  grant: FilesystemGrant,
  paths: string[],
  options: { node: string; environment: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<DiagnosticsResult> {
  if (paths.length === 0) throw new LocalToolFailure('invalid_input', 'Name at least one file to check.')
  if (paths.length > DIAGNOSTICS_MAX_FILES) throw new LocalToolFailure('invalid_input', `Check at most ${DIAGNOSTICS_MAX_FILES} files at a time.`)
  const projects = new Map<string, Project>()
  const unchecked: string[] = []
  for (const path of paths) {
    const file = await resolveLocalToolPath(grant, path, 'read')
    const project = CHECKED_EXTENSIONS.test(file) ? await projectFor(file, grant) : null
    if (!project || (!project.tsc && !project.eslint)) { unchecked.push(path); continue }
    const entry = projects.get(project.root) ?? { ...project, files: [] }
    entry.files.push(file)
    projects.set(project.root, entry)
  }
  const diagnostics: Diagnostic[] = []
  const runs: CheckRun[] = []
  let elsewhere = 0
  for (const project of projects.values()) {
    const wanted = new Set(project.files)
    if (project.tsc && project.tsconfig) {
      const { run, found } = await runTypeScript(project.tsc, project.tsconfig, project.root, options)
      for (const one of found) {
        if (wanted.has(one.file)) diagnostics.push(one)
        else elsewhere++
      }
      runs.push(run)
    }
    if (project.eslint) {
      const started = Date.now()
      const ran = await runNode(options.node, [project.eslint, '--format', 'json', '--no-warn-ignored', ...project.files], project.root, options)
      const run: CheckRun = { source: 'eslint', project: project.root, seconds: Math.round((Date.now() - started) / 1000) }
      if (ran.timedOut) run.timedOut = true
      else {
        const parsed = parseEslint(ran.stdout)
        if (parsed === null) run.failed = firstLine(ran.stderr || ran.stdout) || `eslint exited with ${ran.code}.`
        else diagnostics.push(...parsed.filter(found => wanted.has(found.file)))
      }
      runs.push(run)
    }
  }
  diagnostics.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || a.file.localeCompare(b.file) || a.line - b.line)
  return {
    diagnostics: diagnostics.slice(0, DIAGNOSTICS_MAX_RESULTS),
    omitted: Math.max(0, diagnostics.length - DIAGNOSTICS_MAX_RESULTS),
    elsewhere, runs, unchecked,
  }
}

async function runTypeScript(tsc: string, tsconfig: string, root: string, options: { node: string; environment: NodeJS.ProcessEnv; signal?: AbortSignal }) {
  const started = Date.now()
  const ran = await runNode(options.node, [tsc, '--noEmit', '--pretty', 'false', '-p', tsconfig], root, options)
  const run: CheckRun = { source: 'typescript', project: root, seconds: Math.round((Date.now() - started) / 1000) }
  const found = parseTypeScript(ran.stdout, root)
  if (ran.timedOut) run.timedOut = true
  else if (ran.code !== 0 && ran.code !== 1 && ran.code !== 2) run.failed = firstLine(ran.stderr || ran.stdout) || `tsc exited with ${ran.code}.`
  // A project-wide error (a missing type library, a broken tsconfig) has no file, so it becomes the run's failure.
  else if (ran.code !== 0 && found.length === 0) run.failed = firstLine(globalTypeScriptErrors(ran.stdout) || ran.stderr || ran.stdout) || `tsc exited with ${ran.code}.`
  return { run, found }
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.slice(0, 300) ?? ''
}

function runNode(node: string, args: string[], cwd: string, options: { environment: NodeJS.ProcessEnv; signal?: AbortSignal }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolvePromise, reject) => {
    const child = spawn(node, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: options.environment, detached: process.platform !== 'win32', signal: options.signal })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const kill = () => {
      try {
        if (child.pid === undefined) child.kill('SIGKILL')
        else if (process.platform === 'win32') void stopWindowsTree(child.pid)
        else process.kill(-child.pid, 'SIGKILL')
      } catch { /* gone */ }
    }
    const timer = setTimeout(() => { timedOut = true; kill() }, CHECK_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { if (stdout.length < OUTPUT_MAX_BYTES) stdout += chunk })
    child.stderr.on('data', (chunk: string) => { if (stderr.length < 64_000) stderr += chunk })
    child.once('error', (error) => {
      clearTimeout(timer)
      if (error.name === 'AbortError') { kill(); reject(new LocalToolFailure('cancelled', 'The check was stopped.')) }
      else reject(new LocalToolFailure('check_failed', 'The check could not be started on this computer.'))
    })
    child.once('close', (code) => { clearTimeout(timer); resolvePromise({ code, stdout, stderr, timedOut }) })
  })
}

/** `src/a.ts(3,7): error TS2322: Type …` */
export function parseTypeScript(output: string, root: string): Diagnostic[] {
  const found: Diagnostic[] = []
  for (const line of output.split('\n')) {
    const match = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/.exec(line.trimEnd())
    if (!match) continue
    const file = isAbsolute(match[1]!) ? match[1]! : resolve(root, match[1]!)
    found.push({
      file, line: Number(match[2]), column: Number(match[3]), severity: match[4] as 'error' | 'warning',
      source: 'typescript', code: match[5], message: match[6]!.slice(0, 1_000),
    })
  }
  return found
}

/** `error TS2688: Cannot find …` lines, which belong to no file. */
export function globalTypeScriptErrors(output: string): string {
  return output.split('\n').filter(line => /^(error|warning) TS\d+: /.test(line.trim())).join('\n')
}

/** ESLint's JSON format, or null when the output isn't it (a crash or a missing config). */
export function parseEslint(output: string): Diagnostic[] | null {
  let parsed: unknown
  try { parsed = JSON.parse(output) } catch { return null }
  if (!Array.isArray(parsed)) return null
  const found: Diagnostic[] = []
  for (const result of parsed as { filePath?: unknown; messages?: unknown }[]) {
    if (typeof result?.filePath !== 'string' || !Array.isArray(result.messages)) continue
    for (const message of result.messages as { line?: number; column?: number; severity?: number; ruleId?: string | null; message?: string }[]) {
      found.push({
        file: result.filePath, line: message.line ?? 0, column: message.column ?? 0,
        severity: message.severity === 2 ? 'error' : 'warning', source: 'eslint',
        ...(message.ruleId ? { code: message.ruleId } : {}), message: String(message.message ?? '').slice(0, 1_000),
      })
    }
  }
  return found
}

/** A diagnostic as one line for the model: `path:line:column error TS2322 message`. */
export function diagnosticLine(diagnostic: Diagnostic, root?: string): string {
  const file = root ? relative(root, diagnostic.file) || diagnostic.file : diagnostic.file
  return `${file}:${diagnostic.line}:${diagnostic.column} ${diagnostic.severity}${diagnostic.code ? ` ${diagnostic.code}` : ''} ${diagnostic.message}`
}
