import 'server-only'

import {
  PROJECT_INSTRUCTIONS_MAX_CHARS,
  projectInstructionsPrompt,
  readProjectInstructions,
} from '@layernorm/overlay-agent-bridge-protocol'
import { quote, type WorkMachine } from './folder-copy'

const MAX_BYTES = PROJECT_INSTRUCTIONS_MAX_CHARS * 3 + 1

/** A cloud Computer's file API follows links anywhere, so this prints a file only if it really is inside the folder. */
export function readInsideFolderScript(path: string): string {
  return [
    `file=${quote(path)}`,
    'root=$(cd "$(dirname "$file")" && pwd -P) || exit 0',
    'real=$(readlink -f -- "$file") || exit 0',
    '[ -f "$real" ] || exit 0',
    `case "$real" in "$root"/*) head -c ${MAX_BYTES} "$real";; esac`,
  ].join('\n')
}

/** The AGENTS.md block for a run's folders. A file that can't be read is left out and never stops the run. */
export async function threadProjectInstructions(
  machine: Pick<WorkMachine, 'target' | 'run' | 'read'>,
  folders: readonly string[],
  approvedRoots: readonly string[],
): Promise<string> {
  const files = await readProjectInstructions(folders, machine.target === 'mac' ? approvedRoots : folders, {
    readText: async (path) => {
      try {
        if (machine.target === 'cloud') {
          const read = await machine.run(readInsideFolderScript(path))
          return read.exitCode === 0 && read.stdout ? read.stdout : null
        }
        // The person's computer checks links against its approved folders itself.
        const bytes = await machine.read(path)
        return bytes && new TextDecoder().decode(bytes.subarray(0, MAX_BYTES))
      } catch (_error) { return null }
    },
    isProjectRoot: async (directory) => {
      // Only asked when there is a parent to look at, which is never true for copies and clones in the cloud.
      try { return await machine.read(`${directory}/.git`) !== null } catch (error) {
        // `.git` is usually a folder, which the computer refuses to read as a file.
        return (error as { code?: unknown } | null)?.code === 'invalid_input'
      }
    },
  })
  return projectInstructionsPrompt(files)
}
