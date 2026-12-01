import { z } from 'zod/v3'

/**
 * How much of a command's output the model reads, shared by the cloud harness and the Agent Host. The end is kept as
 * well as the start, because test failures and build errors usually come last. stdout and stderr share one limit, so
 * a full result stays under the size at which the harness replaces it with a short excerpt.
 */
export const COMMAND_OUTPUT_DEFAULT_CHARS = 40_000
export const COMMAND_OUTPUT_MIN_CHARS = 2_000
export const COMMAND_OUTPUT_MAX_CHARS = 56_000
/** The saved full log stops here. */
export const COMMAND_OUTPUT_LOG_MAX_BYTES = 10 * 1024 * 1024
/** Each saved-log folder keeps at most this many logs, for at most a day. */
export const COMMAND_OUTPUT_LOG_KEEP = 20
export const COMMAND_OUTPUT_LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const OUTPUT_GAP = '\n[... the middle of this output was left out ...]\n'

export const commandOutputLimitSchema = z.number().int().min(COMMAND_OUTPUT_MIN_CHARS).max(COMMAND_OUTPUT_MAX_CHARS)

/** Added to each runtime's description of `computer_exec`. */
export const COMMAND_OUTPUT_DESCRIPTION =
  'Long output keeps its start and end, with the gap marked. When some is left out, outputPath (if returned) is the saved log on that computer: '
  + 'search it with rg or read some of its lines. Use maxOutputChars to see less or more.'

/** Moves a cut so it never splits a surrogate pair. */
function cutBefore(text: string, index: number): number {
  const code = text.charCodeAt(index)
  return index > 0 && code >= 0xdc00 && code <= 0xdfff ? index - 1 : index
}

function cutAfter(text: string, index: number): number {
  const code = text.charCodeAt(index)
  return index < text.length && code >= 0xdc00 && code <= 0xdfff ? index + 1 : index
}

/** The start and end of `text` in at most `maxChars`, including the marked gap. The end gets two thirds. */
export function keepStartAndEnd(text: string, maxChars: number, gap = OUTPUT_GAP): string {
  if (text.length <= maxChars) return text
  const room = maxChars - gap.length
  if (room < 2) return text.slice(cutAfter(text, text.length - Math.max(0, maxChars)))
  const head = Math.floor(room / 3)
  return text.slice(0, cutBefore(text, head)) + gap + text.slice(cutAfter(text, text.length - (room - head)))
}

/** Fits both streams in one limit. A short stream leaves its unused share to the other. */
export function limitCommandOutput(
  output: { stdout: string; stderr: string },
  maxChars = COMMAND_OUTPUT_DEFAULT_CHARS,
): { stdout: string; stderr: string; truncated: boolean } {
  const { stdout, stderr } = output
  if (stdout.length + stderr.length <= maxChars) return { stdout, stderr, truncated: false }
  const half = Math.floor(maxChars / 2)
  const forStderr = Math.min(stderr.length, Math.max(half, maxChars - stdout.length))
  return {
    stdout: keepStartAndEnd(stdout, maxChars - forStderr),
    stderr: keepStartAndEnd(stderr, forStderr),
    truncated: true,
  }
}
