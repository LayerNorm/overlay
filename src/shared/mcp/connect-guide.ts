/** How to add Overlay's MCP server to each AI app, shared by the web and the phone. */

export const MCP_GUIDE_APPS = [
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'claude', label: 'Claude' },
  { value: 'claude-code', label: 'Claude Code' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'codex', label: 'Codex' },
] as const
export type McpGuideApp = (typeof MCP_GUIDE_APPS)[number]['value']

/** Where to paste the address in one app, and what to paste. */
export function mcpGuide(app: McpGuideApp, endpoint: string): { text: string; snippet?: { label: string; value: string; multiline?: boolean } } {
  switch (app) {
    case 'chatgpt':
      return { text: 'In ChatGPT, open Settings → Connectors, turn on developer mode, and add a custom connector. Paste the address above and sign in to Overlay when asked.' }
    case 'claude':
      return { text: 'In Claude, open Settings → Connectors and choose Add custom connector. Paste the address above and sign in to Overlay when asked.' }
    case 'claude-code':
      return {
        text: 'Add the server, then run /mcp inside Claude Code and choose Overlay to sign in.',
        snippet: { label: 'Claude Code command', value: `claude mcp add --transport http overlay ${endpoint}` },
      }
    case 'cursor':
      return {
        text: 'Add this to ~/.cursor/mcp.json. Cursor opens a browser to sign in to Overlay.',
        snippet: { label: 'Cursor config', value: JSON.stringify({ mcpServers: { overlay: { url: endpoint } } }, null, 2), multiline: true },
      }
    case 'codex':
      return {
        text: 'Add the server, then sign in to Overlay.',
        snippet: { label: 'Codex commands', value: `codex mcp add overlay --url ${endpoint}\ncodex mcp login overlay`, multiline: true },
      }
  }
}
