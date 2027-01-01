#!/bin/sh
# Builds the helper: build.sh <output file>. Needs Xcode's command line tools.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
# A relative source path and a path map keep this machine's folders out of the binary.
exec /usr/bin/xcrun swiftc -O -swift-version 5 -target arm64-apple-macos13.0 -file-prefix-map "$here=." \
  -module-name OverlayComputerHelper -o "$1" ./*.swift
