import { INTEGRATION_SERVICE_NAMES } from './constants'

export function pickFirstStringFromInput(input: Record<string, unknown> | undefined, keys: string[]): string | null {
  if (!input) return null
  for (const k of keys) {
    const v = input[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

export function titleCaseUnderscore(id: string): string {
  return id
    .trim()
    .split(/_+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

function describeComposioSearchToolsInput(input?: Record<string, unknown>): string | null {
  if (!input) return null
  const hint =
    pickFirstStringFromInput(input, ['use_case', 'intent', 'description', 'goal', 'task']) ??
    (typeof input.query === 'string' ? input.query : null)
  if (hint) {
    const clipped = hint.length > 120 ? `${hint.slice(0, 120)}…` : hint
    return `Finding the right tools — ${clipped}`
  }
  const qs = input.queries
  if (Array.isArray(qs) && qs.length && typeof qs[0] === 'string' && qs[0].trim()) {
    const q = qs[0]!.trim()
    const clipped = q.length > 80 ? `${q.slice(0, 80)}…` : q
    return `Searching apps for “${clipped}”`
  }
  return null
}

function serviceNameFromComposioTool(toolName: string): string | null {
  const u = toolName.toUpperCase()
  const keys = Object.keys(INTEGRATION_SERVICE_NAMES).sort((a, b) => b.length - a.length)
  for (const prefix of keys) {
    if (u.startsWith(`${prefix}_`)) {
      return INTEGRATION_SERVICE_NAMES[prefix] ?? null
    }
  }
  return null
}

function describeComposioIntegrationTool(toolName: string, input?: Record<string, unknown>): string {
  const service = serviceNameFromComposioTool(toolName)
  const u = toolName.toUpperCase()
  const q =
    input &&
    pickFirstStringFromInput(input, [
      'query',
      'search_query',
      'q',
      'search',
      'prompt',
      'message',
      'subject',
      'body',
      'text',
    ])

  if (service) {
    if (q && (u.includes('SEARCH') || u.includes('FIND') || u.includes('QUERY') || u.includes('LIST_MESSAGE'))) {
      const clipped = q.length > 56 ? `${q.slice(0, 56)}…` : q
      return `Searching ${service} for “${clipped}”`
    }
    if (/(SEND|POST|CREATE_MESSAGE|REPLY)/.test(u) && u.includes('MAIL')) {
      return `Sending mail in ${service}`
    }
    if (/(SEND|POST|MESSAGE)/.test(u) && u.includes('SLACK')) {
      return `Sending a message in ${service}`
    }
    if (/(CREATE_EVENT|ADD_EVENT|INSERT_EVENT|SCHEDULE)/.test(u)) {
      return `Scheduling an event in ${service}`
    }
    if (/(LIST_MESSAGES|FETCH|INBOX|THREAD)/.test(u) && u.includes('GMAIL')) {
      return `Reading mail in ${service}`
    }
    if (/(LIST_EVENT|GET_EVENT|SEARCH_EVENT|FIND_EVENT|FREE_BUSY|AVAILABILITY)/.test(u)) {
      return `Looking at events in ${service}`
    }
    if (/(UPDATE_EVENT|PATCH_EVENT|EDIT_EVENT)/.test(u)) {
      return `Updating an event in ${service}`
    }
    if (/(DELETE_EVENT|REMOVE|CANCEL_EVENT)/.test(u)) {
      return `Updating calendar in ${service}`
    }
    if (/(CREATE|ADD|NEW)/.test(u) && !/(CREATE_EVENT)/.test(u)) {
      return `Creating in ${service}`
    }
    if (/(UPDATE|EDIT|PATCH)/.test(u)) {
      return `Updating ${service}`
    }
    if (/(DELETE|REMOVE)/.test(u)) {
      return `Deleting in ${service}`
    }
    if (/(LIST|SEARCH|FETCH|GET|FIND|QUERY|READ)/.test(u)) {
      return `Searching ${service}`
    }
    return `Using ${service}`
  }

  if (u.includes('MULTI_EXECUTE')) {
    return 'Running connected app actions'
  }
  if (u.includes('SEARCH_TOOLS')) {
    return describeComposioSearchToolsInput(input) ?? 'Finding the right tools for your task'
  }

  return titleCaseUnderscore(toolName.replace(/^composio_/i, ''))
}

export type ToolLabelPhase = 'running' | 'complete' | 'error' | 'denied'

const MCP_CALL_LABEL_BY_PHASE: Record<ToolLabelPhase, string> = {
  running: 'Calling MCP tool',
  complete: 'Called MCP tool',
  error: 'MCP tool failed',
  denied: 'MCP tool denied',
}

const MCP_SEARCH_LABEL_BY_PHASE: Record<ToolLabelPhase, string> = {
  running: 'Searching MCP integrations',
  complete: 'Searched MCP integrations',
  error: 'MCP search failed',
  denied: 'MCP search denied',
}

function clippedInputValue(
  input: Record<string, unknown> | undefined,
  key: string,
  maxLength: number,
): string | null {
  const value = pickFirstStringFromInput(input, [key])
  if (!value) return null
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value
}

function describeMcpToolCall(input: Record<string, unknown> | undefined, phase: ToolLabelPhase): string {
  const prefix = MCP_CALL_LABEL_BY_PHASE[phase]
  const toolName = clippedInputValue(input, 'toolName', 48)
  return toolName ? `${prefix} · ${toolName}` : prefix
}

function describeMcpToolSearch(input: Record<string, unknown> | undefined, phase: ToolLabelPhase): string {
  const prefix = MCP_SEARCH_LABEL_BY_PHASE[phase]
  const query = clippedInputValue(input, 'query', 56)
  return query ? `${prefix} for “${query}”` : prefix
}

const DONE_VERB: Record<string, string> = {
  Adding: 'Added', Archiving: 'Archived', Asking: 'Asked', Posting: 'Posted', Checking: 'Checked', Commenting: 'Commented',
  Controlling: 'Controlled', Creating: 'Created', Deleting: 'Deleted', Drafting: 'Drafted', Editing: 'Edited', Exploring: 'Explored',
  Fetching: 'Fetched', Finding: 'Found', Generating: 'Generated', Interacting: 'Interacted', Listing: 'Listed',
  Looking: 'Looked', Managing: 'Managed', Moving: 'Moved', Opening: 'Opened', Pausing: 'Paused', Reading: 'Read', Recording: 'Recorded',
  Researching: 'Researched', Restoring: 'Restored', Running: 'Ran', Saving: 'Saved', Scheduling: 'Scheduled',
  Searching: 'Searched', Sending: 'Sent', Taking: 'Took', Updating: 'Updated', Using: 'Used', Viewing: 'Viewed',
  Waiting: 'Waited', Writing: 'Wrote',
}

/** A step says what it is doing, then what it did. */
export function getDescriptiveToolLabel(
  toolName: string,
  toolInput?: Record<string, unknown>,
  phase: ToolLabelPhase = 'running',
): string {
  const label = describeTool(toolName, toolInput, phase)
  // A connected agent's own title is its words, not ours.
  if (phase !== 'complete' || toolName === 'remote_action') return label
  return label.replace(/^[A-Z][a-z]+ing\b/, (verb) => DONE_VERB[verb] ?? verb)
}

const TOOL_LABELS: Record<string, string> = {
  perplexity_search: 'Searching the web',
  parallel_search: 'Deep web research',
  web_search: 'Searching the web',
  deep_search: 'Deep web research',
  web_fetch: 'Fetching page',
  search_knowledge: 'Searching your knowledge',
  list_skills: 'Checking your skills',
  list_files: 'Listing files',
  read_file: 'Reading a file',
  write_file: 'Writing a file',
  create_folder: 'Creating a folder',
  move_to_workspace: 'Moving to Workspace',
  archive_item: 'Archiving',
  restore_item: 'Restoring',
  move_file: 'Moving a file',
  list_chats: 'Looking through your chats',
  read_chat: 'Reading a chat',
  search_thread_history: 'Searching this thread',
  read_thread_history: 'Reading earlier messages',
  list_notes: 'Listing your notes',
  list_tasks: 'Listing tasks',
  get_task: 'Opening a task',
  create_task: 'Creating a task',
  update_task: 'Updating a task',
  comment_on_task: 'Commenting on a task',
  archive_task: 'Archiving a task',
  restore_task: 'Restoring a task',
  get_note: 'Opening a note',
  create_note: 'Creating a note',
  append_to_note: 'Adding to a note',
  replace_note_section: 'Updating a note section',
  edit_note: 'Editing a note',
  update_note: 'Updating a note',
  delete_note: 'Deleting a note',
  save_memory: 'Saving to memory',
  update_memory: 'Updating memory',
  delete_memory: 'Deleting memory',
  generate_image: 'Generating an image',
  generate_video: 'Generating a video',
  computer_exec: 'Running a command on the computer',
  computer_read_file: 'Reading a file on the computer',
  computer_write_file: 'Writing a file on the computer',
  computer_edit_file: 'Editing a file on the computer',
  computer_view_image: 'Viewing an image on the computer',
  computer_list_files: 'Listing files on the computer',
  computer_search: 'Searching files on the computer',
  computer_check: 'Checking files for errors',
  explore: 'Exploring files',
  computer_open_url: 'Opening a URL on the computer',
  computer_screenshot: 'Taking a screenshot of the computer',
  computer_input: 'Interacting with the computer',
  computer_ui: 'Using an app on the Mac',
  computer_browser: 'Controlling the browser on the computer',
  chrome_browser: 'Using your browser',
  computer_terminal: 'Managing a terminal session on the computer',
  ask_agent: 'Asking an agent',
  post_message: 'Posting a message',
  read_agent_reply: 'Reading an agent’s reply',
  list_automations: 'Listing automations',
  create_automation: 'Creating an automation',
  update_automation: 'Updating an automation',
  pause_automation: 'Pausing an automation',
  delete_automation: 'Deleting an automation',
  draft_automation_from_chat: 'Drafting an automation',
  draft_skill_from_chat: 'Drafting a skill',
  harness_wait: 'Waiting',
  computer_recording: 'Recording the computer screen',
}

function connectedAgentLabel(
  toolName: string,
  toolInput: Record<string, unknown> | undefined,
  phase: ToolLabelPhase,
): string | null {
  // A connected agent (Claude Code, Codex…) names its own actions; show that, not the generic tool name.
  if (toolName === 'remote_action') {
    const title = pickFirstStringFromInput(toolInput, ['title'])
    // An action the agent gave no real name (it says "tool call"/"tool") is shown as a plain "Tool call".
    if (title && /^(tool( call)?|tool_call|action)$/i.test(title)) return 'Tool call'
    if (title) return title.length > 140 ? `${title.slice(0, 140)}…` : title
  }
  // What a connected agent's terminal, file edits, and plan show, named for what they are.
  if (toolName === 'remote_terminal') return 'Terminal output'
  if (toolName === 'remote_diff') {
    const path = pickFirstStringFromInput(toolInput, ['title'])
    return path ? `Edited ${path.length > 120 ? `${path.slice(0, 120)}…` : path}` : 'File changes'
  }
  if (toolName === 'remote_plan') return 'Plan'

  // Not a real tool: the row shown while a connected agent's computer is woken up or reconnecting.
  if (toolName === 'connect_computer') {
    if (phase === 'error') return 'Computer connection failed'
    return phase === 'running' ? 'Connecting to computer' : 'Connected to computer'
  }
  return null
}

function describeTool(
  toolName: string,
  toolInput: Record<string, unknown> | undefined,
  phase: ToolLabelPhase,
): string {
  const agentLabel = connectedAgentLabel(toolName, toolInput, phase)
  if (agentLabel) return agentLabel

  if (toolName === 'call_mcp_tool') {
    return describeMcpToolCall(toolInput, phase)
  }

  if (toolName === 'search_mcp_tools') {
    return describeMcpToolSearch(toolInput, phase)
  }

  if (toolName === 'search_memory' || toolName === 'search_messages') {
    const base = toolName === 'search_memory' ? 'Searching memory' : 'Searching past messages'
    const query = clippedInputValue(toolInput, 'query', 56)
    return query ? `${base} for “${query}”` : base
  }

  if (TOOL_LABELS[toolName]) return TOOL_LABELS[toolName]!

  if (toolName === 'COMPOSIO_SEARCH_TOOLS') {
    return describeComposioSearchToolsInput(toolInput) ?? 'Finding the right tools for your task'
  }

  if (/composio|GMAIL_|GOOGLE_|SLACK_|NOTION_|GITHUB_|LINEAR_|OUTLOOK_|CAL_COM/i.test(toolName)) {
    return describeComposioIntegrationTool(toolName, toolInput)
  }

  const searchLabel = webSearchToolLabel(toolName, toolInput)
  if (searchLabel) return searchLabel

  if (toolName.startsWith('mcp_')) {
    const rest = toolName.slice(4)
    const firstUnderscore = rest.indexOf('_')
    if (firstUnderscore > 0) {
      const serverSlug = rest.slice(0, firstUnderscore)
      const toolSlug = rest.slice(firstUnderscore + 1)
      const serverName = titleCaseUnderscore(serverSlug)
      const toolDisplayName = titleCaseUnderscore(toolSlug)
      return `${serverName} MCP: ${toolDisplayName}`
    }
  }

  return titleCaseUnderscore(toolName)
}

function webSearchToolLabel(
  toolName: string,
  toolInput: Record<string, unknown> | undefined,
): string | null {
  if (!toolInput) return null
  const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…` : value)

  if (toolName === 'perplexity_search' || toolName === 'web_search') {
    const q = pickFirstStringFromInput(toolInput, ['query', 'q'])
    return q ? `Searching the web for “${clip(q, 72)}”` : null
  }
  if (toolName === 'parallel_search' || toolName === 'deep_search') {
    const o = pickFirstStringFromInput(toolInput, ['objective'])
    return o ? `Researching: “${clip(o, 72)}”` : null
  }
  if (toolName === 'web_fetch') {
    const single = pickFirstStringFromInput(toolInput, ['url'])
    if (single) return `Fetching “${clip(single, 72)}”`
    const urls = Array.isArray(toolInput.urls)
      ? toolInput.urls.filter((v): v is string => typeof v === 'string')
      : []
    if (urls.length === 0) return null
    const clipped = clip(urls[0]!, 60)
    return urls.length > 1 ? `Fetching “${clipped}” +${urls.length - 1} more` : `Fetching “${clipped}”`
  }
  return null
}

/** Steps that only say "a note" or "a file", so several in a row say more as one line with a count. */
const COUNTED_STEPS: Record<string, readonly [running: string, done: string, many: string]> = {
  get_note: ['Opening', 'Opened', 'notes'],
  get_task: ['Opening', 'Opened', 'tasks'],
  read_chat: ['Reading', 'Read', 'chats'],
  read_file: ['Reading', 'Read', 'files'],
}

export const isCountedStep = (toolName: string): boolean => Object.hasOwn(COUNTED_STEPS, toolName)

/** "Opened 3 notes": one line for the same step taken several times in a row. */
export function countedStepLabel(toolName: string, count: number, running: boolean): string {
  const [now, done, many] = COUNTED_STEPS[toolName]!
  return `${running ? now : done} ${count} ${many}`
}
