#!/usr/bin/env bash
# Only run on a fresh, disposable signed-out emulator.
set -euo pipefail
package=com.layernorm.overlay_mobile
failed=0
for launch in first restart; do
  adb shell am force-stop "$package"
  adb logcat -c
  adb shell am start -W -n "$package/.MainActivity"
  ready=false
  for attempt in {1..15}; do
    sleep 2
    adb shell pidof "$package" >/dev/null || break
    if adb shell uiautomator dump /sdcard/overlay.xml >/dev/null &&
      adb exec-out cat /sdcard/overlay.xml | grep -F 'Continue to sign in' >/dev/null; then
      ready=true
      break
    fi
  done
  echo "$launch: Continue to sign in visible=$ready"
  if ! "$ready"; then
    failed=1
    adb logcat -d -s AndroidRuntime:E ReactNativeJS:E
    adb shell dumpsys activity activities | grep 'ResumedActivity' || true
    adb exec-out cat /sdcard/overlay.xml | head -c 2500 || true
  fi
  adb shell rm -f /sdcard/overlay.xml
done
exit "$failed"
