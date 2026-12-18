import { parseArgs } from 'node:util'
import { CliError } from './stream'
export const help = `Overlay · Run work on your connected Overlay server

  overlay login                        Sign in through the browser, using the OS keychain
  overlay logout                       Forget this server's stored CLI session
  overlay respond ID [TURN]            Review a pending approval or question
  overlay fixture                      Evaluate a simulated product turn via JSON lines
  overlay harbor                       Run the Harbor JSON transport on stdin and stdout
  overlay private --workspace ID --agent ID [--thread ID] [prompt]
                                       Run a saved agent here with desktop tools
  --mcp-server /path/to/program        Start a trusted stdio server for private turns
  overlay local [prompt]               Work in the current directory with direct Sol
  overlay chat [prompt]                 Start a chat, or enter an interactive session
  overlay chat --thread ID [prompt]     Continue a conversation
  overlay chats                         List personal chats
  overlay history ID                    Read messages
  overlay status ID [TURN]              Inspect the latest run
  overlay stop ID                       Stop the current turn in a conversation
  overlay workspaces                    List workspaces and active ID
  overlay agents                        List agents in the selected workspace
  overlay threads AGENT                 List agent threads
  overlay new AGENT                     Create a hosted agent thread
  overlay chat --agent AGENT            Talk to a saved agent. Use --new or --thread ID
  First message: --include-file ID  --include-automation ID  --tab-url URL
  Agent options: --detach  --no-memory  --tool web_search|browser|memory|media
  overlay ask AGENT [prompt]            Ask an agent in its thread
  overlay reply CONVERSATION TURN       Check a pending agent answer
  overlay automations                   List automations
  overlay schedule < file.json          Create a scheduled automation in the selected workspace
  overlay pause AUTOMATION              Pause a schedule
  overlay resume AUTOMATION             Resume a schedule
  overlay run AUTOMATION [--wait]       Trigger a real automation and optionally await its result
  overlay runs AUTOMATION               Inspect automation runs
  overlay server                        Check server discovery without credentials

Pass text on stdin instead of a prompt. In interactive chat use /exit to leave.
Chat options: --model ID  --effort LEVEL  --thread ID
Common options: --json  --workspace ID  --timeout SECONDS  --help
Use --email EMAIL for an interactive password prompt and in-memory session.
Set OVERLAY_TOKEN to an Overlay access token or scoped REST API key.
OVERLAY_URL defaults to https://overlay.works. Change it for a trusted test instance.
Commands use the selected account's permissions and may incur charges.
Interrupting detaches the client. Use stop to cancel the server run.`

export const {
  positionals: [command, ...args],
  values: flags,
} = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    json: { type: 'boolean' },
    wait: { type: 'boolean' },
    model: { type: 'string' },
    effort: { type: 'string' },
    thread: { type: 'string' },
    email: { type: 'string' },
    workspace: { type: 'string' },
    agent: { type: 'string' },
    new: { type: 'boolean' },
    detach: { type: 'boolean' },
    'no-memory': { type: 'boolean' },
    tool: { type: 'string', multiple: true },
    'include-file': { type: 'string', multiple: true },
    'include-automation': { type: 'string', multiple: true },
    'tab-url': { type: 'string' },
    'mcp-server': { type: 'string', multiple: true },
    timeout: { type: 'string' },
  },
})
export function fail(message: string): never {
  throw new CliError(message)
}
export const hostedAgent = command === 'ask' || (command === 'chat' && flags.agent !== undefined)
export function validateAgentOptions() {
  if (flags.wait && command !== 'run') fail('Use --wait with run.')
  if (flags['mcp-server'] && command !== 'private') fail('Local MCP servers require private.')
  if (flags.agent !== undefined && (!flags.agent.trim() || !['chat', 'private'].includes(command)))
    fail('Select an agent with chat or private.')
  if (
    (flags.new ||
      flags.detach ||
      flags['no-memory'] ||
      flags.tool ||
      flags['include-file'] ||
      flags['include-automation'] ||
      flags['tab-url'] !== undefined) &&
    !hostedAgent
  )
    fail('Agent options require ask or chat --agent.')
  if (hostedAgent && (flags.model || flags.effort || (flags.new && flags.thread)))
    fail('Saved agents use their configured model. Select either --new or --thread.')
  if (flags.thread !== undefined && !flags.thread.trim()) fail('Supply a thread ID.')
  if (flags.workspace !== undefined && !flags.workspace.trim()) fail('Supply a workspace ID.')
}
export function validateCommand() {
  const counts = new Map(
    Object.entries({
      login: 0,
      logout: 0,
      respond: args.length === 2 ? 2 : 1,
      server: 0,
      chats: 0,
      history: 1,
      status: args.length === 2 ? 2 : 1,
      stop: 1,
      agents: 0,
      workspaces: 0,
      threads: 1,
      new: 1,
      reply: 2,
      automations: 0,
      schedule: 0,
      pause: 1,
      resume: 1,
      run: 1,
      runs: 1,
    }),
  )
  if (
    command === 'ask' ? !args[0] : !['chat', 'private'].includes(command) && counts.get(command) !== args.length
  ) {
    fail('Invalid command or arguments. See overlay --help.')
  }
  if (
    command !== 'chat' &&
    (flags.model || flags.effort || (flags.thread && command !== 'private' && !hostedAgent))
  )
    fail('Model, effort and thread require chat.')
  if (
    flags.effort &&
    !['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(flags.effort)
  )
    fail('Invalid effort.')
  const seconds = Number(flags.timeout ?? 900)
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2147483) fail('Invalid timeout in seconds.')
  return seconds
}
