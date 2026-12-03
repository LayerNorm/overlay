/**
 * The cloud copy of a synced thread from someone's computer (convex/agents/localThreadCopies.ts). Each message is stored
 * as the desktop app keeps it, an AI SDK UI message, made small enough for one row: images are left out and long tool
 * output is cut, since the copy is for reading and continuing, not for running the thread again.
 */
export const LOCAL_THREAD_COPY_MAX_BODY_CHARACTERS = 400_000
export const LOCAL_THREAD_COPY_MAX_MESSAGES_PER_CALL = 50
const TOOL_OUTPUT_CHARACTERS = 4_000
/** How much of the earlier thread a cloud thread that continues it reads first. */
const TRANSCRIPT_CHARACTERS = 60_000

type Part = { type: string; text?: unknown; output?: unknown; input?: unknown; url?: unknown; [key: string]: unknown }
type Message = { id: string; role: string; parts: Part[]; metadata?: unknown }

function cut(value: unknown, limit: number): unknown {
  if (value === undefined) return undefined
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text === undefined || text.length <= limit) return value
  return `${text.slice(0, limit)}… (shortened in the cloud copy)`
}

/** One message as it is stored in the copy. */
export function localThreadCopyBody(message: Message): string {
  const parts = message.parts.flatMap((part): Part[] => {
    if (part.type === 'file') return [{ type: 'text', text: `(Image: ${typeof part.filename === 'string' ? part.filename : 'attached on the computer'})` }]
    if (part.type.startsWith('tool-') || part.type === 'dynamic-tool') {
      return [{ ...part, input: cut(part.input, TOOL_OUTPUT_CHARACTERS), output: cut(part.output, TOOL_OUTPUT_CHARACTERS) }]
    }
    if (part.type === 'reasoning' || part.type === 'step-start' || part.type === 'text' || part.type.startsWith('data-')) return [part]
    return []
  })
  let body = JSON.stringify({ id: message.id, role: message.role, parts })
  if (body.length > LOCAL_THREAD_COPY_MAX_BODY_CHARACTERS) {
    // Only the words are kept of a message still too large.
    const text = parts.map(part => part.type === 'text' && typeof part.text === 'string' ? part.text : '').join('\n')
    body = JSON.stringify({ id: message.id, role: message.role, parts: [{ type: 'text', text: text.slice(0, LOCAL_THREAD_COPY_MAX_BODY_CHARACTERS - 1_000) }] })
  }
  return body
}

export function parseLocalThreadCopyBody(body: string): Message | null {
  try {
    const parsed = JSON.parse(body) as Message
    return parsed && typeof parsed.id === 'string' && Array.isArray(parsed.parts) ? parsed : null
  } catch {
    return null
  }
}

/** The thread's words, newest kept when it is long, for the agent that continues it in the cloud. */
export function localThreadCopyTranscript(bodies: readonly string[]): string {
  const lines: string[] = []
  for (const body of bodies) {
    const message = parseLocalThreadCopyBody(body)
    if (!message) continue
    const text = message.parts.map(part => part.type === 'text' && typeof part.text === 'string' ? part.text : '').join('\n').trim()
    const tools = message.parts.filter(part => part.type.startsWith('tool-')).map(part => part.type.slice(5))
    if (!text && tools.length === 0) continue
    const who = message.role === 'user' ? 'Person' : 'You'
    lines.push(`${who}: ${text}${tools.length ? `${text ? '\n' : ''}(used ${[...new Set(tools)].join(', ')})` : ''}`)
  }
  let transcript = lines.join('\n\n')
  if (transcript.length > TRANSCRIPT_CHARACTERS) transcript = `…\n${transcript.slice(-TRANSCRIPT_CHARACTERS)}`
  return transcript
}
