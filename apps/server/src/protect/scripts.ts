// The shell scripts protection runs, as root and as the bots' account. No package here: the trials
// (scripts/protect-trial) write them out with plain node.
import {
  MAC_COMMANDS,
  MAC_OPEN_FILE,
  MAC_ROOT_COMMANDS,
  MAC_RUNS,
  MAC_TAR_FLAGS,
  MAC_TIMEOUT,
} from "./macCommands.ts";
import { MAC_JOB_FILE, macJob, PERL } from "./macLaunch.ts";
import { WIN_ALL, WIN_ROOT, WIN_SCRIPTS } from "./winLaunch.ts";

// oxlint-disable-next-line yunoo/no-global-process-runtime -- Plain node writes these scripts too.
export const onMac = process.platform === "darwin";
// oxlint-disable-next-line yunoo/no-global-process-runtime -- Plain node writes these scripts too.
export const onWindows = process.platform === "win32";
/** A script as this system runs it: written for Linux, with what macOS lacks put before it. */
const here = (script: string) => (onMac ? `${MAC_COMMANDS}${script}` : script);
/** What only a system with systemd does. */
const withSystemd = (script: string) => (onMac ? "" : script);
/** A script the bots' service on Windows does by itself, under this name. */
const orService = (name: string, script: string) => (onWindows ? name : script);

/** Before what a `tar` run outside these scripts is asked: the files alone, as the scripts take them. */
export const TAR_FILES_ALONE: ReadonlyArray<string> = onMac ? MAC_TAR_FLAGS : [];

/** The account bots run under, and the group it shares projects through. */
export const BOTS_ACCOUNT = "yunoo-bots";
export const BOTS_GROUP = "yunoo-work";
/** Where the bots' account keeps its files; kept when protection goes off, so nothing is lost. */
export const BOTS_HOME = onWindows
  ? `${WIN_ROOT}/home`
  : onMac
    ? "/private/var/yunoo-bots"
    : "/var/lib/yunoo-bots";
/** Where the bots keep their own copies of the owner's repositories; theirs alone. */
export const BOTS_WORK = `${BOTS_HOME}/work`;
/** Where each bot's main chat works under protection: `<server>/<bot>`; theirs alone. */
export const BOTS_CHATS = `${BOTS_HOME}/chats`;
/**
 * What the server gives the bots to read (instructions, memory, skills), out of their home: the
 * owner's to write, their group's to read. `<server>/bots-dir` names that server's bots folder.
 */
export const BOTS_GIVEN = `${BOTS_HOME}.given`;
/**
 * The agents bots run, theirs apart from the owner's: `<agent>/<version>/…`, and the version they
 * start now as the link `<agent>/current`. The owner's to write, their group's to read and run.
 */
export const BOTS_AGENTS = `${BOTS_HOME}.agents`;
/** Each agent's program in its version's folder. */
export const AGENT_PROGRAMS = onWindows
  ? ({ claude: "claude.exe", codex: "bin/codex.exe" } as const)
  : ({ claude: "claude", codex: "bin/codex" } as const);
export type BotsAgent = keyof typeof AGENT_PROGRAMS;
/** What a protected bot's agent starts from: the launch script goes on from the version itself. */
export const agentProgram = (agent: BotsAgent) =>
  `${BOTS_AGENTS}/${agent}/current/${AGENT_PROGRAMS[agent]}`;
/** A long-lived token given instead of a sign-in, in the bots' home: only Claude Code takes one. */
const CLAUDE_TOKEN = ".claude/yunoo-oauth-token";
/** The files that change as each agent signs in or out. */
const SIGN_IN_FILES: Readonly<Record<BotsAgent, ReadonlyArray<string>>> = {
  claude: [".claude/.credentials.json", CLAUDE_TOKEN],
  codex: [".codex/auth.json"],
};
/** Where root alone keeps the bots' sign-ins while protection is off. */
const BOTS_SIGN_INS = `${BOTS_HOME}.signins`;
/** Windows writes one path in several ways: slashes either way, any case. */
const asWritten = (folder: string) =>
  onWindows
    ? folder
        .replace(/^\\\\\?\\/, "")
        .replaceAll("\\", "/")
        .toLowerCase()
    : folder;
export const inBotsHome = (folder: string) => {
  const at = asWritten(folder);
  const home = asWritten(BOTS_HOME);
  return at === home || at.startsWith(`${home}/`);
};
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

/** Where the programs bots may use are, theirs and the machine's; never the owner's own PATH. */
// On Windows the service knows the machine's own.
export const BOTS_PATH = onWindows
  ? ""
  : `${onMac ? "/opt/homebrew/bin:" : ""}/usr/local/bin:/usr/bin:/bin`;
const TIMEOUT = onMac ? MAC_TIMEOUT : "timeout";

const NOT_GITHUB = `Bots can push and fetch only at github.com, written as such. This address is elsewhere, or is a short name from the SSH settings of the owner, which bots cannot read. The owner pushes it, or sets the address to https://github.com/<owner>/<repository>.`;
const NO_GITHUB = `The bots have no sign-in to GitHub that works. The owner gives it with: yunoo protect login github`;

/** In the bots' home, next to gh's own files: the name and address of their commits. */
const GITHUB_IDENTITY = ".config/gh/yunoo-identity";
/**
 * Git's settings for a bot's agent, in the machine's place so that a project's own win: github.com
 * by https whatever the address says, with gh giving the key each time git needs it, so none is
 * kept in a run or a cache.
 */
export const BOT_GITCONFIG = `[include]
	path = ${onWindows ? "@GIT@" : ""}/etc/gitconfig
[url "https://github.com/"]
	insteadOf = git@github.com:
	insteadOf = ssh://git@github.com/
[ssh]
	variant = ssh
[core]
	sshCommand = "refuse() { echo '${NOT_GITHUB}' >&2; exit 1; }; refuse"
${onWindows ? "\tlongpaths = true\n\tsymlinks = false\n" : ""}[credential]
${onWindows ? "\thelper =\n" : ""}	helper = "!refuse() { [ $1 != get ] || echo '${NOT_GITHUB}' >&2; }; refuse"
[credential "https://github.com"]
	helper =
	helper = "!give() { [ $1 = get ] || return 0; ${onWindows ? "" : `PATH=$PATH:${BOTS_PATH} `}gh auth git-credential get 2>/dev/null || echo '${NO_GITHUB}' >&2; }; give"
[include]
	path = ~/${GITHUB_IDENTITY}
`;

/**
 * As the bots' account, from sudo: `$1` the run, `$2` systemd or plain, `$3` the PATH, `$4` the
 * variables the agent gets, valued on BOT_INPUT_FD, as is `yunoo_cwd`, a folder of theirs the
 * owner can't enter; no terminal, no other variable. A systemd run is a scope a stop empties; a
 * plain one marks each process with the run's name.
 */
