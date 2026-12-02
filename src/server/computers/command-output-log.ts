import 'server-only'

import { randomUUID } from 'node:crypto'
import { COMMAND_OUTPUT_LOG_KEEP, COMMAND_OUTPUT_LOG_MAX_AGE_MS, COMMAND_OUTPUT_LOG_MAX_BYTES } from '@layernorm/overlay-agent-bridge-protocol'
import type { SandboxInstance } from '@overlay/sandbox-runtime'

/** Output is cleared when the machine stops, like terminal sessions. */
export const COMMAND_OUTPUT_ROOT = '/tmp/overlay-computer/command-output'
export const COMMAND_OUTPUT_SAVE_TIMEOUT_MS = 15_000

/** Creates the private folder and removes old logs, leaving room for one more. */
const PREPARE = [
  'set -e',
  'umask 077',
  `mkdir -p ${COMMAND_OUTPUT_ROOT}`,
  `chmod 700 ${COMMAND_OUTPUT_ROOT}`,
  `cd ${COMMAND_OUTPUT_ROOT}`,
  `find . -maxdepth 1 -type f -name '*.log' -mmin +${COMMAND_OUTPUT_LOG_MAX_AGE_MS / 60_000} -delete`,
  `ls -1t | tail -n +${COMMAND_OUTPUT_LOG_KEEP} | while IFS= read -r name; do rm -f -- "$name"; done`,
].join('\n')

/**
 * Saves a shortened command's whole output on the cloud Computer, where the agent can search it. Returns undefined if
 * it can't: the command already ran, so a missing log must never look like a failed command.
 */
export async function saveCloudCommandOutput(
  instance: SandboxInstance,
  output: { stdout: string; stderr: string },
): Promise<string | undefined> {
  try {
    const prepared = await (await instance.runCommand({ command: PREPARE, timeoutMs: COMMAND_OUTPUT_SAVE_TIMEOUT_MS })).wait()
    if (prepared.exitCode !== 0) return undefined
    const path = `${COMMAND_OUTPUT_ROOT}/${randomUUID()}.log`
    const text = output.stderr ? `${output.stdout}\n--- stderr ---\n${output.stderr}` : output.stdout
    await instance.writeFiles([{ path, contents: new TextEncoder().encode(text).subarray(0, COMMAND_OUTPUT_LOG_MAX_BYTES) }])
    return path
  } catch (_error) { return undefined }
}
