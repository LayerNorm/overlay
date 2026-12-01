import { limitCommandOutput } from '@layernorm/overlay-agent-bridge-protocol/command-output-text'

/**
 * A command's result in at most `maxChars` of JSON, or null for anything else. Only stdout and stderr are shortened,
 * and both keep their ends: failures come last, and later turns need the exit code and the path of the full log.
 */
export function shortenCommandOutput(value: unknown, maxChars: number): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  const { stdout, stderr } = result
  if (typeof stdout !== 'string' || typeof stderr !== 'string') return null
  let room = maxChars - JSON.stringify({ ...result, stdout: '', stderr: '', truncated: true }).length
  // Escaped characters take more room in JSON, so try less until it fits.
  while (room >= 200) {
    const limited = limitCommandOutput({ stdout, stderr }, room)
    const shortened = { ...result, ...limited, truncated: true }
    if (JSON.stringify(shortened).length <= maxChars) return shortened
    room = Math.floor(room * 0.8)
  }
  return null
}
