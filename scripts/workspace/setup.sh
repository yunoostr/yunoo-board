#!/usr/bin/env bash
# Makes an Orca workspace of this repo ready to code. Orca runs it from orca.yaml
# when it creates a workspace; run it by hand with `scripts/workspace/setup.sh`.
# Safe to rerun: pnpm skips an install that is already up to date, and local
# files that already exist are left alone.
set -euo pipefail

workspace=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd "$workspace"
root=$(cd "$(git rev-parse --git-common-dir)/.." && pwd -P)

# Install, with the frozen lockfile and the shared pnpm store, and link the main
# checkout's .env. The script also writes the .yunoo/setup-* markers agents wait on.
# A lockfile older than the last successful setup means the install is current.
if [ .yunoo/setup-done -nt pnpm-lock.yaml ] && [ -d node_modules ]; then
  echo "Dependencies are up to date; skipping the install."
else
  YUNOO_PROJECT_ROOT="$root" node scripts/setup-worktree.ts
fi

# Other local env files of the main checkout (apps/*/.env.local and the like).
# Copied only when missing here and ignored by git, so they are never committed.
if [ "$root" != "$workspace" ]; then
  while IFS= read -r source; do
    file=${source#"$root"/}
    [ -e "$file" ] || [ -L "$file" ] && continue
    git check-ignore -q -- "$file" || continue
    mkdir -p "$(dirname "$file")"
    cp -p "$source" "$file"
    echo "Copied $file from the main checkout."
  done < <(find "$root" -maxdepth 3 \( -name node_modules -o -name .git -o -name .repos \) -prune \
    -o -type f -name '.env*' -print)
fi

name=$(basename "$workspace")
cat <<EOF

Workspace ready: $workspace
Name what you create for this workspace after it, so archive.sh can remove it:
  iOS simulator:   "$name" or "$name <model>"
  Android AVD:     "$(printf '%s' "$name" | tr -cd 'A-Za-z0-9._-')"
  compose project: "$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')" (the default when compose runs from the workspace root)
EOF