const LAUNCH = `umask 002
run="$1"
mode="$2"
PATH="$3"
names="$4"
# The version itself, not the link to it: an update while the agent runs changes nothing for it.
agent=$(realpath -e -- "$5") || { echo "The bots' agent $5 is missing: run yunoo protect again." >&2; exit 1; }
shift 5
set -- "$agent" "$@"
# Read by the agent's own process: a value among arguments shows in the machine's process list.
if [ -z "\${yunoo_signing_in-}" ] && [ "\${agent##*/}" = claude ] && [ -f "$HOME/${CLAUDE_TOKEN}" ]; then
  set -- /bin/sh -c 'CLAUDE_CODE_OAUTH_TOKEN=$(cat "$1") || exit 1
export CLAUDE_CODE_OAUTH_TOKEN
shift
exec "$@"' yunoo-agent "$HOME/${CLAUDE_TOKEN}" "$@"
fi
[ -z "\${yunoo_limit-}" ] || set -- ${TIMEOUT} "$yunoo_limit" "$@"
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
gitconfig="$HOME/.config/yunoo/gitconfig"
(
  umask 077
  mkdir -p "\${gitconfig%/*}" && cat >"$gitconfig.$$" <<'YUNOO_GITCONFIG' && mv -f "$gitconfig.$$" "$gitconfig"
${BOT_GITCONFIG}YUNOO_GITCONFIG
)
set -- "$@" "HOME=$HOME" "USER=$(id -un)" "LOGNAME=$(id -un)" "SHELL=$shell" "PATH=$PATH" "GIT_CONFIG_SYSTEM=$gitconfig" "YUNOO_BOT_RUN=$run"
for name in $names; do
  case "$name" in '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;; esac
  eval "isset=\\\${yunoo_env_$name+x}"
  [ -n "$isset" ] && eval "set -- \\"\\$@\\" \\"$name=\\\${yunoo_env_$name}\\""
done
${withSystemd(`if [ "$mode" = systemd ]; then
  set -- "$@" "XDG_RUNTIME_DIR=/run/user/$(id -u)" systemd-run --user --scope --quiet --collect \\
    --property=TimeoutStopSec=10s --unit="$run" --
fi
`)}while [ "$count" -gt 0 ]; do
  arg="$1"
  shift
  set -- "$@" "$arg"
  count=$((count - 1))
done
exec env -i "$@"
`;
export const BOT_LAUNCH_SCRIPT = orService(WIN_SCRIPTS.launch, here(LAUNCH));

/**
 * As the bots' account, from sudo: a program of an agent's that signs it in or out, with the
 * arguments BOT_LAUNCH_SCRIPT takes. It starts from their home, opens no browser, and never uses a
 * token given earlier.
 */
export const BOT_SIGN_IN_SCRIPT = orService(
  WIN_SCRIPTS.signIn,
  here(`cd || exit 1
yunoo_signing_in=1
yunoo_env_BROWSER=true
yunoo_env_DISABLE_AUTOUPDATER=1
${LAUNCH}`),
);

/**
 * As the bots' account: prints a line that changes with the sign-in files of the agent `$1`, then
 * runs what follows as BOT_LAUNCH_SCRIPT does, for half a minute at most: whether it is signed in.
 */
export const BOT_SIGN_IN_STATE_SCRIPT = orService(
  WIN_SCRIPTS.signInState,
  here(`cd || exit 1
case "$1" in
${Object.entries(SIGN_IN_FILES)
  .map(
    ([agent, files]) =>
      `  ${agent}) stamp=$(stat -c "%n %i %Y %s" ${files.join(" ")} 2>/dev/null) ;;`,
  )
  .join("\n")}
esac
printf '%s\\n' "$stamp" | tr '\\n' ' '
echo
shift
yunoo_env_DISABLE_AUTOUPDATER=1
yunoo_limit=30
${LAUNCH}`),
);

/** As the bots' account: keeps the token on the standard input, or without `$1` forgets it. */
export const BOT_TOKEN_SCRIPT = `cd || exit 1
if [ -z "\${1-}" ]; then rm -f ${CLAUDE_TOKEN}; exit; fi
umask 077
mkdir -p .claude && cat >${CLAUDE_TOKEN}.new && mv -f ${CLAUDE_TOKEN}.new ${CLAUDE_TOKEN}`;

/**
 * As the bots' account: their one sign-in to GitHub, kept by gh. `$1` what to do, `$2` the PATH; the
 * last line says how it went, as `makeGitHubAuth` and `signOutOfGitHub` read it. `given <key>` is a
 * sign-in's new key; `logout` has gh revoke the one there, `forget` only deletes it.
 */
export const BOT_GITHUB_SCRIPT = `cd || exit 1
umask 077
PATH="$2"
identity=${GITHUB_IDENTITY}
# Without gh there is no key of its either, once its file is gone.
gh=$(command -v gh) || { [ "$1" = key ] && [ ! -e .config/gh/hosts.yml ] && echo out || echo missing; exit 0; }
limit=20
# Nothing of whoever called reaches gh: a key in its variables would stand in for the bots'.
hub() {
  env -i HOME="$HOME" PATH="$PATH" YUNOO_BOT_RUN="\${YUNOO_BOT_RUN-}" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1 \\
    NO_COLOR=1 BROWSER=true ${onMac ? TIMEOUT : "timeout -k 2"} "$limit" "$gh" "$@"
}
knows() { hub auth "$1" --help 2>/dev/null | grep -q -e "$2"; }
key() { hub auth token --hostname github.com 2>/dev/null; }
forget() {
  rm -f "$identity"
  knows logout --no-revoke && set -- --no-revoke
  hub auth logout --hostname github.com "$@" >/dev/null 2>&1
  [ -z "$(key)" ] || rm -f .config/gh/hosts.yml
}
# Notes the account's public name and its noreply address for commits, as it finds them.
state() {
  [ -n "$(key)" ] || { echo out; return; }
  if ! said=$(hub api --hostname github.com user --jq '.login, (.id | tostring), (.name // "")' 2>&1); then
    case "$said" in *"HTTP 401"*) echo refused ;; *) echo silent ;; esac
    return
  fi
  { read -r login; read -r id; read -r name; } <<EOF
$said
EOF
  case "$login" in '' | *[!A-Za-z0-9_-]*) echo silent; return ;; esac
  case "$id" in '' | *[!0-9]*) echo silent; return ;; esac
  rm -f "$identity.$$"
  git config --file "$identity.$$" user.name "\${name:-$login}" &&
    git config --file "$identity.$$" user.email "$id+$login@users.noreply.github.com" &&
    mv -f "$identity.$$" "$identity"
  echo "in $login"
}
case "$1" in
  state) state ;;
  web | token)
    exec 9>.yunoo-github.lock
    flock -n 9 || { echo busy; exit 0; }
    knows logout --no-revoke || { echo old; exit 0; }
    now=$(state)
    case "$now" in
      "in "*) echo "already \${now#in }"; exit 0 ;;
      silent) echo silent; exit 0 ;;
      refused) forget ;;
    esac
    limit=900
    if [ "$1" = token ]; then
      set -- --with-token
    else
      set -- --web --skip-ssh-key
      # One key that lasts, not a pair to renew: revoking it leaves nothing.
      knows login --no-expiring && set -- "$@" --no-expiring
    fi
    hub auth login --hostname github.com --git-protocol https --insecure-storage "$@" || { echo failed; exit 0; }
    limit=20
    echo "given $(key)"
    state
    ;;
  key) key=$(key); [ -n "$key" ] && echo "key $key" || echo out ;;
  logout) hub auth logout --hostname github.com >/dev/null 2>&1; forget; [ -z "$(key)" ] && echo out ;;
  forget) forget; [ -z "$(key)" ] && echo out ;;
esac
exit 0
`;

