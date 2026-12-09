import { TOOL_UI_DONE_STATES } from './constants'
import type { ToolGroupItem, ToolVisualBlock } from './types'

/** "12s" / "1m 5s" / "<1s": how long a turn worked. */
export function formatWorkDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  if (totalSeconds < 1) return '<1s'
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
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
