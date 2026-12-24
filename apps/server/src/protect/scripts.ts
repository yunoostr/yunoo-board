// The shell scripts protection runs, as root and as the bots' account. No imports: the Linux
// trial (scripts/protect-trial) writes them out with plain node.

/** The account bots run under, and the group it shares projects through. */
export const BOTS_ACCOUNT = "yunoo-bots";
const BOTS_GROUP = "yunoo-work";
/** Where the bots' account keeps its files; kept when protection goes off, so nothing is lost. */
export const BOTS_HOME = "/var/lib/yunoo-bots";
/** Where the bots keep their own copies of the owner's repositories; theirs alone. */
export const BOTS_WORK = `${BOTS_HOME}/work`;
export const inBotsHome = (folder: string) =>
  folder === BOTS_HOME || folder.startsWith(`${BOTS_HOME}/`);
/** Under the bots' home: each run's files, such as settings that hold secrets. */
const RUNS_DIR = ".yunoo-runs";
/**
 * Ends an argument the launch script turns into a file of the bots' account, as
 * `<BOT_FILE_ARG><run>:<slot>`: the run's random name keeps a user's own argument from matching.
 */
export const BOT_FILE_ARG = "@yunoo-bot-file:";
export const BOT_FILE_SLOTS = 3;
/**
 * The descriptor the server writes the agent's variables and file values to, as `yunoo_env_NAME=`
 * and `yunoo_file_N=` shell assignments: sudo writes down its arguments and the variables it
 * passes, never what a descriptor carries. `sudo -C` keeps it open.
 */
export const BOT_INPUT_FD = 5;

/**
 * As the bots' account, from sudo: `$1` the run, `$2` systemd or plain, `$3` the PATH, `$4` the
 * variables the agent gets, valued on BOT_INPUT_FD, as is `yunoo_cwd`, a folder of theirs the
 * owner can't enter; no terminal, no other variable. A systemd run is a scope a stop empties; a
 * plain one marks each process with the run's name.
 */
export const BOT_LAUNCH_SCRIPT = `umask 002
run="$1"
mode="$2"
PATH="$3"
names="$4"
shift 4
yunoo_cwd=""
if ( : <&${BOT_INPUT_FD} ) 2>/dev/null; then
  eval "$(cat <&${BOT_INPUT_FD})"
  exec ${BOT_INPUT_FD}<&-
fi
if ( : </dev/tty ) 2>/dev/null; then
  echo "A bot's agent can't start with a terminal." >&2
  exit 1
fi
if [ -n "$yunoo_cwd" ]; then
  cd "$yunoo_cwd" || exit 1
fi
files="$HOME/${RUNS_DIR}/$run"
mark="${BOT_FILE_ARG}$run:"
count=$#
for arg do
  shift
  case "$arg" in
    *"$mark"[1-${BOT_FILE_SLOTS}])
      slot=\${arg##*"$mark"}
      eval "value=\\\${yunoo_file_$slot-}"
      (umask 077 && mkdir -p "$files" && printf '%s' "$value" >"$files/$slot") || exit 1
      arg="\${arg%"$mark$slot"}$files/$slot"
      ;;
  esac
  set -- "$@" "$arg"
done
shell=/bin/sh
[ -x /bin/bash ] && shell=/bin/bash
set -- "$@" "HOME=$HOME" "USER=$(id -un)" "LOGNAME=$(id -un)" "SHELL=$shell" "PATH=$PATH" "YUNOO_BOT_RUN=$run"
for name in $names; do
  case "$name" in '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;; esac
  eval "isset=\\\${yunoo_env_$name+x}"
  [ -n "$isset" ] && eval "set -- \\"\\$@\\" \\"$name=\\\${yunoo_env_$name}\\""
done
if [ "$mode" = systemd ]; then
  set -- "$@" "XDG_RUNTIME_DIR=/run/user/$(id -u)" systemd-run --user --scope --quiet --collect \\
    --property=TimeoutStopSec=10s --unit="$run" --
fi
while [ "$count" -gt 0 ]; do
  arg="$1"
  shift
  set -- "$@" "$arg"
  count=$((count - 1))
done
exec env -i "$@"
`;

