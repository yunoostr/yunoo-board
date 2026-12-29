#!/usr/bin/env bash
# Prints the id of the EAS testflight build for BUILD_MARKER on PLATFORM, from apps/mobile.
# Each build carries its marker as its message. A finished one is reused, one still queued or
# running (an earlier run, cancelled or concurrent) is waited for, and only otherwise does
# this start a build. It refuses to start one when EAS already holds a build with the same
# RUNTIME_VERSION, unless REQUESTED=true (action=build). Logs go to stderr.
set -euo pipefail

: "${PLATFORM:?}" "${BUILD_MARKER:?}" "${RUNTIME_VERSION:?}" "${VERSION:?}"
poll="${POLL_SECONDS:-60}"

eas() {
  vp exec eas "$@"
}

# build:list returns the newest builds first, so first() picks the latest one with the marker.
builds="$(eas build:list --platform "$PLATFORM" --build-profile testflight --limit 50 --json --non-interactive)"
found="$(jq -r --arg m "$BUILD_MARKER" \
  'first(.[] | select(.message == $m and (.status | IN("NEW", "IN_QUEUE", "IN_PROGRESS", "FINISHED")))) | "\(.id) \(.status)"' \
  <<< "$builds")"
id="${found% *}"
status="${found#* }"

while [[ $status == NEW || $status == IN_QUEUE || $status == IN_PROGRESS ]]; do
  echo "Waiting for build $id ($status), started earlier for $BUILD_MARKER." >&2
  sleep "$poll"
  status="$(eas build:view "$id" --json | jq -r .status)"
done

if [[ $status == FINISHED ]]; then
  echo "Build $id already finished for $BUILD_MARKER." >&2
else
  if [[ ${REQUESTED:-} != true ]]; then
    # Newest first. An older one is not what phones run: a build with another native app followed.
    live='first(.[] | select(.status | IN("NEW", "IN_QUEUE", "IN_PROGRESS", "FINISHED")))'
    same="$(eas build:list --platform "$PLATFORM" --build-profile testflight \
      --runtime-version "$RUNTIME_VERSION" --limit 10 --json --non-interactive |
      jq -r "$live | \"\(.id) (v\(.appVersion), \(.status))\"")"
    if [[ -n $same ]]; then
      dispatch="gh workflow run release-mobile.yml --ref v$VERSION -f version=$VERSION -f action"
      if [[ $(jq -r "$live | .id" <<< "$builds") == "${same%% *}" ]]; then
        advice="If it reached the testers, send an update: $dispatch=update . If its submission failed, rerun that version's failed job."
      else
        advice="A build with another native app followed it, so phones may no longer have it."
      fi
      echo "::error::No build was started: EAS already has build $same with the runtime version $RUNTIME_VERSION. $advice To build anyway: $dispatch=build" >&2
      exit 1
    fi
  fi
  # When app.config.ts throws, eas-cli prints only "expo config --json exited with non-zero
  # code". Loading it first with the profile's env from eas.json, as eas build's first pass
  # does, puts expo's own error in the log.
  profile_env=()
  while IFS= read -r line; do profile_env+=("$line"); done < <(jq -r --arg platform "$PLATFORM" '
    def profile($name): .build[$name] as $p
      | (if $p.extends then profile($p.extends) else {} end) + ($p.env // {}) + ($p[$platform].env // {});
    profile("testflight") | to_entries[] | "\(.key)=\(.value)"' eas.json)
  env "${profile_env[@]}" vp exec expo config --json > /dev/null
  id="$(eas build --profile testflight --platform "$PLATFORM" --message "$BUILD_MARKER" \
    --non-interactive --wait --json | jq -r '.[0].id')"
fi

[[ $id =~ ^[0-9a-f-]{36}$ ]] || {
  echo "::error::EAS returned no build id." >&2
  exit 1
}
echo "$id"
