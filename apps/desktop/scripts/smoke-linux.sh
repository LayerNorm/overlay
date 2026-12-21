#!/usr/bin/env bash
set -euo pipefail
# Xvfb has no desktop session to select the Secret Service backend.
export XDG_CURRENT_DESKTOP=GNOME
export XDG_RUNTIME_DIR="$(mktemp -d)"
eval "$(openssl rand -hex 24 | gnome-keyring-daemon --unlock --components=secrets)"
export GNOME_KEYRING_CONTROL
echo smoke | secret-tool store --label=smoke test overlay
overlay &
pid=$!
trap 'kill "$pid" || true' EXIT
timeout 60 xdotool search --sync --onlyvisible --pid "$pid" --name 'Overlay'
kill -0 "$pid"
xdg-mime query default x-scheme-handler/overlay | grep -Fx overlay.desktop
# Playwright's Electron loader forces basic storage after parsing CLI flags.
# Override only its temporary CI copy, then restore it even if the test fails.
(
  loader=$(node -p "require('node:path').join(require('node:path').dirname(require.resolve('playwright-core/package.json', {paths: [require.resolve('playwright', {paths: [require.resolve('@playwright/test')]})]})), 'lib/server/electron/loader.js')")
  grep -q -- '--password-store=basic' "$loader"
  sed -i.overlay-backup 's/--password-store=basic/--password-store=gnome-libsecret/' "$loader"
  trap 'mv "$loader.overlay-backup" "$loader"' EXIT
  bunx playwright test web-shell.e2e.ts bridge.e2e.ts
)
# The installed app, with the host it ships: a thread, a local MCP server and an import.
OVERLAY_DESKTOP_EXECUTABLE=/opt/Overlay/overlay bunx playwright test this-computer.e2e.ts
