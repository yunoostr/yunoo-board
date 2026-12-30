#!/bin/sh
# The real scripts/install.sh on a throwaway machine (the CI runner), run as root after cli.sh, which
# leaves the checkout in /opt/yunoo-trial and node in /usr/local/bin: what someone sees and gets who
# installs Yunoo with and without protection. Releases come from a server on this machine; the yunoo
# in them runs the checkout.
set -u
passed=0
pass() { echo "PASS $1"; passed=$((passed + 1)); }
fail() { echo "FAIL $1"; printf '%s\n' "${out-}" | tail -n 25 | sed 's/^/  /'; }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }
said() { printf '%s' "$out" | grep -qF -- "$1"; }

if id yunoo >/dev/null 2>&1 || id yunoo-bots >/dev/null 2>&1 || [ -e /home/yunoo ]; then
  echo "FAIL this machine already has a yunoo or yunoo-bots account"
  exit 1
fi
agents=/var/lib/yunoo-bots.agents
password=trial-password
useradd -m -K HOME_MODE=0750 -s /bin/bash -G sudo trialsudo && echo "trialsudo:$password" | chpasswd

# Two releases that offer protection, and one from before, whose help doesn't say so. `up` is not
# what is tried here: it only says who ran it.
www=$(mktemp -d /var/tmp/yunoo-trial-www.XXXXXX) && chmod 755 "$www"
arch=x64
[ "$(uname -m)" = aarch64 ] && arch=arm64
release() {
  name="yunoo-$1-linux-$arch"
  mkdir -p "$www/v$1/$name"
  {
    printf '#!/bin/sh\n[ "${1-}" = up ] && echo "up ran as $(id -un)" && exit 0\n%s\n' "$2"
    echo 'exec /usr/local/bin/node /opt/yunoo-trial/apps/server/src/bin.ts "$@"'
  } >"$www/v$1/$name/yunoo"
  chmod 755 "$www/v$1/$name/yunoo"
  (cd "$www/v$1" && tar -czf "$name.tar.gz" "$name" && sha256sum "$name.tar.gz" >SHA256SUMS)
}
release 9.0.0 ''
release 9.0.1 ''
release 8.0.0 '[ "$*" = "protect --help" ] && echo "SUBCOMMANDS status login" && exit 0'
cp /opt/yunoo-trial/scripts/install.sh "$www/install.sh"
chmod -R a+rX "$www"
/usr/local/bin/node -e '
  const [fs, http, path] = ["fs", "http", "path"].map((name) => require("node:" + name));
  const server = http.createServer((request, response) => {
    fs.readFile(path.join(process.argv[1], path.normalize(request.url)), (error, data) =>
      response.writeHead(error ? 404 : 200).end(data));
  });
  server.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[2], String(server.address().port)));
' "$www" "$www/port" &
service=$!
for _ in $(seq 1 100); do
  [ -s "$www/port" ] && break
  sleep 0.1
done
url="http://127.0.0.1:$(cat "$www/port")"

