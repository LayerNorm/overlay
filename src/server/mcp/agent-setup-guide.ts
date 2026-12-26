import 'server-only'

import { mcpBaseUrl, mcpUrls } from './mcp-http'

/**
 * `overlay.works/agents` (and `/agents.md`): what an AI agent reads when its person says "Set up Overlay for me".
 * Plain Markdown for agents, not a page for people. It names this deployment's own URLs, so a preview or a
 * self-hosted Overlay hands out its own address.
 */
export function agentSetupGuide(base: string): string {
  const { resource } = mcpUrls(base)
  return `# Set up Overlay for your user

Overlay is a workspace for people and their AI agents: memory, notes, files, tasks, automations, agents and connected apps. You use it
through Overlay's MCP server. Your user signs up and allows the connection once; after that you do the rest for them.

## 1. Add the MCP server

The server is \`${resource}\` (Streamable HTTP, OAuth). Add it to the client you run in:

- Claude Code: \`claude mcp add --transport http overlay ${resource}\`
- Codex: \`codex mcp add overlay --url ${resource}\`
- Cursor, Windsurf or another client: add an HTTP MCP server named \`overlay\` with the URL \`${resource}\`.
- Clients without OAuth: your user creates a token in Overlay (Settings → Connected apps → MCP) and you send it as
  \`Authorization: Bearer <token>\`.

## 2. Ask your user to sign in

Your client opens Overlay in their browser (in Claude Code: run \`/mcp\`, pick overlay, then Authenticate). Tell them what happens:

1. They sign in, or create an account. You can't do this for them.
2. They choose a workspace, or make a new one. New workspaces start on Free.
3. They choose what you can do. **To set up the workspace you need Admin, and it isn't selected for them**, so tell them
   before they open the page: "Choose Admin under What it can do." Admin lets you invite people, create channels and agents,
   and send them links to connect apps and change the plan. Only owners and admins can give it. If they only want you to use
   their notes, files and tasks, Read and write is enough.
4. They click Allow and come back to you.

## 3. Call workspace_overview first

It says what the workspace's plan allows and what this connection can do. If its access is lower than you need, ask your user
to connect again and choose Admin (in Claude Code: \`/mcp\`, pick overlay, clear authentication, then Authenticate).

The plans:

- **Free**: Personal scope only. No cloud runs, so scheduled automations don't run on their own.
- **Personal** (from $8 a month): Personal scope only, with cloud runs.
- **Teams** (from $50 a month): Personal and Workspace scope: members, invites, workspace channels and workspace agents.

## What stays with your user

- **Paying.** \`start_plan_change\` returns a billing link. They pay in Overlay; you never handle a card.
- **Signing in to apps.** \`connect_app\` returns a link where they connect GitHub, Slack, Gmail and others.
- **Role changes and removals.** \`change_member_role\` and \`remove_member\` return a link they approve in Overlay. Nothing
  changes until they do.

Be clear about these: give your user the link, say what it does, and check the result afterwards.

## More

- Docs: ${base}/docs/help/connect-other-apps
- Disconnect any time: Overlay → Settings → Connected apps → MCP.
`
}

export function agentSetupGuideResponse(request: Request): Response {
  return new Response(agentSetupGuide(mcpBaseUrl(request)), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  })
}
