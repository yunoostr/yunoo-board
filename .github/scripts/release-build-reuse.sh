#!/usr/bin/env bash
# Finds the release builds an earlier Release run already made from the same inputs,
# so this run copies their artifacts instead of building them again.
# Writes three JSON objects keyed by target (cli-linux-x64, desktop-mac-arm64...) to
# $GITHUB_OUTPUT: `markers`, the artifact name a successful build records its key
# under, `reuse`, the run to copy each reusable build from, and `tested`, the reused
# builds whose run also recorded tested-<target>-<key> after their smoke, launch or
# verify job passed.
# How the key is made: docs/operations/03_release.md#reusing-builds.
set -euo pipefail

: "${VERSION:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_OUTPUT:?}"
workflow=.github/workflows/release.yml
repo="repos/$GITHUB_REPOSITORY"
desktop_only_natives="apple-speech|browser-secret|kde-snap-shot|hyprland-snap-shot"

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

# Newest other Release run, on a commit of main, that recorded the marker and still
# holds every artifact named after it. Any API error means no reuse.
find_run() {
  local marker="$1" run path event sha artifact
  shift
  for run in $(gh api "$repo/actions/artifacts?name=$marker&per_page=20" --jq '.artifacts[] | select(.expired | not) | .workflow_run.id'); do
    [[ $run != "$GITHUB_RUN_ID" ]] || continue
    IFS=$'\t' read -r path event sha < <(gh api "$repo/actions/runs/$run" --jq '[.path, .event, .head_sha] | @tsv') || continue
    [[ $path == "$workflow" && ($event == push || $event == workflow_dispatch) ]] || continue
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

marker_json="{}"
reuse_json="{}"
tested_json="{}"
summary="| Build | Result |"$'\n'"| --- | --- |"
for target in $(printf '%s\n' "${!markers[@]}" | sort); do
  artifacts=("$target")
  [[ $target != desktop-win-* ]] || artifacts+=("verify-${target#desktop-}")
  run="$(find_run "${markers[$target]}" "${artifacts[@]}")" || run=""
  marker_json="$(jq -c --arg t "$target" --arg m "${markers[$target]}" '. + {($t): $m}' <<< "$marker_json")"
  if [[ -n $run ]]; then
    reuse_json="$(jq -c --arg t "$target" --arg r "$run" '. + {($t): $r}' <<< "$reuse_json")"
    tested=""
    if has_artifact "$run" "tested-${markers[$target]#build-}"; then
      tested_json="$(jq -c --arg t "$target" '. + {($t): true}' <<< "$tested_json")"
      tested=", already tested"
    fi
    summary+=$'\n'"| $target | reused from [run $run](${GITHUB_SERVER_URL:-https://github.com}/$GITHUB_REPOSITORY/actions/runs/$run)$tested |"
  else
    summary+=$'\n'"| $target | built |"
  fi
done

echo "markers=$marker_json" >> "$GITHUB_OUTPUT"
echo "reuse=$reuse_json" >> "$GITHUB_OUTPUT"
echo "tested=$tested_json" >> "$GITHUB_OUTPUT"
echo "$summary" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
