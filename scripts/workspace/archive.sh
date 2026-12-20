#!/usr/bin/env bash
# Gives back the disk space of an Orca workspace before Orca deletes it. It
# stops every process started in the workspace, removes its compose project,
# simulators, AVD and Xcode build folders, and deletes everything git ignores in
# it. Tracked files and untracked, not ignored, files stay. Anything it cannot
# prove belongs to the workspace stays too, with a "Left:" line saying why.
#
# Orca runs the main checkout's copy (see orca.yaml) with ORCA_WORKTREE_PATH set.
# By hand, from the workspace: scripts/workspace/archive.sh [--dry-run]
# --dry-run lists what would go and changes nothing.
set -uo pipefail

dry_run=
case "${1:-}" in
  --dry-run) dry_run=1 ;;
  "") ;;
  *)
    echo "usage: archive.sh [--dry-run]" >&2
    exit 2
    ;;
esac

workspace=$(cd "${ORCA_WORKTREE_PATH:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}" && pwd -P)
name=$(basename "$workspace")
device="yunoo-ws-$name"
status=0
freed_kb=0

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
# act <what> <command...>: runs the command, or only says what it would do.
act() {
  local what=$1
  shift
  if [ -n "$dry_run" ]; then
    echo "Would $what."
  elif "$@" >/dev/null 2>&1; then
    echo "Done: $what."
  else
    error "could not $what."
    return 1
  fi
}
size_kb() { du -skc "$@" 2>/dev/null | awk 'END { print $1 + 0 }'; }

[ "$(git -C "$workspace" rev-parse --show-toplevel 2>/dev/null)" = "$workspace" ] ||
  fail "$workspace is not the root of a git checkout."
git_dir=$(cd "$workspace" && cd "$(git rev-parse --git-dir)" && pwd -P)
common_dir=$(cd "$workspace" && cd "$(git rev-parse --git-common-dir)" && pwd -P)
[ "$git_dir" != "$common_dir" ] ||
  fail "$workspace is the main checkout, not a workspace. Nothing was touched."
# Out of the workspace, so this script and its subshells are not among its processes.
cd /
# Output piped to a reader that exits must not stop the cleanup halfway.
trap '' PIPE

# Every process whose working directory is in the workspace: Metro, dev servers,
# an emulator, and the shells of its terminal tabs. Matched by PID from the
# path, never by name.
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
  act "stop $(ps -o pid= -o comm= -p "$pid" | sed 's/^ *//')" kill -TERM "$pid" && [ -z "$dry_run" ] && pids+=("$pid")
done
alive=()
for _ in 1 2 3 4 5 6 7 8 9 10; do
  alive=()
  for pid in ${pids[@]+"${pids[@]}"}; do kill -0 "$pid" 2>/dev/null && alive+=("$pid"); done
  [ ${#alive[@]} -eq 0 ] && break
  pids=("${alive[@]}")
  sleep 0.5
done
for pid in ${alive[@]+"${alive[@]}"}; do kill -KILL "$pid" 2>/dev/null; done

# Compose projects that have a container running from the workspace, and only
# when every container of the project does: a project of the same name elsewhere
# keeps its volumes. Shared images are never touched.
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    projects=$(docker ps -a --format '{{.Label "com.docker.compose.project"}}	{{.Label "com.docker.compose.project.working_dir"}}' |
      while IFS='	' read -r p dir; do [ -n "$p" ] && [ -n "$dir" ] && inside "$dir" && echo "$p"; done | sort -u)
    for p in $projects; do
      label="label=com.docker.compose.project=$p"
      foreign=$(docker ps -a --filter "$label" --format '{{.Names}}	{{.Label "com.docker.compose.project.working_dir"}}' |
        while IFS='	' read -r container dir; do if [ -z "$dir" ] || ! inside "$dir"; then echo "$container"; fi; done)
      if [ -n "$foreign" ]; then
        left "compose project $p, whose containers $(echo "$foreign" | paste -sd ' ' -) do not run from the workspace."
        continue
      fi
      while read -r id; do act "remove container $id of $p" docker container rm --force "$id"; done < <(docker container ls -aq --filter "$label")
      while read -r id; do act "remove network $id of $p" docker network rm "$id"; done < <(docker network ls -q --filter "$label")
      while read -r id; do act "remove volume $id of $p" docker volume rm "$id"; done < <(docker volume ls -q --filter "$label")
    done
    project=$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')
    if ! grep -qxF "$project" <<<"$projects" &&
      [ -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$project")" ]; then
      left "volumes of compose project $project, which no container ties to this workspace."
    fi
  else
    left "anything of this workspace in Docker, which is not running."
  fi
fi

# Simulators named "yunoo-ws-<workspace>" or "yunoo-ws-<workspace> <model>".
# xcode-select may point at the Command Line Tools, which have no simctl.
if [ "$(uname)" = Darwin ]; then
  if ! xcrun simctl help >/dev/null 2>&1 && [ -d /Applications/Xcode.app ]; then
    export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  fi
  if xcrun simctl help >/dev/null 2>&1; then
    while read -r udid sim; do
      case "$sim" in "$device" | "$device "*) ;; *) continue ;; esac
      [ -z "$dry_run" ] && xcrun simctl shutdown "$udid" >/dev/null 2>&1
      act "delete simulator $sim ($udid)" xcrun simctl delete "$udid"
    done < <(xcrun simctl list devices | sed -n 's/^ *\(.*\) (\([0-9A-F-]\{36\}\)) (.*$/\2 \1/p')
  fi
