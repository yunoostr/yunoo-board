#!/usr/bin/env bash
# Every capture, or those of LANGS, DEVICES and SCENES: stages each scene, then walks the app.
# Usage: apps/mobile/store/run.sh <Yunoo.app> <out-dir> [--set-clock]
# Writes <out-dir>/<lang>/<device>/<capture>.png, and the logs in <out-dir>/logs.
set -euo pipefail
cd "$(dirname "$0")/../../.."
app="$1" out="$2"
shift 2
mkdir -p "$out/logs"

failed=0
stage=""
trap '[[ -z $stage ]] || kill "$stage" 2>/dev/null || true' EXIT

for device in ${DEVICES:-iphone ipad}; do
  case $device in
    iphone) type=com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max ;;
    ipad) type=com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-16GB ;;
    *) echo "Unknown device $device" >&2 && exit 1 ;;
  esac
  udid="$(xcrun simctl create "yunoo store $device" "$type")"
  xcrun simctl bootstatus "$udid" -b > /dev/null
  if [[ $device == ipad ]]; then
    # Out of iPadOS's windows, which would not let the app fill the screen. It takes a restart.
    for key in SBChamoisWindowingEnabled SBMedusaMultitaskingEnabled \
      SBFlexibleWindowingPreviouslyEnabledAutomaticStageCreation; do
      xcrun simctl spawn "$udid" defaults write com.apple.springboard "$key" -bool false
    done
    xcrun simctl shutdown "$udid"
    xcrun simctl boot "$udid"
    xcrun simctl bootstatus "$udid" -b > /dev/null
  fi
  # The first boot keeps the machine busy for minutes.
  for _ in $(seq 40); do
    load="$(sysctl -n vm.loadavg | awk '{ print int($2) }')"
    [[ $load -lt 12 ]] && break
    sleep 15
  done
  echo "$device ready, load $load"
  for lang in ${LANGS:-en fr}; do
    for scene in ${SCENES:-team work mail night}; do
      name="$device-$lang-$scene"
      dir="$(mktemp -d)/stage"
      node apps/mobile/store/stage.mjs "$dir" --lang "$lang" --scene "$scene" \
        > "$out/logs/$name-stage.log" 2>&1 &
      stage=$!
      for _ in $(seq 600); do
        [[ -f $dir/stage.json ]] && break
        kill -0 "$stage" 2>/dev/null || break
        sleep 1
      done
      if [[ -f $dir/stage.json ]]; then
        node apps/mobile/store/capture.mjs "$dir" --udid "$udid" --app "$app" \
          --device "$device" --out "$out/$lang/$device" "$@" || failed=1
      else
        echo "$name: no stage" && tail -60 "$out/logs/$name-stage.log"
        failed=1
      fi
      kill "$stage" 2>/dev/null || true
      wait "$stage" || true
      stage=""
    done
  done
  xcrun simctl delete "$udid"
done
exit "$failed"
