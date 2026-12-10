import { TOOL_UI_DONE_STATES } from './constants'
import type { ToolGroupItem, ToolVisualBlock } from './types'

const DURATION_UNITS: ReadonlyArray<readonly [string, number]> = [
  ['y', 365 * 86_400],
  ['mo', 30 * 86_400],
  ['w', 7 * 86_400],
  ['d', 86_400],
  ['h', 3_600],
  ['m', 60],
  ['s', 1],
]

/**
 * How long a turn worked, in its two largest units: "<1s", "12s", "1m 5s", "2h 15m", "3d 4h", "2w 1d", "5mo 2w",
 * "1y 3mo". Years are the largest unit.
 */
export function formatWorkDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  if (totalSeconds < 1) return '<1s'
  const first = DURATION_UNITS.findIndex(([, seconds]) => totalSeconds >= seconds)
  const [unit, size] = DURATION_UNITS[first]
  const whole = Math.floor(totalSeconds / size)
  const next = DURATION_UNITS[first + 1]
  const rest = next ? Math.floor((totalSeconds - whole * size) / next[1]) : 0
  return next && rest > 0 ? `${whole}${unit} ${rest}${next[0]}` : `${whole}${unit}`
}

/** The settled turn's top row: "Worked for 1m 5s, called 14 tools". Shared by web and mobile. */
export function workedForLabel(durationMs: number | null | undefined, toolCallCount = 0): string {
  return (
    (durationMs != null ? `Worked for ${formatWorkDuration(durationMs)}` : 'Worked') +
    (toolCallCount > 0 ? `, called ${toolCallCount} tool${toolCallCount === 1 ? '' : 's'}` : '')
  )
}

/**
 * The one-line summary of a run of tool calls ("14 tools called", "3 tools · 1
 * running"). Terminal details and their action share a call key, so each call
 * counts once.
 */
export function summarizeToolGroup(items: readonly ToolGroupItem[]): {
  label: string
  running: boolean
  runningTool?: ToolVisualBlock
} {
  const tools = items.filter((item): item is ToolVisualBlock => item.kind === 'tool')
  const count = new Set(tools.map((tool) => tool.key)).size
  const runningCount = new Set(tools.filter((tool) => !TOOL_UI_DONE_STATES.has(tool.state)).map((tool) => tool.key)).size
  const running = runningCount > 0 || items.some((item) => item.kind === 'reasoning' && item.state !== 'done')
  const label =
    runningCount > 0
      ? runningCount < count
        ? `${count} tools · ${runningCount} running`
        : count === 1 ? '1 tool in progress' : `${count} tools in progress`
      : count === 0 && running
        ? 'Working'
        : count === 1 ? '1 tool called' : `${count} tools called`
  return {
    label,
    running,
    runningTool: tools.find((tool) => !TOOL_UI_DONE_STATES.has(tool.state)),
  }
}
