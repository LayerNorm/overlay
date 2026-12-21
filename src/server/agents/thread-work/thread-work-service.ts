import 'server-only'

import {
  CLOUD_WORK_FOLDER, CLOUD_WORK_ROOT, MAC_WORK_FOLDER, folderLabel, isExcludedWorkPath, localWorkBase, workDirectoryName,
  type ThreadComputer, type ThreadFolder, type ThreadWork,
} from '@/shared/agents/thread-work'
import type { FolderSavesData } from '@/shared/agents/folder-saves'
import { getOverlayServerContext } from '@/server/bootstrap'
import { computerInstanceFor } from '@/server/tools/tools/overlay-executes'
import { fileService } from '@/server/files/http'
import { logger } from '@/server/observability/logger'
import {
  getRepository, githubAppConfigured, installationToken, pullRequestsOpenedSince,
} from '@/server/integrations/github/github-app'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { threadProjectInstructions } from './project-instructions'
import { ConvexThreadWorkRepository, type FolderCopyRecord, type ThreadWorkRepository } from './ConvexThreadWorkRepository'
import { isFullLocalPath, joinLocalPath, localPathName, trimLocalPath } from '@/shared/agents/local-paths'
import { isLocalHostSandboxInstance } from '@/server/computers/local/LocalHostSandboxInstance'
import {
  copyFolderIn, createOverlayFile, isCompleteListing, listingScript, makeFoldersScript, newFolderScript, parseListing, planFolderCopy, quote, readOverlayFile,
  saveFolderBack, sha256Hex, type FolderFiles, type FolderSaveSummary, type WorkMachine,
} from './folder-copy'

/**
 * Runs copy-in when an agent thread's run starts and save-back when it ends (internal/develop/thread-folders.md).
 */

const CLOUD_LIMITS = { maxFileBytes: 50 * 1024 * 1024, maxTotalBytes: 200 * 1024 * 1024, maxFiles: 1_000 }
// The Mac's host carries one file per call, up to about 480 KB.
const MAC_LIMITS = { maxFileBytes: 450 * 1024, maxTotalBytes: 20 * 1024 * 1024, maxFiles: 300 }
const OPERATION_DEADLINE_MS = 9 * 60_000
const GITHUB_DIR = '/tmp/overlay-github'

export type ThreadRun = {
  actorUserId: string
  workspaceId: string
  agentId: string
  conversationId: string
  agentRunId: string
  /** The agent's reply, where the summary card goes. */
  messageId: string
}

type Dependencies = { repository: ThreadWorkRepository; files: FolderFiles }
const defaults = (): Dependencies => ({ repository: new ConvexThreadWorkRepository(), files: fileService })

type MachineAccess =
  | { ok: true; approvedRoots: string[]; operate<T>(work: (machine: WorkMachine) => Promise<T>): Promise<T> }
  | { ok: false; error: string }

/** The computer a thread runs on, reduced to what copying needs. Only the thread owner's own computer is ever used. */
async function machineFor(run: Pick<ThreadRun, 'actorUserId' | 'workspaceId' | 'agentId'>, computer: ThreadComputer): Promise<MachineAccess> {
  const resolved = await computerInstanceFor({
    userId: run.actorUserId, workspaceId: run.workspaceId, agentId: run.agentId, computerApprovalContext: 'work',
    ...(computer.kind === 'mac' ? { localEnvironmentId: computer.environmentId } : {}),
  }, { target: computer.kind === 'mac' ? 'local' : 'cloud', toolName: 'folder_copy' })
  if (!resolved.ok) return { ok: false, error: resolved.error }
  let base: string | null = null
  let windows = false
  let approvedRoots: string[] = []
  if (computer.kind === 'mac') {
    const mac = await getOverlayServerContext().localComputerService.findForUser({
      workspaceId: run.workspaceId, userId: run.actorUserId, environmentId: computer.environmentId,
    })
    if (!mac) return { ok: false, error: 'The computer this thread runs on is offline.' }
    const home = mac.capability.homeDirectory
    windows = mac.capability.os === 'win32'
    base = localWorkBase(mac.roots?.[0], home)
    approvedRoots = (mac.roots ?? [home]).map(root => root.replace(/^~(?=[\\/]|$)/, () => home))
  }
  return {
    ok: true,
    approvedRoots,
    operate: (work) => resolved.operate(async (instance) => {
      // In the cloud the copies live in the home folder: the computer's file API refuses paths outside it and /tmp.
      const root = base ?? `${(await instance.workingDirectory()).replace(/\/$/, '')}/${CLOUD_WORK_FOLDER}`
      const machine: WorkMachine = {
        target: computer.kind === 'mac' ? 'mac' : 'cloud',
        ...(computer.kind === 'mac' ? { environmentId: computer.environmentId } : {}),
        base: root,
        ...(windows ? { windows } : {}),
        ...(computer.kind === 'mac' ? MAC_LIMITS : CLOUD_LIMITS),
        run: async (script, cwd) => isLocalHostSandboxInstance(instance) && windows
          ? await instance.exec({ command: script, ...(cwd ? { cwd } : {}), timeoutMs: 280_000 })
          : await (await instance.runCommand({
          command: 'sh', args: ['-c', script], ...(cwd ? { cwd } : {}), timeoutMs: 280_000,
        })).wait(),
        write: async (files) => await instance.writeFiles(files),
        read: async (path) => await instance.readFile(path),
      }
      return await work(machine)
    }, OPERATION_DEADLINE_MS),
  }
}

