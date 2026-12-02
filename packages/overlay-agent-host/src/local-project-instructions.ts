import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PROJECT_INSTRUCTIONS_MAX_CHARS,
  projectInstructionsPrompt,
  readProjectInstructions,
  type FilesystemGrant,
} from '@layernorm/overlay-agent-bridge-protocol'
import { resolveLocalToolPath } from './local-tools-paths.js'

const MAX_BYTES = PROJECT_INSTRUCTIONS_MAX_CHARS * 3 + 1

/** Follows a link only if it stays inside the approved folders, like every file the agent reads. */
async function readText(grant: FilesystemGrant, path: string): Promise<string | null> {
  try {
    const real = await resolveLocalToolPath(grant, path, 'read')
    if (!(await lstat(real)).isFile()) return null
    const handle = await open(real, 'r')
    try {
      const buffer = Buffer.alloc(MAX_BYTES)
      const { bytesRead } = await handle.read(buffer, 0, MAX_BYTES, 0)
      return buffer.subarray(0, bytesRead).toString('utf8')
    } finally { await handle.close() }
  } catch (_error) { return null }
}

/** The AGENTS.md block for a private thread's folders, read again each turn so edits apply to the next one. */
export async function localProjectInstructions(roots: readonly string[]): Promise<string> {
  const grant: FilesystemGrant = { mode: 'selected_roots', roots: [...roots] }
  return projectInstructionsPrompt(await readProjectInstructions(roots, roots, {
    readText: path => readText(grant, path),
    isProjectRoot: async (directory) => {
      try { return Boolean(await lstat(await resolveLocalToolPath(grant, join(directory, '.git'), 'read'))) } catch (_error) { return false }
    },
  }))
}