/**
 * As the bots' account: kills the runs whose name starts with `$1` (scopes, then marked
 * processes) and deletes their files, and those of any run older than a minute with no process
 * left, whichever server started it.
 */
export const BOT_STOP_SCRIPT = `run="$1"
case "$run" in '' | */* | .*) exit 2 ;; esac
if [ "$2" = systemd ]; then
  XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR
  systemctl --user kill --signal=SIGKILL -- "$run*" 2>/dev/null
  systemctl --user stop -- "$run*" 2>/dev/null
fi
for dir in /proc/[0-9]*; do
  if { tr "\\000" "\\n" <"$dir/environ"; } 2>/dev/null | grep -q "^YUNOO_BOT_RUN=$run"; then
    kill -KILL "\${dir#/proc/}" 2>/dev/null
  fi
done
rm -rf "$HOME/${RUNS_DIR}/$run"*
# The runs still alive, noted once: by the name their processes carry, and their active scopes.
live=$(
  for dir in /proc/[0-9]*; do
    { tr "\\000" "\\n" <"$dir/environ"; } 2>/dev/null | sed -n "s/^YUNOO_BOT_RUN=//p"
  done
  [ "$2" = systemd ] && systemctl --user list-units --type=scope --state=active --no-legend --plain \\
    "yunoo-bot-*" 2>/dev/null | cut -d" " -f1
)
for left in "$HOME/${RUNS_DIR}"/yunoo-bot-*.scope; do
  name=\${left##*/}
  case "$name" in *[!A-Za-z0-9.-]*) continue ;; esac
  [ -d "$left" ] && [ -n "$(find "$left" -maxdepth 0 -mmin +1)" ] || continue
  printf '%s\\n' "$live" | grep -qxF "$name" || rm -rf -- "$left"
done
exit 0
`;

/**
 * As the bots' account, one at a time per copy `$1` (Yunoo's lock): stdin is a pack, BOT_INPUT_FD `yunoo_refs` (`<sha> <ref>` lines) and `yunoo_origin` (empty:
 * none). Branches land in `owner/*`, tags in `owner-tags/*` and, unless the bots have their own of
 * that name, `refs/tags/*`. Those no longer listed go first.
 */
export const BOT_COPY_SCRIPT = `umask 077
copy="$1"
case "$copy" in *..*) exit 2 ;; "${BOTS_WORK}"/*.git) ;; *) echo "Not a bots' copy: $copy" >&2; exit 2 ;; esac
yunoo_refs=""
yunoo_origin=""
if ( : <&${BOT_INPUT_FD} ) 2>/dev/null; then
  eval "$(cat <&${BOT_INPUT_FD})"
  exec ${BOT_INPUT_FD}<&-
fi
[ -d "$copy" ] || git init -q --bare "$copy" || exit 1
git -C "$copy" index-pack --stdin --fix-thin >/dev/null || exit 1
targets=""
while read -r sha ref; do
  case "$ref" in
    refs/heads/*) targets="$targets refs/remotes/owner/\${ref#refs/heads/}" ;;
    refs/tags/*) targets="$targets refs/owner-tags/\${ref#refs/tags/}" ;;
  esac
done <<EOF
$yunoo_refs
EOF
# An owner's tag shows in refs/tags too, for version scripts, while the bots have none of that
# name of their own: one there that is not the owner's last is theirs and stays.
ours() { [ "$(git -C "$copy" rev-parse -q --verify "refs/tags/$1")" = "$(git -C "$copy" rev-parse -q --verify "refs/owner-tags/$1")" ]; }
# Refs the owner no longer has go before any is written: a branch renamed to a path under its
# old name (or the reverse) would collide.
git -C "$copy" for-each-ref --format="%(refname)" refs/remotes/owner/ refs/owner-tags/ |
  while read -r ref; do
    case " $targets " in *" $ref "*) continue ;; esac
    case "$ref" in
      refs/owner-tags/*) ours "\${ref#refs/owner-tags/}" && git -C "$copy" update-ref -d "refs/tags/\${ref#refs/owner-tags/}" ;;
    esac
    git -C "$copy" update-ref -d "$ref"
  done
while read -r sha ref; do
  case "$ref" in
    refs/heads/*) target="refs/remotes/owner/\${ref#refs/heads/}" ;;
    refs/tags/*)
      target="refs/owner-tags/\${ref#refs/tags/}"
      if ours "\${ref#refs/tags/}" || ! git -C "$copy" rev-parse -q --verify "$ref" >/dev/null; then
        git -C "$copy" update-ref "$ref" "$sha" 2>/dev/null
      fi
      ;;
    *) continue ;;
  esac
  git -C "$copy" update-ref "$target" "$sha" || exit 1
done <<EOF
$yunoo_refs
EOF
if [ -n "$yunoo_origin" ]; then
  git -C "$copy" remote set-url origin "$yunoo_origin" 2>/dev/null ||
    git -C "$copy" remote add origin "$yunoo_origin" || exit 1
else
  git -C "$copy" remote remove origin 2>/dev/null
fi
exit 0
`;

