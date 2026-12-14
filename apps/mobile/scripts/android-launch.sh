#!/usr/bin/env bash
# Only run on a fresh, disposable signed-out emulator.
set -euo pipefail
package=com.layernorm.overlay_mobile
# UIAutomator waits for idle. Use Android Reduce Motion so the sign-in
# screen's continuous decorative animation does not prevent tree capture.
for scale in transition_animation_scale window_animation_scale animator_duration_scale; do
  adb shell settings put global "$scale" 0.0
done
failed=0
for launch in first restart custom-link https-link; do
  adb shell am force-stop "$package"
  adb logcat -c
  # Package-scoped HTTPS checks manifest matching, not domain ownership.
  case "$launch" in
    custom-link) intent=(-a android.intent.action.VIEW -d overlay://settings -p "$package") ;;
    https-link) intent=(-a android.intent.action.VIEW -d https://overlay.works/app/work -p "$package") ;;
    *) intent=(-n "$package/.MainActivity") ;;
  esac
  if ! adb shell am start -W "${intent[@]}"; then
    echo "$launch: activity start failed"
    failed=1
    continue
  fi
  ready=false
  for attempt in {1..6}; do
    sleep 2
    adb shell pidof "$package" >/dev/null || break
    adb shell rm -f /sdcard/overlay.xml
    adb shell uiautomator dump /sdcard/overlay.xml >/dev/null || continue
    tree=$(adb exec-out cat /sdcard/overlay.xml) || continue
    # Only dismiss the stock launcher's boot-time ANR, never an Overlay error.
    if [[ $tree == *'package="android"'* && $tree == *"text=\"Quickstep isn't responding\""* ]]; then
      echo "$launch: dismissing Quickstep launcher ANR"
      close='resource-id="android:id/aerr_close"[^>]*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"'
      if [[ $tree =~ $close ]]; then
        adb shell input tap "$(( (BASH_REMATCH[1]+BASH_REMATCH[3])/2 ))" "$(( (BASH_REMATCH[2]+BASH_REMATCH[4])/2 ))"
      else
        adb shell input keyevent BACK
      fi
      continue
    fi
    if [[ $tree == *"package=\"$package\""* && $tree == *'Continue to sign in'* ]]; then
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