/** Unique folder names on the computer, in the order the folders were chosen. */
export function directoryNames(folders: ThreadFolder[]): Map<string, string> {
  const taken = new Set<string>()
  const names = new Map<string, string>()
  for (const folder of folders) {
    if (folder.source === 'mac') continue
    const base = workDirectoryName(folderLabel(folder))
    let name = base
    for (let index = 2; taken.has(name.toLowerCase()); index += 1) name = `${base} (${index})`
    taken.add(name.toLowerCase())
    names.set(folder.source === 'overlay' ? folder.fileId : folder.repository, name)
  }
  return names
}

/** Where the agent finds each chosen folder. The computer's copy folder is only known once it is reached. */
export function folderLocation(folder: ThreadFolder, computer: ThreadComputer, names: Map<string, string>, macBase?: string): string {
  if (folder.source === 'mac') return folder.path
  const name = names.get(folder.source === 'overlay' ? folder.fileId : folder.repository) ?? folderLabel(folder)
  if (computer.kind === 'mac') return joinLocalPath(macBase ?? `~/${MAC_WORK_FOLDER}`, name)
  return `${CLOUD_WORK_ROOT}/${name}`
}

async function workspaceInstallations(workspaceId: string): Promise<Set<number>> {
  const rows = await convex.query<Array<{ installationId: number }>>('integrations/githubInstallations:listByServer', {
    serverSecret: getInternalApiSecret(), workspaceId,
  }, { throwOnError: true }) ?? []
  return new Set(rows.map(row => row.installationId))
}

/** Each repository's token goes to a file only git's helper reads; it expires on its own within an hour. */
export function credentialHelper(directory = GITHUB_DIR): string {
  return [
    '#!/bin/sh',
    '[ "$1" = get ] || exit 0',
    'path=""',
    'while IFS= read -r line; do [ -z "$line" ] && break; case "$line" in path=*) path="${line#path=}";; esac; done',
    // Tokens are limited to one repository, so they are kept per repository: <owner>/<repo>.token.
    'repo="${path%.git}"; owner="${repo%%/*}"; rest="${repo#*/}"; name="${rest%%/*}"',
    `file="${directory}/$owner/$name.token"`,
    '[ -n "$owner" ] && [ -n "$name" ] && [ -f "$file" ] || exit 0',
    'echo username=x-access-token',
    'echo "password=$(cat "$file")"',
  ].join('\n') + '\n'
}

