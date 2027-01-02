#!/usr/bin/env bash
# Every capture, or those of LANGS, DEVICES and SCENES: stages each scene, then walks the app.
# Usage: apps/mobile/store/run.sh <Yunoo.app> <out-dir> [--set-clock]
# Writes <out-dir>/<lang>/<device>/<capture>.png, and the logs in <out-dir>/logs.
# KEEP_SIMULATOR=1 leaves the simulator for the next run.
set -euo pipefail
cd "$(dirname "$0")/../../.."
app="$1" out="$2"
shift 2
mkdir -p "$out/logs"

failed=0
stage=""
trap '[[ -z $stage ]] || kill "$stage" 2>/dev/null || true' EXIT

# What is ready for a language stays so until the simulator is deleted.
prepare() {
  local device="$1" udid="$2" lang="$3" key load locale=en_US
  local ready="$HOME/Library/Developer/CoreSimulator/Devices/$udid/yunoo-store-ready"
  [[ $(cat "$ready" 2>/dev/null) == "$lang" ]] && return
  xcrun simctl bootstatus "$udid" -b > /dev/null
  if [[ $device == ipad ]]; then
    # Out of iPadOS's windows, which would not let the app fill the screen.
    for key in SBChamoisWindowingEnabled SBMedusaMultitaskingEnabled \
      SBFlexibleWindowingPreviouslyEnabledAutomaticStageCreation; do
      xcrun simctl spawn "$udid" defaults write com.apple.springboard "$key" -bool false
    done
    # Its status bar shows the date, in the language of the system.
    [[ $lang == fr ]] && locale=fr_FR
    xcrun simctl spawn "$udid" defaults write -g AppleLanguages -array "${locale/_/-}"
    xcrun simctl spawn "$udid" defaults write -g AppleLocale "$locale"
    # Both take a restart.
    xcrun simctl shutdown "$udid"
    xcrun simctl boot "$udid"
    xcrun simctl bootstatus "$udid" -b > /dev/null
  fi
  # Compiles and starts what reads and presses the screen: the first capture would time out on it.
  scripts/node_modules/.bin/agent-device prepare ios-runner --platform ios --udid "$udid" \
    --timeout 900000 || echo "agent-device is not ready yet"
  # The first boot keeps the machine busy for minutes.
  for _ in $(seq 24); do
    load="$(sysctl -n vm.loadavg | awk '{ print int($2) }')"
    [[ $load -lt 12 ]] && break
    sleep 15
  done
  echo "$device ready, load $load"
  echo "$lang" > "$ready"
}

for device in ${DEVICES:-iphone ipad}; do
  udid="$(bash apps/mobile/store/simulator.sh "$device")"
  # The iPad shows the messages between bots in a chat: it has no page for them.
  if [[ $device == ipad ]]; then scenes="team work handoff night"; else scenes="team work mail night"; fi
  for lang in ${LANGS:-en fr}; do
    prepare "$device" "$udid" "$lang"
    for scene in ${SCENES:-$scenes}; do
      name="$device-$lang-$scene"
      dir="$(mktemp -d)/stage"
      if [[ $scene == demo ]]; then
        # The app answers by itself: no server.
        mkdir -p "$dir"
        # In the zone of the Mac: the demo reads its hours there, whatever the app is launched with.
        zone="$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')"
        printf '{"lang":"%s","scene":"demo","statusBar":"09:41","timeZone":"%s"}' "$lang" "$zone" \
          > "$dir/stage.json"
      else
        node apps/mobile/store/stage.mjs "$dir" --lang "$lang" --scene "$scene" \
          > "$out/logs/$name-stage.log" 2>&1 &
        stage=$!
        for _ in $(seq 600); do
          [[ -f $dir/stage.json ]] && break
          kill -0 "$stage" 2>/dev/null || break
          sleep 1
        done
      fi
      if [[ -f $dir/stage.json ]]; then
        node apps/mobile/store/capture.mjs "$dir" --udid "$udid" --app "$app" \
          --device "$device" --out "$out/$lang/$device" "$@" 2>&1 |
          tee "$out/logs/$name-capture.log" || failed=1
      else
        echo "$name: no stage" && tail -60 "$out/logs/$name-stage.log"
        failed=1
      fi
      if [[ -n $stage ]]; then
        kill "$stage" 2>/dev/null || true
        wait "$stage" || true
        stage=""
      fi
    done
  done
  [[ -n ${KEEP_SIMULATOR:-} ]] || xcrun simctl delete "$udid"
done
exit "$failed"