/** Kills the processes of the runs whose name starts with `$run`. */
const KILL_RUNS = onMac
  ? `${MAC_RUNS} | while read -r pid name; do
  case "$name" in "$run"*) kill -KILL "$pid" 2>/dev/null ;; esac
done
`
  : `if [ "$2" = systemd ]; then
  XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR
  systemctl --user kill --signal=SIGKILL -- "$run*" 2>/dev/null
  systemctl --user stop -- "$run*" 2>/dev/null
fi
for dir in /proc/[0-9]*; do
  if { tr "\\000" "\\n" <"$dir/environ"; } 2>/dev/null | grep -q "^YUNOO_BOT_RUN=$run"; then
    kill -KILL "\${dir#/proc/}" 2>/dev/null
  fi
done
`;
/** Prints the names of the runs with a process left. */
const LIVE_RUNS = onMac
  ? `  ${MAC_RUNS} | cut -d" " -f2
`
  : `  for dir in /proc/[0-9]*; do
    { tr "\\000" "\\n" <"$dir/environ"; } 2>/dev/null | sed -n "s/^YUNOO_BOT_RUN=//p"
  done
  [ "$2" = systemd ] && systemctl --user list-units --type=scope --state=active --no-legend --plain \\
    "yunoo-bot-*" 2>/dev/null | cut -d" " -f1
`;

/**
 * As the bots' account: kills the runs whose name starts with `$1` (scopes, then marked
 * processes) and deletes their files, and those of any run older than a minute with no process
 * left, whichever server started it.
 */
export const BOT_STOP_SCRIPT = orService(
  WIN_SCRIPTS.stop,
  here(`run="$1"
case "$run" in '' | */* | .*) exit 2 ;; esac
${KILL_RUNS}rm -rf "$HOME/${RUNS_DIR}/$run"*
# The runs still alive, noted once: by the name their processes carry, and their active scopes.
live=$(
${LIVE_RUNS})
for left in "$HOME/${RUNS_DIR}"/yunoo-bot-*.scope; do
  name=\${left##*/}
  case "$name" in *[!A-Za-z0-9.-]*) continue ;; esac
  [ -d "$left" ] && [ -n "$(find "$left" -maxdepth 0 -mmin +1)" ] || continue
  printf '%s\\n' "$live" | grep -qxF "$name" || rm -rf -- "$left"
done
exit 0
`),
);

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
exec env ${onWindows ? "" : `-i HOME="$HOME" USER="$(id -un)" PATH=${BOTS_PATH} `}LANGUAGE=C LC_ALL=C "$@"
`;

/** `$copy` and `$path`: the bots' copy `$1` and a task's worktree `$2` of it. */
const COPY_AND_WORKTREE = `copy="$1"
path="$2"
case "$copy$path" in *..*) exit 2 ;; esac
case "$copy" in "${BOTS_WORK}"/*.git) ;; *) exit 2 ;; esac
case "$path" in "\${copy%.git}-tasks"/?*) ;; *) exit 2 ;; esac`;

/**
 * As the bots' account: a worktree of the bots' copy `$1` at `$2`, both under BOTS_WORK, on a new
 * branch `$3` from `$4`: a commit's full hash, or the owner's branch as last brought in. Exits 3
 * when that branch is there already. A failure or a stop halfway leaves neither folder nor branch.
 */
export const BOT_WORKTREE_SCRIPT = `umask 077
${COPY_AND_WORKTREE}
git -C "$copy" show-ref --verify --quiet "refs/heads/$3" && exit 3
[ ! -e "$path" ] || exit 1
stopped=
trap 'stopped=1' TERM INT HUP
start="refs/remotes/owner/$4"
case "$4" in *[!0-9a-f]*) ;; *) [ "\${#4}" -ge 40 ] && start="$4" ;; esac
git -C "$copy" worktree add --quiet -b "$3" "$path" "$start" && [ -z "$stopped" ] && exit 0
rm -rf -- "$path"
git -C "$copy" worktree prune
git -C "$copy" branch --quiet -D "$3" 2>/dev/null
exit 1
`;

/** As the bots' account: removes the worktree `$2` of the copy `$1`, and the branch it is on. */
export const BOT_WORKTREE_REMOVE_SCRIPT = `${COPY_AND_WORKTREE}
[ -d "$path" ] || exit 0
branch=$(git -C "$path" symbolic-ref --quiet --short HEAD)
rm -rf -- "$path" || exit 1
git -C "$copy" worktree prune || exit 1
[ -z "$branch" ] || git -C "$copy" branch --quiet -D "$branch"
`;

/** As the bots' account: the commit `$2` names in `$1`, a copy or worktree under BOTS_WORK; nothing when it has none. */
export const BOT_COMMIT_SCRIPT = `case "$1" in *..*) exit 2 ;; "${BOTS_WORK}"/*) ;; *) exit 2 ;; esac
[ -d "$1" ] || exit 0
git -C "$1" rev-parse -q --verify "$2^{commit}" 2>/dev/null
exit 0
`;

const quoted = (script: string) => `'${script.replaceAll("'", `'\\''`)}'`;

/**
 * As the bots' account: fills the main chat folder `$1` from the owner's, a tar on stdin, once per
 * activation `$2`, and again once `<folder>.returned` says an off brought it back. Without the date
 * `$3` it only looks: exits 3 when the files must come. A folder already there that differs is set
 * aside whole as `<folder>.aside-<$3>`, with its mark if it has one: without, off brings it back.
 */
export const BOT_CHAT_SCRIPT = here(`umask 077
chat="$1"
since="$2"
stamp="$3"
case "$chat" in *..*) exit 2 ;; "${BOTS_CHATS}"/*/*) ;; *) exit 2 ;; esac
[ -d "$chat" ] && [ ! -L "$chat" ] && [ "$(cat "$chat.since" 2>/dev/null)" = "$since" ] && [ ! -e "$chat.returned" ] && exit 0
case "$stamp" in '') exit 3 ;; *[!0-9TZ]*) exit 2 ;; esac
fresh="$chat.new"
rm -rf "$fresh"
mkdir -p "$fresh" || exit 1
tar --no-same-owner -xf - -C "$fresh" || exit 1
if [ -e "$chat" ] || [ -L "$chat" ]; then
  if diff -r --no-dereference "$chat" "$fresh" >/dev/null 2>&1; then
    rm -rf "$chat" || exit 1
  else
    [ ! -e "$chat.aside-$stamp" ] && mv "$chat" "$chat.aside-$stamp" || exit 1
    if [ -e "$chat.returned" ]; then mv -f "$chat.returned" "$chat.aside-$stamp.returned" || exit 1; fi
  fi
fi
rm -f "$chat.returned"
mv "$fresh" "$chat" && printf '%s\\n' "$since" >"$chat.since"
`);

/**
 * What never comes back from a bot's chat folder to the owner's, as find's tests: what a program
 * run there by the owner would obey by itself. Hidden files (git's, the shell's, editors' and
 * agents' settings), a `HEAD`, and agents' and their runtimes' instructions and settings.
 */
