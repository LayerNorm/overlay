# Overlay CLI

Run Overlay from a terminal or CI. The default commands connect to an Overlay server. A chat starts a real durable turn through the shared API client. The server selects the model route, prepares context and tools, authorizes actions and owns the run. Use hosted commands to evaluate the deployed product. The explicit local and Harbor modes run a narrower set of tools on the same controller.

## First session

```sh
overlay server
overlay login
overlay chat
overlay logout
```

The native binary opens the system browser. A matching server returns the sign-in code to a temporary loopback port. The CLI checks a random state, proves it initiated sign-in using PKCE and stores the rotating session in the OS credential store for that server. Sign out to remove that local entry. The callback change must be deployed first. For password sign-in, use `overlay chat --email you@example.com` and the terminal prompts without echoing. The session lasts for this process only. Type a message and press Enter. Use `/exit` to leave. Disconnecting leaves an active server turn running.

For scripting, provide an Overlay access token or existing scoped REST key through `OVERLAY_TOKEN` in your secret manager. Provider keys and MCP tokens do not work here. Use a matching token for each server. No server credential is needed for discovery.

```sh
overlay chat 'What did we decide about the launch?'
overlay chats
overlay chat --thread "$THREAD" 'Summarize that in three bullets.'
overlay history "$THREAD"
overlay status "$THREAD"
overlay respond "$THREAD"
overlay stop "$THREAD"
overlay agents
overlay ask "$AGENT" 'Review the release notes'
overlay reply "$THREAD" "$TURN"
overlay automations
overlay runs "$AUTOMATION"
```

Use `--workspace ID` to set the workspace header. Asking an agent posts a real question. `overlay run ID` triggers a real automation with its saved permissions and potential side effects. The response acknowledges dispatch. Use `overlay run ID --wait` to follow the dispatched run. Exit code 2 indicates a pending decision or a wait timeout. Use `overlay runs ID` to check again without triggering another run. Agent questions that are still pending exit with code 2 and include a handle for `reply`. Failures exit with code 1.

The terminal displays committed text at step boundaries. Interactive chat checks for approvals and questions on the active run. Review all listed operations before typing yes or no. JSON mode leaves decisions pending. Use `overlay respond ID` in a terminal or open the connected app. A matching server includes aggregate usage on completion. Costs are reported in millionths of a dollar when available. The default timeout is 900 seconds per request. Use `--timeout SECONDS` to adjust it. On timeout or interruption inspect status before sending another request.

## Hosted agent threads

Use the native CLI with a server that has the matching CLI callback and session support. Sign in again after updating from a bearer-only login. A browser sign-in uses the same session mechanism as the web app. The OS credential store holds the session cookie and refresh credentials for that origin. A scoped API key retains its usual limits, including restrictions on using the person's browser.

```sh
overlay login
overlay workspaces
overlay agents --workspace "$WORKSPACE"
overlay threads "$AGENT" --workspace "$WORKSPACE"
overlay chat --workspace "$WORKSPACE" --agent "$AGENT" --thread "$THREAD"
overlay ask "$AGENT" --workspace "$WORKSPACE" --new 'Review the release notes'
overlay ask "$AGENT" --workspace "$WORKSPACE" --thread "$THREAD" --tool web_search --no-memory --detach 'Verify the release date'
overlay status "$THREAD" "$TURN" --workspace "$WORKSPACE"
overlay respond "$THREAD" "$TURN" --workspace "$WORKSPACE"
overlay reply "$THREAD" "$TURN" --workspace "$WORKSPACE"
```

Choose an agent ID or unique name. Omitting the workspace uses the active workspace. Omitting the thread resolves the agent's main thread. Use `overlay new AGENT` to create an empty thread. Use `--new` to start a fresh one while sending a message. The thread ID printed by the CLI is the web conversation ID. The message and agent reply are visible to the same participants as on the web. A Slack-linked thread can also mirror messages to Slack.

The web composer and CLI submit the same human text message. The server supplies history, the saved model, tools, integrations, computer and workspace policy. Memory defaults on. To include an existing Overlay file or automation on the first message, pass `--include-file ID` or `--include-automation ID`. Only include items you want the agent to access in this thread. Use `--tab-url URL` to share a page address on the first message. The shared parser removes sign-in details and fragments. Keep sensitive query strings out of the command line. Repeat `--tool` to request web_search, browser, memory or media. Requests do not grant permissions. Decisions require explicit input. Pending JSON results include the conversation and agent turn IDs. Use them together to avoid acting on another live request. Detached turns continue on the server. Agent replies print once complete. Use `history` for the saved transcript.

Hosted agent mode covers direct text conversations. Web composer features such as attaching a live browser tab and dragging files onto a message remain web interactions. Device-only threads stay on their owning device.

For a pending question, enter a label or its number. Use comma-separated numbers for multiple choices. Press Enter to skip an optional question. Invalid choices leave the run waiting for a response.

## Private agent threads

Use the native binary in a trusted folder. Sign in to a matching server with a user session. A REST key alone may lack session access. Get the workspace and saved agent IDs from the app.

```sh
overlay private --workspace "$WORKSPACE" --agent "$AGENT" 'Inspect the test failures'
overlay private --workspace "$WORKSPACE" --agent "$AGENT" --thread "$THREAD"
overlay private --workspace "$WORKSPACE" --agent "$AGENT" --thread "$THREAD" 'Check the fix'
```

