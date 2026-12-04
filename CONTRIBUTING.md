# Contributing to Overlay

Thank you for helping improve Overlay. Small, focused pull requests with clear tests are the easiest to review and release safely.

## Before You Start

- Use Node.js 22 or newer and Bun 1.4.5 (`packageManager` in `package.json`). Bun installs packages and runs scripts; the apps still run on Node.js.
- Read the relevant guide under `internal/develop/` before changing an architectural area.
- Follow [Development Workflow](<internal/develop/Development Workflow.md>) for worktrees, pull requests, QA, integration and releases.
- Never include production credentials, customer data, or copied authentication state.
- Report security issues privately through the process in `SECURITY.md`.

## Development

```bash
bun install --frozen-lockfile --ignore-scripts
bun run hooks:install
cp .env.example .env.local
bun run dev
```

Use placeholders for local secrets. Feature worktrees use personal dev backends; hosted PR builds deploy only their isolated preview backend. Only clean canonical main may deploy customer production Convex after matching production web is live. See `internal/develop/convex-workflow.md`.

## Pull Requests

1. Create a focused branch from the latest `main`.
2. Open a draft Builder PR against main and verify its current-head isolated preview.
3. Update the relevant living documentation in the same pull request.
4. Run the smallest checks that cover the change, plus `bun run typecheck` for cross-contract changes.
5. Explain user-visible behavior, security or billing impact, and rollback considerations.
6. Hand the ready PR and current-head evidence to Integration for review and merge queue entry. Main changes automatically deploy to Production through Vercel Git. Verify the live SHA and affected behavior; synchronize customer Convex from clean canonical main only when backend changes require it, after matching web is live. Sensitive changes use expanded QA on the isolated PR preview.

Meaningful, independently valid commits are merged with a merge commit so their identities and the pull-request boundary remain available for targeted reverts. Squash merging is reserved for trivial changes or noisy fixup history. Rebase merging is not used. User-visible and operational pull requests must also update `CHANGELOG.md` under `Unreleased`.

The main release gate is the `Security Checks` workflow. Useful local checks include:

```bash
bun run lint
bun run check:web-complexity
bun run typecheck
bun run test:release-safety
bun run check:tenant-boundaries
bun run security:audit
```

## Licensing

All first-party material stored directly in this repository is under the Business Source License 1.1 (`BUSL-1.1`). Don't change the official license terms below the line in `LICENSE`, and copy any change to the parameters above it to the other copies that `license:check` compares. Run `bun run license:check` when dependencies or package boundaries change. See `LICENSE`, `docs/self-hosting/licensing/license.mdx`, and `NOTICE.md`.

LayerNorm owns the code in this repository so it can license it under BUSL-1.1 and paid commercial licenses. The contributor agreement in `CLA.md` assigns copyright in every contribution to LayerNorm Inc. Outside contributors must sign by commenting `I have read the CLA Document and I hereby sign the CLA` on the pull request; the `CLA Signatures` workflow records identity, agreement version, timestamp, repository, and pull request. A checkbox is not a signature. **Do not merge outside contributions until that check is green.** People who signed an earlier version must sign again on their next pull request. The text is still a draft until counsel finalizes governing-law and entity-signing terms; founder commits from `DevelopedByDev` are allowlisted.

Contributors keep a license to use their own work and may be credited, and they grant the patent rights described in the agreement. Issues and comments stay owned by their authors, who let LayerNorm use them as feedback. Do not submit code owned by an employer or client without written authorization, and identify all third-party material.
