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
bunx playwright test web-shell.e2e.ts
