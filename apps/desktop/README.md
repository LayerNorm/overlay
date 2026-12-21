# Overlay Desktop

The Overlay web app in a secure Electron shell, plus the parts a browser can't do:
a local Agent Host, private threads, notifications and automatic updates. Every web feature ships to desktop
through the same app routes; the desktop itself contains no chat or model code.

It runs on Apple Silicon Macs, Windows x64 and Debian/Ubuntu amd64. Threads on this computer, local MCP servers, setup import and automatic updates work on all three; screen and app control is Mac-only. Windows builds are unsigned and may trigger SmartScreen on first install. Linux sign-in requires an unlocked desktop keyring.

Build an installer on the target OS with `bun run build`, `bun run build:agent-host`, then `bun run package:windows` or `bun run package:linux`. The Desktop Windows and Linux installers workflow installs and tests each package, then attests the binaries.

## Develop

```sh
cp .env.example .env
bun install --frozen-lockfile
bun run dev
```

`APP_SERVER_URL` picks the Overlay Server the window loads (HTTPS, or HTTP on
localhost only). SSO opens in your normal browser and hands a one-time,
PKCE-bound session back to the app.

```sh
bun run lint
bun run test
bun run build
bun run test:e2e
```

## How it works

- **Web shell.** One window pinned to one server origin. Remote pages get no Node
  access; only the top-level page of that origin receives the typed desktop bridge
  (`@overlay/desktop-bridge`, the shared package in the monorepo's `packages/overlay-desktop-bridge`).
  The main process validates every call again.
- **This computer.** Agent threads can run on this computer, in folders chosen in
  the system's folder dialog. The app starts a bundled Agent Host for this, only
  when the user chooses it; it serves Overlay's own tools and the server still
  approves every folder. The host and the Node.js runtime it uses ship inside
  the app, so nothing else needs to be installed.
- **Upgrades from the old app.** Old transcripts and native preferences are
  exported to the app's data folder once; nothing is uploaded or deleted.

## Release

`Desktop release` (manual dispatch with a full commit SHA) builds, signs,
notarizes, verifies and attests the Mac app, builds and tests the Windows and
Linux installers, then publishes all three to this repository's GitHub
Releases, which the auto-updater reads.

## License

Business Source License 1.1 (`BUSL-1.1`, see [LICENSE](LICENSE)). Anyone can use
the official app with Overlay's hosted service. The bundled Agent Host uses the
same license. Overlay branding is not licensed for
forks; see [TRADEMARKS.md](TRADEMARKS.md) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Report security issues as
described in [SECURITY.md](SECURITY.md).
