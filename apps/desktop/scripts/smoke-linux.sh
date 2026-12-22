#!/usr/bin/env bash
set -euo pipefail
# Xvfb has no desktop session to select the Secret Service backend.
export XDG_CURRENT_DESKTOP=GNOME
export XDG_RUNTIME_DIR="$(mktemp -d)"
eval "$(openssl rand -hex 24 | gnome-keyring-daemon --unlock --components=secrets)"
export GNOME_KEYRING_CONTROL
# The unlocked keyring joins the session bus a moment after it starts. Asking for it sooner starts a second, locked one
# that waits for a password nobody can type.
gdbus wait --session --timeout 20 org.freedesktop.secrets
echo smoke | timeout 30 secret-tool store --label=smoke test overlay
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
# The installed app, with the host it ships: a thread, a local MCP server and an import. It only accepts HTTPS servers,
# so this throwaway runner trusts a one-day certificate for the stand-in server.
[ "${CI:-}" = true ] || exit 0
export OVERLAY_E2E_TLS="$XDG_RUNTIME_DIR/fixture"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -config e2e/fixture-tls.cnf -keyout "$OVERLAY_E2E_TLS.key" -out "$OVERLAY_E2E_TLS.crt"
sudo cp "$OVERLAY_E2E_TLS.crt" /usr/local/share/ca-certificates/overlay-ci-fixture.crt
sudo update-ca-certificates
OVERLAY_DESKTOP_EXECUTABLE=/opt/Overlay/overlay bunx playwright test this-computer.e2e.ts