// Where names differ by more than case, macOS still takes these letters for an s, a k and "fi".
const NEVER_BACK = `-name ".*" -o ${onWindows ? "-iname HEAD" : onMac ? `-iname HEAD ${["ſ", "\u212a", "ﬁ"].map((letter) => `-o -name "*${letter}*"`).join(" ")}` : "-name HEAD"} ${[
  "AGENT.md",
  "AGENTS.md",
  "AGENTS.*.md",
  "bunfig.toml",
  "CLAUDE.md",
  "CLAUDE.*.md",
  "CONTEXT.md",
  "crush.json",
  "CRUSH.md",
  "GEMINI.md",
  "opencode.json",
  "opencode.jsonc",
  "QWEN.md",
]
  .map((name) => `-o -iname "${name}"`)
  .join(" ")}`;

/** The same, and every folder that holds a `HEAD`: a repository stays whole where it is. */
const STAYS_THERE = `\\( ${NEVER_BACK} -o -type d -exec test -e {}/HEAD -o -L {}/HEAD \\; \\) -prune`;

/** As the bots, in their chat folder `$1`: how many entries STAYS_THERE or their type keeps there. */
export const CHAT_STAYS = here(`[ "$(realpath -e -- "$1")" = "$1" ] && cd -- "$1" || exit 1
if [ -e HEAD ] || [ -L HEAD ]; then echo all; exit 0; fi
find . -mindepth 1 ${STAYS_THERE} -print0 -o ! -type d ! -type f -print0 | tr -dc '\\000' | wc -c`);

/**
 * As the bots: their chat folder `$1`'s plain files, as a tar, or their names alone when `$2` is
 * `names`. A link is never followed.
 */
export const CHAT_SEND =
  here(`[ "$(realpath -e -- "$1")" = "$1" ] && cd -- "$1" && chmod -R u+rwX . || exit 1
list() {
  [ -e HEAD ] || [ -L HEAD ] || find . -mindepth 1 ${STAYS_THERE} -o -type f -print0
}
if [ "\${2-}" = names ]; then
  list
else
  list | tar --null --no-recursion ${onMac ? "" : "--hard-dereference --mode=0600 "}-cf - -T -
fi`);

/** Whether the owner's `$chat`, or a folder in it on the way to the file `$1`, holds a `$2`. */
const UNDER = `under() {
  at="$chat"
  left="$1"
  while :; do
    if [ -e "$at/$2" ] || [ -L "$at/$2" ]; then return 0; fi
    case "$left" in */*) ;; *) return 1 ;; esac
    at="$at/\${left%%/*}"
    left="\${left#*/}"
  done
}`;

/** As the owner: how many of the files named on stdin their chat folder `$1` can't take. */
export const CHAT_HELD = here(`export chat="$1"
xargs -0r sh -c '${UNDER}
for file do
  if under "\${file#./}" HEAD; then printf x; fi
done' yunoo-held | wc -c`);

/** What tar there can't do as it sends: each file for itself, that nobody can start. */
const MADE_PLAIN = onMac
  ? `find . -type f -links +1 -exec sh -c 'for file do cp -- "$file" "$file.one" && mv -f -- "$file.one" "$file" || exit 1; done' yunoo-one {} + || exit 1
find . -type f -exec chmod 600 {} + || exit 1
`
  : "";

/**
 * As the owner: takes that tar into the bot's own chat folder `$1`, dated `$2`, after checking
 * again what it got. A repository of the owner's is left as it is. A new file goes under its name;
 * for one that differs, the owner's is kept beside as `<name>.before-<$2>` (`-2` if taken).
 */
// Under `from-protection-<$2>`, printed as `apart=<folder>`: a file whose place is a link or a
// folder, or which a program started there could take for its own; all of them when `$3` is `aside`.
export const CHAT_RECEIVE = here(`umask 077
chat="$1"
stamp="$2"
aside="\${3-}"
[ -e "$chat" ] || [ -L "$chat" ] || mkdir -- "$chat" || exit 1
[ "$(realpath -e -- "$chat")" = "$(realpath -e -- "\${chat%/*}")/chat" ] || exit 1
fresh=$(mktemp -d "\${chat%/*}/chat.back.XXXXXX") || exit 1
trap 'rm -rf "$fresh"' EXIT
tar --no-same-owner --no-same-permissions -xf - -C "$fresh" || exit 1
cd "$fresh" || exit 1
${MADE_PLAIN}[ -z "$(find . -mindepth 1 \\( ${NEVER_BACK} -o ! -type d ! -type f \\) -print | head -n 1)" ] || exit 1
export chat stamp aside
find . -type f -exec sh -c '
  ${UNDER}
  # The folder a file goes in, made as needed; fails when a link or a file is on the way.
  into() {
    at="$1"
    left="$2"
    while :; do
      case "$left" in */*) ;; *) return 0 ;; esac
      at="$at/\${left%%/*}"
      left="\${left#*/}"
      [ -L "$at" ] && return 1
      [ -d "$at" ] || mkdir "$at" 2>/dev/null || return 1
    done
  }
  # Whether the file $1 can go under its own name. Programs look for their code and their
  # settings in the folder they start in, which is the chat for its agent.
  fits() {
    [ -z "$aside" ] || return 1
    case "${onMac || onWindows ? '$(printf %s "$1" | tr A-Z a-z)' : "$1"}" in
      */*/*) ;;
      */__init__.*) return 1 ;;
      */*) ;;
      package.json | *.py | *.pyc | *.so) return 1 ;;
    esac
    under "$1" .git && return 1
    into "$chat" "$1" || return 1
    [ ! -L "$chat/$1" ] && { [ ! -e "$chat/$1" ] || [ -f "$chat/$1" ]; }
  }
  bad=0
  for file do
    name="\${file#./}"
    under "$name" HEAD && continue
    [ -f "$chat/$name" ] && cmp -s "$file" "$chat/$name" && continue
    root="$chat"
    if ! fits "$name"; then
      root="$chat/from-protection-$stamp"
      [ ! -L "$root" ] && mkdir -p "$root" && into "$root" "$name" || { bad=1; continue; }
    fi
    to="$root/$name"
    if [ -e "$to" ]; then
      cmp -s "$file" "$to" && continue
      # A long name is cut, for the date to fit.
      base="\${to##*/}"
      if [ "$(printf %s "$base" | wc -c)" -gt 200 ]; then
        base=$(printf %s "$base" | head -c 200 | LC_ALL=C tr -d "\\200-\\377")
        [ -n "$base" ] || base=file
      fi
      kept="\${to%/*}/$base.before-$stamp"
      # Its two names for a moment, so a stop in between loses neither version.
      old="$kept"
      n=1
      while [ -e "$old" ] || [ -L "$old" ]; do
        n=$((n + 1))
        old="$kept-$n"
      done
      ln "$to" "$old" 2>/dev/null || cp -p "$to" "$old" || { bad=1; continue; }
    fi
    mv -f "$file" "$to" || bad=1
  done
  exit $bad
' yunoo-back {} + || exit 1
if [ -d "$chat/from-protection-$stamp" ]; then printf 'apart=%s\\n' "$chat/from-protection-$stamp"; fi`);

