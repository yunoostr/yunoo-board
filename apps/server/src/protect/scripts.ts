// The shell scripts protection runs, as root and as the bots' account. No imports: the Linux
// trial (scripts/protect-trial) writes them out with plain node.

/** The account bots run under, and the group it shares projects through. */
export const BOTS_ACCOUNT = "yunoo-bots";
const BOTS_GROUP = "yunoo-work";
/**
 * Runs as the bots' account, from sudo: `$1` names the run, `$2` says whether the account has a
 * systemd manager, `$3` is the PATH. With systemd, the run is a scope of that manager, which a
 * stop empties whatever its processes did; without, each process carries the run's name.
 */
export const BOT_LAUNCH_SCRIPT = [
  "umask 002",
  'YUNOO_BOT_RUN="$1"; export YUNOO_BOT_RUN',
  'PATH="$3"; export PATH',
  'if [ "$2" = systemd ]; then',
  '  XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR',
  "  shift 3",
  '  exec systemd-run --user --scope --quiet --collect --property=TimeoutStopSec=10s --unit="$YUNOO_BOT_RUN" -- "$@"',
  "fi",
  "shift 3",
  'exec "$@"',
].join("\n");

/**
 * Runs as the bots' account: kills every process of the runs whose name starts with `$1`, in
 * their systemd scopes and, by the name each process carries, outside them. A process that
 * cleared its environment outside a scope escapes this; turning protection off kills it.
 */
export const BOT_STOP_SCRIPT = [
  'run="$1"',
  'if [ "$2" = systemd ]; then',
  '  XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR',
  '  systemctl --user kill --signal=SIGKILL -- "$run*" 2>/dev/null',
  '  systemctl --user stop -- "$run*" 2>/dev/null',
  "fi",
  "for dir in /proc/[0-9]*; do",
  '  if { tr "\\000" "\\n" <"$dir/environ"; } 2>/dev/null | grep -q "^YUNOO_BOT_RUN=$run"; then',
  '    kill -KILL "${dir#/proc/}" 2>/dev/null',
  "  fi",
  "done",
  "exit 0",
].join("\n");

/** Where the bots' account keeps its files; kept when protection goes off, so nothing is lost. */
export const BOTS_HOME = "/var/lib/yunoo-bots";
const SUDO_RULE = "/etc/sudoers.d/yunoo-protect";

/**
 * Run as root by `yunoo protect`, `$1` on or off, `$2` the owner. On makes the account, its group,
 * a sudo rule letting only the owner act as it (never as root) and its systemd manager, undoing
 * each step when a later one fails; it prints `systemd=yes|no`. Off undoes all but its files.
 */
export const ROOT_SCRIPT = `set -u
action="$1"
owner="$2"
account=${BOTS_ACCOUNT}
group=${BOTS_GROUP}
home=${BOTS_HOME}
rule=${SUDO_RULE}
done=""
undo() {
  for step in $done; do
    case "$step" in
      linger) loginctl disable-linger "$account" 2>/dev/null ;;
      rule) rm -f "$rule" ;;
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
if [ "$action" = off ]; then
  if id -u "$account" >/dev/null 2>&1; then
    pkill -KILL -u "$account" 2>/dev/null
    if command -v loginctl >/dev/null 2>&1; then
      loginctl disable-linger "$account" 2>/dev/null
      loginctl terminate-user "$account" 2>/dev/null
    fi
    userdel "$account" || { echo "Could not remove the account $account." >&2; exit 1; }
  fi
  rm -f "$rule"
  if getent group "$group" >/dev/null 2>&1; then groupdel "$group" 2>/dev/null; fi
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
tmp=$(mktemp) || fail "Could not write the sudo rule."
printf '%s\\n' "Defaults>$account !requiretty, !use_pty" "$owner ALL=($account) NOPASSWD: ALL" >"$tmp"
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
systemd=no
if [ -d /run/systemd/system ] && command -v loginctl >/dev/null 2>&1; then
  loginctl enable-linger "$account" || fail "Could not start a systemd manager for $account."
  done="linger $done"
  # Lingering starts the manager in the background: the first bot must not wait for it.
  systemctl start "user@$(id -u "$account").service" 2>/dev/null
  systemd=yes
fi
echo "systemd=$systemd"
`;