fi

# The AVD named "yunoo-ws-<workspace>".
avd_home=${ANDROID_AVD_HOME:-${ANDROID_USER_HOME:-$HOME/.android}/avd}
avd=$(printf '%s' "$device" | tr -cd 'A-Za-z0-9._-')
if [ -e "$avd_home/$avd.ini" ] || [ -d "$avd_home/$avd.avd" ]; then
  if ls "$avd_home/$avd.avd"/*.lock >/dev/null 2>&1; then
    left "AVD $avd, which an emulator started outside the workspace still runs."
  else
    kb=$(size_kb "$avd_home/$avd.avd")
    act "delete AVD $avd" rm -rf "${avd_home:?}/$avd.avd" "$avd_home/$avd.ini" && freed_kb=$((freed_kb + kb))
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
    kb=$(size_kb "$dir")
    act "remove Xcode build folder $dir" rm -rf "$dir" && freed_kb=$((freed_kb + kb))
  done
fi

# Everything git ignores in the workspace, nested ignored repositories and local
# files included: node_modules, dist, .turbo, .expo, prebuilt ios/ and android/,
# Metro and Vite caches under node_modules, .env files. Deleting node_modules
# takes minutes and Orca stops this script after 120 s, so each entry is renamed
# into ../.<workspace>.archived.XXXXXX, deleted in the background. Folders a cut
# run left there go the same way. Metro's shared cache in $TMPDIR stays.
parent=$(dirname "$workspace")
trash_dirs=()
for dir in "$parent/.$name.archived."??????; do
  [ -d "$dir" ] || continue
  act "delete $dir, left by an earlier archive" true && trash_dirs+=("$dir")
done
ignored=()
while IFS= read -r path; do ignored+=("${path%/}"); done < <(
  git -C "$workspace" -c core.quotepath=off clean -ndffX | sed -n 's/^Would remove //p'
)
if [ ${#ignored[@]} -gt 0 ]; then
  kb=$(cd "$workspace" && size_kb "${ignored[@]}")
  if [ -n "$dry_run" ]; then
    printf 'Would delete %s (git-ignored).\n' "${ignored[@]}"
  elif trash=$(mktemp -d "$parent/.$name.archived.XXXXXX"); then
    for path in "${ignored[@]}"; do
      if ! { mkdir -p "$trash/$(dirname "$path")" && mv "$workspace/$path" "$trash/$path"; }; then
        error "could not move $path out of the workspace."
      fi
    done
    trash_dirs+=("$trash")
    echo "Done: move the ${#ignored[@]} git-ignored entries of the workspace to $trash, deleted in the background."
  elif git -C "$workspace" clean -ffdXq; then
    echo "Done: delete the git-ignored files of the workspace."
  else
    error "git clean could not delete every ignored file in $workspace."
  fi
  freed_kb=$((freed_kb + kb))
fi
# Its own process group, so it outlives Orca stopping this script's group.
if [ ${#trash_dirs[@]} -gt 0 ] && [ -z "$dry_run" ]; then
  (set -m && nohup rm -rf "${trash_dirs[@]}" >/dev/null 2>&1 &)
fi

verb=Freed
[ -n "$dry_run" ] && verb="Would free"
awk -v kb="$freed_kb" -v verb="$verb" 'BEGIN {
  printf "%s %.2f GB, by size (pnpm store clones in node_modules free less), plus Docker volumes.\n", verb, kb / 1048576
}'
exit "$status"