# `as root` or `as trialsudo`, in that account's home, as its own session would run it.
as() {
  account="$1"
  shift
  if [ "$account" = root ]; then
    env -C /root -u SUDO_USER HOME=/root NO_COLOR=1 "$@"
  else
    setpriv --reuid "$account" --regid "$account" --init-groups env -C "/home/$account" -i HOME="/home/$account" USER="$account" \
      SHELL=/bin/bash PATH=/usr/local/bin:/usr/bin:/bin NO_COLOR=1 "$@"
  fi
}
line="curl -fsSL $url/install.sh | YUNOO_VERSION=\$VERSION YUNOO_RELEASE_BASE_URL=$url YUNOO_INSTALL_SCRIPT_URL=$url/install.sh sh"
# Without a terminal: `script_install <account> <version> [NAME=value...]`.
script_install() {
  account="$1"
  version="$2"
  shift 2
  out=$(as "$account" env VERSION="$version" "$@" setsid -w timeout 300 sh -c "export YUNOO_CREATE_USER=\${YUNOO_CREATE_USER-}; $line" 2>&1 </dev/null)
}
# In a terminal: `person_installs <account> <version> [<question>=<answer>...]`. Each answer is typed
# once its question shows, for the nth time when it comes n times. The log starts with the command
# itself, so what marks the end is computed: it can't be read there. The trap stands for a session's
# own shell, which Ctrl-C doesn't end.
person_installs() {
  account="$1"
  version="$2"
  shift 2
  log="$www/log"
  rm -f "$log" && install -o "$account" -m 600 /dev/null "$log" && chmod 777 "$www"
  {
    asked=""
    for step in "$@"; do
      question=${step%%=*}
      asked="$asked$question
"
      times=$(printf '%s' "$asked" | grep -cxF -- "$question")
      for _ in $(seq 1 3000); do
        [ "$(grep -oF -- "$question" "$log" | wc -l)" -ge "$times" ] && break
        grep -q TRIAL-2 "$log" && break
        sleep 0.1
      done
      sleep 0.3
      printf '%s\n' "${step#*=}"
    done
    for _ in $(seq 1 3000); do
      grep -q TRIAL-2 "$log" && break
      sleep 0.1
    done
  } | as "$account" env VERSION="$version" timeout 600 script -qfec "trap : INT; $line; echo TRIAL-\$((1 + 1))" "$log" >/dev/null 2>&1
  out=$(tr -d '\r' <"$log")
}
again() { rm -rf /home/trialsudo/.yunoo /home/trialsudo/.local; }
unprotected() { ! id yunoo-bots >/dev/null 2>&1 && ! getent group yunoo-work >/dev/null && [ ! -e /etc/sudoers.d/yunoo-protect ] && [ ! -e "/home/$1/.yunoo/userdata/protect.json" ]; }
works() { as "$1" "/home/$1/.local/bin/yunoo" --version >/dev/null 2>&1; }
yunoo() { as "$1" "/home/$1/.local/bin/yunoo" protect status 2>&1; }
# Agents already there, so that nothing is downloaded, for $1. Codex's says it isn't signed in,
# Claude Code's who runs it.
stand_ins() {
  mkdir -p $agents/claude/99.0.0 $agents/codex/99.0.0/bin
  printf '#!/bin/sh\n[ "$1" = login ] && exit 1\nexit 0\n' >$agents/codex/99.0.0/bin/codex
  printf '#!/bin/sh\n[ "$1" = auth ] && exit 0\necho "account=$(id -un)"\n' >$agents/claude/99.0.0/claude
  ln -sfn 99.0.0 $agents/claude/current && ln -sfn 99.0.0 $agents/codex/current
  chmod 755 $agents/claude/99.0.0/claude $agents/codex/99.0.0/bin/codex && chown -hR "$1:$1" $agents/claude $agents/codex
  # Left as it is when it is already theirs: the bots' group reads it.
  [ "$(stat -c %U $agents)" = "$1" ] || chown "$1:$1" $agents
}
create='Create a user named yunoo and install Yunoo there?'
protect='Protect my apps? [Y/n]'
setup='Set up Yunoo on this server now?'
sudo_asks='password for trialsudo'