/**
 * As the owner: takes the agent `$2`, version `$3`, out of the folder `$4` (`<agent>/<version>` in
 * it) into the agents' folder `$1`, and makes it the one bots start. What the folder held under
 * that version goes to `$4`, for the caller to delete with it.
 */
export const AGENT_INSTALL_SCRIPT = `umask 022
to="$1/$2"
from="$4/$2"
mkdir -p "$to" || exit 1
if [ -e "$to/$3" ]; then mv -- "$to/$3" "$from/replaced" || exit 1; fi
mv -- "$from/$3" "$to/$3" && ln -s "$3" "$from/current" && mv ${onMac ? "-hf" : "-Tf"} -- "$from/current" "$to/current"
`;

/**
 * As the bots' account: starts the program `$1` once, which prints its version. It gets nothing of
 * the owner's, and a minute.
 */
export const AGENT_TRY_SCRIPT = orService(
  WIN_SCRIPTS.try,
  `cd / && exec env -i HOME=/nonexistent PATH=/usr/bin:/bin ${TIMEOUT} 60 "$1" --version`,
);

/** As the bots' account: the programs in BOTS_AGENTS its processes run, one path per line. */
export const AGENTS_USED_SCRIPT = orService(
  WIN_SCRIPTS.used,
  `${
    onMac
      ? `/usr/sbin/lsof -nP -a -u "$(id -u)" -d txt -Fn 2>/dev/null | sed -n "s/^n//p"`
      : `for dir in /proc/[0-9]*; do
  readlink "$dir/exe" 2>/dev/null
done`
  } | grep "^${BOTS_AGENTS}/" | sort -u
exit 0
`,
);

/** What lets the owner start something as the bots, and nothing else: root's file. */
const RULE = onMac ? MAC_JOB_FILE : "/etc/sudoers.d/yunoo-protect";
const WHAT_RULE = onMac ? "launchd job" : "sudo rule";
/** Held while protection changes. */
const LOCK = `${onMac ? "/private/var" : ""}/run/yunoo-protect.lock`;
/** The group of root's files. */
const ROOT_GROUP = onMac ? "wheel" : "root";
/** Whose bots' files the kept home holds; outside the home, which the bots' account controls. */
const HOME_OWNER = `${BOTS_HOME}.owner`;
/** Sign-ins the bots' account may hold, removed when protection goes off. */
const SIGN_INS = [".config/gh/hosts.yml", ".git-credentials"];
/** Those root keeps meanwhile, for the next time. `.claude.json` may hold a Console key. */
const KEPT_SIGN_INS = [...Object.values(SIGN_IN_FILES).flat(), ".claude.json"];
const SIGN_IN_MAX_BYTES = 32 * 1024 * 1024;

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

const OPEN_FILE = onMac ? MAC_OPEN_FILE : "/proc/self/fd/3";
/**
 * Opens the regular file `$named` on descriptor 3 as `$file`, its real path. What follows is about
 * the file that is open, so a name that leads elsewhere since changes nothing. Exits 4 for what the
 * bots' account keeps to itself: the hidden files of its home, sign-ins first, under any name.
 */
const OPEN_TO_READ = `[ -f "$named" ] || exit 5
exec 3<"$named" || exit 1
file=$(readlink ${OPEN_FILE}) || exit 1
[ -f "$file" ] && [ "$(stat -Lc %d:%i ${OPEN_FILE})" = "$(stat -c %d:%i -- "$file")" ] || exit 1
home=$(realpath -e -- "${BOTS_HOME}") || home="${BOTS_HOME}"
case "$file" in "$home"/.*) exit 4 ;; esac
for secret in ${[...KEPT_SIGN_INS, ...SIGN_INS].join(" ")}; do
  [ "$(stat -Lc %d:%i ${OPEN_FILE})" != "$(stat -Lc %d:%i -- "$home/$secret" 2>/dev/null)" ] || exit 4
done`;

/**
 * As the bots' account: the file `$2` of their folder `$1`, which must stay inside it, as its
 * size on a line then at most `$3` bytes. Exits 3 when it is missing, 4 when it leads out of the
 * folder or is theirs alone (see OPEN_TO_READ), 5 when it isn't a regular file.
 */
export const BOT_READ_SCRIPT = orService(
  WIN_SCRIPTS.read,
  here(`root=$(realpath -e -- "$1") || exit 3
named=$(cd "$root" && realpath -e -- "$2") || exit 3
inside() { case "$1" in "$root" | "$root"/*) ;; *) exit 4 ;; esac; }
inside "$named"
${OPEN_TO_READ}
inside "$file"
stat -Lc %s ${OPEN_FILE} || exit 1
exec head -c "$3" <&3
`),
);

/** The same for a file `$1` a bot names, in no folder in particular: at most `$2` bytes, no size. */
export const BOT_READ_NAMED_SCRIPT = orService(
  WIN_SCRIPTS.readNamed,
  here(`named=$(realpath -e -- "$1") || exit 3
${OPEN_TO_READ}
exec head -c "$2" <&3
`),
);

/** As the bots' account: `<KiB>\t<path>` for each copy set aside. */
export const BOT_ASIDES_SCRIPT = `for aside in "${BOTS_WORK}"/*-aside-*.git; do
  [ -d "$aside" ] || continue
  # Printable characters only: a terminal shows it.
  printf '%s\\t%s\\n' "$(du -sk "$aside" | head -n 1 | cut -f1)" "$(printf '%s' "$aside" | LC_ALL=C tr -cd '\\040-\\176')"
done
exit 0
`;

/** Said when bots could read the owner's files, whose home folder is `home`. */
export const openHomeText = (home: string) =>
  `Every account on this computer can open ${home}, so the bots could read files there.`;
/** What closes it to every account but the owner's and its group's. */
export const closeHomeCommand = (home: string) =>
  onWindows
    ? `icacls "${home}" /inheritance:d /remove:g ${WIN_ALL.map((sid) => `*${sid}`).join(" ")}`
    : `chmod o-rwx ${home}`;

/**
 * What brings the bots' chats back, or says what of them stays, between `as_bots` and `as_owner`.
 * `each` starts the loop that gives each chat's folder as `$dir`.
 */
const chatsBack = (
  each: string,
) => `# Calls "$1" for each main chat folder of the bots': $dir, $shown to print, $back the owner's
# folder for it, $aside when it was set aside, and $state: \`here\`, \`returned\` by an earlier off,
# \`gone\` (no such bot any more) or \`lost\` (no record of the owner's folder).
each_chat() {
${each}
    shown=$(printf '%s' "$dir" | tr -d '\\000-\\037\\177')
    bot=\${dir##*/}
    server=\${dir%/*}
    server=\${server##*/}
    aside=""
    case "$bot" in *.aside-*) aside=aside ;; esac
    bot=\${bot%%.aside-*}
    case "$server$bot" in *[!a-z0-9-]*) continue ;; esac
${
  onWindows
    ? `    # Listed as a folder already: from here, no answer means a chat that doesn't come back.
