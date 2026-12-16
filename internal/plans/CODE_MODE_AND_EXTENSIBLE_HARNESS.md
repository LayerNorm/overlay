# Code Mode and an extensible Overlay harness

Status: Public V1 implemented as an operator-enrolled pilot, off by default. Live Boat verified with synthetic harness identity and approval. E2B tested against a stand-in. Deployment, tenant activation and acceptance are separate. The restricted runtime and connector roadmap below remain proposed.

## V1 decision and scope

Reuse the existing Boat (box) and E2B adapters. Public programs get ordinary outbound internet, including direct calls to unfamiliar public APIs. There is no custom proxy. Start a clean environment for each approved run and discard it after execution. Do not reconnect to a persistent agent computer for this work.

For example, ask an enrolled workspace agent in a cloud thread to `/public-code Compare the latest public npm metadata for two packages and print a short table`. Inspect the complete program and its destinations before approving. The agent chooses Python, JavaScript or TypeScript and prints a short result. The user can reject a proposed program or request a revision. A changed program requires its own approval.

- An operator enrolls a specific workspace, person and agent. Keep the default empty. A direct signed-in request, paid access, web permission and per-program approval are required. V1 excludes shared rooms, assignments, local Macs and attached workspace items. See [activation](../develop/tool-catalog.md#public-code-mode).
- For an eligible turn expose the program runner separately from workspace tools. The host uploads only the approved source to a fresh sandbox. It supplies no conversation transcript, workspace files, account tokens, mounted directories or provider credentials. No privileged tool bridge is exposed to public code.
- The authoring model can still see conversation context. A generated program can embed data or send arbitrary requests. Source review is essential. Use a fresh public-only thread. The public designation is a human decision, not a technical guarantee of read-only execution or data loss prevention. Keep the pilot limited to trusted people and use dedicated provider accounts with spend limits.
- Enforce input and output bounds, a command timeout, provider lifetime and workspace rate limit. Request deletion on success, failure and cancellation. Monitor inventory for interrupted allocations. Validate the chosen provider's network boundaries before enrollment. No automatic failover or repeat dispatch after ambiguous results.
- Release gates include HTTP access to a public endpoint, confirmation that platform secrets are absent, denied and mutated approvals, cancellation, deletion and normal tool behavior outside the pilot. Require a real provider test before enabling that provider for users. Test synthetic data only.
- Next steps for public V1 are a production enrollment smoke test, monitoring of cleanup and usage, and measuring whether an explicit public task improves completion and latency. Keep broad rollout disabled pending these checks.

## Future restricted mode for sensitive work

The remaining design applies to programs handling private data or connected services. Its isolation requirements and estimates do not apply to public internet runs. Never downgrade a restricted run to the public profile.

Let an agent write a short program that combines capabilities it already has. Keep every decision about authority in Overlay. A workspace can add a missing API operation through a reviewed connector definition. A new privileged primitive still requires trusted implementation and review.

Start with a read-only pilot that answers “Which approved images in this thread are missing a corresponding clip?” It should scan the allowed artifacts, join their metadata, discard unrelated fields and return a compact list with citations. Next, let a user choose a frame and approve a bounded render. Save a successful sequence as a versioned recipe. The same pattern should cover issue triage, spreadsheet reconciliation and CRM research.

Use direct tools for simple calls. Choose Code Mode for loops, joins, branching, pagination or reusable transformations. Keep the user in the same conversation. Display the result, references, cost and any remaining problem. Put execution detail in expandable activity. Internal verification must never replace the answer.

## What to borrow and what to own

[Executor](https://github.com/UsefulSoftwareCo/executor) shows how to present several integration protocols through a common programming interface. Prototype its schema discovery on synthetic specifications and compare it with generating small typed wrappers from our existing catalog. Review its [credential design](https://executor.sh/docs/security/credentials), license, dependency surface and self-hosting implications before importing any package. Keep identity, authorization, approval, billing, retention and audit inside Overlay. Avoid a second store of customer connections.

For restricted work, first test whether the existing providers can enforce isolation. In packages/overlay-sandbox-runtime/src, contracts.ts models deny_all. box.ts rejects it. e2b.ts sets allowInternetAccess but declares networkPolicy false. Require independent verification before enabling restricted execution. If unavailable, keep sensitive tasks on existing authorized tools. No in-process fallback. [Node documents that vm is unsuitable for untrusted code](https://nodejs.org/api/vm.html).

## Request path and trust boundaries

1. The harness authenticates the actor and binds workspace, thread, agent, delegation chain, billing subject and policy revision from server state. Intersect user rights, workspace policy, connection scopes, agent tools, parent grants, resource permissions and current task limits. Empty intersection means deny. A prompt, tool result, uploaded spec or saved program cannot grant rights.
2. Offer a small catalog search and a program runner. Search only allowed operation summaries. Fetch strict schemas on demand and pin their hashes. Keep existing direct tools and the original result renderer. Reuse prepareActTooling, buildOverlayToolSet and the lazy catalog in src/server/tools/mcp-tools.ts. Add new tool IDs to packages/overlay-tools-core/src/policy.ts and LATER_GROUP_MEMBERS when extending existing groups. Roll out through a separate explicit opt-in that defaults off for stored agents.
3. The host creates a run and starts a fresh isolated guest. Compile a restricted TypeScript subset to JavaScript inside isolation with a pinned compiler and frozen helper library. Disallow arbitrary packages, dynamic imports, native modules, shell, subprocesses and nested agents. Static checks improve diagnostics. Enforce security through external isolation and the broker even if the guest runs arbitrary instructions.
4. The guest has memory, bounded scratch space and one typed message channel. No ambient environment, cookies, shared mounts, persistent state, direct sockets, DNS, cloud metadata, database client, service tokens or host object references. The host binds the channel to one run. Accept structured data only and cap message depth, cardinality and bytes. Destroy the guest after completion, refusal, timeout or cancellation.
5. A trusted broker validates each call against its pinned schema, live permissions, input provenance, destination, remaining quota and current policy. Reuse assertHarnessCapabilities, existing personal and native access checks and createHarnessToolScheduler. Never accept user IDs, workspace IDs, auth headers, storage keys, billing IDs or arbitrary service URLs supplied by the guest as authority. Recheck inside the underlying service. A compromised guest can request only actions that pass these checks.
6. Return a narrow result projection or opaque handle. Render approved citations using server records. Drop unexpected fields. Only the trusted host can write conversation events, settle costs or mark artifacts complete.

### Proposed interface

```ts
type Operation = {
  id: string
  version: string
  schemaHash: string
  effect: 'local' | 'read' | 'write' | 'send' | 'spend'
  destination: string
  inputSchema: JsonSchema
  resultSchema: JsonSchema
  maxResultBytes: number
}
type GuestCall = { operation: string, args: JsonValue }
type Reply =
  | { ok: true, value: JsonValue, citations: string[] }
  | { ok: false, code: string, message: string, retryable: boolean }
```

The host assigns call sequence numbers and binds resource handles to run, actor, workspace, version, purpose, permitted operations and expiry. Store mappings outside the guest. A handle is useless in a different run. Multi-effect operations require the union of applicable checks even if the catalog shows a single dominant effect. No generic HTTP, SQL, Convex query, filesystem, MCP dispatch or “invoke any tool” escape hatch in the guest catalog.

Example guest program with injected, authorized thread context

```ts
const assets = await tools.thread.listMedia({ thread: input.thread, limit: 50 })
const rendered = new Set(assets.clips.map(clip => clip.sourceRevision))
return {
  missing: assets.images.filter(x => x.approved && !rendered.has(x.revision))
    .map(x => ({ frame: x.handle, citation: x.citation })),
  more: assets.nextCursor !== null
}
```

Approval and lineage must come from explicit records. If either is missing, return “unknown” and ask the user to select a frame. Never infer approval from arbitrary text. The example requires a new scoped metadata projection and stable source revisions before it can run.

## Data movement and connectors

- Treat every connector response, description and file as untrusted data. Restrict visible fields at the source. Label the entire run with the union of sensitivity and source restrictions for every read. Apply those restrictions to all subsequent outputs including query strings, external searches, filenames, prompts, logs, public links and chat participants. A read request can send private data. Block unauthorized combinations even when each individual tool is allowed. Use separate runs with explicit reviewed transfers when necessary.
- Permit network access only from trusted connector adapters. Bind destinations to a verified connection and approved methods, path templates and fields. Validate resolved destinations at connection time, disallow internal and metadata destinations, disable redirects by default and apply bounded response parsing. Inject credentials at dispatch and prevent them from appearing in guest responses, diagnostics or traces. Never inherit browser sessions.
- For a missing integration, the agent may draft a declarative manifest from an OpenAPI document, an MCP catalog or a GraphQL persisted operation. Parse it offline with bounded size and no remote schema loading. Show the owner the exact host, auth scopes, fields, effects, retention, sample requests and price limits. Unknown operations default to blocked. Require review before connecting and reapproval for expanded permissions or schema drift. Never execute code from a manifest. Defer arbitrary third-party binaries.
- Reusable recipes store source, test fixtures, schema hashes, author, version, declared capabilities, scope and expiry. Default to private drafts. Lint for copied secrets and literal customer data, test with synthetic fixtures, review diffs before sharing, pin immutable published versions, support revocation and rollback. Reauthorize each invocation as the caller. Sharing a recipe grants no data or connection rights.

## Side effects, money and recovery

Use a two-stage workflow. The program proposes concrete actions. The broker checks and displays a trusted preview with exact resource versions, destination, changed fields, audience, maximum count and cost. Existing approvals still apply. Never implement a general “approve this script” permission.

Persist a digest over actor, workspace, run, source hash, operation version, canonical arguments, resource revisions, destination, budget and policy revision. Approval is single-use, short-lived and bound to this digest. On resume recheck all grants and versions. A changed input or revoked permission invalidates the pending operation. Expire pending requests without holding a sandbox open.

Record a durable run state of admitted, running, awaiting approval, dispatching, completed, failed, cancelled or uncertain. Persist each effect intent and reserve budget atomically before dispatch. Use a host-generated idempotency key per approved intent, a lease with fencing and provider request ID when supported. Resume from recorded results. After an ambiguous timeout reconcile with the provider or Outputs before retrying. Without reliable reconciliation, show uncertain delivery and stop. Cancellation blocks further dispatch and records any already-started cost. Never promise exactly-once execution across an external boundary.

For the media pilot, pass a frame handle, model ID, duration and bounded prompt to a trusted adapter. It resolves the file under current workspace access, uses the existing media routes and keeps signed links out of the guest. Return only an output handle, verified status, duration and usage. Keep long-running generation outside the guest. Check decodability before declaring delivery. Distinguish missing input, inaccessible reference, rejected request, timeout, invalid response and storage failure. A new model or higher price requires a fresh budget decision.

## Implementation sequence

Estimates are engineering days for one experienced engineer, excluding vendor onboarding and independent review. Each row is independently reviewable and stays disabled until its exit criteria pass. Reestimate after the runtime spike.

| Step | Work and primary files | Exit criteria | Effort |
| --- | --- | --- | --- |
| 0. Baseline | Add paired tasks under benchmarks/harness. Capture current direct-tool success, model calls, input tokens, time, user interruptions and spend under fixed models, grants and fixtures. Write a data-flow diagram and threat model. | Reproducible baseline and explicit list of forbidden effects | 2–3 |
| 1. Catalog and broker | Define portable contracts in packages/overlay-tools-core. Add src/server/harness/code-mode for filtering, schema validation, resource handles and policy. Use a fake guest with no network. | Parity with normal denials for personal chat, native agents, delegations and workspace controls. No hidden catalog leakage | 4–6 |
| 2. Runtime spike | Add a distinct isolated execution interface to packages/overlay-sandbox-runtime. Test Boat and E2B with synthetic data under restricted policy. Document residency, termination guarantees, service dependencies, licensing, audit and self-host options. | Isolation tests pass for the selected provider. Unsupported runtimes fail closed. Otherwise stop here | 4–7 |
| 3. Read pilot | Add scoped thread media metadata and a second fixture for paginated issue history. Wire search and run through conversation tooling. Render summaries and citations in chat and agent threads. | Real read-only pilot passes paired evaluation and cancellation. No external sends, writes or paid calls | 4–6 |
| 4. Durable effects | Add separate Convex modules for runs, calls and approvals. Reuse current authorization, scheduler, usage holds and tool approval components. Implement one reversible draft operation with optimistic concurrency. | Duplicate, stale, crash and resume cases produce at most one committed draft. Independent security review before writes | 5–8 |
| 5. Paid media | Add the bounded media adapter, quote and settlement, output reconciliation and private handle resolution. | Neutral approved frame produces a playable clip with one usage entry. Uncertain jobs cannot auto-repeat | 3–5 |
| 6. Recipes | Add immutable versions, private drafts, permission diffs, tests and revocation. Start with one workspace only. | Revoked recipes stop on next call. A less privileged user cannot inherit the author's rights | 4–6 |
| 7. Connector import | Begin with one reviewed OpenAPI read operation. Add persisted GraphQL and curated MCP only after policy parity. | No runtime spec loading or unmanaged credentials. Scope changes disable the affected version | 5–10 |
| 8. Private execution | Extend packages/overlay-agent-host/src/private-threads.ts and src/server/private-threads/model-relay.ts with version negotiation and a verified isolated local runtime. | Offline, sync-off, older desktop, cloud handoff and revocation cases tested on a real Mac | Separate estimate |

Steps 1 and 2 depend on the baseline and can be developed independently. Gate step 3 on both. Start with a 14–22 engineering day read-only investment. Decide whether to fund writes using measured outcomes. Introduce connector import only after the broker and durable approvals are proven.

### Storage and operational controls

- Suggested records are codeRuns by workspace/thread/run with actor, policy version, status, expiry, limits and lease, codeCalls by run/sequence with operation digest, status, idempotency key, receipt and cost, and codeApprovals by run/digest with approver, expiry and consumption time. Add recipe versions and connector manifests separately. Enforce ownership on every read and mutation. Keep all state changes server-authorized. Store bounded, encrypted resume data only for the active policy retention period. Never put raw programs, arguments or signed URLs in analytics.
- Use additive schema changes with default-off feature flags and backward-compatible event readers. Make transition mutations compare expected state and lease. Implement bounded cleanup by expiry index, cancel abandoned jobs and reconcile reservations before removing receipts. Keep audit access scoped and record revocations. Test deleting a thread, workspace or connection during execution.
- Begin with 2 CPU seconds, 15 seconds wall time, 128 MiB memory, 64 KiB program, 1 MiB cumulative replies, 32 KiB returned summary, 12 calls, two concurrent reads and no nested execution. Enforce limits outside the guest and aggregate across retries, turns and delegated work. Cap per-tenant concurrency and reserve estimated worst-case cost before paid calls. Pilot spend limit is zero. Tune on measurements. Fail closed if enforcement or metering is unavailable.
- A local thread stays local. Do not upload its program or files to run a remote sandbox automatically. Until a local runtime passes the same requirements, keep Code Mode disabled for local execution. A user can explicitly transfer selected inputs with a clear disclosure and fresh destination authorization. Synced read-only copies do not grant execution. Existing tooling remains usable when Code Mode is off.
- Track sanitized phase, duration, operation ID, result class, byte count, approval count, cost, cancellation and denial category. Keep customer content and secrets out of logs. Show users a clear failure reason, any completed effects and a way to inspect Outputs. Expose a per-run stop control and workspace-level disable control.

## Verification and launch gates

| Test tier | Required checks |
| --- | --- |
| Policy | Compare every adapter with standard tool access. Deny cross-workspace and cross-user handles, revoked roles, hidden tools, stale versions, guessed resource IDs, unauthorized delegates and disabled connections. Assert no downstream call or charge. |
| Isolation | Verify deny-all networking and DNS, inaccessible host files and environment, no tenant reuse, resource exhaustion termination, malformed callback rejection and cleanup after host or sandbox failure. Independent review should exercise the actual deployed boundary. |
| Data flows | Feed misleading instructions through files and tool descriptions. Verify confidential fields cannot reach an unapproved destination through a search, URL, model prompt, log, shared answer, error or recipe. |
| Reliability | Interrupt before reserve, after reserve, after dispatch, during approval and before settlement. Race two resumes, change a reference, revoke access, cancel and reconnect. Check receipts, balances and absence of repeated actions. |
| Product | Compare desktop and web chat, cloud agent and synced local copy. Verify direct tools still work when disabled. Confirm summary, links, copy, activity, approval details, keyboard focus, dark mode and narrow panels. |
| Real integration | Use isolated test workspaces and synthetic fixtures. Exercise a denied request and an authorized one. For any paid test obtain a specific budget, check provider receipts and decode the output. Keep production rollout separate from preview QA. |

Use at least 30 paired tasks spanning simple direct calls, paginated reads, joins, partial failures and adversarial instructions. Repeat each three times with the same model version, sampling settings and fixtures. Score task correctness against expected records, sources and side effects. Report failures and distributions by task type, including p50 and p95 latency, tokens, total spend and approval burden. Proposed pilot gates are zero unauthorized effects or secret disclosures, zero duplicate charges, no lost direct-tool cases, at least 25% lower median model input tokens on composition tasks and no reduction in completion rate. Increase sample size before broad rollout if results are noisy.

Release in shadow mode on synthetic reads, then opt-in internal read-only, selected workspace reads, reversible writes, paid media, shared recipes and imported connectors. Require a recorded review at each boundary. Keep independent switches per workspace, runtime and operation. Stop immediately on unexpected access, data transfer, duplicate effects, unbounded spend or unreliable cancellation. Disable admission, revoke active channels, terminate guests, invalidate approvals, reconcile in-flight receipts and revert to direct tools. Preserve audit data according to retention rules. Do not remove schema until old runs are drained.

## First review decisions

1. Confirm eligible regions and which existing providers can enforce the restricted profile. If neither candidate meets the policy, ship catalog improvements alone.
2. Choose the two read-only workflows and a ground-truth dataset. Assign a security reviewer independent of implementation.
3. Agree on data classification, retention and who can approve external transfers. Until then, use only synthetic data and block writes.
4. Before introducing paid actions, verify vendor idempotency and status lookup per model. Where unavailable, surface an unresolved result and require explicit review before a fresh attempt.
