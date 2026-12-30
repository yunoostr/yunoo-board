#!/bin/sh
# Installs the yunoo CLI from a GitHub Release archive. Needs only sh, tar,
# sha256sum or shasum, and curl or wget; no Node, npm, or compiler.
#
#   curl -fsSL https://code.yunoo.dev/install.sh | sh
#
# Environment:
#   YUNOO_CHANNEL           release train to follow: stable or preview
#                            (default: stable; preview is a maintainers' test train)
#   YUNOO_VERSION           exact version to install (overrides YUNOO_CHANNEL)
#   YUNOO_HOME              yunoo home directory (default: ~/.yunoo)
#   YUNOO_INSTALL_BIN_DIR   where the `yunoo` command goes (default: ~/.local/bin)
#   YUNOO_RELEASE_BASE_URL  mirror for releases/download (default: GitHub)
#   YUNOO_NO_SETUP          set to any value to skip the questions at the end on Linux: whether to
#                            protect your apps, and whether to run `yunoo up` (they are also skipped
#                            when nobody can answer: no terminal, redirected output, background)
#   YUNOO_CREATE_USER       set to 1 to create the yunoo user without asking when run as root on Linux
#                            (without a terminal and without it, root gets the commands to run by hand)
#   YUNOO_INSTALL_SCRIPT_URL  installer the yunoo user runs after root creates it
#                            (default: https://code.yunoo.dev/install.sh)
#
# The archive is unpacked into $YUNOO_HOME/runtime/versions/<version>, the
# same layout `yunoo service install` uses, so the service reuses this download
# instead of fetching the release again.
set -eu

