#!/usr/bin/env bash
# Prints `reuse=true` when a pull request run of CI already passed the full suite on
# the tree of HEAD: its `check` job uploads an artifact named ci-full-pass-<tree>.
# main's ruleset requires an up-to-date branch and squash merges, so the commit a
# merge pushes to main has the tree its pull request's last run tested.
# Any API error prints `reuse=false`, and everything runs.
set -uo pipefail

: "${GITHUB_REPOSITORY:?}"
repo="repos/$GITHUB_REPOSITORY"
tree="$(git rev-parse 'HEAD^{tree}')" || { echo "reuse=false"; exit 0; }

runs="$(gh api "$repo/actions/artifacts?name=ci-full-pass-$tree&per_page=20" \
  --jq '.artifacts[] | select(.expired | not) | .workflow_run.id')" || runs=""
for run in $runs; do
  # Only this repository's CI workflow, on one of its own branches: a fork's pull
  # request runs the workflow it wrote and could upload the marker for any tree.
  IFS=$'\t' read -r path event head_repo < <(gh api "$repo/actions/runs/$run" \
    --jq '[.path, .event, .head_repository.full_name] | @tsv') || continue
  if [[ $path == .github/workflows/ci.yml && $event == pull_request && $head_repo == "$GITHUB_REPOSITORY" ]]; then
    echo "::notice::Run $run passed the full suite on tree $tree; skipping every job." >&2
    echo "reuse=true"
    exit 0
  fi
done
echo "reuse=false"