# A user with sudo, on a machine without Yunoo.
script_install trialsudo 9.0.0
check "an install without a terminal asks nothing, protects nothing and says how to later" "! said '[Y/n]' && said 'Run yunoo protect to protect them.' && unprotected trialsudo && works trialsudo"
again
person_installs trialsudo 8.0.0 "$setup=n"
check "a release that doesn't offer protection is installed without a word of it" "said 'Installed Yunoo 8.0.0' && ! said 'Protect my apps' && ! said 'yunoo protect' && unprotected trialsudo"
again
person_installs trialsudo 9.0.0 "$protect=n" "$setup=n"
check "no leaves Yunoo installed, without protection" "said 'Your apps are not protected: bots in Full access can use all of them.' && unprotected trialsudo && works trialsudo"
again
person_installs trialsudo 9.0.0 "Finding your release...=" "$protect=n" "$setup=n"
check "an Enter typed before the question doesn't answer it" "said 'Your apps are not protected: bots in Full access can use all of them.' && ! said '$sudo_asks' && ! said 'up ran' && unprotected trialsudo && works trialsudo"
again
person_installs trialsudo 9.0.0 "$protect=y" "$sudo_asks=wrong" "$sudo_asks=wrong" "$sudo_asks=wrong" "$setup=y"
check "a refused password leaves Yunoo installed, says so and goes on" "said 'Your apps are not protected. Yunoo is installed, and your bots work without it.' && said 'up ran as trialsudo' && unprotected trialsudo && works trialsudo"
again
interrupt=$(printf '\003')
person_installs trialsudo 9.0.0 "$protect=y" "$sudo_asks=$interrupt" "$setup=y"
check "so does Ctrl-C at the password" "said 'Your apps are not protected.' && said 'up ran as trialsudo' && unprotected trialsudo"
again
chmod 755 /home/trialsudo
person_installs trialsudo 9.0.0 "$protect=y" "$sudo_asks=$password" "$setup=y"
check "an older account's open home stops protection, not the install, and says how to close it" "said 'Close it with: chmod o-rwx /home/trialsudo. Then try again.' && said 'Your apps are not protected. Yunoo is installed' && said 'up ran as trialsudo' && unprotected trialsudo && works trialsudo"
check "and that home is left as it was" "[ \"\$(stat -c %a /home/trialsudo)\" = 755 ]"
chmod 750 /home/trialsudo
again
stand_ins trialsudo
person_installs trialsudo 9.0.0 "$protect=" "$sudo_asks=$password" "$setup=n"
check "Enter and the password turn protection on, asking for the password once" "said 'Your apps are protected.' && [ \"\$(printf '%s' \"\$out\" | grep -c '$sudo_asks')\" -eq 1 ] && id yunoo-bots >/dev/null 2>&1"
check "and it says how to log the bots in" "said 'Connect your bots, one at a time:' && said 'yunoo protect login claude' && said 'yunoo protect login codex' && said 'yunoo protect login github'"
out=$(yunoo trialsudo)
check "their owner can start them" "said 'This account can start them'"

# Updates, with protection on, then off.
kept() { cat /etc/sudoers.d/yunoo-protect /home/trialsudo/.yunoo/userdata/protect.json 2>/dev/null | sha256sum; }
before=$(kept)
person_installs trialsudo 9.0.1 "$setup=n"
check "an update asks nothing about protection and leaves it on" "said 'Installed Yunoo 9.0.1' && ! said 'Protect my apps' && [ \"\$(kept)\" = \"$before\" ] && yunoo trialsudo | grep -q 'This account can start them'"
script_install trialsudo 9.0.0
check "so does one without a terminal" "said 'Installed Yunoo 9.0.0' && ! said 'protect' && [ \"\$(kept)\" = \"$before\" ]"
bin=/home/trialsudo/.local/bin/yunoo
as root $bin protect --user trialsudo >/dev/null 2>&1
out="$? $(yunoo trialsudo)"
check "turning it on again changes nothing" "said '0 ' && [ \"\$(kept)\" = \"$before\" ] && said 'This account can start them'"
as root $bin protect --off --user trialsudo >/dev/null 2>&1
out=$(as root $bin protect --off --user trialsudo 2>&1)
code=$?
check "turning it off twice is fine" "[ $code -eq 0 ] && said 'Protection is off' && unprotected trialsudo && yunoo trialsudo | grep -q 'Protection is off'"
person_installs trialsudo 9.0.1 "$setup=n"
check "an update leaves it off, and doesn't ask either" "said 'Installed Yunoo 9.0.1' && ! said 'Protect my apps' && unprotected trialsudo"
as root $bin protect --off --delete --yes --user trialsudo >/dev/null 2>&1