repo="yunoostr/yunoo-board"
base_url="${YUNOO_RELEASE_BASE_URL:-https://github.com/${repo}/releases/download}"
yunoo_home="${YUNOO_HOME:-$HOME/.yunoo}"
case "$yunoo_home" in
  /*) ;;
  *)
    # Preserve cwd's trailing newlines; trim only pwd's newline and the sentinel.
    yunoo_cwd="$(pwd -P && printf .)"
    yunoo_home="${yunoo_cwd%??}/$yunoo_home"
    ;;
esac
bin_dir="${YUNOO_INSTALL_BIN_DIR:-$HOME/.local/bin}"
# Trailing slashes would put `//` in the paths the yunoo command guard compares.
while [ "${yunoo_home%/}" != "$yunoo_home" ] && [ "$yunoo_home" != / ]; do yunoo_home="${yunoo_home%/}"; done
while [ "${bin_dir%/}" != "$bin_dir" ] && [ "$bin_dir" != / ]; do bin_dir="${bin_dir%/}"; done
# Absolute, so the PATH hint never adds a folder that changes with the working directory.
case "$bin_dir" in /*) ;; *) bin_dir="$PWD/$bin_dir" ;; esac

# Only a first install offers protection: an update keeps the choice made before, whatever it was.
first_install=true
for trace in "${yunoo_home}/userdata" "${yunoo_home}/runtime/launchers" "${bin_dir}/yunoo"; do
  if [ -e "$trace" ] || [ -L "$trace" ]; then first_install=false; fi
done

fail() {
  printf '\nyunoo install: %s\n' "$1" >&2
  exit 1
}

# ANSI stays on stderr, so `curl ... | sh` still gets progress.
interactive=false
if [ -t 2 ] && [ "${TERM:-}" != dumb ]; then interactive=true; fi
reset= bold= muted= accent= green=
if "$interactive" && [ -z "${NO_COLOR:-}" ]; then
  reset="$(printf '\033[0m')"; bold="$(printf '\033[1m')"
  muted="$(printf '\033[2m')"; accent="$(printf '\033[94m')"; green="$(printf '\033[32m')"
fi
step() {
  if "$interactive"; then printf '\r\033[2K  %s%s%s' "$muted" "$1" "$reset" >&2
  else printf '  %s\n' "$1" >&2; fi
}
if "$interactive"; then
  printf '\n%s' "$bold" >&2
  printf '  %s\n' '██████████ ████████ ' >&2
  printf '  %s\n' '    ███       ▄██▀       Yunoo' >&2
  printf '  %s%s     %sCLI installer%s\n' '    ███       ████▄ ' "$reset" "$muted" "$reset$bold" >&2
  printf '  %s\n' '    ███    ▄     ███' >&2
  printf '  %s\n' '    ███    ███████▀ ' >&2
  printf '%s\n' "$reset" >&2
fi
step "Finding your release..."

# Whether a person can see a question and answer it. The script's stdin is the curl pipe, so answers
# come from /dev/tty. Opening it fails without a controlling terminal (ssh without -t, CI), where
# [ -r ] would still say yes. From the background (`&`, `timeout`), reading it would stop the script.
can_ask() {
  [ -t 1 ] && [ -t 2 ] && (: </dev/tty) 2>/dev/null && command -v stty >/dev/null 2>&1 || return 1
  [ -r "/proc/$$/stat" ] || return 0
  process="$(cat "/proc/$$/stat")"
  # Past the name in parentheses: state, parent, group, session, terminal, its foreground group.
  # shellcheck disable=SC2086
  set -- ${process##*) }
  [ "$3" = "$6" ]
}
# Throws away what was typed before a question shows: it can't be an answer to it. The terminal gives
# what it holds without waiting for more, then is set back as it was, on Ctrl-C too.
drop_typed() {
  tty_state="$(stty -g </dev/tty 2>/dev/null)" || return 0
  for signal in HUP INT TERM; do
    # shellcheck disable=SC2064
    trap "trap '' HUP INT TERM; stty '$tty_state' </dev/tty || :; trap - HUP INT TERM; kill -$signal $$" "$signal"
  done
  if stty -icanon min 0 time 0 </dev/tty 2>/dev/null; then
    dd bs=4096 count=64 </dev/tty >/dev/null 2>&1 || :
  fi
  stty "$tty_state" </dev/tty 2>/dev/null || :
  trap - HUP INT TERM
}
ask() {
  drop_typed
  printf '  %s [Y/n] ' "$1" >&2
  answer=n
  read -r answer </dev/tty || answer=n
  printf '\n' >&2
  case "$answer" in "" | [Yy] | [Yy][Ee][Ss]) return 0 ;; *) return 1 ;; esac
}
ask_setup() {
  [ -z "${YUNOO_NO_SETUP:-}" ] && can_ask &&
    ask 'Set up Yunoo on this server now? It installs the background service and pairs your apps.'
}
# Offers to run bots under an account of their own. $1 is the yunoo executable; $2, only as root,
# the account it was just installed for. Whatever happens here, Yunoo stays installed.
offer_protection() {
  if "$interactive"; then printf '\r\033[2K' >&2; fi
  if [ "$platform" != linux ]; then
    printf '  Protecting your apps from your bots (yunoo protect) works on Linux only for now.\n\n' >&2
    return 0
  fi
  # This script is newer than the releases it installs: only one whose help says so is offered.
  # --help, as an older yunoo would take any other word for a folder to open.
  if [ -n "${2:-}" ]; then help="$(runuser -u "$2" -- "$1" protect --help 2>/dev/null </dev/null || true)"
  else help="$("$1" protect --help 2>/dev/null </dev/null || true)"; fi
  case "$help" in *'Offered at install.'*) ;; *) return 0 ;; esac
  yunoo_command=yunoo
  [ -z "${2:-}" ] || yunoo_command="$1"
  protect_command="$yunoo_command protect${2:+ --user $2}"
  protect_state="${yunoo_home}/userdata/protect.json"
  if [ -n "${2:-}" ]; then
    protect_state="${yunoo_dir}/.yunoo/userdata/protect.json"
  fi
  if [ -n "${YUNOO_NO_SETUP:-}" ] || ! can_ask; then
    printf '  Your apps are not protected: bots in Full access can use all of them.\n' >&2
    printf '  Run %s%s%s to protect them%s.\n\n' "$bold" "$protect_command" "$reset" "${2:+, as root}" >&2
    return 0
  fi
  # The same words as the app's own window, "Protect my apps" (ProtectDialog.tsx).
  printf '  %sProtect my apps%s\n' "$bold" "$reset" >&2
  printf '  %s\n' \
    'Yunoo creates a hidden account for your bots on this server. You never have to open it.' \
    'They keep your projects, but only use the apps you give them, even in Full access.' '' >&2
  [ -n "${2:-}" ] || printf '  %s\n' "- You type this server's password once, if sudo asks for it." >&2
  printf '  %s\n' \
    '- You then connect Claude, Codex and GitHub for your bots. They all share that connection.' \
    '- Your bots no longer use your SSH keys.' \
    '- They share one account, so a bot can read the threads of the others.' >&2
  printf '  - You can turn it off later with %s%s --off%s.\n\n' "$bold" "$protect_command" "$reset" >&2
  if ! ask 'Protect my apps?'; then
    printf '  Your apps are not protected: bots in Full access can use all of them.\n' >&2
    printf '  Run %s%s%s to protect them later%s.\n\n' "$bold" "$protect_command" "$reset" "${2:+, as root}" >&2
    return 0
  fi
  # Ctrl-C, at sudo's password for one, ends protection and not this script.
  trap : INT
  protected=0
  "$1" protect ${2:+--user "$2"} </dev/tty || protected=$?
  trap - INT
  printf '\n' >&2
  if [ "$protected" -ne 0 ] && [ -f "$protect_state" ]; then
    # Stopped once it was on, while it looked at what the bots are signed in to.
    printf '  Your apps are protected. Run %s%s protect status%s%s to see what to connect for your bots.\n\n' \
      "$bold" "$yunoo_command" "$reset" "${2:+, as $2,}" >&2
  elif [ "$protected" -ne 0 ]; then
    printf '  Your apps are not protected. Yunoo is installed, and your bots work without it.\n' >&2
    printf '  Run %s%s%s to try again%s.\n\n' "$bold" "$protect_command" "$reset" "${2:+, as root}" >&2
  fi
}

# Sleeps 1, 2, then 4 s before retrying a 408, 429, 5xx, or network error. Not curl
# --retry: older curl waits out any Retry-After, however long.
backoff() {
  case "$1" in 408 | 429) ;; 4??) return 1 ;; esac
  [ "$2" -lt 4 ] && sleep "$((1 << ($2 - 1)))"
}

# Exit 44 on a 404 so callers can tell "no such asset" from a network failure.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    attempt=1
    while :; do
      code=0; status="$(curl -sSL -H "Accept: ${3:-*/*}" -w '%{http_code}' "$1" -o "$2")" || code=$?
      case "$code:$status" in 0:2??) break ;; esac
      backoff "$status" "$attempt" || break
      attempt=$((attempt + 1))
    done
    [ "$code" -eq 0 ] || return 1
    case "$status" in
      2??) return 0 ;;
      404) return 44 ;;
      *) printf 'GET %s returned HTTP %s\n' "$1" "$status" >&2; return 1 ;;
    esac
  elif command -v wget >/dev/null 2>&1; then
    wget -q --server-response --header="Accept: ${3:-*/*}" "$1" -O "$2" 2>"$2.headers" && rm -f "$2.headers" && return 0
    if grep -q ' 404 ' "$2.headers" 2>/dev/null; then rm -f "$2.headers"; return 44; fi
    cat "$2.headers" >&2; rm -f "$2.headers"; return 1
  else
    fail "curl or wget is required"
  fi
}

