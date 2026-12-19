#!/usr/bin/env bash
# Finds the release builds an earlier run of the same workflow already made from the same
# inputs, so this run copies their artifacts instead of building them again. WORKFLOW is
# release.yml (CLI and desktop) or release-mobile.yml (mobile).
# Writes three JSON objects keyed by target (cli-linux-x64, desktop-mac-arm64...) to
# $GITHUB_OUTPUT: `markers`, the artifact name a successful build records its key
# under, `reuse`, the run to copy each reusable build from, and `tested`, for each build
# its smoke, launch or verify job tests: `marker`, the artifact that job records once it
# passes, and `skip`, set when the reused build's run already holds it.
# The macOS arm64 builds are tested in their own job, before it records the build.
# A mobile target (mobile-ios, mobile-android) has no artifact to copy: its marker means the
# build was already submitted to the store, so the job only records it again.
# How the key is made: docs/operations/03_release.md#reusing-builds.
set -euo pipefail

: "${VERSION:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_OUTPUT:?}"
workflow="${WORKFLOW:-.github/workflows/release.yml}"
repo="repos/$GITHUB_REPOSITORY"
desktop_only_natives="apple-speech|browser-secret|kde-snap-shot|hyprland-snap-shot"

# The job that tests a target's build, outside the build job.
test_job() {
  case "$1" in
    cli-darwin-* | desktop-mac-*) ;;
    cli-*) echo smoke ;;
    desktop-linux-*) echo launch ;;
    desktop-win-*) echo verify ;;
  esac
}

# A top-level job of release.yml as written, up to the next job.
job() {
  awk -v start="  $1:" '$0 == start { on = 1; print; next } on && /^  [^ #]/ { exit } on' "$workflow"
}

targets() {
  job "$1" | sed -n 's/^ *- key: //p'
}

# Every tracked file except the workflows (the jobs that build come from job above)
# and the native helpers this target does not build.
sources() {
  git ls-tree -r HEAD | awk -F '\t' -v skip="^([.]github/workflows/|native/($1)/)" '$2 !~ skip'
}

hash() {
  sha256sum | cut -c1-64
}

has_artifact() {
  local count
  count="$(gh api "$repo/actions/runs/$1/artifacts?name=$2" --jq '[.artifacts[] | select(.expired | not)] | length')" || count=0
  ((count > 0))
}

main_contains() {
  local status
  status="$(gh api "$repo/compare/$1...main" --jq .status 2>/dev/null)" && [[ $status == ahead || $status == identical ]]
}

# Newest other run of the workflow, on a commit of main, that recorded the marker and still
# holds every artifact named after it. Any API error means no reuse.
find_run() {
  local marker="$1" run path event sha artifact
  shift
  for run in $(gh api "$repo/actions/artifacts?name=$marker&per_page=20" --jq '.artifacts[] | select(.expired | not) | .workflow_run.id'); do
    [[ $run != "$GITHUB_RUN_ID" ]] || continue
    IFS=$'\t' read -r path event sha < <(gh api "$repo/actions/runs/$run" --jq '[.path, .event, .head_sha] | @tsv') || continue
    [[ $path == "$workflow" && ($event == push || $event == workflow_dispatch || $event == workflow_run) ]] || continue
    main_contains "$sha" || continue
    for artifact in "$@"; do
      has_artifact "$run" "$artifact" || continue 2
    done
    echo "$run"
    return
  done
}

declare -A markers
for target in $(targets cli); do
  markers[cli-$target]="build-cli-$target-$({
    echo "$VERSION" "$target"
    job bundle
    job cli
    sources "$desktop_only_natives"
  } | hash)"
done
for target in $(targets desktop); do
  case "$target" in
    mac-*) skip="browser-secret|kde-snap-shot|hyprland-snap-shot" ;;
    linux-*) skip="apple-speech" ;;
    *) skip="$desktop_only_natives" ;;
  esac
  # Windows embeds the same-arch Linux CLI archive.
  wsl=""
  [[ $target != win-* ]] || wsl="${markers[cli-linux-${target#win-}]}"
  markers[desktop-$target]="build-desktop-$target-$({
    echo "$VERSION" "$target" "$wsl"
    job bundle
    job desktop
    sources "$skip"
  } | hash)"
done

# The mobile app embeds the full release version, prerelease suffix included, in its key:
# 0.9.0-beta.1 and 0.9.0 both ship as store version 0.9.0, but are two builds.
for target in $(targets mobile); do
  skip="$desktop_only_natives"
  [[ $target != ios ]] || skip="browser-secret|kde-snap-shot|hyprland-snap-shot"
  markers[mobile-$target]="build-mobile-$target-$({
    echo "$VERSION" "$target"
    job mobile
    sources "$skip"
  } | hash)"
done

marker_json="{}"
reuse_json="{}"
tested_json="{}"
summary="| Build | Result |"$'\n'"| --- | --- |"
for target in $(printf '%s\n' "${!markers[@]}" | sort); do
  artifacts=("$target")
  [[ $target != desktop-win-* ]] || artifacts+=("verify-${target#desktop-}")
  [[ $target != mobile-* ]] || artifacts=()
  run="$(find_run "${markers[$target]}" "${artifacts[@]}")" || run=""
  marker_json="$(jq -c --arg t "$target" --arg m "${markers[$target]}" '. + {($t): $m}' <<< "$marker_json")"
  if [[ -n $run ]]; then
    reuse_json="$(jq -c --arg t "$target" --arg r "$run" '. + {($t): $r}' <<< "$reuse_json")"
    verb="reused from"
    [[ $target != mobile-* ]] || verb="already submitted by"
    summary+=$'\n'"| $target | $verb [run $run](${GITHUB_SERVER_URL:-https://github.com}/$GITHUB_REPOSITORY/actions/runs/$run)"
  else
    summary+=$'\n'"| $target | built"
  fi
  # The test marker changes with the build and with the text of the job that tests it.
  test="$(test_job "$target")"
  if [[ -n $test ]]; then
    tested="tested-$target-$({
      echo "${markers[$target]}"
      job "$test"
    } | hash)"
    skip=false
    if [[ -n $run ]] && has_artifact "$run" "$tested"; then
      skip=true
      summary+=", already tested"
    fi
    tested_json="$(jq -c --arg t "$target" --arg m "$tested" --argjson s "$skip" '. + {($t): ({marker: $m} + if $s then {skip: true} else {} end)}' <<< "$tested_json")"
  fi
  summary+=" |"
done

echo "markers=$marker_json" >> "$GITHUB_OUTPUT"
echo "reuse=$reuse_json" >> "$GITHUB_OUTPUT"
echo "tested=$tested_json" >> "$GITHUB_OUTPUT"
echo "$summary" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
