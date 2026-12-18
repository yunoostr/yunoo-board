#!/usr/bin/env bash
# Reads the state of main (the latest runs of CI, Release and VPS install) and opens, updates or
# closes the "main is red" issue to match, as main-alert.cjs decides.
# Needs GH_TOKEN with actions: read and issues: write. Tested with a fake `gh` in main-alert.test.cjs.
set -euo pipefail

: "${GITHUB_REPOSITORY:?}"
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fields=conclusion,status,event,headBranch,url
runs() { gh run list --repo "$GITHUB_REPOSITORY" --workflow "$1" --limit 20 --json "$fields"; }
printf '{"CI":%s,"Release":%s,"VPS install":%s}' \
  "$(runs ci.yml)" "$(runs release.yml)" "$(runs vps-install.yml)" > "$tmp/runs.json"
gh issue list --repo "$GITHUB_REPOSITORY" --state open --author app/github-actions \
  --json number,title,body --limit 50 > "$tmp/issues.json"
node "$here/main-alert.cjs" "$tmp/issues.json" "$tmp/runs.json" > "$tmp/decision.json"
field() { node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(String(d[process.argv[2]] ?? ""))' "$tmp/decision.json" "$1"; }

action="$(field action)"
number="$(field number)"
field comment > "$tmp/comment.md"
field body > "$tmp/body.md"
case "$action" in
  none) echo "Nothing to do." ;;
  open) gh issue create --repo "$GITHUB_REPOSITORY" --title "$(field title)" --body-file "$tmp/body.md" ;;
  update)
    gh issue edit "$number" --repo "$GITHUB_REPOSITORY" --body-file "$tmp/body.md"
    gh issue comment "$number" --repo "$GITHUB_REPOSITORY" --body-file "$tmp/comment.md"
    ;;
  close) gh issue close "$number" --repo "$GITHUB_REPOSITORY" --comment "$(cat "$tmp/comment.md")" ;;
esac