mb() {
  tenths=$((($1 * 10 + 524288) / 1048576))
  printf '%s.%s' "$((tenths / 10))" "$((tenths % 10))"
}
download_start() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL -w '%{http_code}' -D "$2.headers" "$1" -o "$2" >"$2.status" 2>"$2.errors" &
  else
    wget -q --server-response "$1" -O "$2" 2>"$2.headers" &
  fi
  download_pid=$!
}
# Reaps the finished download, then restarts it if curl hit a transient error.
download_retry() {
  result=0; wait "$download_pid" || result=$?
  download_pid=
  [ "$result" -ne 0 ] && [ -f "$2.status" ] && backoff "$(cat "$2.status")" "$attempt" || return 1
  attempt=$((attempt + 1))
  download_start "$1" "$2"
}
# Poll the file written by the downloader; no progress-output parsing or extra request.
download() {
  if ! "$interactive"; then fetch "$1" "$2"; return; fi
  attempt=1
  download_start "$1" "$2"
  previous=-1
  cr="$(printf '\r')"
  while kill -0 "$download_pid" 2>/dev/null || download_retry "$1" "$2"; do
    bytes=0; total=0
    if [ -f "$2" ]; then bytes="$(wc -c < "$2")"; fi
    if [ -f "$2.headers" ]; then
      while read -r key value; do
        case "$key" in
          HTTP/*) total=0 ;;
          [Cc]ontent-[Ll]ength:) total="${value%"$cr"}" ;;
        esac
      done < "$2.headers"
    fi
    case "$total" in ''|*[!0-9]*) total=0 ;; esac
    if [ "$bytes" -ne "$previous" ]; then
      if [ "$total" -gt 0 ]; then
        percent=$((bytes * 100 / total)); [ "$percent" -le 100 ] || percent=100
        filled=$((percent * 32 / 100)); bar=; rest=; n=0
        while [ "$n" -lt 32 ]; do
          if [ "$n" -lt "$filled" ]; then bar="${bar}■"; else rest="${rest}·"; fi
          n=$((n + 1))
        done
        printf '\r\033[2K  %s%s%s%s%s %3d%%  %s%s / %s MB%s' "$accent" "$bar" "$reset$muted" "$rest" "$reset" "$percent" "$muted" "$(mb "$bytes")" "$(mb "$total")" "$reset" >&2
      else
        printf '\r\033[2K  %sDownloading%s  %s MB' "$muted" "$reset" "$(mb "$bytes")" >&2
      fi
      previous="$bytes"
    fi
    sleep 0.1
  done
  if [ "$result" -ne 0 ]; then
    printf '\n' >&2
    if [ -f "$2.errors" ]; then cat "$2.errors" >&2; else cat "$2.headers" >&2; fi
    return "$result"
  fi
  size="$(mb "$(wc -c < "$2")")"
  printf '\r\033[2K  %s■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■%s 100%%  %s%s / %s MB%s\n' "$accent" "$reset" "$muted" "$size" "$size" "$reset" >&2
  rm -f "$2.headers" "$2.errors" "$2.status"
}

case "$(uname -s)" in
  Darwin) platform="darwin" ;;
  Linux) platform="linux" ;;
  *) fail "unsupported operating system $(uname -s); use the desktop app from https://code.yunoo.dev/download" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch="arm64" ;;
  x86_64 | amd64) arch="x64" ;;
  *) fail "unsupported architecture $(uname -m)" ;;
esac
if [ "${platform}-${arch}" = darwin-x64 ]; then
  fail "there is no Yunoo CLI for Intel Macs. Install the desktop app from https://github.com/yunoostr/yunoo-board#install, or run a server from source: https://github.com/${repo}/blob/main/docs/user/install.md#intel-macs"
fi
# Chrome's sandbox refuses root, and agents would get the whole machine.
if [ "$platform" = linux ] && [ "$(id -u)" -eq 0 ]; then
  if "$interactive"; then printf '\r\033[2K' >&2; fi
  printf '  Yunoo does not run as root.\n' >&2
  if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    printf '  Run this command without sudo, as %s.\n' "$SUDO_USER" >&2
    exit 1
  fi
  install_url="${YUNOO_INSTALL_SCRIPT_URL:-https://code.yunoo.dev/install.sh}"
  create_user=false
  if [ "${YUNOO_CREATE_USER:-}" = 1 ]; then
    create_user=true
  elif can_ask && ask 'Create a user named yunoo and install Yunoo there?'; then
    create_user=true
  fi
  if ! "$create_user"; then
    printf '  To install it as another user, run:\n\n' >&2
    printf '    %s\n' \
      'useradd --create-home --shell /bin/bash yunoo' \
      'install -d -m 700 -o yunoo -g yunoo /home/yunoo/.ssh' \
      'install -m 600 -o yunoo -g yunoo /root/.ssh/authorized_keys /home/yunoo/.ssh/' \
      'loginctl enable-linger yunoo' >&2
    if command -v tailscale >/dev/null 2>&1; then printf '    %s\n' 'tailscale set --operator=yunoo' >&2; fi
    printf '    su - yunoo\n    curl -fsSL %s | sh\n\n' "$install_url" >&2
    exit 1
  fi
  for tool in useradd runuser loginctl; do
    command -v "$tool" >/dev/null 2>&1 || fail "${tool} is required to create the yunoo user; nothing was changed"
  done
  # A home left by an earlier yunoo account may hold programs of its own: that is not a new one.
  created=false
  home_base="$(useradd -D 2>/dev/null | sed -n 's/^HOME=//p')"
  if id yunoo >/dev/null 2>&1; then
    printf '  Using the existing user yunoo.\n' >&2
  else
    if [ -n "$home_base" ] && [ ! -e "${home_base}/yunoo" ]; then created=true; fi
    useradd --create-home --shell /bin/bash yunoo || fail "could not create the user yunoo"
  fi
  # As yunoo, so a link planted in its home cannot make root write elsewhere.
  yunoo_dir=~yunoo
  # Some systems create it open to every account, and protection refuses a home the bots could read.
  # Only the one made just now; if this fails, protection says how to close it.
  if "$created"; then runuser -u yunoo -- chmod o-rwx "$yunoo_dir" || :; fi
  if [ -f /root/.ssh/authorized_keys ]; then
    runuser -u yunoo -- sh -c 'cd "$1" && { [ -e .ssh/authorized_keys ] || { umask 077 && mkdir -p .ssh && cat > .ssh/authorized_keys; }; }' \
      sh "$yunoo_dir" < /root/.ssh/authorized_keys || fail "could not copy root's SSH keys to yunoo"
  fi
  yunoo_has_key=false
  if [ -s "${yunoo_dir}/.ssh/authorized_keys" ]; then yunoo_has_key=true; fi
  loginctl enable-linger yunoo || fail "could not enable lingering for yunoo"
  if command -v tailscale >/dev/null 2>&1; then
    tailscale set --operator=yunoo || printf '  Could not make yunoo a Tailscale operator; run tailscale set --operator=yunoo later.\n' >&2
  fi
  if command -v curl >/dev/null 2>&1; then
    fetch_script='curl -fsSL "$YUNOO_INSTALL_SCRIPT_URL"'
  else
    fetch_script='wget -qO- "$YUNOO_INSTALL_SCRIPT_URL"'
  fi
  export YUNOO_INSTALL_SCRIPT_URL="$install_url"
  # The yunoo user has no sudo, so root asks and turns protection on. Only for an account made just
  # now, before anything else runs there: root never runs a program an older account could have changed.
  export YUNOO_ROOT_ASKS=
  if "$created"; then YUNOO_ROOT_ASKS=1; fi
  # su(1)/runuser(1): a -c command has no controlling terminal; --pty gives it one.
  as_yunoo() {
    set -- -w YUNOO_INSTALL_SCRIPT_URL,YUNOO_VERSION,YUNOO_CHANNEL,YUNOO_RELEASE_BASE_URL,YUNOO_NO_SETUP,YUNOO_ROOT_ASKS -c "$1"
    if can_ask; then runuser -l yunoo --pty "$@" </dev/tty; else runuser -l yunoo "$@"; fi
  }
  status=0
  as_yunoo "${fetch_script} | sh" || status=$?
  if "$created" && [ "$status" -eq 0 ]; then
    offer_protection "${yunoo_dir}/.local/bin/yunoo" yunoo
    if ask_setup; then
      as_yunoo '"$HOME/.local/bin/yunoo" up' || status=$?
    else
      printf '  Connect as yunoo and run %s~/.local/bin/yunoo up%s.\n\n' "$bold" "$reset" >&2
    fi
  fi
  if ! "$yunoo_has_key"; then
    printf '  The yunoo user has no SSH key, because root has none in /root/.ssh/authorized_keys.\n' >&2
    printf '  Add a public key to %s/.ssh/authorized_keys, or run passwd yunoo, to connect as yunoo.\n\n' "$yunoo_dir" >&2
  elif [ "$status" -eq 0 ]; then
    printf '  Next time, connect as yunoo: ssh yunoo@<this server>\n\n' >&2
  fi
  exit "$status"
fi
command -v tar >/dev/null 2>&1 || fail "tar is required"
if command -v sha256sum >/dev/null 2>&1; then
  checksum() { sha256sum < "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  checksum() { shasum -a 256 < "$1" | cut -d' ' -f1; }
else
  fail "sha256sum or shasum is required"
fi

channel="${YUNOO_CHANNEL:-stable}"
version="${YUNOO_VERSION:-}"
if [ -z "$version" ]; then
  case "$channel" in
    stable) tag_pattern='v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)' ;;
    preview) tag_pattern="v\([0-9][^\"]*-preview\.[0-9]*\.[0-9]*\)" ;;
    *) fail "YUNOO_CHANNEL must be stable or preview" ;;
  esac
  tmp_index="$(mktemp)"
  if [ "$channel" = stable ]; then
    # release.yml marks only plain stable releases latest. This is a github.com
    # page, so it is not cut off by a page of newer previews or the API quota.
    fetch "https://github.com/${repo}/releases/latest" "$tmp_index" application/json
    version="$(sed -n "s/.*\"tag_name\": *\"${tag_pattern}\".*/\1/p" "$tmp_index" | head -n 1)"
  else
    page=1
    while [ -z "$version" ] && [ "$page" -le 10 ]; do
      fetch "https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}" "$tmp_index"
      version="$(sed -n "s/.*\"tag_name\": *\"${tag_pattern}\".*/\1/p" "$tmp_index" | head -n 1)"
      grep -q '"tag_name"' "$tmp_index" || break
      page=$((page + 1))
    done
  fi
  rm -f "$tmp_index"
  [ -n "$version" ] || fail "could not find a ${channel} release; set YUNOO_VERSION"