async function cloneRepositories(machine: WorkMachine, run: ThreadRun, folders: Array<Extract<ThreadFolder, { source: 'github' }>>, names: Map<string, string>, agentName: string): Promise<string[]> {
  if (folders.length === 0) return []
  if (!githubAppConfigured()) return folders.map(folder => `${folder.repository}: the GitHub App isn't set up on this Overlay server, so it wasn't cloned.`)
  const allowed = await workspaceInstallations(run.workspaceId)
  const notes: string[] = []
  const encoder = new TextEncoder()
  const made = await machine.run(`mkdir -p ${GITHUB_DIR} && chmod 700 ${GITHUB_DIR}`)
  if (made.exitCode !== 0) return folders.map(folder => `${folder.repository}: couldn't set up git on the computer.`)
  await machine.write([{ path: `${GITHUB_DIR}/credential-helper`, contents: encoder.encode(credentialHelper()) }])
  const setup = await machine.run([
    `chmod 700 ${GITHUB_DIR}/credential-helper`,
    `git config --global credential.https://github.com.helper ${quote(`${GITHUB_DIR}/credential-helper`)}`,
    'git config --global credential.https://github.com.useHttpPath true',
  ].join(' && '))
  if (setup.exitCode !== 0) return folders.map(folder => `${folder.repository}: couldn't set up git on the computer.`)
  for (const folder of folders) {
    try {
      if (!allowed.has(folder.installationId)) throw new Error('its GitHub installation is no longer connected to this workspace')
      const [owner, repo] = folder.repository.split('/')
      const { token } = await installationToken(folder.installationId, [repo!])
      const { defaultBranch } = await getRepository(token, folder.repository)
      const tokenFile = `${GITHUB_DIR}/${owner}/${repo}.token`
      const madeOwner = await machine.run(`mkdir -p ${quote(`${GITHUB_DIR}/${owner}`)} && chmod 700 ${quote(`${GITHUB_DIR}/${owner}`)}`)
      if (madeOwner.exitCode !== 0) throw new Error('couldn\'t set up git on the computer')
      await machine.write([{ path: tokenFile, contents: encoder.encode(token) }])
      const directory = `${machine.base}/${names.get(folder.repository)}`
      const cloned = await machine.run([
        `mkdir -p ${quote(machine.base)}`,
        `chmod 600 ${quote(tokenFile)}`,
        `if [ -d ${quote(`${directory}/.git`)} ]; then git -C ${quote(directory)} fetch --quiet origin; else git clone --quiet https://github.com/${folder.repository}.git ${quote(directory)}; fi`,
        `git -C ${quote(directory)} config user.name ${quote(`${agentName} (Overlay)`)}`,
        `git -C ${quote(directory)} config user.email 'agent@overlay.works'`,
      ].join(' && '))
      if (cloned.exitCode !== 0) throw new Error(cloned.stderr.trim().slice(0, 300) || 'git clone failed')
      notes.push(`${folder.repository} is cloned at ${directory} (default branch ${defaultBranch}). git push works with the run's token; to open a pull request, call the GitHub API with the token in ${tokenFile}.`)
    } catch (error) {
      notes.push(`${folder.repository} couldn't be cloned: ${error instanceof Error ? error.message : String(error)}.`)
    }
  }
  return notes
}

/**
 * Copies the thread's Overlay folders onto its computer, clones its repositories and reads the folders' AGENTS.md
 * files. Returns a note for the agent, or an empty string when the thread chose no folders.
 */
export async function prepareThreadWork(args: { run: ThreadRun; work: ThreadWork; agentName: string }, dependencies = defaults()): Promise<string> {
  const { run, work } = args
  const overlay = work.folders.filter((folder): folder is Extract<ThreadFolder, { source: 'overlay' }> => folder.source === 'overlay')
  const github = work.folders.filter((folder): folder is Extract<ThreadFolder, { source: 'github' }> => folder.source === 'github')
  if (work.folders.length === 0) return ''
  const copies = overlay.length > 0 || github.length > 0
  const computer = work.computer ?? { kind: 'cloud' as const }
  const access = await machineFor(run, computer)
  if (!access.ok) return copies ? `Folder setup: the chosen folders couldn't be put on the computer. ${access.error}` : ''
  const names = directoryNames(work.folders)
  try {
    return await access.operate(async (machine) => {
      const lines: string[] = []
      const locations: string[] = work.folders.flatMap(folder => folder.source === 'mac' ? [folder.path] : [])
      for (const folder of overlay) {
        const result = await copyFolderIn({
          ...dependencies, machine,
          run: {
            agentRunId: run.agentRunId, conversationId: run.conversationId, workspaceId: run.workspaceId,
            userId: run.actorUserId, agentId: run.agentId, agentName: args.agentName, messageId: run.messageId,
          },
          folder: { fileId: folder.fileId, name: folder.name }, directoryName: names.get(folder.fileId) ?? folder.name,
        })
        if (!('error' in result)) locations.push(result.root)
        if ('error' in result) lines.push(`${folder.name} couldn't be copied: ${result.error}`)
        else if (result.alreadyCopied) lines.push(`${folder.name} is already copied at ${result.root}.`)
        else lines.push(`${folder.name} is copied at ${result.root} (${result.copied} files${result.skipped.length ? `; not copied: ${result.skipped.slice(0, 10).join(', ')}${result.skipped.length > 10 ? ', …' : ''}` : ''}).`)
      }
      if (computer.kind === 'cloud') lines.push(...await cloneRepositories(machine, run, github, names, args.agentName))
      if (computer.kind === 'cloud') locations.push(...github.map(folder => `${machine.base}/${names.get(folder.repository)}`))
      const setup = lines.length ? `Folder setup for this run:\n${lines.map(line => `- ${line}`).join('\n')}` : ''
      const project = await threadProjectInstructions(machine, locations, access.approvedRoots)
      return [setup, project].filter(Boolean).join('\n\n')
    })
  } catch (error) {
    logger.warn('[thread-work] copy-in failed', { agentRunId: run.agentRunId, error: error instanceof Error ? error.message : String(error) })
    if (!copies) return ''
    return `Folder setup: the chosen folders couldn't be put on the computer (${error instanceof Error ? error.message : String(error)}).`
  }
}

