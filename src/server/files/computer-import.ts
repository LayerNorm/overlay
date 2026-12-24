import 'server-only'

import { randomUUID } from 'node:crypto'
import type { ComputerPublicationInstance } from './computer-publication'

/** The same limit as publishing a file from a computer. */
export const MAX_COMPUTER_IMPORT_BYTES = 100 * 1024 * 1024
/** A person's own computer takes the bytes inside one request, which has a much smaller limit. */
export const MAX_LOCAL_COMPUTER_IMPORT_BYTES = 400 * 1024
export const COMPUTER_IMPORT_TIMEOUT_MS = 220_000

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/**
 * Downloads a stored file straight onto a cloud computer. The address is a short-lived credential, so it goes in a
 * private file that is removed afterwards: never in the command, an error or the tool result.
 */
export async function downloadToComputer(
  instance: ComputerPublicationInstance,
  input: { url: string; path: string },
): Promise<{ ok: true; bytes: number } | { ok: false }> {
  const id = randomUUID()
  const config = `/tmp/overlay-import-${id}.conf`
  const staged = `${input.path}.overlay-${id}`
  try {
    const address = new URL(input.url).href
    await instance.writeFiles([{ path: config, contents: new TextEncoder().encode(`url = "${address}"\n`), mode: 0o600 }])
    // Moved into place only when complete, so a failed download never leaves part of a file or replaces a good one.
    const command = [
      `test ! -d ${quote(input.path)}`,
      `mkdir -p -- "$(dirname -- ${quote(input.path)})"`,
      `curl -fsS --proto '=http,https' --max-time 200 --max-filesize ${MAX_COMPUTER_IMPORT_BYTES} -K ${config} -o ${quote(staged)}`,
      `mv -f -- ${quote(staged)} ${quote(input.path)}`,
      `wc -c < ${quote(input.path)}`,
    ].join(' && ')
    const result = await (await instance.runCommand({ command, timeoutMs: COMPUTER_IMPORT_TIMEOUT_MS - 10_000 })).wait()
    const bytes = Number(result.stdout.trim())
    return result.exitCode === 0 && result.stdout.trim() && Number.isSafeInteger(bytes) ? { ok: true, bytes } : { ok: false }
  } finally {
    await instance.runCommand({ command: `rm -f -- ${config} ${quote(staged)}`, timeoutMs: 5_000 })
      .then(handle => handle.wait()).catch((_error) => undefined)
  }
}