`
    : `    as_bots test -d "$dir" || continue
`
}    bots=$(as_owner cat "$given/$server/bots-dir" 2>/dev/null)
${
  onWindows
    ? `    # Tar takes a path with backslashes for a name.
    [ -z "$bots" ] || bots=$(cygpath -m "$bots")
`
    : ""
}    back="$bots/$bot/chat"
    state=here
    if as_bots test -e "$dir.returned"; then state=returned
    elif [ -z "$bots" ] || ! as_owner test -d "$bots"; then state=lost
    elif ! as_owner test -d "$bots/$bot"; then state=gone
    fi
    "$1"
  done
}
# What doesn't come back: $stays in all, $held of it because of what the owner's folder holds.
chat_stays() {
  stays=all
  held=all
  case "$state" in
    here) held=$(as_bots sh -c ${quoted(CHAT_SEND)} yunoo-chat "$dir" names 2>/dev/null | as_owner sh -c ${quoted(CHAT_HELD)} yunoo-chat "$back") ;;
    returned) held=$(as_bots sh -c '[ -f "$1" ] && head -c 12 -- "$1"' yunoo-chat "$dir.returned") ;;
  esac
  case "$held" in
    '' | *[!0-9]* | 0?* | ??????????*) held=all ;;
    *)
      stays=$(as_bots sh -c ${quoted(CHAT_STAYS)} yunoo-chat "$dir" 2>/dev/null)
      case "$stays" in
        '' | *[!0-9]*) stays=all ;;
        *) stays=$((stays + held)) ;;
      esac
      ;;
  esac
  [ "$stays" = 0 ] || printf 'stays=%s\\t%s\\n' "$stays" "$shown"
}
# The chat's plain files go back to the bot's folder, once: $held is noted for a later count.
chat_back() {
  chat_stays
  [ "$state" != returned ] || return 0
  : >"$sent"
  if [ "$state" = gone ] || { [ "$state" = here ] && {
    as_bots sh -c ${quoted(CHAT_SEND)} yunoo-chat "$dir" && echo ok >"$sent"
  } | as_owner sh -c ${quoted(CHAT_RECEIVE)} yunoo-chat "$back" "$stamp" "$aside" && [ -s "$sent" ]; }; then
    as_bots sh -c 'rm -f -- "$1" && echo "$2" >"$1"' yunoo-chat "$dir.returned" "$held"
    return 0
  fi
  unreturned=1
  printf 'unreturned=%s\\n' "$shown"
}
`;

/** As the bots, for Windows: what ROOT_SCRIPT's count says of their copies. */
export const WIN_COUNT_SCRIPT = `as_bots() { "$@"; }
${COUNT_COPY}
for copy in "${BOTS_WORK}"/*.git; do
  count_copy "$copy"
done
exit 0
`;

/**
 * As the owner, for Windows, in Git's shell: `$1` is count, for what of the bots' chats would stay
 * with them, or back, which brings them back. `$2` is their program and `$3` their git's settings.
 * It prints what ROOT_SCRIPT does.
 */
export const WIN_CHATS_SCRIPT = `set -u
home="${BOTS_HOME}"
given="${BOTS_GIVEN}"
program="$2"
settings="$3"
unreturned=""
as_owner() { "$@"; }
as_bots() { "$program" run --settings "$settings" 'exec "$@"' yunoo-bot "$@" </dev/null; }
${chatsBack(`  real=$(as_bots realpath -e "$home") || return 1
  names=$(as_bots sh -c '[ -e "$1/chats" ] || exit 0; cd "$1/chats" || exit 1; for dir in */; do [ ! -d "$dir" ] || ls "$dir" >/dev/null || exit 1; done; for dir in */*; do [ -d "$dir" ] && printf "%s\\n" "$dir"; done; exit 0' yunoo-chats "$real") || return 1
  # One name a line: a part of one that holds a line's end names no chat.
  IFS='
'
  set -f
  for dir in $names; do
    dir="$real/chats/$dir"`)}sent=$(mktemp) || exit 1
trap 'rm -f "$sent"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
case "$1" in count) each_chat chat_stays ;; *) each_chat chat_back ;; esac
`;

/**
 * As root: `$1` on, off, or check and ready for whether each would be refused, `$2` the owner. For
 * off, `$3` is `delete` to erase the bots' files; for on, a folder of agents to install
 * (`<agent>/<version>`), or nothing. A failure undoes only this run's steps. The owner's files
 * change only as the owner, in a bot's chat folder.
 */