async function folderScope(files: FolderFiles, copy: FolderCopyRecord): Promise<'personal' | 'workspace'> {
  const folder = await files.getOrListFiles({ fileId: copy.folderId, userId: copy.userId, workspaceId: copy.workspaceId })
    .catch((_error) => null) as { scope?: string } | null
  return folder?.scope === 'workspace' ? 'workspace' : 'personal'
}

async function pullRequestsFor(run: ThreadRun, work: ThreadWork | null, since: number): Promise<FolderSavesData['pullRequests']> {
  const github = (work?.folders ?? []).filter((folder): folder is Extract<ThreadFolder, { source: 'github' }> => folder.source === 'github')
  if (github.length === 0 || !githubAppConfigured() || work?.computer?.kind === 'mac') return []
  const found: FolderSavesData['pullRequests'] = []
  for (const folder of github) {
    try {
      const { token } = await installationToken(folder.installationId, [folder.repository.split('/')[1]!])
      for (const pull of await pullRequestsOpenedSince(token, folder.repository, since)) found.push({ repository: folder.repository, ...pull })
    } catch (_error) {
      // A missing pull request list only leaves the card shorter.
    }
  }
  return found
}

/**
 * Saves every folder copied for a run back to Files, then shows what went back as a card on the agent's reply.
 * Safe to call more than once: each copy is claimed once.
 */
