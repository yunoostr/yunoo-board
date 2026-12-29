#!/usr/bin/env bash
# Publishes the bundle of apps/mobile/dist as an EAS update (ACTION=update), or takes the last
# update back (ACTION=rollback), for the phones whose build carries RUNTIME_VERSION. Run from
# apps/mobile. Prints "<group id> <update id>". Logs go to stderr.
set -euo pipefail

: "${ACTION:?}" "${PLATFORM:?}" "${RUNTIME_VERSION:?}" "${MESSAGE:?}" "${VERSION:?}"
channel=production

eas() {
  vp exec eas "$@"
}

# From here on, a failure no longer proves that nothing reached the phones.
sending() {
  [[ -z ${GITHUB_OUTPUT:-} ]] || echo "attempted=true" >> "$GITHUB_OUTPUT"
}

fail() {
  echo "::error::$1" >&2
  exit 1
}

if [[ $ACTION == rollback ]]; then
  sending
  if [[ -n ${ROLLBACK_GROUP:-} ]]; then
    result="$(eas update:republish --group "$ROLLBACK_GROUP" --platform "$PLATFORM" \
      --message "$MESSAGE" --non-interactive --json)"
  else
    result="$(eas update:roll-back-to-embedded --channel "$channel" --runtime-version "$RUNTIME_VERSION" \
      --platform "$PLATFORM" --message "$MESSAGE" --non-interactive --json)"
  fi
elif [[ $ACTION == update ]]; then
  # A phone ignores an update for another runtime version, and EAS accepts one that no build can run.
  newest_build() {
    eas build:list --platform "$PLATFORM" --build-profile testflight --channel "$channel" \
      --status finished --limit 1 --json --non-interactive "$@" | jq -r '.[0].id // empty'
  }
  build_command="gh workflow run release-mobile.yml --ref v$VERSION -f version=$VERSION -f action=build"
  runs="$(newest_build --runtime-version "$RUNTIME_VERSION")"
  [[ -n $runs ]] ||
    fail "Nothing was sent: no finished store build has the runtime version $RUNTIME_VERSION, so this update would reach no phone. Send a build instead: $build_command"
  if [[ ${ON_NEWEST_BUILD_ONLY:-} == true ]]; then
    newest="$(newest_build)"
    [[ $newest == "$runs" ]] ||
      fail "Nothing was sent: the newest store build, $newest, has another native app than this version, so phones could not run this update. Send a build instead: $build_command"
  fi
  configured="$(vp exec expo config --json | jq -r '.runtimeVersion // empty')"
  [[ $configured == "$RUNTIME_VERSION" ]] ||
    fail "Nothing was sent: the app config has the runtime version '$configured' instead of $RUNTIME_VERSION."
  sending
  result="$(eas update --channel "$channel" --platform "$PLATFORM" --environment production \
    --message "$MESSAGE" --input-dir dist --skip-bundler --non-interactive --json)"
else
  fail "Unknown action $ACTION."
fi

# eas update names the runtime version runtimeVersion, republish runtime.version.
published="$(jq -r --arg platform "$PLATFORM" '(if type == "array" then . else [.] end)
  | first(.[] | select(.platform == $platform))
  | "\(.group) \(.id) \(.runtimeVersion // .runtime.version)"' <<< "$result")"
read -r group id runtime <<< "$published"
[[ $group =~ ^[0-9a-f-]{36}$ && $id =~ ^[0-9a-f-]{36}$ ]] || fail "EAS returned no update id."
[[ $runtime == "$RUNTIME_VERSION" ]] ||
  fail "The update $id was published for the runtime version $runtime instead of $RUNTIME_VERSION: no phone will take it."
echo "$group $id"
