#!/usr/bin/env bash
# Gives back the disk space of an Orca workspace before Orca deletes it: the
# processes running in it, its compose project, simulators and AVD, its Xcode
# build folders, and every git-ignored file in it (node_modules, builds, caches,
# prebuilt ios/ and android/). Sources and uncommitted work stay. Orca runs it
# from orca.yaml before it removes a workspace; run it by hand with
# `scripts/workspace/archive.sh`. Anything it cannot prove belongs to this
# workspace stays, with a "Left:" line saying why.
set -uo pipefail

workspace=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
name=$(basename "$workspace")
status=0

fail() {
  echo "archive.sh: $*" >&2
  exit 1
}
left() { echo "Left: $*"; }
error() {
  echo "Error: $*" >&2
  status=1
}
inside() {
  case "$1" in "$workspace" | "$workspace"/*) return 0 ;; esac
  return 1
}

[ "$(git -C "$workspace" rev-parse --show-toplevel 2>/dev/null)" = "$workspace" ] ||
  fail "$workspace is not the root of a git checkout."
git_dir=$(cd "$workspace" && cd "$(git rev-parse --git-dir)" && pwd -P)
common_dir=$(cd "$workspace" && cd "$(git rev-parse --git-common-dir)" && pwd -P)
[ "$git_dir" != "$common_dir" ] ||
  fail "$workspace is the main checkout, not a workspace. Nothing was touched."
if [ -n "${ORCA_WORKTREE_PATH:-}" ] && [ "$(cd "$ORCA_WORKTREE_PATH" && pwd -P)" != "$workspace" ]; then
  fail "ORCA_WORKTREE_PATH ($ORCA_WORKTREE_PATH) is not this workspace ($workspace). Nothing was touched."
fi
# Out of the workspace, so this script and its subshells are not among its processes.
cd /
# Output piped to a reader that exits must not stop the cleanup halfway.
trap '' PIPE

available_kb() { df -Pk "$workspace" | awk 'NR == 2 { print $4 }'; }
before=$(available_kb)

# Processes whose working directory is in the workspace: Metro, dev servers, an
# emulator started from it. Matched by PID from the path, never by name.
cwd_pids() {
  if [ -d /proc/self ]; then
    for proc in /proc/[0-9]*; do
      cwd=$(readlink "$proc/cwd" 2>/dev/null) && inside "$cwd" && echo "${proc#/proc/}"
    done
  elif command -v lsof >/dev/null 2>&1; then
    lsof -nP -d cwd -Fpn 2>/dev/null | awk -v ws="$workspace" '
      /^p/ { pid = substr($0, 2) }
      /^n/ { path = substr($0, 2); if (path == ws || index(path, ws "/") == 1) print pid }'
  fi
}
# Spared: the callers of this script, and the other commands of its pipeline
# (`archive.sh | tee`), which share its parent, process group and start time.
started() { ps -o pgid= -o ppid= -o lstart= -p "$1" | awk '{ $1 = $1; print }'; }
pipeline=$(started $$)
ancestors=" "
pid=$$
while [ -n "$pid" ] && [ "$pid" -gt 0 ]; do
  ancestors="$ancestors$pid "
  pid=$(ps -o ppid= -p "$pid" | tr -d ' ')
done
pids=()
for pid in $(cwd_pids); do
  case "$ancestors" in *" $pid "*) continue ;; esac
  [ "$(started "$pid")" = "$pipeline" ] && continue
  echo "Stopping $(ps -o pid= -o comm= -p "$pid" | sed 's/^ *//')"
  kill -TERM "$pid" 2>/dev/null && pids+=("$pid")
done
for _ in 1 2 3 4 5 6 7 8 9 10; do
  alive=()
  for pid in ${pids[@]+"${pids[@]}"}; do kill -0 "$pid" 2>/dev/null && alive+=("$pid"); done
  [ ${#alive[@]} -eq 0 ] && break
  pids=("${alive[@]}")
  sleep 0.5
done
for pid in ${alive[@]+"${alive[@]}"}; do kill -KILL "$pid" 2>/dev/null; done

# Compose projects: the one named after the workspace, and any whose containers
# run from it. Shared images are never touched.
if command -v docker >/dev/null 2>&1; then
  project=$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')
  if docker info >/dev/null 2>&1; then
    projects=$(
      echo "$project"
      docker ps -a --format '{{.Label "com.docker.compose.project"}}	{{.Label "com.docker.compose.project.working_dir"}}' |
        while IFS='	' read -r p dir; do [ -n "$p" ] && inside "$dir" && echo "$p"; done
    )
    for p in $(echo "$projects" | sort -u); do
      label="label=com.docker.compose.project=$p"
      foreign=$(docker ps -a --filter "$label" --format '{{.Label "com.docker.compose.project.working_dir"}}' |
        while read -r dir; do inside "$dir" || echo "$dir"; done | sort -u)
      if [ -n "$foreign" ]; then
        left "compose project $p, which also runs from $foreign."
        continue
      fi
      removed=0
      while read -r kind id; do
        if docker "$kind" rm --force "$id" >/dev/null; then removed=$((removed + 1)); else error "could not remove $kind $id of $p."; fi
      done < <(
        docker container ls -aq --filter "$label" | sed 's/^/container /'
        docker network ls -q --filter "$label" | sed 's/^/network /'
        docker volume ls -q --filter "$label" | sed 's/^/volume /'
      )
      [ "$removed" -gt 0 ] && echo "Removed compose project $p: $removed containers, networks and volumes."
    done
  else
    left "Docker is not running, so volumes of compose project $project, if any, stay. Rerun this script with Docker up."
  fi
fi

# Simulators named "<workspace>" or "<workspace> <model>". xcode-select may point
# at the Command Line Tools, which have no simctl.
if [ "$(uname)" = Darwin ]; then
  if ! xcrun simctl help >/dev/null 2>&1 && [ -d /Applications/Xcode.app ]; then
    export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  fi
  if xcrun simctl help >/dev/null 2>&1; then
    while read -r udid sim; do
      case "$sim" in "$name" | "$name "*) ;; *) continue ;; esac
      [ "$sim" = yunoo-mobile ] && continue
      xcrun simctl shutdown "$udid" >/dev/null 2>&1
      if xcrun simctl delete "$udid"; then echo "Deleted simulator $sim ($udid)."; else error "could not delete simulator $sim ($udid)."; fi
    done < <(xcrun simctl list devices | sed -n 's/^ *\(.*\) (\([0-9A-F-]\{36\}\)) (.*$/\2 \1/p')
  fi
fi

# The AVD named after the workspace. The shared yunoo-mobile AVD never goes.
avd_home=${ANDROID_AVD_HOME:-${ANDROID_USER_HOME:-$HOME/.android}/avd}
avd=$(printf '%s' "$name" | tr -cd 'A-Za-z0-9._-')
if [ -n "$avd" ] && [ "$avd" != yunoo-mobile ] && { [ -e "$avd_home/$avd.ini" ] || [ -d "$avd_home/$avd.avd" ]; }; then
  if ls "$avd_home/$avd.avd"/*.lock >/dev/null 2>&1; then
    left "AVD $avd, which an emulator started outside the workspace still runs."
  elif rm -rf "${avd_home:?}/$avd.avd" "$avd_home/$avd.ini"; then
    echo "Deleted AVD $avd."
  else
    error "could not delete AVD $avd."
  fi
fi

# Xcode build folders whose info.plist names a project in the workspace: the
# default DerivedData and the temporary ones of `vp run mobile:install`.
if command -v plutil >/dev/null 2>&1; then
  tmp=${TMPDIR:-/tmp}
  for dir in "$HOME/Library/Developer/Xcode/DerivedData"/* "${tmp%/}"/yunoo-native-client-*; do
    [ -d "$dir" ] || continue
    if ! owner=$(plutil -extract WorkspacePath raw -o - "$dir/info.plist" 2>/dev/null); then
      case "$dir" in *yunoo-native-client-*) left "$dir, which has no info.plist to say which workspace built it." ;; esac
      continue
    fi
    inside "$owner" || continue
    if rm -rf "$dir"; then echo "Removed Xcode build folder $dir."; else error "could not remove $dir."; fi
  done
fi

# Everything git ignores in the workspace: node_modules, dist, .turbo, .expo,
# prebuilt ios/ and android/, Metro and Vite caches under node_modules. Deleting
# node_modules takes minutes and Orca stops this script after 120 s, so each
# entry is renamed into a folder next to the workspace, deleted in the
# background. Metro's shared cache in $TMPDIR serves every workspace, so it stays.
trash_kb=0
if trash=$(mktemp -d "$(dirname "$workspace")/.$name.archived.XXXXXX"); then
  while IFS= read -r path; do
    path=${path%/}
    if ! { mkdir -p "$trash/$(dirname "$path")" && mv "$workspace/$path" "$trash/$path"; }; then
      error "could not move $path out of the workspace."
    fi
  done < <(git -C "$workspace" -c core.quotepath=off clean -ndffX | sed -n 's/^Would remove //p')
  trash_kb=$(du -sk "$trash" | awk '{ print $1 }')
  echo "Moved the git-ignored files of the workspace to $trash, deleted in the background."
else
  trash=
  if git -C "$workspace" clean -ffdXq; then
    echo "Removed the git-ignored files of $workspace."
  else
    error "git clean could not remove every ignored file in $workspace."
  fi
fi

after=$(available_kb)
awk -v now="$((after - before))" -v later="$trash_kb" 'BEGIN {
  printf "Freed %.2f GB (free disk space before and after; other writers on the disk skew it),\n", now / 1048576
  printf "plus %.2f GB of ignored files deleted in the background (their size; clones of the pnpm store free less).\n", later / 1048576
}'
# Its own process group, so it outlives Orca stopping this script's group.
[ -n "$trash" ] && (set -m && nohup rm -rf "$trash" >/dev/null 2>&1 &)
exit "$status"