# Root on a new server: a yunoo account that has no sudo.
no_yunoo() {
  loginctl disable-linger yunoo 2>/dev/null
  loginctl terminate-user yunoo 2>/dev/null
  for _ in $(seq 1 50); do
    pkill -KILL -u yunoo 2>/dev/null || break
    sleep 0.1
  done
  userdel -r yunoo 2>/dev/null
  ! id yunoo >/dev/null 2>&1 && [ ! -e /home/yunoo ]
}
# Homes are born open from here, as on Debian.
sed -i '/^[[:space:]]*HOME_MODE/d' /etc/login.defs && echo 'HOME_MODE 0755' >>/etc/login.defs
useradd -m -s /bin/bash yunoo
script_install root 9.0.0 YUNOO_CREATE_USER=1
check "root installs for a yunoo account that was there, and leaves its open home as it was" "said 'Using the existing user yunoo.' && works yunoo && unprotected yunoo && [ \"\$(stat -c %a /home/yunoo)\" = 755 ]"
check "that account goes away for the next try" "no_yunoo"
script_install root 9.0.0 YUNOO_CREATE_USER=1
check "root without a terminal gets the command to run later, and no protection" "! said '[Y/n]' && said 'Run /home/yunoo/.local/bin/yunoo protect --user yunoo to protect them, as root.' && unprotected yunoo && works yunoo"
check "the home it made is closed to other accounts" "[ \"\$(stat -c %a /home/yunoo)\" = 750 ]"
check "that account goes away too" "no_yunoo"
# Agents that aren't yunoo's: the activation stops once the bots' account is made, and undoes it.
stand_ins root
person_installs root 9.0.0 "$create=y" "$protect=y" "$setup=y"
check "an activation that fails halfway leaves yunoo working as without protection" "said 'Your apps are not protected.' && said 'up ran as yunoo' && unprotected yunoo && works yunoo && yunoo yunoo | grep -q 'Protection is off'"
check "and that one" "no_yunoo"
rm -rf $agents
# The agents themselves, from their publishers.
person_installs root 9.0.0 "$create=y" "$protect=y" "$setup=n"
check "root turns protection on for the account it just made" "said 'Protection is on' && said 'Connect your bots, as yunoo, one at a time:' && [ \"\$(stat -c %U /home/yunoo/.yunoo/userdata/protect.json)\" = yunoo ]"
check "and nothing in that account's home is root's" "[ -z \"\$(find /home/yunoo -user root)\" ]"
out=$(yunoo yunoo)
check "yunoo can start the bots, without any other right" "said 'This account can start them' && ! as yunoo sudo -n true 2>/dev/null"
stand_ins yunoo
bot=/home/yunoo/.yunoo/bots/gojo
as yunoo sh -c "mkdir -p $bot/chat $bot/memory && echo 'Be kind.' >$bot/SOUL.md && : >$bot/MEMORY.md && echo '{}' >$bot/bot.json"
out=$(as yunoo /usr/local/bin/node /opt/yunoo-trial/apps/server/scripts/protect-trial-server.ts chat /home/yunoo/.yunoo gojo 2>&1)
check "a bot then works as yunoo-bots" "said 'account=yunoo-bots'"
as root /home/yunoo/.local/bin/yunoo protect --off --delete --yes --user yunoo >/dev/null 2>&1
check "off leaves nothing of it" "unprotected yunoo && [ ! -e /var/lib/yunoo-bots ]"

kill "$service"
rm -rf "$www"
# Every check has to have run; the number changes with each check added or removed above.
if [ "$passed" -eq 28 ]; then echo "DONE installer $passed"; else echo "FAIL $passed of 28 checks passed"; exit 1; fi