Omit the prompt to review the last answer or resolve saved questions and approvals. Use the same folder and account. Review the exact operation before answering. Private mode requires a terminal even with JSON output. A shell command can access anything your OS user can. The Desktop thread engine stores history in a separate SQLite database under `~/.overlay/private`. Signing out leaves the local history on disk.

Private refers to local history. The model still receives context through the Overlay relay, tools receive their arguments and workspace charges may apply. The server issues short-lived access for the selected agent and workspace. A new turn requires fresh authorization. The saved agent must have local computer access. Add `--mcp-server /absolute/path/to/executable` for each trusted local stdio MCP server. The CLI starts the named programs as your OS user when the agent has the MCP grant. Each tool call requires approval. Use the same paths in the same order when resuming. The CLI never imports Desktop browser sessions or automatically launches programs from a project file.

## Harness experiments

Set `OVERLAY_URL` to the trusted HTTPS origin of an isolated deployment, or HTTP on loopback for local development. The default is the live service. Use test accounts, disposable resources and test connectors. Avoid credentials in task containers. A shell launched from a repository does not give the server access to that directory.

```sh
export OVERLAY_URL=http://127.0.0.1:3000
overlay server --json
overlay chat --model openai/gpt-6.2-sol --effort medium --json < task.txt > result.json
```

Run the same command against baseline and candidate servers using equivalent fresh state. Change shared harness code on the candidate branch. Promote the tested revision after review. Keep the CLI unchanged across arms.

- Capture the deployment commit from the deployment system. Discovery identifies a server and does not attest to its Git revision.
- Chat JSON includes the requested model and effort, conversation and turn IDs, harness run ID, available request and agent-run IDs, transcript receipt references, elapsed time and committed text. A mismatched ID or missing completed finish fails. A completed turn still needs the task verifier.
- Join run IDs to authorized server receipts for the actual model, routing, usage, caching and cost. Transcript references may be incomplete. This client does not expose private receipts or inject alternative system prompts.

## Working in a folder

Run `overlay local "Inspect the failing tests"` from the desired folder on macOS or Linux. This mode uses your own `OPENAI_API_KEY` for GPT-6.2 Sol at medium effort. It sends the task and tool results to the provider. Only set `OPENAI_BASE_URL` for a trusted provider proxy. Local cost estimates use the fixed benchmark prices. Your provider bills for these requests.

A terminal is required even with `--json`. Review each read, write and command. File operations check the working folder and existing revisions. **Shell commands run as your OS user with access beyond the working folder.** They can use the network and read credentials from disk. Only approve commands you understand. Use a disposable environment for untrusted work.

Local turns keep state for one task. To save settled continuations set `OVERLAY_RUN_DIRECTORY` to a fresh private directory per task outside the working folder. It can contain sensitive messages, artifacts and tool results. An interrupted active segment requires manual inspection before starting over. They do not persist private desktop threads, attach desktop browsers, load workspace integrations or inherit hosted permissions. `overlay harbor` is a machine protocol for the [Harbor adapter](../../benchmarks/harness/README.md). Use that adapter for reproducible isolated comparisons. The same guide documents `overlay fixture` for scripted chat, agent, automation and local diagnostics. Hosted tests are also needed for deployment parity.

## Build and verify

Use the repository's pinned Bun and full workspace install. Build the bridge protocol first. From the repository root run

```sh
bun install --frozen-lockfile
cd packages/overlay-cli
bun run typecheck
bun run test
bun run binary
bun run build:harbor
python3 tests/dispatch.py
CLI_BINARY="$PWD/dist/overlay" bun test src
python3 tests/terminal.py  # macOS only
python3 tests/private.py
./dist/overlay server
cd ../..
bunx vitest run --config packages/overlay-cli/tests/routes.config.mts packages/overlay-cli/tests/routes.test.ts
```

The CLI builds the shared agent protocol first, including on a fresh checkout. The binary is built for the current OS and architecture. The bundled Node entry is `dist/overlay.js`. The tests use a loopback server and dummy credentials. The macOS terminal test creates and deletes a synthetic Keychain entry for a unique local origin. The dispatch test compares outbound requests and confirms that builds fail on provider rejection. Pass a frozen Bun bundle as a positional argument to compare it too. They exercise the packaged command without external writes or real model calls.

## Scheduled automations

Send one definition on standard input. Include an explicit `enabled` boolean. Enabling a schedule can consume credits. Use a workspace where you can manage automations.

```sh
overlay schedule --workspace "$WORKSPACE" <<'JSON'
{"name":"Morning summary","instructions":"Summarize my open tasks.","enabled":false,"timezone":"Europe/London","schedule":{"kind":"weekdays","hour":9,"minute":0}}
JSON
overlay resume "$ID" --workspace "$WORKSPACE"
overlay runs "$ID" --workspace "$WORKSPACE"
overlay pause "$ID" --workspace "$WORKSPACE"
```

Times are local to the selected IANA timezone, defaulting to UTC. Daily and weekday schedules take hour and minute. Weekly adds dayOfWeek (Sunday is 0), monthly adds dayOfMonth, and interval uses intervalMinutes (at least 15). Optional fields include `agentId`, `modelId` and `scope` (personal by default or workspace).

## Protected preview access

For authorized testing, point `OVERLAY_URL` at the canonical PR origin and `OVERLAY_PREVIEW_ACCESS_FILE` at a private file outside the repository. Its JSON fields are `origin` (the exact HTTPS preview origin) and `jwt` (the deployment protection cookie value). Keep the file readable only by its owner and remove it after testing. Run `overlay login` separately to authenticate to Overlay. The deployment cookie is restricted to the selected preview API and redirects are refused.