fi
case "$version" in
  *-preview.*)
    printf '%s\n' \
      "Yunoo ${version} is a preview build." \
      "  Preview builds are cut by maintainers from unreleased branches to exercise the release" \
      "  pipeline. They can be broken, receive no fixes, and are never offered as updates." \
      "  Set YUNOO_CHANNEL=stable (the default) for a supported build." >&2
    if [ "$channel" != "preview" ] && [ -z "${YUNOO_VERSION:-}" ]; then
      fail "refusing a preview build that was not explicitly requested"
    fi
    ;;
esac

stem="yunoo-${version}-${platform}-${arch}"
archive="${stem}.tar.gz"
versions_dir="${yunoo_home}/runtime/versions"
target_dir="${versions_dir}/${version}"

if [ -f "${target_dir}/.install-complete" ] && [ "$(cat "${target_dir}/.install-complete")" = "$version" ]; then
  step "Version ${version} is already downloaded."
else
  mkdir -p "$versions_dir"
  staging="$(mktemp -d "${versions_dir}/.staging-XXXXXX")"
  download_pid=
  trap '[ -z "$download_pid" ] || { kill "$download_pid" 2>/dev/null || true; wait "$download_pid" 2>/dev/null || true; }; rm -rf "$staging"' EXIT
  trap 'printf "\n" >&2; exit 130' INT
  trap 'printf "\n" >&2; exit 143' TERM

  if "$interactive"; then printf '\r\033[2K' >&2; fi
  printf '  %sInstalling%s Yunoo %s%s%s\n\n' "$muted" "$reset" "$bold" "$version" "$reset" >&2
  step "Downloading..."
  fetch_status=0
  fetch "${base_url}/v${version}/SHA256SUMS" "${staging}/SHA256SUMS" || fetch_status=$?
  if [ "$fetch_status" -eq 44 ]; then
    fail "Yunoo ${version} has no release archive for ${platform}-${arch}"
  elif [ "$fetch_status" -ne 0 ]; then
    fail "could not download the release checksums"
  fi
  expected="$(grep " \*\{0,1\}${archive}\$" "${staging}/SHA256SUMS" | cut -d' ' -f1)"
  [ -n "$expected" ] || fail "Yunoo ${version} has no release archive for ${platform}-${arch}"
  download "${base_url}/v${version}/${archive}" "${staging}/${archive}" || fail "could not download ${archive}"

  step "Verifying the download..."
  actual="$(checksum "${staging}/${archive}")"
  [ "$actual" = "$expected" ] || fail "checksum mismatch for ${archive}"

  step "Extracting Yunoo..."
  tar -xzf "${staging}/${archive}" -C "$staging" --strip-components=1
  rm -f "${staging}/${archive}" "${staging}/SHA256SUMS"
  "${staging}/yunoo" --version >/dev/null || fail "the downloaded executable does not run"
  printf '%s\n' "$version" > "${staging}/.install-complete"

  rm -rf "$target_dir"
  mv "$staging" "$target_dir"
  # When a concurrent install published first, mv moved this copy inside it; keep only theirs.
  rm -rf "${target_dir}/${staging##*/}"
  trap - EXIT
