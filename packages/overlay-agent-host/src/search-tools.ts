import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import {
  AGENT_COMMAND_ENVIRONMENT,
  SEARCH_TOOLS_FOLDER,
  SEARCH_TOOL_VERSIONS,
  searchToolArchives,
  searchToolTarget,
  type SearchToolArchive,
  type SearchToolName,
} from '@layernorm/overlay-agent-bridge-protocol'

const run = promisify(execFile)
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 60_000
/** How long a command waits for a first install before running without the tools. */
const FIRST_COMMAND_WAIT_MS = 15_000
/** After a failed install, the next attempt waits this long, so an offline computer isn't asked on every command. */
const RETRY_AFTER_MS = 10 * 60_000
/** Turns off the download, for computers that may not reach github.com. Commands still run, with the tools on PATH only if they're already installed. */
export const SKIP_DOWNLOAD_ENV = 'OVERLAY_AGENT_HOST_SKIP_TOOL_DOWNLOAD'

export type SearchTools = {
  /** The folder added to the end of PATH, or null when the tools couldn't be installed. */
  directory: string | null
  versions: Partial<Record<SearchToolName, string>>
  /** Why they aren't available, for `doctor`. */
  problem?: string
}

export type SearchToolsOptions = {
  platform?: NodeJS.Platform
  arch?: string
  fetch?: typeof globalThis.fetch
  env?: NodeJS.ProcessEnv
  /** Tests replace the pinned archives with fakes. */
  archives?: SearchToolArchive[]
}

const prepared = new Map<string, { at: number; result: Promise<SearchTools> }>()

export function searchToolsDirectory(stateDirectory: string): string {
  return join(stateDirectory, 'tools', SEARCH_TOOLS_FOLDER)
}

/**
 * Installs the pinned rg and fd once per state folder and returns where they are. Concurrent callers share one
 * install. A failure is remembered for ten minutes, then tried again.
 */
export function searchTools(stateDirectory: string, options: SearchToolsOptions = {}): Promise<SearchTools> {
  const cached = prepared.get(stateDirectory)
  if (cached) {
    const failedLongAgo = Date.now() - cached.at > RETRY_AFTER_MS
    if (!failedLongAgo) return cached.result
    return cached.result.then(result => result.directory ? result : retry())
  }
  return retry()
  function retry(): Promise<SearchTools> {
    const result = installSearchTools(stateDirectory, options)
    prepared.set(stateDirectory, { at: Date.now(), result })
    return result
  }
}

/** Forgets earlier installs; tests only. */
export function resetSearchToolsForTests(): void {
  prepared.clear()
}

async function installSearchTools(stateDirectory: string, options: SearchToolsOptions): Promise<SearchTools> {
  const target = searchToolTarget(options.platform ?? process.platform, options.arch ?? process.arch)
  if (!target) return { directory: null, versions: {}, problem: 'No pinned build for this platform.' }
  const directory = searchToolsDirectory(stateDirectory)
  const archives = options.archives ?? searchToolArchives(target)
  if (await installed(directory, archives)) return { directory, versions: { ...SEARCH_TOOL_VERSIONS } }
  if ((options.env ?? process.env)[SKIP_DOWNLOAD_ENV] === '1') {
    return { directory: null, versions: {}, problem: `Not installed, and ${SKIP_DOWNLOAD_ENV}=1 turns off the download.` }
  }
  const work = join(stateDirectory, 'tools', `.install-${randomUUID()}`)
  try {
    await mkdir(join(work, 'out', 'licenses'), { recursive: true, mode: 0o700 })
    for (const archive of archives) await unpack(archive, work, options.fetch ?? globalThis.fetch)
    await writeFile(join(work, 'out', '.verified'), marker(archives))
    await rm(directory, { recursive: true, force: true })
    await rename(join(work, 'out'), directory)
    return { directory, versions: { ...SEARCH_TOOL_VERSIONS } }
  } catch (error) {
    // Another install may have finished first.
    if (await installed(directory, archives)) return { directory, versions: { ...SEARCH_TOOL_VERSIONS } }
    return { directory: null, versions: {}, problem: error instanceof Error ? error.message : String(error) }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

function marker(archives: SearchToolArchive[]): string {
  return archives.map(archive => `${archive.tool} ${archive.sha256}`).join('\n')
}

async function installed(directory: string, archives: SearchToolArchive[]): Promise<boolean> {
  const verified = await readFile(join(directory, '.verified'), 'utf8').catch(() => null)
  if (verified !== marker(archives)) return false
  for (const archive of archives) {
    try { await access(join(directory, archive.binary), constants.X_OK) } catch { return false }
  }
  return true
}

async function unpack(archive: SearchToolArchive, work: string, fetcher: typeof globalThis.fetch): Promise<void> {
  const response = await fetcher(archive.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: 'follow' })
  if (!response.ok) throw new Error(`Downloading ${archive.tool} failed (${response.status}).`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error(`The ${archive.tool} download is larger than expected.`)
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== archive.sha256) throw new Error(`The ${archive.tool} download doesn't match its pinned checksum.`)
  const file = join(work, `${archive.tool}.archive`)
  await writeFile(file, bytes, { mode: 0o600 })
  // Only the binary and its licenses are taken out of the archive.
  const members = [archive.binary, ...archive.licenses].map(name => `${archive.folder}/${name}`)
  // Windows' own tar reads zip files; another one first on PATH, such as Git's, doesn't.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  await run(tar, ['-xf', file, '-C', work, ...members], { timeout: 30_000 })
  const binary = join(work, 'out', archive.binary)
  await copyFile(join(work, archive.folder, archive.binary), binary)
  await chmod(binary, 0o755)
  await mkdir(join(work, 'out', 'licenses', archive.tool), { recursive: true })
  for (const license of archive.licenses) {
    await copyFile(join(work, archive.folder, license), join(work, 'out', 'licenses', archive.tool, license))
  }
}

/** PATH with the tools folder at the end, so a person's own rg or fd wins. */
export function pathWithSearchTools(path: string | undefined, directory: string | null): string | undefined {
  if (!directory) return path
  const entries = (path ?? '').split(delimiter).filter(Boolean)
  return entries.includes(directory) ? path : [...entries, directory].join(delimiter)
}

/**
 * The environment of an agent's command: this process's, with `AI_AGENT` set and the tools on PATH. The first command
 * after a start may wait up to 15 seconds for the install; after that it runs without them and they are ready later.
 */
export async function agentCommandEnvironment(stateDirectory: string, base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  const timer = new AbortController()
  const tools = await Promise.race([
    searchTools(stateDirectory),
    new Promise<null>(resolve => {
      const id = setTimeout(() => resolve(null), FIRST_COMMAND_WAIT_MS)
      timer.signal.addEventListener('abort', () => clearTimeout(id), { once: true })
    }),
  ])
  timer.abort()
  const environment: NodeJS.ProcessEnv = { ...base, ...AGENT_COMMAND_ENVIRONMENT }
  const path = pathWithSearchTools(base.PATH, tools?.directory ?? null)
  if (path !== undefined) environment.PATH = path
  return environment
}
