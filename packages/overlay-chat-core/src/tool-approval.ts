/**
 * What a person can open before approving a tool call. Unlike a tool row (`describeToolCall`), nothing is shortened or hidden:
 * apart from what the title already says, every input is in `program`, `code` or `details`, exactly as the tool will receive it.
 */
export type ToolApprovalDescription = {
  title: string
  /** A shell command. */
  code?: string
  program?: { language: string; source: string }
  details: ReadonlyArray<{ label: string; value: string }>
}

const LABELS: Record<string, string> = {
  cwd: 'Folder',
  timeoutMs: 'Time limit',
  target: 'Computer',
  toolAddress: 'Tool',
  toolName: 'Tool',
  serverName: 'Server',
  url: 'URL',
}

function labelFor(key: string): string {
  if (Object.hasOwn(LABELS, key)) return LABELS[key]!
  const words = visibleText(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').trim().toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Value'
}

/**
 * Control, invisible and text-direction characters can make text look different from what runs, so they are shown as
 * codes. Tabs and new lines stay.
 */
export function visibleText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) => (
    character === '\n' || character === '\t' ? character : `\\u{${character.codePointAt(0)!.toString(16)}}`
  ))
}

function valueText(key: string, value: unknown): string {
  if (key === 'timeoutMs' && typeof value === 'number') return `${value / 1000} seconds`
  if (typeof value === 'string') return visibleText(value)
  const line = JSON.stringify(value) ?? String(value)
  return visibleText(line.length <= 80 ? line : JSON.stringify(value, null, 2))
}

const INPUT_TITLES: Record<string, string> = {
  type: 'Type', key: 'Press keys', press: 'Press keys', click: 'Click', click_at: 'Click', drag_at: 'Drag', type_in: 'Type', press_in: 'Press keys', double_click: 'Double-click',
  right_click: 'Right-click', select: 'Choose an option', set_value: 'Change a value', toggle: 'Switch',
  drag: 'Drag and drop', upload_file: 'Upload a file',
}

const MAC_ACTIONS: Record<string, string> = {
  apps: 'List open apps', windows: 'List app windows', snapshot: 'Inspect an app window',
  find: 'Find a control in an app', expand: 'Expand a control', collapse: 'Collapse a control',
  scroll: 'Scroll in an app', scroll_at: 'Scroll in an app', screenshot: 'Take a picture of an app window',
}

const PLACES: Record<string, string> = {
  computer_input: 'on the computer',
  computer_ui: 'in an app on your Mac',
  computer_browser: 'in the agent’s browser',
  chrome_browser: 'in your Chrome',
}

/** The title, and the inputs it already says, which are left out of the details. */
function macActionTitle(action: string, input: Record<string, unknown>) {
  if (action === 'launch' || action === 'focus') {
    const app = typeof input.app === 'string' && input.app.trim() && input.app.length <= 80 && !/[\r\n\t]/.test(input.app)
      ? visibleText(input.app) : 'an app'
    return { title: `${action === 'launch' ? 'Open' : 'Switch to'} ${app} on your Mac`, said: ['action'] }
  }
  if (Object.hasOwn(MAC_ACTIONS, action)) return { title: `${MAC_ACTIONS[action]} on your Mac`, said: ['action'] }
  return { title: 'Interact with an app on your Mac', said: [] }
}

function gmailApproval(input: Record<string, unknown>) {
  const mailbox = typeof input.email === 'string' ? visibleText(input.email) : 'this account'
  return {
    title: input.operation === 'pause' ? 'Pause Gmail reply drafts for ' + mailbox
      : 'Automatically draft replies to new inbox mail for ' + mailbox + ' without sending',
    said: ['operation', 'email'],
  }
}

function titleFor(toolName: string, input: Record<string, unknown>): { title: string; said: string[] } {
  const action = typeof input.action === 'string' ? input.action : ''
  if (toolName === 'gmail_draft_automation') return gmailApproval(input)
  if (toolName === 'run_public_code') return { title: 'Run public code with internet access', said: [] }
  if (toolName === 'computer_exec') return { title: 'Run a command', said: [] }
  if (toolName === 'computer_terminal' && action === 'start') return { title: 'Start a command in the terminal', said: ['action'] }
  if (toolName === 'computer_terminal' && action === 'write' && typeof input.text === 'string') {
    // A new line presses Enter too, so it is in the title even when `submit` is false.
    if (input.submit === true && input.text === '') return { title: 'Press Enter in the terminal', said: ['action', 'text', 'submit'] }
    const enter = input.submit === true || /[\r\n]/.test(input.text)
    return { title: enter ? 'Type into the terminal and press Enter' : 'Type into the terminal', said: ['action', 'submit'] }
  }
  if (toolName === 'computer_recording' && action === 'stop' && input.public === true) {
    return { title: 'Make the screen recording public', said: ['action', 'public'] }
  }
  if (Object.hasOwn(PLACES, toolName) && Object.hasOwn(INPUT_TITLES, action)) {
    return { title: `${INPUT_TITLES[action]} ${PLACES[toolName]}`, said: ['action', 'confirm'] }
  }
  if (toolName === 'computer_ui') return macActionTitle(action, input)
  if (toolName === 'call_mcp_tool') return { title: 'Use an MCP tool', said: [] }
  if (toolName === 'EXECUTOR_EXECUTE_TOOL') return { title: 'Use a connected app', said: [] }
  // A local MCP server's tool is named `server__tool`.
  const split = toolName.indexOf('__')
  if (split > 0 && split + 2 < toolName.length) {
    return { title: `Use ${visibleText(toolName.slice(split + 2))} from ${visibleText(toolName.slice(0, split))}`, said: [] }
  }
  return { title: `Use ${visibleText(toolName)}`, said: [] }
}

export function describeToolApproval(toolName: string, toolInput: unknown): ToolApprovalDescription {
  if (toolInput === null || typeof toolInput !== 'object' || Array.isArray(toolInput)) {
    const { title } = titleFor(toolName, {})
    return { title, details: toolInput === undefined ? [] : [{ label: 'Input', value: valueText('', toolInput) }] }
  }
  const input = toolInput as Record<string, unknown>
  const { title, said } = titleFor(toolName, input)
  const program = toolName === 'run_public_code' && typeof input.source === 'string' && typeof input.language === 'string'
    ? { source: visibleText(input.source), language: visibleText(input.language) }
    : undefined
  const runsCommand = toolName === 'computer_exec' || toolName === 'computer_terminal'
  const code = runsCommand && typeof input.command === 'string' ? visibleText(input.command) : undefined
  return {
    title,
    ...(program ? { program } : {}),
    ...(code === undefined ? {} : { code }),
    details: Object.entries(input)
      .filter(([key]) => !program || (key !== 'source' && key !== 'language'))
      .filter(([key, value]) => value !== undefined && !said.includes(key) && !(key === 'command' && code !== undefined))
      .map(([key, value]) => ({
        label: labelFor(key),
        // Quoted, so every new line typed into a terminal, even one at the end, can be seen.
        value: toolName === 'computer_terminal' && key === 'text' ? visibleText(JSON.stringify(value)) : valueText(key, value),
      })),
  }
}
