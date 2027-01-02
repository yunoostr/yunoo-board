#!/usr/bin/env bash
# Starts the simulator of a device without waiting for it, and prints its UDID. One started before
# is taken again. Usage: simulator.sh iphone|ipad
set -euo pipefail
case "$1" in
  iphone) type=com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max ;;
  ipad) type=com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-16GB ;;
  *) echo "Unknown device $1" >&2 && exit 1 ;;
esac
name="yunoo store $1"
udid="$(xcrun simctl list devices -j |
  jq -r --arg name "$name" '[.devices[][] | select(.name == $name and .isAvailable)][0].udid // empty')"
if [[ -z $udid ]]; then
  udid="$(xcrun simctl create "$name" "$type")"
  xcrun simctl boot "$udid"
fi
echo "$udid"