/**
 * As the bots' account: runs `$2...` in the folder `$1`, which is theirs, without a terminal and
 * with an empty environment but for English messages (Yunoo reads git's in English).
 */
export const BOT_RUN_SCRIPT = `dir="$1"
shift
if ( : </dev/tty ) 2>/dev/null; then
  echo "A bot's command can't run with a terminal." >&2
  exit 1
fi
cd "$dir" || exit 1
exec env -i HOME="$HOME" USER="$(id -un)" PATH=/usr/local/bin:/usr/bin:/bin LANGUAGE=C LC_ALL=C "$@"
`;

/**
 * As the bots' account: a worktree of the bots' copy `$1` at `$2`, both under BOTS_WORK, on a new
 * branch `$3` from the owner's branch `$4` as last brought in.
 */
export const BOT_WORKTREE_SCRIPT = `umask 077
copy="$1"
path="$2"
case "$copy$path" in *..*) exit 2 ;; esac
case "$copy" in "${BOTS_WORK}"/*.git) ;; *) exit 2 ;; esac
case "$path" in "${BOTS_WORK}"/*) ;; *) exit 2 ;; esac
exec git -C "$copy" worktree add --quiet -b "$3" "$path" "refs/remotes/owner/$4"
`;

const SUDO_RULE = "/etc/sudoers.d/yunoo-protect";
/** Whose bots' files the kept home holds; outside the home, which the bots' account controls. */
const HOME_OWNER = `${BOTS_HOME}.owner`;
/** Sign-ins the bots' account may hold, removed when protection goes off. */
const SIGN_INS = [
  ".claude/.credentials.json",
  ".codex/auth.json",
  ".config/gh/hosts.yml",
  ".git-credentials",
];

/**
 * `count_copy <copy>` prints `unpushed=<name>\t<commits>\t<loose>\t<changed>\t<stashes>` for
 * work found nowhere else, or `unreadable=<name>` and fails when any git command didn't answer:
 * only a full count proves a copy empty. `loose` (off any branch) is part of `commits` too. Git
 * runs through `as_bots`; it changes nothing.
 */