export async function saveThreadWork(args: {
  run: ThreadRun
  runStartedAt: number
  agentName?: string
}, dependencies = defaults()): Promise<FolderSavesData | null> {
  const { run } = args
  const copies = (await dependencies.repository.listCopies(run.agentRunId)).filter(copy => copy.status === 'copied')
  const work = await dependencies.repository.getWork(run.conversationId).catch((_error) => null)
  const folders: FolderSaveSummary[] = []
  const groups = new Map<string, FolderCopyRecord[]>()
  for (const copy of copies) {
    const key = copy.target === 'mac' ? `mac:${copy.environmentId}` : 'cloud'
    groups.set(key, [...groups.get(key) ?? [], copy])
  }
  for (const [key, group] of groups) {
    const computer: ThreadComputer = key === 'cloud' ? { kind: 'cloud' } : { kind: 'mac', environmentId: key.slice(4) }
    const first = group[0]!
    const access = await machineFor({ actorUserId: first.userId, workspaceId: first.workspaceId, agentId: first.agentId }, computer)
    if (!access.ok) {
      for (const copy of group) folders.push({ folderId: copy.folderId, folderName: copy.folderName, saved: [], skipped: [], failed: [{ path: '', reason: access.error }] })
      continue
    }
    try {
      await access.operate(async (machine) => {
        for (const copy of group) {
          const summary = await saveFolderBack({
            ...dependencies, machine, copy, agentName: args.agentName ?? copy.agentName ?? 'Agent',
            scope: await folderScope(dependencies.files, copy),
          })
          if (summary) folders.push(summary)
        }
        if (computer.kind === 'cloud') await machine.run(`rm -rf ${GITHUB_DIR}`).catch((_error) => undefined)
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      for (const copy of group) folders.push({ folderId: copy.folderId, folderName: copy.folderName, saved: [], skipped: [], failed: [{ path: '', reason }] })
    }
  }
  const pullRequests = await pullRequestsFor(run, work, args.runStartedAt)
  if (folders.length === 0 && pullRequests.length === 0) return null
  const data: FolderSavesData = { version: 1, folders, pullRequests }
  await dependencies.repository.attachSummary({ conversationId: run.conversationId, messageId: run.messageId, data })
    .catch((error) => logger.warn('[thread-work] summary card failed', { error: error instanceof Error ? error.message : String(error) }))
  return data
}


/**
 * Saves a stopped run's folders: Stop cancels the workflow before its own save step, so the stop route calls this.
 * Uses only what the copy records hold.
 */
export async function saveThreadWorkForRun(agentRunId: string, dependencies = defaults()): Promise<void> {
  const copies = (await dependencies.repository.listCopies(agentRunId)).filter(copy => copy.status === 'copied')
  const first = copies[0]
  if (!first?.messageId) return
  await saveThreadWork({
    run: {
      actorUserId: first.userId, workspaceId: first.workspaceId, agentId: first.agentId,
      conversationId: first.conversationId, agentRunId, messageId: first.messageId,
    },
    runStartedAt: first.createdAt,
    ...(first.agentName ? { agentName: first.agentName } : {}),
  }, dependencies)
}

/**
 * Copies a folder on one of the person's own Macs into Overlay Files, once, so cloud agents can use it
 * (internal/develop/thread-folders.md). Dependency folders, build output and `.env` files are never uploaded.
 */
export async function copyMacFolderToFiles(args: {
  userId: string
  workspaceId: string
  environmentId: string
  path: string
  scope: 'personal' | 'workspace'
}, dependencies = defaults()): Promise<{ folderId: string; copied: number; skipped: string[]; manifest: FolderMirrorManifest }> {
  const path = trimLocalPath(args.path)
  if (!isFullLocalPath(path) || path === '/' || path.length > 1024) throw new ThreadWorkError('invalid_path', 'Choose a folder by its full path.')
  const access = await machineFor({ actorUserId: args.userId, workspaceId: args.workspaceId, agentId: '' }, { kind: 'mac', environmentId: args.environmentId })
  // The tool-facing reason is written for the agent; people get plain words.
  if (!access.ok) throw new ThreadWorkError('mac_unavailable', 'That computer is offline. Open Overlay on it and try again.')
  return await access.operate(async (machine) => {
    const listed = await machine.run(listingScript(machine.windows), path)
    if (listed.exitCode !== 0) throw new ThreadWorkError('folder_unavailable', 'That folder couldn’t be read on the computer. Check that it is one of its folders in Settings → Desktop.')
    if (!isCompleteListing(listed)) throw new ThreadWorkError('folder_too_large', 'That folder has too many files to copy at once. Choose a smaller folder.')
    const listing = [...parseListing(listed.stdout).entries()].filter(([relative]) => !isExcludedWorkPath(relative))
    const name = workDirectoryName(localPathName(path))
    const run = { userId: args.userId, workspaceId: args.workspaceId }
    const root = await dependencies.files.createFile({ body: { name, type: 'folder', kind: 'folder', scope: args.scope }, ...run })
    const folderIds = new Map<string, string>([['', String(root.id)]])
    const ensureFolder = async (directory: string): Promise<string> => {
      const existing = folderIds.get(directory)
      if (existing) return existing
      const parent = directory.includes('/') ? directory.slice(0, directory.lastIndexOf('/')) : ''
      const parentId = await ensureFolder(parent)
      const created = await dependencies.files.createFile({
        body: { name: directory.slice(directory.lastIndexOf('/') + 1), type: 'folder', kind: 'folder', parentId, scope: args.scope }, ...run,
      })
      folderIds.set(directory, String(created.id))
      return String(created.id)
    }
    const skipped: string[] = []
    const manifest: FolderMirrorManifest = {}
    let copied = 0
    let total = 0
    for (const [relative, { size, sha256 }] of listing) {
      if (copied >= machine.maxFiles || size > machine.maxFileBytes || total + size > machine.maxTotalBytes) { skipped.push(relative); continue }
      const bytes = await machine.read(`${path}/${relative}`)
      if (!bytes) { skipped.push(relative); continue }
      const directory = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
      const fileId = await createOverlayFile(dependencies.files, { ...run, scope: args.scope, byAgent: false }, {
        parentId: await ensureFolder(directory), name: relative.slice(relative.lastIndexOf('/') + 1), bytes,
      })
      manifest[relative] = { sha256, fileId }
      copied += 1
      total += size
    }
    return { folderId: String(root.id), copied, skipped, manifest }
  })
}

/** What a synced thread's folder looked like when it was last mirrored: each file's hash and its Overlay file. */
export type FolderMirrorManifest = Record<string, { sha256: string; fileId: string }>
const MAX_MIRROR_MANIFEST_ENTRIES = 2_000

/**
 * Keeps a synced thread's folder mirrored in Overlay Files (internal/develop/thread-folders.md): the first time it
 * makes the folder, as Copy to Overlay Files did; after that it uploads only files whose contents changed and removes
 * the ones deleted on the computer. The same limits and exclusions apply. Files someone else added to the Overlay
 * folder are left alone, because only files in the manifest are ever replaced or removed.
 */
export async function mirrorMacFolderToFiles(args: {
  userId: string
  workspaceId: string
  environmentId: string
  path: string
  folderId: string | null
  manifest: FolderMirrorManifest
}, dependencies = defaults()): Promise<{ folderId: string; copied: number; removed: number; skipped: string[]; manifest: FolderMirrorManifest }> {
  if (!args.folderId) {
    return { ...await copyMacFolderToFiles({ ...args, scope: 'personal' }, dependencies), removed: 0 }
  }
  const path = trimLocalPath(args.path)
  if (!isFullLocalPath(path) || path === '/' || path.length > 1024) throw new ThreadWorkError('invalid_path', 'Choose a folder by its full path.')
  const subtree = await dependencies.repository.subtree({ userId: args.userId, workspaceId: args.workspaceId, folderId: args.folderId })
    .catch((_error: unknown) => null)
  // The mirrored folder was deleted in Overlay Files: start a new one.
  if (!subtree) return await mirrorMacFolderToFiles({ ...args, folderId: null, manifest: {} }, dependencies)
  const access = await machineFor({ actorUserId: args.userId, workspaceId: args.workspaceId, agentId: '' }, { kind: 'mac', environmentId: args.environmentId })
  if (!access.ok) throw new ThreadWorkError('mac_unavailable', 'That computer is offline. Open Overlay on it and try again.')
  const run = { userId: args.userId, workspaceId: args.workspaceId }
  const scope = subtree.folder.scope
  const rows = new Map(subtree.rows.map(row => [row.id, row]))
  const folderIds = new Map<string, string>([['', subtree.folder.id]])
  const pathOf = (row: { name: string; parentId: string }): string | null => {
    if (row.parentId === subtree.folder.id) return row.name
    const parent = rows.get(row.parentId)
    const parentPath = parent ? pathOf(parent) : null
    return parentPath === null ? null : `${parentPath}/${row.name}`
  }
  for (const row of subtree.rows) if (row.type === 'folder') {
    const folderPath = pathOf(row)
    if (folderPath) folderIds.set(folderPath, row.id)
  }
  // Only files this mirror made, and that are still in the folder, are ever replaced or removed.
  const manifest: FolderMirrorManifest = {}
  for (const [relative, entry] of Object.entries(args.manifest)) {
    if (rows.get(entry.fileId)?.type === 'file') manifest[relative] = entry
  }
  return await access.operate(async (machine) => {
    const listed = await machine.run(listingScript(machine.windows), path)
    if (listed.exitCode !== 0) throw new ThreadWorkError('folder_unavailable', 'That folder couldn’t be read on the computer. Check that it is one of its folders in Settings → Desktop.')
    if (!isCompleteListing(listed)) throw new ThreadWorkError('folder_too_large', 'That folder has too many files to copy at once. Choose a smaller folder.')
    const listing = new Map([...parseListing(listed.stdout).entries()].filter(([relative]) => !isExcludedWorkPath(relative)))
    const ensureFolder = async (directory: string): Promise<string> => {
      const existing = folderIds.get(directory)
      if (existing) return existing
      const parent = directory.includes('/') ? directory.slice(0, directory.lastIndexOf('/')) : ''
      const parentId = await ensureFolder(parent)
      const created = await dependencies.files.createFile({
        body: { name: directory.slice(directory.lastIndexOf('/') + 1), type: 'folder', kind: 'folder', parentId, scope }, ...run,
      })
      folderIds.set(directory, String(created.id))
      return String(created.id)
    }
    const skipped: string[] = []
    let copied = 0
    let removed = 0
    let total = 0
    for (const [relative, { size, sha256 }] of listing) {
      const previous = manifest[relative]
      if (previous?.sha256 === sha256) { total += size; continue }
      if (copied >= machine.maxFiles || size > machine.maxFileBytes || total + size > machine.maxTotalBytes
        || Object.keys(manifest).length >= MAX_MIRROR_MANIFEST_ENTRIES) { skipped.push(relative); continue }
      const bytes = await machine.read(`${path}/${relative}`)
      if (!bytes) { skipped.push(relative); continue }
      const directory = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
      const fileId = await createOverlayFile(dependencies.files, { ...run, scope, byAgent: false }, {
        parentId: await ensureFolder(directory), name: relative.slice(relative.lastIndexOf('/') + 1), bytes,
      })
      if (previous) await dependencies.files.deleteFile({ fileId: previous.fileId, ...run }).catch((_error: unknown) => undefined)
      manifest[relative] = { sha256, fileId }
      copied += 1
      total += size
    }
    for (const [relative, entry] of Object.entries(manifest)) {
      if (listing.has(relative)) continue
      await dependencies.files.deleteFile({ fileId: entry.fileId, ...run }).catch((_error: unknown) => undefined)
      delete manifest[relative]
      removed += 1
    }
    return { folderId: subtree.folder.id, copied, removed, skipped, manifest }
  })
}

/**
 * Moving a cloud thread to the person's computer (internal/develop/private-threads.md, "Moving a thread"): its folder
 * in Overlay Files is copied into `~/Overlay Files/<name>` there, beside anything already in that folder (a name already
 * used gets a number). Returns the folder's path and a mirror manifest, so Sync with "Thread and folder" updates the
 * same Overlay files instead of making new ones. Only the person who connected the computer, while it is online.
 */
export async function copyFilesFolderToMac(args: {
  userId: string
  workspaceId: string
  environmentId: string
  folderId: string
}, dependencies = defaults()): Promise<{ path: string; folderId: string; name: string; copied: number; skipped: string[]; manifest: FolderMirrorManifest }> {
  const subtree = await dependencies.repository.subtree({ userId: args.userId, workspaceId: args.workspaceId, folderId: args.folderId })
    .catch((_error: unknown) => null)
  if (!subtree) throw new ThreadWorkError('folder_unavailable', 'That folder isn’t in Files anymore.')
  if (subtree.truncated) throw new ThreadWorkError('folder_too_large', 'That folder has too many files to copy at once.')
  const access = await machineFor({ actorUserId: args.userId, workspaceId: args.workspaceId, agentId: '' }, { kind: 'mac', environmentId: args.environmentId })
  if (!access.ok) throw new ThreadWorkError('mac_unavailable', 'That computer is offline. Open Overlay on it and try again.')
  const run = { userId: args.userId, workspaceId: args.workspaceId, agentRunId: '', conversationId: '', agentId: '' }
  return await access.operate(async (machine) => {
    const plan = planFolderCopy(subtree.rows, subtree.folder.id, machine)
    const wanted = joinLocalPath(machine.base, workDirectoryName(subtree.folder.name))
    // Never write over a folder the person already has: pick the first free name.
    const named = await machine.run(newFolderScript(wanted, machine.windows))
    const root = named.stdout.trim()
    if (named.exitCode !== 0 || !root.startsWith(machine.base)) {
      throw new ThreadWorkError('folder_unavailable', 'Couldn’t make the folder on the computer.')
    }
    if (plan.folders.length) {
      const made = await machine.run(makeFoldersScript(plan.folders.map(folder => joinLocalPath(root, folder.path)), machine.windows))
      if (made.exitCode !== 0) throw new ThreadWorkError('folder_unavailable', 'Couldn’t make the folder on the computer.')
    }
    const manifest: FolderMirrorManifest = {}
    const skipped = [...plan.skipped]
    for (const file of plan.files) {
      const contents = await readOverlayFile(dependencies.files, run, file).catch((_error: unknown) => null)
      if (!contents) { skipped.push(file.path); continue }
      await machine.write([{ path: joinLocalPath(root, file.path), contents }])
      manifest[file.path] = { sha256: sha256Hex(contents), fileId: file.fileId }
    }
    return { path: root, folderId: subtree.folder.id, name: subtree.folder.name, copied: Object.keys(manifest).length, skipped, manifest }
  })
}

export class ThreadWorkError extends Error {
  constructor(readonly code: 'invalid_path' | 'mac_unavailable' | 'folder_unavailable' | 'folder_too_large', message: string) {
    super(message)
    this.name = 'ThreadWorkError'
  }
}