// Prints `systemd=yes|no`; off, `kept=` and `lost=<sign-in>` not removed or not kept, `stays=<entries|all>\t<folder>`
// for what doesn't come back (count too), `apart=<folder>` as CHAT_RECEIVE does, `unreturned=<chat>`:
// then nothing is erased. On, `unrestored=<sign-in>` not put back, and `close=<command>` when it stops
// for the owner's home folder, which that command closes.
export const ROOT_SCRIPT =
  here(`${onMac ? `${MAC_ROOT_COMMANDS}${macJob(BOTS_ACCOUNT, BOTS_GROUP, BOTS_PATH)}` : ""}set -u
action="$1"
owner="$2"
erase="\${3-}"
staged="\${3-}"
account=${BOTS_ACCOUNT}
group=${BOTS_GROUP}
home=${BOTS_HOME}
homeowner=${HOME_OWNER}
given=${BOTS_GIVEN}
agents=${BOTS_AGENTS}
signins=${BOTS_SIGN_INS}
rule=${RULE}
done=""
kept=""
tmp=""
sent=""
fresh=""
trap 'rm -f "$tmp" "$kept" "$sent"; [ -z "$fresh" ] || as_owner rm -rf -- "$fresh"' EXIT
undo() {
  for step in $done; do
    case "$step" in
${withSystemd(`      linger) loginctl disable-linger "$account" 2>/dev/null ;;
`)}      rule) if [ -n "$kept" ]; then mv -f "$kept" "$rule"; else rm -f "$rule"; fi${onMac ? '; unload; [ ! -e "$rule" ] || load' : ""} ;;
${onMac ? '      job) [ ! -e "$rule" ] || load ;;\n' : ""}      marker) rm -f "$homeowner" ;;
      user) userdel "$account" 2>/dev/null ;;
      home) rm -rf "$home" ;;
      given) rm -rf "$given" ;;
      agents) rm -rf "$agents" ;;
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
# Stops for the owner's home $ohome, open to every account, and never changes it itself.
home_is_open() {
  if [ "$(stat -Lc %U "$ohome")" != "$owner" ]; then
    fail "${openHomeText("$ohome")} Give $owner a home folder of its own that other accounts can't open, then try again."
  fi
  echo "close=${closeHomeCommand("$ohome")}"
  fail "${openHomeText("$ohome")} Close it with: ${closeHomeCommand("$ohome")}. Then try again."
}
# The bots' id, by which their files are read even once the account is gone; never root's or
# another account's. Without the lock (9), which what they leave running would keep.
as_bots() {
  setsid setpriv --reuid "$uid" --regid "$gid" --clear-groups env -i HOME="$home" PATH=/usr/bin:/bin "$@" 9>&-
}
find_bots() {
  uid=$(stat -c %u "$home") && gid=$(stat -c %g "$home") || return 1
  holder=$(getent passwd "$uid" | cut -d: -f1)
  [ "$uid" != 0 ] && { [ -z "$holder" ] || [ "$holder" = "$account" ]; }
}
# As the owner, who alone reads and writes their folders; fails when their account is gone.
as_owner() {
  ouid=$(id -u "$owner" 2>/dev/null) && ogid=$(id -g "$owner") || return 1
  setsid setpriv --reuid "$ouid" --regid "$ogid" --clear-groups env -i PATH=/usr/bin:/bin "$@"
}
${chatsBack(`  real=$(realpath -e "$home") || return 0
  for dir in "$real/chats"/*/*; do`)}# Work in the bots' copies not pushed anywhere: commits, work off any branch, changed files and
# stashes; and what stays of their chats. It changes nothing.
if [ "$action" = count ]; then
  [ -d "$home/work" ] || exit 0
  if ! find_bots; then
    fail "$home belongs to another account; nothing was counted or erased. See who owns it with ls -ld $home, then move it away or remove it as an administrator, and try again."
  fi
${COUNT_COPY}
  for copy in "$home/work"/*.git; do
    count_copy "$copy"
  done
  each_chat chat_stays
  exit 0
fi
goeson=no
case "$action" in on | ready) goeson=yes ;; esac
if [ "$goeson" = yes ] && ! id -u "$owner" >/dev/null 2>&1; then
  fail "There is no account named $owner. Name the account Yunoo runs under, as id -un prints it there."
fi
# Off still goes without flock: it only takes things away.
if command -v flock >/dev/null 2>&1; then
  ( : 9>${LOCK} ) 2>/dev/null || fail "Could not open ${LOCK} to change protection."
  exec 9>${LOCK}
  flock -n 9 || fail "Protection is changing from another command: try again when it ends."
elif [ "$goeson" = yes ]; then
  fail "This needs flock (from util-linux): install it, then try again."
fi
${
  onMac
    ? `case "$owner" in *[!A-Za-z0-9._-]*) fail "Yunoo can't protect the apps of an account named $owner on macOS." ;; esac
wanted=$(job)`
    : `wanted=$(printf '%s\\n' "Defaults>$account !requiretty, !use_pty, closefrom_override" "$owner ALL=($account) NOPASSWD: ALL")`
}
same=no
if [ -e "$rule" ]; then
  other=$(sed -n '${onMac ? "s/.*<string>owner=\\(.*\\)<.string>.*/\\1/p" : "s/^\\([^ ]*\\) ALL=.*/\\1/p"}' "$rule" | head -n 1)
  if [ "$other" != "$owner" ]; then
    fail "Protection is on for \${other:-another account} on this machine. Turn it off first: as that account, or with sudo yunoo protect --off --user \${other:-<account>}."
  fi
  [ "$(cat "$rule")" = "$wanted" ] && same=yes
fi
[ "$action" != check ] || exit 0
${
  onMac
    ? ""
    : `if [ "$goeson" = yes ]; then
  ohome=$(getent passwd "$owner" | cut -d: -f6)
  # What any account may do there, tried as one with no right of its own.
  case "$(cd / && setpriv --reuid 65534 --regid 65534 --clear-groups sh -c 'if [ -x "$1" ] || [ -r "$1" ]; then echo open; else echo closed; fi' yunoo-home "$ohome")" in
    open) home_is_open ;;
    closed) ;;
    *) fail "Could not check who can open $ohome, so protection did not change." ;;
  esac
fi
`
}[ "$action" != ready ] || exit 0
if [ "$action" = off ]; then
${
  onMac
    ? `  unload || fail "macOS doesn't stop what runs as the bots: try again."
  done=job
  # What launchd and macOS keep for the account while it works.
  temporary=""
  if uid=$(id -u "$account" 2>/dev/null); then
    temporary=$(find /private/var/folders -mindepth 2 -maxdepth 2 -user "$uid" 2>/dev/null)
    launchctl bootout "user/$uid" 2>/dev/null
  fi
`
    : ""
}  if id -u "$account" >/dev/null 2>&1; then
    # Until none is left: one could start another meanwhile, and none may touch its files after.
    for try in 1 2 3 4 5 6 7 8 9 10; do
      pkill -KILL -u "$account" 2>/dev/null || break
      sleep 0.1
    done
    # As the account, so a link it made can't point a deletion elsewhere.
    # The agents' go where root alone reads: the account's id may serve another one later.
    install -d -m 0700 -o root -g ${ROOT_GROUP} "$signins"
    for file in ${KEPT_SIGN_INS.join(" ")}; do
      runuser -u "$account" -- test -f "$home/$file" 2>/dev/null || continue
      name=$(printf '%s' "$file" | tr / _)
      (umask 077 && runuser -u "$account" -- head -c ${SIGN_IN_MAX_BYTES + 1} -- "$home/$file" >"$signins/$name.new") 2>/dev/null &&
        [ "$(stat -c %s "$signins/$name.new")" -le ${SIGN_IN_MAX_BYTES} ] &&
        mv -f "$signins/$name.new" "$signins/$name" && continue
      rm -f "$signins/$name.new"
      echo "lost=$home/$file"
    done
    for file in ${[...KEPT_SIGN_INS, ...SIGN_INS].join(" ")}; do
      runuser -u "$account" -- rm -f -- "$home/$file" 2>/dev/null
      runuser -u "$account" -- test -e "$home/$file" 2>/dev/null && echo "kept=$home/$file"
    done
    runuser -u "$account" -- rm -rf -- "$home/.yunoo-runs" 2>/dev/null
${withSystemd(`    if command -v loginctl >/dev/null 2>&1; then
      loginctl disable-linger "$account" 2>/dev/null
      loginctl terminate-user "$account" 2>/dev/null
    fi
`)}    userdel "$account" || fail "Could not remove the account $account.${onMac ? " In System Settings, Privacy & Security, give Full Disk Access to the app you run this from, then try again." : ""}"
  fi
  rm -f "$rule"
${
  onMac
    ? `  done=""
  # Those an activation cut short left without a number.
  forget_record "/Users/$account"
  forget_record "/Groups/$group"
  for folder in $temporary; do rm -rf "$folder"; done
`
    : ""
}  rm -rf "$agents"
  unreturned=""
  if [ -d "$home/chats" ]; then
    if find_bots && sent=$(mktemp); then
      stamp=$(date -u +%Y%m%dT%H%M%SZ)
      each_chat chat_back
    else
      unreturned=1
      printf 'unreturned=%s\\n' "$home/chats"
    fi
  fi
  # What the bots were given goes; where a chat still to bring back belongs stays noted.
  if [ -z "$unreturned" ]; then
    rm -rf "$given"
  elif [ -d "$given" ]; then
    chmod 700 "$given"
    find "$given" -mindepth 2 -maxdepth 2 ! -name bots-dir -exec rm -rf {} +
  fi
  if getent group "$group" >/dev/null 2>&1; then groupdel "$group" 2>/dev/null; fi
  # An owner whose account is gone has nowhere to bring a chat back to.
  if [ "$erase" = delete ] && { [ -z "$unreturned" ] || ! id -u "$owner" >/dev/null 2>&1; }; then
    rm -rf "$home" "$homeowner" "$signins"
  fi
  exit 0