fi

step "Setting up the yunoo command..."
mkdir -p "$bin_dir"
# Exec by absolute path: through a symlink, argv0 is the link, and the Cursor SDK looks for its
# helpers beside it. yunoo update and yunoo install write the same script.
nl='
'
launcher_head="#!/bin/sh${nl}exec '"
launcher_tail="' \"\$@\"${nl}"
# The x keeps a trailing newline in the path through command substitution.
launcher_script() {
  quoted="$(printf '%sx' "$1" | sed "s/'/'\\\\''/g")"
  printf '%s%s%s' "$launcher_head" "${quoted%x}" "$launcher_tail"
}
# The executable an unedited launcher script at $1 runs; a user's own wrapper prints nothing.
script_yunoo() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le 4096 ] || return 0
  contents="$(cat "$1"; printf x)"
  contents="${contents%x}"
  case "$contents" in "$launcher_head"*"$launcher_tail") ;; *) return 0 ;; esac
  quoted="${contents#"$launcher_head"}"
  unquoted="$(printf '%sx' "${quoted%"$launcher_tail"}" | sed "s/'\\\\''/'/g")"
  unquoted="${unquoted%x}"
  [ -n "$unquoted" ] && [ "$(launcher_script "$unquoted"; printf x)" = "${contents}x" ] && printf '%s' "$unquoted"
  return 0
}
# Replace only this home's own yunoo launchers: into its versions, or the desktop app's launcher.
# Anything else (a user's script, a copied binary) belongs to someone else.
# Exactly <versions>/<version>/yunoo ($1 under $2), never another program inside a version.
version_yunoo() {
  case "$1" in "$2"/*) ;; *) return 1 ;; esac
  case "${1#"$2"/}" in */*/*) return 1 ;; */yunoo) return 0 ;; *) return 1 ;; esac
}
slot_empty=true
if [ -e "${bin_dir}/yunoo" ] || [ -L "${bin_dir}/yunoo" ]; then
  slot_empty=false
  owned=false
  real_versions_dir="$(CDPATH='' cd -P -- "$versions_dir" && pwd)"
  if [ -L "${bin_dir}/yunoo" ]; then
    existing="$(readlink "${bin_dir}/yunoo" 2>/dev/null || true)"
    case "$existing" in /*) ;; *) existing="${bin_dir}/${existing}" ;; esac
  else
    existing="$(script_yunoo "${bin_dir}/yunoo")"
  fi
  if [ -n "$existing" ]; then
    # Through a symlinked yunoo home the path names the alias; resolve its folder to compare.
    existing_dir="$(CDPATH='' cd -P -- "$(dirname -- "$existing")" 2>/dev/null && pwd || true)"
    # The text alone counts only without . or .. segments (a pruned version leaves a dangling path).
    case "$existing" in
      */./* | */../* | */. | */..) ;;
      *)
        if version_yunoo "$existing" "$versions_dir" || version_yunoo "$existing" "$real_versions_dir" ||
          [ "$existing" = "${yunoo_home}/bin/yunoo" ]; then owned=true; fi
        ;;
    esac
    if [ -n "$existing_dir" ] && version_yunoo "${existing_dir}/${existing##*/}" "$real_versions_dir"; then
      owned=true
    fi
  fi
  "$owned" || fail "another yunoo is already at ${bin_dir}/yunoo. Remove it and run this again, or run ${target_dir}/yunoo directly."
