# Overlay CLI on Harbor

The CLI runs the shared production controller, provider preparation, context compaction and completion checks. Harbor uses direct OpenAI Responses with four sandbox operations and the same instructions across arms. Sol rejects one strict function schema, so the isolated adapter leaves function schemas non-strict and validates inputs through Overlay.

Each trial uses a private run directory. Settled continuations preserve state, operation IDs, scoped child results and artifacts. One process claims each checkpoint. An active segment blocks replay after a crash because external actions may already have run. Child work stays within the task grant. A headless run cannot approve actions or invent user input. Hosted account permissions, billing, gateway routing and cloud recovery require the [hosted CLI](../../packages/overlay-cli/README.md). Test private agent threads separately with `overlay private`.

## Freeze each arm

Use the pinned Bun workspace and build the CLI from the commit under test. Archive the bundle, adapter source, task manifest and hashes in private storage. Keep the same tool set, model, effort, budgets and timeouts for both arms.

```sh
(cd packages/overlay-agent-bridge-protocol && bun run build)
(cd packages/overlay-cli && bun run build:harbor)
python3 benchmarks/harness/suite.py --output /tmp/overlay-dry-run
```

The dry run prints ten eligible jobs from twelve pinned tasks. See `suite.py` for exclusions and the exact Harbor arguments. Each trial uses two CPUs, 3072 MB and the original verifier. The historical timeout multipliers are 0.05 for Terminal-Bench, 0.30 for Datacurve and 0.15 for SWE-Atlas. Use GPT-6.2 Sol, medium. The adapter sends shell and file calls into the task container. The solver process runs on the Boat Large host outside that container.

## Run privately

Use fresh private paths outside the checkout. The host ledger includes identifiers. Harbor logs, config files and verifier outputs may contain credentials or private task data. Never publish them.

1. On the trusted controller provide the OpenAI key through the environment. Start `python3 benchmarks/harness/suite.py --serve --output "$PRIVATE/arm" --budget 60`. The budget is in whole USD and applies to estimated inference spend for that proxy, including judges. It excludes machines and other proxies. Reserve headroom for outstanding requests. The proxy writes a private config with scoped solver and judge tokens.
2. Provision a disposable Boat Large with Docker, Python 3.12, Harbor 0.28.0 and Bun. Transfer the built bundle, benchmark directory and scoped config privately. Keep the provider key and Boat credentials on the controller. Reverse-forward the VM's loopback TCP port 38982 to the controller's loopback port 38982. For Atlas, forward the Docker gateway port 38983 to the VM's loopback proxy and firewall that listener to only the disposable verifier addresses. Do not expose it publicly. Adjust `--port` and `--gateway` on the controller if needed.
3. In the Harbor environment, run `python benchmarks/harness/prefetch.py` to resolve pinned content hashes before starting inference. This uses Harbor 0.28's package client. Run the commands below with private, absolute paths. The results directory must be new. To run concurrent jobs, use one `--only TASK` per directory with the same proxy, avoiding duplicate tasks. A failed preflight with zero solver requests can be retried. Retain all attempts and never choose the better grade from multiple runs.
4. After grading, export only the evidence, copy it back to the controller and summarize there. Provide all eligible result directories from the same arm to `export`. Ensure the proxy has no pending requests. Tear down forwards, listeners and VM. Remove scoped credentials.

```sh
# Boat
python benchmarks/harness/suite.py --live --output "$RESULTS" --bundle "$BUNDLE" --proxy-config "$CONFIG"
python benchmarks/harness/report.py export "$RESULTS" > "$EVIDENCE"

# Controller
python3 benchmarks/harness/report.py summarize "$EVIDENCE" "$PRIVATE/arm/usage.jsonl" > "$PRIVATE/report.json"
```

Check verifier rewards even when Harbor exits successfully. The summary rejects mixed builds, repeated tasks, missing grades and uncertain spend. Report successes, solver requests, cache reads divided by total input, total solver spend including failures and solver spend per success. Show judge charges separately. The ledger uses fixed benchmark prices, with a conservative write rate for unclassified fresh input. This is an estimate. Provider invoices remain authoritative.

A single ten-task pass is development evidence. Concurrent arms can share warm caches. Alternate order and repeat matched pairs with fresh sandboxes when estimating an effect. Compare actual request signatures and cache usage before attributing changes to a prompt.

## Product diagnostics

Run `overlay fixture` in a private test driver to exercise the existing surface instruction builders and the same isolated controller. Each process handles one case. Set `OPENAI_API_KEY` to a scoped proxy token and `OPENAI_BASE_URL` to the matching trusted proxy. These runs consume inference. They use the test driver's tools exclusively. Keep fixture contents, responses and case-specific grades out of this public repository.

Write one JSON object on stdin followed by a newline. Provide `route` (`chat`, `agent`, `scheduled` or `local`), `request` and `tools` keyed by tool ID with a description and JSON schema for each. Optional fields include `history`, `memory`, `context` and `project`. Use an empty object for no tools. Check the emitted `prompt` hash against the frozen baseline. The local fixture fixes the home and date to the original diagnostic values. This normalization is confined to fixture mode.

For every `invoke` event, resolve the requested operation against the fixture and reply with one JSON line. Never execute untrusted commands on the controller. Use a disposable, network-disabled task container for shell fixtures. Collect the terminal `answer` and grade independently against the observed tool effects. Keep unverified cases separate. An agent or scheduled prompt in this protocol does not start a real workspace agent or trigger a saved automation.

The suite invokes `harbor run` directly. Use a local gateway IP and valid TCP ports for the verifier proxy.