fi
# The files kept from one owner's bots never go to another owner's.
if [ -e "$home" ]; then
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
if [ ! -d "$home" ]; then
  mkdir -p "$home" || fail "Could not create $home."
  done="home $done"
fi
if ! id -u "$account" >/dev/null 2>&1; then
  nologin=$(command -v nologin || echo /usr/sbin/nologin)
  useradd --system --gid "$group" --home-dir "$home" --no-create-home --shell "$nologin" "$account" \\
    || fail "Could not create the account $account."
  done="user $done"
fi
# Closed before it is given, and again if it was left open. It goes to the account when it is new,
# kept from an earlier one, or left by an activation cut short: the folder itself comes last.
chmod 700 "$home" || fail "Could not close $home."
if [ "$(stat -c '%U %G' "$home")" != "$account $group" ]; then
  chown -R "$account:$group" "$home" || fail "Could not give $home to $account."
fi
# A home made now starts a new note, whatever an older one said.
case " $done " in *" home "*) rm -rf "$homeowner" "$signins" ;; esac
if [ ! -e "$homeowner" ]; then
  printf '%s\\n' "$owner" >"$homeowner" || fail "Could not note whose bots $home serves."
  done="marker $done"
fi
if [ ! -d "$home/work" ]; then
  runuser -u "$account" -- mkdir -m 700 "$home/work" || fail "Could not make the bots' work folder."
fi
# Read by the bots' group alone, written by the owner alone; what is in it, the server puts there.
if [ -d "$given" ] && [ "$(stat -c %U "$given")" != "$owner" ]; then rm -rf "$given"; fi
if [ ! -d "$given" ]; then done="given $done"; fi
install -d -m 0750 -o "$owner" -g "$group" "$given" || fail "Could not make $given."
# The agents bots run: copied as the owner, whose they are, then started once as the bots.
if [ -d "$agents" ] && [ "$(stat -c %U "$agents")" != "$owner" ]; then rm -rf "$agents"; fi
if [ ! -d "$agents" ]; then done="agents $done"; fi
install -d -m 0750 -o "$owner" -g "$group" "$agents" || fail "Could not make $agents."
uid=$(id -u "$account") && gid=$(getent group "$group" | cut -d: -f3) || fail "Could not read the account $account."
${
  onMac
    ? `ohome=$(${PERL} -e 'print((getpwnam($ARGV[0]))[7])' "$owner")
if [ -n "$ohome" ] && as_bots sh -c '[ -x "$1" ] || [ -r "$1" ]' yunoo-home "$ohome"; then home_is_open; fi
`
    : ""
}try() {
  said=$(exec 9>&-; as_bots sh -c ${quoted(AGENT_TRY_SCRIPT)} yunoo-try "$2" 2>&1) && return 0
  said=$(printf '%s' "$said" | tail -n 1 | tr -d '\\000-\\037\\177' | cut -c 1-300)
  fail "$1 doesn't start on this machine as $account, so protection did not change: \${said:-no answer}"
}
if [ -n "$staged" ]; then
  fresh=$(as_owner mktemp -d "$agents/.new.XXXXXX") &&
    as_owner sh -c 'umask 022; cp -R -- "$1"/. "$2" && chmod -R u+rwX,go+rX,go-w "$2"' yunoo-agents "$staged" "$fresh" ||
    fail "Could not copy the bots' agents to $agents. Check the space left there."
fi
for agent in ${Object.keys(AGENT_PROGRAMS).join(" ")}; do
  case "$agent" in
${Object.entries(AGENT_PROGRAMS)
  .map(([agent, program]) => `    ${agent}) program=${program} ;;`)
  .join("\n")}
  esac
  found=""
  for dir in "$fresh/$agent"/*; do
    if [ -n "$fresh" ] && [ -d "$dir" ]; then
      try "$agent" "$dir/$program"
      found=1
    fi
  done
  [ -n "$found" ] || try "$agent" "$agents/$agent/current/$program"
done
if [ "$same" = no ]; then
  # A rule from an earlier Yunoo comes back if this one can't go in.
  if [ -e "$rule" ]; then
    kept=$(mktemp) && cp -p "$rule" "$kept" || fail "Could not keep the current ${WHAT_RULE}."
  fi
  tmp=$(mktemp) || fail "Could not write the ${WHAT_RULE}."
  printf '%s\\n' "$wanted" >"$tmp"
${
  onMac
    ? `  plutil -lint "$tmp" >/dev/null || fail "The bots' launchd job did not pass plutil."
  done="rule $done"
  unload || fail "macOS doesn't stop what runs as the bots: try again."
  install -m 0644 -o root -g ${ROOT_GROUP} "$tmp" "$rule" || fail "Could not install the bots' launchd job."
fi
loaded || load
said=$(answers 2>&1) || fail "macOS doesn't let Yunoo start the bots, so protection did not change. In System Settings, General, Login Items & Extensions, allow Yunoo's item in the background, then try again. $said"`
    : `  visudo -cf "$tmp" >/dev/null || fail "The sudo rule did not pass visudo."
  install -m 0440 -o root -g ${ROOT_GROUP} "$tmp" "$rule" || fail "Could not install the sudo rule."
  done="rule $done"
fi`
}
# Each agent tried above is the one bots start from now on. Before the account gets a systemd
# manager, whose processes would keep a failure here from removing it.
for agent in ${Object.keys(AGENT_PROGRAMS).join(" ")}; do
  for dir in "$fresh/$agent"/*; do
    if [ -n "$fresh" ] && [ -d "$dir" ]; then
      as_owner sh -c ${quoted(AGENT_INSTALL_SCRIPT)} yunoo-agents "$agents" "$agent" "\${dir##*/}" "$fresh" ||
        fail "Could not install the bots' $agent in $agents."
    fi
  done
done
systemd=no
${withSystemd(`if [ -d /run/systemd/system ] && command -v loginctl >/dev/null 2>&1; then
  if [ ! -e "/var/lib/systemd/linger/$account" ]; then
    loginctl enable-linger "$account" || fail "Could not start a systemd manager for $account."
    done="linger $done"
  fi
  # Lingering starts the manager in the background: the first bot must not wait for it.
  systemctl start "user@$(id -u "$account").service" 2>/dev/null
  systemd=yes
fi
`)}# The sign-ins kept from an earlier activation, but one made since stays.
for file in ${KEPT_SIGN_INS.join(" ")}; do
  name=$(printf '%s' "$file" | tr / _)
  [ -f "$signins/$name" ] || continue
  if as_bots sh -c '[ -e "$1" ] || { umask 077; mkdir -p "\${1%/*}" && cat >"$1.yunoo-new" && mv -f "$1.yunoo-new" "$1"; }' yunoo-signin "$home/$file" <"$signins/$name"; then
    rm -f "$signins/$name"
  else
    echo "unrestored=$home/$file"
  fi
done
[ -z "$kept" ] || rm -f "$kept"
echo "systemd=$systemd"
`);
