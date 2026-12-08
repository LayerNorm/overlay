export const CHAT_TOOL_REQUEST_IDS = ['web_search', 'memory', 'browser', 'media'] as const

export type ChatToolRequestId = (typeof CHAT_TOOL_REQUEST_IDS)[number]

const CHAT_TOOL_REQUEST_ID_SET = new Set<string>(CHAT_TOOL_REQUEST_IDS)

export function isChatToolRequestId(value: unknown): value is ChatToolRequestId {
  return typeof value === 'string' && CHAT_TOOL_REQUEST_ID_SET.has(value)
}

export function normalizeChatToolRequestIds(value: unknown): ChatToolRequestId[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<ChatToolRequestId>()
  const out: ChatToolRequestId[] = []
  for (const item of value) {
    if (!isChatToolRequestId(item) || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

export function defaultChatToolRequestIds(options: { temporary: boolean }): ChatToolRequestId[] {
  if (options.temporary) return []
  return []
}

export function defaultMemoryEnabled(options: { temporary: boolean }): boolean {
  return !options.temporary
}

/**
 * What an agent is told about the tools chosen for a message in its thread. Choosing one only asks for it: the agent's
 * own tool settings and workspace rules decide whether it has it.
 */
export function agentToolRequestsPrompt(toolIds: readonly ChatToolRequestId[]): string {
  const lines = toolIds.flatMap((toolId) => AGENT_TOOL_REQUESTS[toolId] ?? [])
  return lines.length === 0 ? '' : [
    '<requested_tools>',
    'The person chose these tools for this message. Use them if you have them. If you don’t, say so briefly and mention that they can be turned on in your settings.',
    ...lines,
    '</requested_tools>',
  ].join('\n')
}

const AGENT_TOOL_REQUESTS: Partial<Record<ChatToolRequestId, string>> = {
  web_search: '- Web search: call web_search or deep_search before answering.',
  browser: '- Computer browser: use computer_browser on this thread’s computer.',
  media: '- Generate media: create the image or video they ask for with your image and video tools.',
}
