// The shell scripts protection runs, as root and as the bots' account. No imports: the Linux
// trial (scripts/protect-trial) writes them out with plain node.

/** The account bots run under, and the group it shares projects through. */
export const BOTS_ACCOUNT = "yunoo-bots";
const BOTS_GROUP = "yunoo-work";
/** Where the bots' account keeps its files; kept when protection goes off, so nothing is lost. */
export const BOTS_HOME = "/var/lib/yunoo-bots";
/** Under the bots' home: each run's files, such as settings that hold secrets. */
const RUNS_DIR = ".yunoo-runs";
/** An argument the launch script replaces with a file of the bots' account holding a value it got. */
export const BOT_FILE_ARG = "@yunoo-bot-file-";
export const BOT_FILE_SLOTS = 3;
/**
 * The descriptor the server writes the agent's variables and file values to, as `yunoo_env_NAME=`
 * and `yunoo_file_N=` shell assignments: sudo writes down its arguments and the variables it
 * passes, never what a descriptor carries. `sudo -C` keeps it open.
 */
export const BOT_INPUT_FD = 5;

/**
 * As the bots' account, from sudo: `$1` the run, `$2` systemd or plain, `$3` the PATH, `$4` the
 * variables the agent gets, valued on BOT_INPUT_FD; no terminal, no other variable. A systemd run
 * is a scope a stop empties; a plain one marks each process with the run's name.
 */
export const BOT_LAUNCH_SCRIPT = `umask 002
run="$1"
mode="$2"
PATH="$3"
names="$4"
shift 4
if ( : <&${BOT_INPUT_FD} ) 2>/dev/null; then
  eval "$(cat <&${BOT_INPUT_FD})"
  exec ${BOT_INPUT_FD}<&-
fi
if ( : </dev/tty ) 2>/dev/null; then
  echo "A bot's agent can't start with a terminal." >&2
  exit 1
fi
files="$HOME/${RUNS_DIR}/$run"
count=$#
for arg do
  shift
  case "$arg" in
    ${BOT_FILE_ARG}[1-${BOT_FILE_SLOTS}])
      slot=\${arg#${BOT_FILE_ARG}}
      eval "value=\\\${yunoo_file_$slot-}"
      (umask 077 && mkdir -p "$files" && printf '%s' "$value" >"$files/$slot") || exit 1
      arg="$files/$slot"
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
 * Runs as the bots' account: kills every process of the runs whose name starts with `$1`, in
 * their systemd scopes and, by the name each process carries, outside them, then deletes their
 * files. A process that cleared its environment outside a scope escapes this; turning protection
 * off kills it.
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
exit 0
`;

const SUDO_RULE = "/etc/sudoers.d/yunoo-protect";

/**
 * As root, `$1` on or off, `$2` the owner, `$3` `delete` to erase the bots' files on off. A failure
 * undoes only this run's steps; on prints `systemd=yes|no`. Off signs the account out of Claude
 * Code, Codex and GitHub, then removes it. Never touches the owner's files.
 */
export const ROOT_SCRIPT = `set -u
action="$1"
owner="$2"
erase="\${3-}"
account=${BOTS_ACCOUNT}
group=${BOTS_GROUP}
home=${BOTS_HOME}
rule=${SUDO_RULE}
done=""
kept=""
undo() {
  for step in $done; do
    case "$step" in
      linger) loginctl disable-linger "$account" 2>/dev/null ;;
      rule) if [ -n "$kept" ]; then mv -f "$kept" "$rule"; else rm -f "$rule"; fi ;;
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
id -u "$owner" >/dev/null 2>&1 || fail "There is no account named $owner."
if command -v flock >/dev/null 2>&1; then
  exec 9>/run/yunoo-protect.lock && flock -n 9 || fail "Protection is changing from another command: try again when it ends."
fi
wanted=$(printf '%s\\n' "Defaults>$account !requiretty, !use_pty, closefrom_override" "$owner ALL=($account) NOPASSWD: ALL")
same=no
if [ -e "$rule" ]; then
  other=$(sed -n 's/^\\([^ ]*\\) ALL=.*/\\1/p' "$rule" | head -n 1)
  if [ "$other" != "$owner" ]; then
    fail "Protection is on for \${other:-another account} on this machine. Turn it off from that account first."
  fi
  [ "$(cat "$rule")" = "$wanted" ] && same=yes
fi
if [ "$action" = off ]; then
  if id -u "$account" >/dev/null 2>&1; then
    pkill -KILL -u "$account" 2>/dev/null
    # As the account, so a link it made can't point a deletion elsewhere.
    runuser -u "$account" -- rm -rf -- "$home/.claude/.credentials.json" "$home/.codex/auth.json" \\
      "$home/.config/gh/hosts.yml" "$home/.git-credentials" "$home/.yunoo-runs" 2>/dev/null
    if command -v loginctl >/dev/null 2>&1; then
      loginctl disable-linger "$account" 2>/dev/null
      loginctl terminate-user "$account" 2>/dev/null
    fi
    userdel "$account" || { echo "Could not remove the account $account." >&2; exit 1; }
  fi
  rm -f "$rule"
  if getent group "$group" >/dev/null 2>&1; then groupdel "$group" 2>/dev/null; fi
  if [ "$erase" = delete ]; then rm -rf "$home"; fi
  exit 0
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
if [ "$same" = no ]; then
  # A rule from an earlier Yunoo comes back if this one can't go in.
  if [ -e "$rule" ]; then
    kept=$(mktemp) && cp -p "$rule" "$kept" || fail "Could not keep the current sudo rule."
  fi
  tmp=$(mktemp) || fail "Could not write the sudo rule."
  printf '%s\\n' "$wanted" >"$tmp"
  if ! visudo -cf "$tmp" >/dev/null; then
    rm -f "$tmp"
    fail "The sudo rule did not pass visudo."
  fi
  if ! install -m 0440 -o root -g root "$tmp" "$rule"; then
    rm -f "$tmp"
    fail "Could not install the sudo rule."
  fi
  rm -f "$tmp"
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
