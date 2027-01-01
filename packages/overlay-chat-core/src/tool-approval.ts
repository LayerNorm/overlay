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
  type: 'Type', press: 'Press keys', click: 'Click', double_click: 'Double-click', select: 'Choose an option',
  drag: 'Drag and drop', upload_file: 'Upload a file',
}

const PLACES: Record<string, string> = {
  computer_browser: 'in the agent’s browser',
  chrome_browser: 'in your Chrome',
}

/** One yes covers the rest of the task, so the title says so. A marked action is asked about by itself. */
function computerUseTitle(input: Record<string, unknown>) {
  const named = typeof input.app === 'string' && input.app.trim() && input.app.length <= 80 && !/[\r\n\t]/.test(input.app)
  const app = named ? visibleText(input.app as string) : undefined
  const said = ['confirm', ...(app ? ['app'] : [])]
  const where = app === 'screen' ? 'the screen' : app
  if (input.confirm === true) return { title: where ? `Do this in ${where}` : 'Do this on the computer', said }
  return { title: `Use apps on the computer for this task${where ? `, starting with ${where}` : ''}`, said }
}

/** Every step as the agent wrote it, one per line. */
function computerUseSteps(actions: readonly unknown[]): string {
  return actions.map((action, index) => {
    if (!action || typeof action !== 'object' || Array.isArray(action)) return `${index + 1}. ${valueText('', action)}`
    const { do: name, ...rest } = action as Record<string, unknown>
    const inputs = Object.entries(rest).map(([key, value]) => `${labelFor(key).toLowerCase()} ${visibleText(JSON.stringify(value))}`)
    return `${index + 1}. ${visibleText(String(name))}${inputs.length ? `: ${inputs.join(', ')}` : ''}`
  }).join('\n')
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
  if (toolName === 'computer_use') return computerUseTitle(input)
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
        label: toolName === 'computer_use' && key === 'actions' ? 'Steps' : labelFor(key),
        // Quoted, so every new line typed into a terminal, even one at the end, can be seen.
        value: toolName === 'computer_terminal' && key === 'text' ? visibleText(JSON.stringify(value)) 
          : toolName === 'computer_use' && key === 'actions' && Array.isArray(value) ? computerUseSteps(value) : valueText(key, value),
      })),
  }
}
