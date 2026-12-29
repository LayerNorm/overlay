import { createMCPClient, type MCPClient } from '@ai-sdk/mcp'
import type { ToolSet } from 'ai'
import { chromeBrowserRequiresApproval } from '@layernorm/overlay-agent-bridge-protocol'

/**
 * The agent's Overlay tools in a private thread (memory, files, notes, tasks, web search…), served by Overlay's MCP
 * server at `/api/mcp`. Overlay Desktop gets a short-lived token for this person, workspace and agent before each turn;
 * each tool call sends only what that tool needs, never the conversation. Which tools come back is decided by the
 * server: the agent's grant in a paid workspace, the free tier otherwise.
 */
export type OverlayToolsConnection = {
  tools: ToolSet
  /** What the server says about these tools, for the agent's instructions. */
  instructions: string
  close: () => Promise<void>
}

export type OverlayToolsAccess = { url: string; token: string; expiresAt?: number }

const CONNECT_TIMEOUT_MS = 15_000

/** Tells Overlay's server this host asks before `OVERLAY_TOOLS_THAT_ASK`; older hosts don't, so they don't get them. */
export const ASKS_FIRST_HEADER = 'x-overlay-asks-first'

/** Tells Overlay's server this host also asks before typing and confirmed clicks in the person's own Chrome. */
export const ASKS_BROWSER_HEADER = 'x-overlay-asks-browser'

function askingFetch(fetchImpl: typeof fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set(ASKS_FIRST_HEADER, '1')
    headers.set(ASKS_BROWSER_HEADER, '1')
    return fetchImpl(input, { ...init, headers })
  }
}

/** Never fails the turn: without Overlay's tools the thread still has this computer's. */
export async function connectOverlayTools(
  access: OverlayToolsAccess | undefined,
  options: { signal: AbortSignal; fetch: typeof fetch; onUnavailable?: (reason: string) => void; connect?: typeof createMCPClient },
): Promise<OverlayToolsConnection | null> {
  if (!access) return null
  let client: MCPClient | null = null
  // One deadline and Stop cover connecting and listing the tools, so neither can hold the turn.
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(CONNECT_TIMEOUT_MS)])
  try {
    const connecting = (options.connect ?? createMCPClient)({
      // `fetch` adds the turn's token, which can be renewed while the connection is open.
      transport: { type: 'http', url: access.url, fetch: askingFetch(options.fetch), redirect: 'error' },
      // Overlay's server is stateless and answers `initialize` directly.
      protocolVersionDiscovery: false,
      clientName: 'overlay-private-thread',
      initializationOptions: { signal },
    })
    // A connection that finishes after Stop or the deadline is closed, not left open.
    void connecting.then((late) => { if (signal.aborted) void late.close().catch(() => undefined) }, () => undefined)
    client = await untilAborted(connecting, signal)
    const tools = await untilAborted(client.tools() as Promise<ToolSet>, signal)
    const connected = client
    return {
      tools,
      instructions: connected.instructions?.trim() ?? '',
      close: async () => { await connected.close().catch(() => undefined) },
    }
  } catch (error) {
    await client?.close().catch(() => undefined)
    options.onUnavailable?.(error instanceof Error ? error.message : String(error))
    return null
  }
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/**
 * Overlay tools that post for others to see, change what agents may do, or move and hide work. The person allows each
 * call, as they do in a cloud thread, whatever the agent's Ask or Auto setting. Overlay's server keeps the same list
 * (`PRIVATE_THREAD_ASK_FIRST_TOOL_IDS`), and a test checks they match.
 */
export const OVERLAY_TOOLS_THAT_ASK: ReadonlySet<string> = new Set([
  'post_message', 'create_agent', 'update_agent', 'move_to_workspace', 'archive_item', 'restore_item',
])

/** The person's own Chrome through Overlay's servers, and the same browser reached directly from Overlay Desktop. */
const BROWSER_TOOL = 'chrome_browser'
const DIRECT_BROWSER_TOOL = 'OverlayChrome__chrome_browser'

/**
 * This computer's tools win a name clash: they are what the thread runs on. With Chrome connected directly, the same
 * browser through Overlay's servers is left out. In Ask mode, typing and confirmed clicks in Chrome wait for the person.
 */
export function withOverlayTools(
  computerTools: ToolSet, overlay: OverlayToolsConnection | null,
  options: { approvalMode: 'ask' | 'auto'; localMcpTools?: ToolSet },
): ToolSet {
  if (!overlay) return computerTools
  const merged: ToolSet = {}
  for (const [name, definition] of Object.entries(overlay.tools)) {
    if (name in computerTools) continue
    if (name === BROWSER_TOOL) {
      if (options.localMcpTools && DIRECT_BROWSER_TOOL in options.localMcpTools) continue
      merged[name] = { ...definition, needsApproval: options.approvalMode === 'ask' ? chromeBrowserRequiresApproval : false } as ToolSet[string]
      continue
    }
    merged[name] = OVERLAY_TOOLS_THAT_ASK.has(name) ? { ...definition, needsApproval: true } as ToolSet[string] : definition
  }
  return { ...merged, ...computerTools }
}