fi
launcher_tmp="$(mktemp "${bin_dir}/.yunoo.XXXXXX")"
trap 'rm -f "$launcher_tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
launcher_script "${target_dir}/yunoo" > "$launcher_tmp"
chmod 755 "$launcher_tmp"
# An empty spot is hard-linked without -f, so a file that appears after the check above is kept.
if "$slot_empty"; then
  ln "$launcher_tmp" "${bin_dir}/yunoo" || fail "could not write ${bin_dir}/yunoo; something else was created there."
else
  # Known race, accepted: a file written here after the ownership check above is overwritten.
  # mv replaces a legacy symlink rather than writing through it.
  mv -f "$launcher_tmp" "${bin_dir}/yunoo"
fi
rm -f "$launcher_tmp"
trap - EXIT
# Pruning keeps what this launcher points at; a background service cannot see bin_dir otherwise.
launcher="$(CDPATH='' cd -P -- "$bin_dir" && pwd)/yunoo"
launchers="${yunoo_home}/runtime/launchers"
grep -qxF "$launcher" "$launchers" 2>/dev/null || printf '%s\n' "$launcher" >> "$launchers"
if "$interactive"; then printf '\r\033[2K' >&2; fi
printf '  %sInstalled Yunoo %s%s\n\n' "$green" "$version" "$reset" >&2
# Root, who ran this as the user it just made, asks what follows.
[ -z "${YUNOO_ROOT_ASKS:-}" ] || exit 0
if "$first_install"; then offer_protection "${target_dir}/yunoo"; fi
if [ "$platform" = linux ] && ask_setup; then exec "${target_dir}/yunoo" up </dev/tty; fi
# The folder a shell reads its startup file from: $1 when set and safe to paste, else $2 when
# unset. A set but unsafe folder prints nothing, since the default would never be read.
read_from() {
  case "$1" in
    "") printf '%s' "$2" ;;
    /*) case "$1" in *[!A-Za-z0-9_./-]*) ;; *) printf '%s' "$1" ;; esac ;;
  esac
}
# A command to paste for zsh, Linux bash, or fish, like `yunoo install` prints. macOS bash reads only
# one of several startup files, so no single file is safe to change there.
path_command=
path_rest="$bin_dir"
path_prefix=
case "$bin_dir" in "$HOME"/*) path_rest="${bin_dir#"$HOME"}" path_prefix='$HOME' ;; esac
case "$path_rest" in *[!A-Za-z0-9_./-]*) path_rest= ;; esac
if [ -n "$path_rest" ]; then
  # Last on PATH, so it never shadows another yunoo.
  path_line="export PATH=\"\$PATH:${path_prefix}${path_rest}\""
  shell_name="${SHELL:-}"
  case "${shell_name##*/}" in
    zsh)
      # zsh reads .zshrc from ZDOTDIR when it is set; ~/.zshrc would never be read then.
      zsh_dir="$(read_from "${ZDOTDIR:-}" '~')"
      [ -z "$zsh_dir" ] || path_command="printf '\\n%s\\n' '${path_line}' >> ${zsh_dir}/.zshrc" ;;
    bash) [ "$platform" = darwin ] || path_command="printf '\\n%s\\n' '${path_line}' >> ~/.bashrc" ;;
    fish)
      # --path changes $PATH itself; fish_user_paths would go ahead of the system folders.
      config_dir="$(read_from "${XDG_CONFIG_HOME:-}" '~/.config')"
      fish_dir="${config_dir}/fish"
      [ -z "$config_dir" ] || path_command="mkdir -p ${fish_dir} && printf '\\n%s\\n' 'fish_add_path --append --path ${path_prefix}${path_rest}' >> ${fish_dir}/config.fish" ;;
  esac
