#!/usr/bin/env bash
# Runs the decision of main-alert.cjs for the workflow_run event in $GITHUB_EVENT_PATH.
# Needs GH_TOKEN with issues: write. Tested with a fake `gh` in .github/scripts/main-alert.test.cjs.
set -euo pipefail

: "${GITHUB_EVENT_PATH:?}" "${GITHUB_REPOSITORY:?}"
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

gh issue list --repo "$GITHUB_REPOSITORY" --state open --search '"main is red" in:title' \
  --json number,title,body --limit 20 > "$tmp/issues.json"
node "$here/main-alert.cjs" "$GITHUB_EVENT_PATH" "$tmp/issues.json" > "$tmp/decision.json"
field() { node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(d[process.argv[2]] ?? "")' "$tmp/decision.json" "$1"; }

action="$(field action)"
number="$(field number)"
field comment > "$tmp/comment.md"
field body > "$tmp/body.md"
case "$action" in
  none) echo "Nothing to do." ;;
  open) gh issue create --repo "$GITHUB_REPOSITORY" --title "$(field title)" --body-file "$tmp/body.md" ;;
  comment | update | close)
    [[ ! -s "$tmp/body.md" ]] || gh issue edit "$number" --repo "$GITHUB_REPOSITORY" --body-file "$tmp/body.md"
    if [[ "$action" == close ]]; then
      gh issue close "$number" --repo "$GITHUB_REPOSITORY" --comment "$(cat "$tmp/comment.md")"
    else
      gh issue comment "$number" --repo "$GITHUB_REPOSITORY" --body-file "$tmp/comment.md"
    fi
    ;;
esac
