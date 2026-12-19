# Harbor bridge smoke test

Run from the repository root with workspace dependencies, Node 24, Harbor 0.28.0 and Docker Compose installed. This is an unscored integration test, not a benchmark score.

```sh
PYTHONPATH="$PWD/scripts/harbor" PYTHONDONTWRITEBYTECODE=1 OVERLAY_TRIAL_MODE=offline harbor run -p scripts/harbor/smoke -a adapter:OverlayAgent -m openai/fixture -o /tmp/overlay-smoke -n 1 -y
```

Expect one trial, zero exceptions, reward 1, an exec event with exitCode 0 and two synthetic usage receipts. Inspect the trial's agent/metrics.jsonl and verifier/reward.txt separately. Do not rely on Harbor's exit code alone.

For the paid smoke only, supply BENCHMARK_OPENAI_API_KEY in the host environment, change mode to sol and model to openai/gpt-6.2-sol. Use a trusted checkout without application secrets. Do not pass credentials to Docker or a grader. The live smoke allows at most four HTTP attempts, 64,000 request bytes and 2,048 output tokens per request. Cost is an estimate based on standard input/cached/output rates of 2/0.1/10 USD per million tokens, not a billing ledger. Treat missing receipts as unknown spend.

The isolated Vitest entry point imports the checkout's runOverlayHarness, shared persona instructions, control tools, completion check, receipt and evidence logic. The provider resolver is replaced with an offline fixture or direct OpenAI Responses; database state is in memory, and only computer_exec operates on Harbor. No customer integrations, child execution, durable continuations, or deployed billing. The smoke image uses a POSIX shell wrapper, not full Bash.

Do not use smoke limits for scored trials. Before a baseline, lock the manifest, images, pricing and spend caps, isolate judge credentials from the task environment, and configure the scored profile. Never include trial logs, credentials or benchmark solutions in commits.