fi
# A yunoo earlier on PATH runs instead; the PATH command adds this folder last.
# A PATH entry with a trailing slash gives `dir//yunoo`.
first_yunoo="$(command -v yunoo 2>/dev/null | tr -s / || true)"
case "$first_yunoo" in "" | "${bin_dir}/yunoo") first_yunoo= ;; esac
if [ -n "$first_yunoo" ]; then
  shown="$(printf '%sx' "${bin_dir}/yunoo" | sed "s/'/'\\\\''/g")"
  printf "  Another yunoo at %s runs first, so run %s'%s'%s to use this one.\\n\\n" "$first_yunoo" "$bold" "${shown%x}" "$reset"
else
  case ":${PATH}:" in
    *":${bin_dir}:"* | *":${bin_dir}/:"*) printf '  Run %syunoo%s to use Yunoo here, or %syunoo up%s to use it from your other devices.\n\n' "$bold" "$reset" "$bold" "$reset" ;;
    *)
      # Debian's and Ubuntu's ~/.profile adds ~/.local/bin once it exists, and a bash login reads
      # ~/.profile only when neither ~/.bash_profile nor ~/.bash_login does.
      if [ "$platform" = linux ] && [ "${shell_name##*/}" = bash ] && [ "$bin_dir" = "$HOME/.local/bin" ] &&
        [ ! -e "$HOME/.bash_profile" ] && [ ! -e "$HOME/.bash_login" ] &&
        grep -qF '$HOME/.local/bin' "$HOME/.profile" 2>/dev/null; then
        printf '  Connect as %s and run %syunoo up%s.\n\n' "$(id -un)" "$bold" "$reset"
      elif [ -n "$path_command" ]; then
        printf '  %s is not on your PATH yet. Add it with:\n\n    %s\n\n  Then open a new terminal and run %syunoo%s.\n\n' "$bin_dir" "$path_command" "$bold" "$reset"
      else
        printf '  Add %s to your PATH, then run %syunoo%s.\n\n' "$bin_dir" "$bold" "$reset"
      fi
      ;;
  esac
fi