const COUNT_COPY = `count_copy() {
  copy="$1"
  [ -e "$copy" ] || return 0
  name=$(printf '%s' "\${copy##*/}" | tr -d '\\000-\\037\\177')
  bad=""
  lines() { printf '%s' "$1" | grep -c .; }
  as_bots git -C "$copy" rev-parse --git-dir >/dev/null 2>&1 || bad=1
  # Every ref and each worktree's HEAD, but the stash (counted below): only what the owner's
  # branches and tags, or the push address the copy tracks, hold is elsewhere already.
  commits=$(as_bots git -C "$copy" rev-list --count --exclude=refs/stash --all --not \\
    '--glob=refs/remotes/owner/*' '--glob=refs/owner-tags/*' '--glob=refs/remotes/origin/*' 2>/dev/null) || bad=1
  case "$commits" in '' | *[!0-9]*) bad=1; commits=0 ;; esac
  stashes=0
  as_bots git -C "$copy" rev-parse -q --verify refs/stash >/dev/null 2>&1
  case $? in
    0)
      out=$(as_bots git -C "$copy" reflog show refs/stash 2>/dev/null) || bad=1
      stashes=$(lines "$out")
      [ "$stashes" -gt 0 ] || stashes=1
      ;;
    1) ;;
    *) bad=1 ;;
  esac
  trees=$(as_bots git -C "$copy" worktree list --porcelain 2>/dev/null) || bad=1
  loose=0
  changed=0
  while IFS= read -r tree; do
    [ -z "$tree" ] || [ "$tree" = "$copy" ] || [ ! -e "$tree" ] && continue
    out=$(as_bots git -C "$tree" log HEAD --not --branches --remotes --oneline 2>/dev/null) || bad=1
    loose=$((loose + $(lines "$out")))
    out=$(as_bots git -C "$tree" status --porcelain 2>/dev/null) || bad=1
    changed=$((changed + $(lines "$out")))
  done <<EOF
$(printf '%s\\n' "$trees" | sed -n 's/^worktree //p')
EOF
  if [ -n "$bad" ]; then
    printf 'unreadable=%s\\n' "$name"
    return 1
  fi
  if [ $((commits + loose + changed + stashes)) -gt 0 ]; then
    printf 'unpushed=%s\\t%s\\t%s\\t%s\\t%s\\n' "$name" "$commits" "$loose" "$changed" "$stashes"
  fi
  return 0
}`;

/** How many copies of one project may wait, set aside: then updates stop until some go. */
export const BOT_ASIDES_MAX = 3;

/**
 * As the bots' account: sets their copy `$1` aside as `<name>-aside-<$2>.git` (a date) when it
 * can't be brought up to date, to make it again. The copy set aside goes only when a full count
 * finds no work in it; otherwise it stays, printed as `kept=<path>` and count_copy's line. With
 * BOT_ASIDES_MAX already waiting, nothing moves and it exits 3.
 */
export const BOT_ASIDE_SCRIPT = `copy="$1"
stamp="$2"
case "$copy" in *..*) exit 2 ;; "${BOTS_WORK}"/*.git) ;; *) exit 2 ;; esac
case "$stamp" in '' | *[!0-9TZ-]*) exit 2 ;; esac
base="\${copy%.git}"
as_bots() { "$@"; }
${COUNT_COPY}
waiting=0
for old in "$base"-aside-*.git; do
  [ -e "$old" ] && waiting=$((waiting + 1))
done
[ "$waiting" -ge ${BOT_ASIDES_MAX} ] && exit 3
[ -e "$copy" ] || exit 0
aside="$base-aside-$stamp.git"
mv "$copy" "$aside" || exit 1
# Its worktrees follow it, so their changes still count.
git -C "$aside" worktree repair >/dev/null 2>&1
if counted=$(count_copy "$aside") && [ -z "$counted" ]; then
  chmod -R u+w "$aside" 2>/dev/null
  rm -rf "$aside" || printf 'kept=%s\\n' "$aside"
else
  printf 'kept=%s\\n%s\\n' "$aside" "$counted"
fi
exit 0
`;

/**
 * As the bots' account: the file `$2` of their folder `$1`, which must stay inside it, as its
 * size on a line then at most `$3` bytes. Exits 3 when it is missing, 4 when it leads out of the
 * folder, 5 when it isn't a regular file.
 */
export const BOT_READ_SCRIPT = `root=$(realpath -e -- "$1") || exit 3
target=$(cd "$root" && realpath -e -- "$2") || exit 3
case "$target" in "$root" | "$root"/*) ;; *) exit 4 ;; esac
[ -f "$target" ] || exit 5
stat -c %s -- "$target" || exit 1
exec head -c "$3" -- "$target"
`;

