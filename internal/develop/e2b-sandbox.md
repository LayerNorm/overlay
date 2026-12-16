# E2B sandbox adapter (self-hosting)

`packages/overlay-sandbox-runtime/src/e2b.ts` implements the sandbox runtime on E2B. Set:

```
OVERLAY_MANAGED_SANDBOX_PROVIDER=e2b
E2B_API_KEY=...
OVERLAY_E2B_TEMPLATE=<template configured for this self-hosted deployment>
```

Sandboxes use `onTimeout: 'pause'`, `autoResume: false`; Overlay's own idle meter stops them. Billing uses the E2B rate card in `ManagedAgentSandboxBilling.ts`. Tested against a fake SDK only; not run against real E2B.

## Disposable public runs

Code Mode uses the deployment's managed provider. Select `box` with `BOAT_API_KEY` or `e2b` with `E2B_API_KEY` via `OVERLAY_MANAGED_SANDBOX_PROVIDER`. The E2B public profile uses the base template, blocks anonymous inbound traffic and kills on timeout. Persistent machines retain their pause policy. Boat uses a small no-env sandbox. Use dedicated accounts isolated from private networks. Do not configure privileged templates or environment bindings.

Each run allows ordinary internet access, 16 KiB of source and 16 KiB of combined output, a 30-second command and a 90-second provider timeout. Installations and scratch files are disposable. Python requires python3, JavaScript needs Node, and TypeScript needs Bun or Node with type stripping. Check provider inventory after ambiguous cleanup. A timeout bounds running time but does not prove storage deletion.
