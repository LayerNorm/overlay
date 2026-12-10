/**
 * Shortens command output. This file has no imports because the web app's browser code can load it through saved
 * replies: use `@layernorm/overlay-agent-bridge-protocol/command-output-text` there, not the package index.
 */
export const COMMAND_OUTPUT_DEFAULT_CHARS = 40_000
export const HARNESS_COMMAND_OUTPUT_DEFAULT_CHARS = 8_000
export const OUTPUT_GAP = '\n[... the middle of this output was left out ...]\n'

/** Moves a cut so it never splits a surrogate pair. */
function cutBefore(text: string, index: number): number {
  const code = text.charCodeAt(index)
  return index > 0 && code >= 0xdc00 && code <= 0xdfff ? index - 1 : index
}

function cutAfter(text: string, index: number): number {
  const code = text.charCodeAt(index)
  return index < text.length && code >= 0xdc00 && code <= 0xdfff ? index + 1 : index
}

/** The first `maxChars` of `text`, or one fewer rather than half an emoji. */
export function startOfText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : text.slice(0, cutBefore(text, maxChars))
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