/** As the bots' account: `<KiB>\t<path>` for each copy set aside. */
export const BOT_ASIDES_SCRIPT = `for aside in "${BOTS_WORK}"/*-aside-*.git; do
  [ -d "$aside" ] && printf '%s\\t%s\\n' "$(du -sk "$aside" | cut -f1)" "$aside"
done
exit 0
`;

/**
 * As root, `$1` on or off, `$2` the owner, `$3` `delete` to erase the bots' files on off. A failure
 * undoes only this run's steps; on prints `systemd=yes|no`. Off prints `kept=<file>` for each
 * sign-in it could not remove. Never touches the owner's files.
 */
export const ROOT_SCRIPT = `set -u
action="$1"
owner="$2"
erase="\${3-}"
account=${BOTS_ACCOUNT}
group=${BOTS_GROUP}
home=${BOTS_HOME}
homeowner=${HOME_OWNER}
rule=${SUDO_RULE}
done=""
kept=""
tmp=""
trap 'rm -f "$tmp" "$kept"' EXIT
undo() {
  for step in $done; do
    case "$step" in
      linger) loginctl disable-linger "$account" 2>/dev/null ;;
      rule) if [ -n "$kept" ]; then mv -f "$kept" "$rule"; else rm -f "$rule"; fi ;;
      marker) rm -f "$homeowner" ;;
      user) userdel "$account" 2>/dev/null ;;
      home) rm -rf "$home" ;;
      group) groupdel "$group" 2>/dev/null ;;
    esac
  done
}
fail() {
  echo "$1" >&2
  undo
  exit 1
}
[ "$(id -u)" = 0 ] || fail "This needs administrator rights."
# Work in the bots' copies not pushed anywhere, read as the bots' id even once the account is
# gone: commits, work off any branch, changed files and stashes. It changes nothing.
if [ "$action" = count ]; then
  [ -d "$home/work" ] || exit 0
  uid=$(stat -c %u "$home") && gid=$(stat -c %g "$home") || exit 1
  # Only the bots' id, never root's or another account's, even when the account is gone.
  holder=$(getent passwd "$uid" | cut -d: -f1)
  if [ "$uid" = 0 ] || { [ -n "$holder" ] && [ "$holder" != "$account" ]; }; then
    fail "$home belongs to another account; nothing was counted or erased. See who owns it with ls -ld $home, then move it away or remove it as an administrator, and try again."
  fi
  as_bots() {
    setsid setpriv --reuid "$uid" --regid "$gid" --clear-groups env -i HOME="$home" PATH=/usr/bin:/bin "$@"
  }
${COUNT_COPY}
  for copy in "$home/work"/*.git; do
    count_copy "$copy"
  done
  exit 0
fi
if [ "$action" = on ] && ! id -u "$owner" >/dev/null 2>&1; then
  fail "There is no account named $owner. Name the account Yunoo runs under, as id -un prints it there."
fi
# Off still goes without flock: it only takes things away.
if command -v flock >/dev/null 2>&1; then
  ( : 9>/run/yunoo-protect.lock ) 2>/dev/null || fail "Could not open /run/yunoo-protect.lock to change protection."
  exec 9>/run/yunoo-protect.lock
  flock -n 9 || fail "Protection is changing from another command: try again when it ends."
elif [ "$action" = on ]; then
  fail "This needs flock (from util-linux): install it, then try again."
fi
wanted=$(printf '%s\\n' "Defaults>$account !requiretty, !use_pty, closefrom_override" "$owner ALL=($account) NOPASSWD: ALL")
same=no
if [ -e "$rule" ]; then
  other=$(sed -n 's/^\\([^ ]*\\) ALL=.*/\\1/p' "$rule" | head -n 1)
  if [ "$other" != "$owner" ]; then
    fail "Protection is on for \${other:-another account} on this machine. Turn it off first: as that account, or with sudo yunoo protect --off --user \${other:-<account>}."
  fi
  [ "$(cat "$rule")" = "$wanted" ] && same=yes
fi
if [ "$action" = off ]; then
  if id -u "$account" >/dev/null 2>&1; then
    pkill -KILL -u "$account" 2>/dev/null
    # As the account, so a link it made can't point a deletion elsewhere.
    for file in ${SIGN_INS.join(" ")}; do
      runuser -u "$account" -- rm -f -- "$home/$file" 2>/dev/null
      runuser -u "$account" -- test -e "$home/$file" 2>/dev/null && echo "kept=$home/$file"
    done
    runuser -u "$account" -- rm -rf -- "$home/.yunoo-runs" 2>/dev/null
    if command -v loginctl >/dev/null 2>&1; then
      loginctl disable-linger "$account" 2>/dev/null
      loginctl terminate-user "$account" 2>/dev/null
    fi
    userdel "$account" || fail "Could not remove the account $account."
  fi
  rm -f "$rule"
  if getent group "$group" >/dev/null 2>&1; then groupdel "$group" 2>/dev/null; fi
  if [ "$erase" = delete ]; then rm -rf "$home" "$homeowner"; fi
  exit 0
fi
# The files kept from one owner's bots never go to another owner's.
if [ -e "$home" ] && ! id -u "$account" >/dev/null 2>&1; then
  previous=$(cat "$homeowner" 2>/dev/null || true)
  # A home kept before owners were noted (no note) goes back to whoever turns protection on.
  if [ -n "$previous" ] && [ "$previous" != "$owner" ]; then
    fail "$home holds the files kept from $previous's bots. Erase them with sudo yunoo protect --off --delete --user $previous, or move them away, then try again."
  fi
fi
if ! getent group "$group" >/dev/null 2>&1; then
  groupadd --system "$group" || fail "Could not create the group $group."
  done="group $done"
fi
if ! id -u "$account" >/dev/null 2>&1; then
  if [ ! -d "$home" ]; then
    mkdir -p "$home" || fail "Could not create $home."
    done="home $done"
  fi
  nologin=$(command -v nologin || echo /usr/sbin/nologin)
  useradd --system --gid "$group" --home-dir "$home" --no-create-home --shell "$nologin" "$account" \\
    || fail "Could not create the account $account."
  done="user $done"
  # A home kept from an earlier activation goes to the new account.
  chown -R "$account:$group" "$home" && chmod 700 "$home" || fail "Could not give $home to $account."
fi
# A home made now starts a new note, whatever an older one said.
case " $done " in *" home "*) rm -f "$homeowner" ;; esac
if [ ! -e "$homeowner" ]; then
  printf '%s\\n' "$owner" >"$homeowner" || fail "Could not note whose bots $home serves."
  done="marker $done"
fi
if [ ! -d "$home/work" ]; then
  runuser -u "$account" -- mkdir -m 700 "$home/work" || fail "Could not make the bots' work folder."
fi
if [ "$same" = no ]; then
  # A rule from an earlier Yunoo comes back if this one can't go in.
  if [ -e "$rule" ]; then
    kept=$(mktemp) && cp -p "$rule" "$kept" || fail "Could not keep the current sudo rule."
  fi
  tmp=$(mktemp) || fail "Could not write the sudo rule."
  printf '%s\\n' "$wanted" >"$tmp"
  visudo -cf "$tmp" >/dev/null || fail "The sudo rule did not pass visudo."
  install -m 0440 -o root -g root "$tmp" "$rule" || fail "Could not install the sudo rule."
  done="rule $done"
fi
systemd=no
if [ -d /run/systemd/system ] && command -v loginctl >/dev/null 2>&1; then
  if [ ! -e "/var/lib/systemd/linger/$account" ]; then
    loginctl enable-linger "$account" || fail "Could not start a systemd manager for $account."
    done="linger $done"
  fi
  # Lingering starts the manager in the background: the first bot must not wait for it.
  systemctl start "user@$(id -u "$account").service" 2>/dev/null
  systemd=yes
fi
[ -z "$kept" ] || rm -f "$kept"
echo "systemd=$systemd"
`;
