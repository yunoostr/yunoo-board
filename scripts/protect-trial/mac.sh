#!/bin/sh
# What protection holds on macOS, checked as root on a throwaway Mac: `sudo sh mac.sh` from the
# account whose session is open, which is what the bots must not reach. First what is macOS's own,
# then every check of trial.sh, the Linux trial, with the commands it calls that macOS lacks.
# The scripts under test are written to $1 by apps/server/scripts/protect-scripts.ts.
work="$1"
here=$(cd "$(dirname "$0")" && pwd)
person="${SUDO_USER:?run this with sudo}"
tools=/opt/shims
clean=/usr/bin:/bin:/usr/sbin:/sbin
bots=/private/var/yunoo-bots
rule=/Library/LaunchDaemons/org.yunoo.bots.plist
socket=/private/var/run/yunoo-bots.sock
agents=$bots.agents
failed=0
mac=0
check() { if eval "$2"; then echo "PASS $1"; mac=$((mac + 1)); else echo "FAIL $1"; failed=1; fi; }
cd /
umask 022
export LC_ALL=C
sw_vers -productVersion
csrutil status

# What trial.sh calls, by its Linux name. The scripts under test never see these.
mkdir -p $tools /opt/work /opt/trial
tool() { cat >"$tools/$1" && chmod 755 "$tools/$1"; }
tool stat <<'TOOL'
#!/bin/sh
[ "$1" = -c ] || exec /usr/bin/stat "$@"
format=$(printf '%s' "$2" | sed 's/%a/%Lp/g; s/%U/%Su/g; s/%G/%Sg/g; s/%s/%z/g; s/%n/%N/g')
shift 2
exec /usr/bin/stat -f "$format" "$@"
TOOL
tool setsid <<'TOOL'
#!/usr/bin/perl
use POSIX;
if (!defined(setsid()) || POSIX::getpgrp() != $$) { fork and exit; setsid() }
exec @ARGV;
TOOL
tool flock <<'TOOL'
#!/bin/sh
wait=
[ "$1" != -n ] || { wait="-t 0"; shift; }
exec /usr/bin/lockf -k $wait "$@"
TOOL
tool sha256sum <<'TOOL'
#!/bin/sh
exec /usr/bin/shasum -a 256 "$@"
TOOL
tool su <<'TOOL'
#!/bin/sh
who="$1"
while [ "$1" != -c ]; do shift; done
exec /usr/bin/sudo -H -u "$who" /usr/bin/env PATH=/opt/shims:/usr/bin:/bin:/usr/sbin:/sbin /bin/sh -c "$2"
TOOL
tool getent <<'TOOL'
#!/bin/sh
case "$1" in
  group) dscl . -read "/Groups/$2" PrimaryGroupID 2>/dev/null ;;
  passwd) dscl . -read "/Users/$2" UserShell 2>/dev/null ;;
esac
TOOL
tool useradd <<'TOOL'
#!/bin/sh
for name; do :; done
uid=$(($(dscl . -list /Users UniqueID | awk '{ print $2 }' | sort -n | tail -n 1) + 1))
[ "$uid" -gt 600 ] && [ "$uid" -lt 60000 ] || uid=$((600 + $(date +%s) % 5000))
dscl . -create "/Users/$name" && dscl . -create "/Users/$name" UserShell /bin/sh &&
  dscl . -create "/Users/$name" NFSHomeDirectory "/Users/$name" &&
  dscl . -create "/Users/$name" PrimaryGroupID 20 && dscl . -create "/Users/$name" UniqueID "$uid" &&
  dscacheutil -flushcache && mkdir -p "/Users/$name" && chown "$name:staff" "/Users/$name" && chmod 750 "/Users/$name"
TOOL
tool userdel <<'TOOL'
#!/bin/sh
for name; do :; done
dscl . -delete "/Users/$name" && dscacheutil -flushcache && rm -rf "/Users/${name:?}"
TOOL
# How the server starts something as the bots: values may come on descriptor 5.
cp "$work/as-bots.json" /opt/trial/as-bots.json
tool as-bots <<'TOOL'
#!/usr/bin/perl
use JSON::PP;
open(my $file, "<", "/opt/trial/as-bots.json") or die;
my @start = @{decode_json(join("", <$file>))};
$start[-1] = $ENV{RUN} // "";
exec @start, @ARGV;
TOOL
cp "$work"/*.sh /opt/work/
chmod -R a+rX /opt/shims /opt/trial /opt/work

export PATH="$tools:$clean"
root() { PATH=$clean /bin/sh /opt/work/root.sh "$@"; }
in_bots() { su yunoo-bots -c "$1"; }
as_person() { sudo -H -u "$person" /usr/bin/env PATH="$tools:$clean" /bin/sh -c "$1"; }
stand_in() {
  mkdir -p "$(dirname "$1/$2")" && printf '#!/bin/sh\n%s\n' "$3" >"$1/$2" && chmod 755 "$1/$2"
}
stand_in /opt/mac claude/1.0.0/claude 'echo 1.0.0'
stand_in /opt/mac codex/1.0.0/bin/codex 'echo 1.0.0'
job() { launchctl print system/org.yunoo.bots >/dev/null 2>&1; }
# Kills what asked for the bots, and nothing of theirs: says each one, its parent and its account.
# macOS reads no option after the pattern: one put there is a pattern too.
kill_askers() {
  asked=$(pgrep -U "$person" -f 'as-bots|PF_UNIX' | tr '\n' ' ')
  [ -n "$asked" ] || return 0
  ps -o pid=,ppid=,ruser=,command= -p "$(echo $asked | tr ' ' ',')" | cut -c1-60 | sed 's/^/kills /' | tee -a /tmp/killed
  kill -KILL $asked
}
# Waits up to $1 seconds until the bots run nothing named $2, and says how long that took.
ended_within() {
  /usr/bin/perl -MTime::HiRes=time,sleep -e 'my ($most, $name) = @ARGV; my $from = time;
    while (`pgrep -u yunoo-bots -f "$name"`) {
      if (time - $from > $most) { print "still there after ${most}s\n", `ps -axo user,pid,ppid,pgid,stat,wchan,etime,command | grep "^yunoo-bots" | cut -c1-150`; exit 1 }
      sleep 0.05;
    }
    printf "(ended after %.1fs)\n", time - $from' "$1" "$2"
}
nothing_left() {
  ! id yunoo-bots >/dev/null 2>&1 && ! dscl . -read /Users/yunoo-bots >/dev/null 2>&1 &&
    ! dscl . -read /Groups/yunoo-work >/dev/null 2>&1 && ! job && [ ! -e "$rule" ] && [ ! -e "$socket" ]
}
no_files() { [ -z "$(ls -d $bots* 2>/dev/null)" ]; }

for script in /opt/work/*.sh; do
  check "macOS's shell reads $(basename "$script")" "/bin/sh -n $script"
done

# A person's home that every account can enter, as on a Mac set up long ago.
home=/Users/$person
mode=$(stat -c %a "$home")
chmod 755 "$home"
root on "$person" /opt/mac >/tmp/open.out 2>&1
check "a home open to every account stops the activation, and says what to do" "[ $? -ne 0 ] && grep -q 'chmod o-rwx $home' /tmp/open.out"
check "and leaves the Mac as it was" "nothing_left && no_files"
chmod "$mode" "$home"
chmod o-rwx "$home"

# macOS keeps the job from starting, as when its item was switched off in System Settings.
mkdir -p /opt/refuses
cat >/opt/refuses/launchctl <<'REFUSES'
#!/bin/sh
[ "$1" = bootstrap ] || exec /bin/launchctl "$@"
REFUSES
chmod 755 /opt/refuses/launchctl
PATH=/opt/refuses:$clean /bin/sh /opt/work/root.sh on "$person" /opt/mac >/tmp/refused.out 2>&1
check "a job macOS doesn't start stops the activation, and says what to do" "[ $? -ne 0 ] && grep -q 'Login Items' /tmp/refused.out || { cat /tmp/refused.out; false; }"
check "and leaves the Mac as it was too" "nothing_left && no_files"

# Kills $1 after $2 seconds; what it was running at that moment ends by itself.
cut_after() {
  sleep "$2"
  kill -KILL "$1" 2>/dev/null
  wait "$1" 2>/dev/null
  sleep 1
}
# Cut anywhere, an activation is finished by the next one, or taken away.
for after in 0.1 0.3 0.6 1 1.5 2 3; do
  PATH=$clean /bin/sh /opt/work/root.sh on "$person" /opt/mac >/dev/null 2>&1 &
  cut_after $! $after
  root off "$person" delete >/tmp/cut.out 2>&1
  check "off after an activation cut at ${after}s leaves nothing" "[ $? -eq 0 ] && nothing_left && no_files || { cat /tmp/cut.out; false; }"
done
for after in 0.2 0.5 1 2; do
  PATH=$clean /bin/sh /opt/work/root.sh on "$person" /opt/mac >/dev/null 2>&1 &
  cut_after $! $after
  check "an activation cut at ${after}s is finished by the next" "root on '$person' /opt/mac >/tmp/again.out 2>&1 && [ \"\$(as_person 'as-bots /usr/bin/id -un')\" = yunoo-bots ] || { cat /tmp/again.out; false; }"
  PATH=$clean /bin/sh /opt/work/root.sh off "$person" >/dev/null 2>&1 &
  cut_after $! $after
  root off "$person" delete >/tmp/cut.out 2>&1
  check "off cut at ${after}s is finished by the next" "[ $? -eq 0 ] && nothing_left && no_files || { cat /tmp/cut.out; false; }"
done

# Killed once the account is made, before it gets its folder: $1 is the command that ends it.
cut_at() {
  mkdir -p "/opt/cut-$1"
  printf '#!/bin/sh\nkill -KILL $PPID\n' >"/opt/cut-$1/$1"
  chmod 755 "/opt/cut-$1/$1"
  PATH=/opt/cut-$1:$clean /bin/sh /opt/work/root.sh on "$person" /opt/mac >/dev/null 2>&1
}
cut_at chown
check "an activation cut short leaves the account without its folder, closed already" "id yunoo-bots >/dev/null 2>&1 && [ \"\$(stat -c '%U %a' $bots)\" = 'root 700' ] && root on '$person' /opt/mac >/dev/null 2>&1 && [ \"\$(stat -c '%U %a' $bots)\" = 'yunoo-bots 700' ]"
# The same over files kept from before: they still are the first person's bots'.
in_bots "echo kept >$bots/keep"
root off "$person" >/dev/null
cut_at chmod
root on nobody /opt/mac >/tmp/other.out 2>&1
check "one cut short over kept files is finished by its owner alone" "[ $? -ne 0 ] && grep -q 'kept from $person' /tmp/other.out && id yunoo-bots >/dev/null 2>&1 && [ ! -e $rule ] && root on '$person' /opt/mac >/dev/null 2>&1 && [ \"\$(stat -c %U $bots/keep)\" = yunoo-bots ]"
root off "$person" delete >/dev/null

root on "$person" /opt/mac >/tmp/on.out 2>&1
check "on succeeds" "[ $? -eq 0 ] || { cat /tmp/on.out; false; }"
job || exit 1
uid=$(id -u yunoo-bots)
pids=$(launchctl print system/org.yunoo.bots | grep -c 'state = ')
check "on again changes nothing" "before=\$(cksum $rule; id yunoo-bots) && root on '$person' >/dev/null && [ \"\$(cksum $rule; id yunoo-bots)\" = \"\$before\" ] && [ $pids -gt 0 ]"
check "the account is among those macOS shows nowhere" "[ $uid -lt 500 ] && [ \"\$(dscl . -read /Users/yunoo-bots IsHidden | sed 's/.*:IsHidden/IsHidden/')\" = 'IsHidden: 1' ]"
cat >/tmp/hidden.js <<'JS'
ObjC.import("Collaboration");
const seen = (name) => $.CBIdentity.identityWithNameAuthority(name, $.CBIdentityAuthority.localIdentityAuthority).isHidden;
function run(names) { return names.map(seen).join(" "); }
JS
check "macOS itself calls it hidden, and the person's not" "[ \"\$(osascript -l JavaScript /tmp/hidden.js yunoo-bots $person)\" = 'true false' ]"
check "no password opens it, and it has no shell" "! dscl . -authonly yunoo-bots '' 2>/dev/null && [ \"\$(dscl . -read /Users/yunoo-bots UserShell)\" = 'UserShell: /usr/bin/false' ]"
check "it is no administrator, nor in the group people are in" "! id -Gn yunoo-bots | tr ' ' '\n' | grep -qxE 'admin|staff|wheel'"
check "only the person can ask for the bots" "[ \"\$(stat -c '%U %a' $socket)\" = '$person 600' ] && ! su nobody -c 'as-bots /usr/bin/true' 2>/dev/null && ! in_bots 'as-bots /usr/bin/true' 2>/dev/null"
check "the job is root's alone to change" "[ \"\$(stat -c '%U %G %a' $rule)\" = 'root wheel 644' ]"
check "what starts there is the bots', with nothing else" "[ \"\$(as_person 'TOKEN=leak as-bots /usr/bin/env' | cut -d= -f1 | grep -v '^__CF' | sort | tr '\n' ' ')\" = 'HOME LOGNAME PATH SHELL USER ' ]"
check "its exit code comes back" "as_person 'as-bots /bin/sh -c \"exit 7\"'; [ \$? -eq 7 ]"
check "it has no terminal, even asked for from one" "as_person \"script -q /dev/null $tools/as-bots /bin/sh -c '( : </dev/tty ) 2>/dev/null && echo has-one || echo has-none'\" </dev/null | grep -q has-none"
check "a bot can't become root" "! as_person 'as-bots /usr/bin/sudo -n true' 2>/dev/null"
as_person "head -c 60000000 /dev/urandom >/tmp/big"
check "much goes through both ways, whole" "[ \"\$(as_person 'as-bots /bin/cat </tmp/big' | cksum)\" = \"\$(cksum </tmp/big)\" ]"
as_person 'as-bots /bin/sh -c "sleep 311 & sleep 312"' &
sleep 1
: >/tmp/killed
kill_askers
ended_within 10 'sleep 31[12]'
check "a command ends with what asked for it" "[ $? -eq 0 ]"
wait
asks=
# Many, killed as they start or later, with a part that doesn't end when asked to.
for one in $(seq 1 30); do
  as_person 'as-bots /bin/sh -c "(trap \"\" TERM; exec sleep 313) & sleep 314"' >/dev/null 2>&1 &
  asks="$asks $!"
  [ $((one % 10)) -ne 0 ] || sleep 0.3
done
# Some have to run by then, or nothing would be left to end.
for try in $(seq 1 100); do
  running=$(pgrep -u yunoo-bots -f '^sleep 314' | wc -l | tr -d ' ')
  [ "$running" -lt 10 ] || break
  sleep 0.1
done
for try in $(seq 1 50); do
  pgrep -f 'as-bots|PF_UNIX' >/dev/null || break
  kill_askers
  sleep 0.1
done
ended_within 10 'sleep 31[34]'
check "and thirty do, even what ignores being asked to" "[ $? -eq 0 ]"
many=0
for ask in $asks; do
  wait "$ask" 2>/dev/null
  [ $? -ne 137 ] || many=$((many + 1))
done
echo "($running of the thirty ran by then, $many were killed)"
check "(most of the thirty were killed, some once running)" "[ $running -ge 10 ] && [ $many -ge 20 ]"
check "(only what asked for them was killed)" "[ -s /tmp/killed ] && ! grep -v '^kills *[0-9]* *[0-9]* $person ' /tmp/killed"
wait
as_person 'RUN=yunoo-bot-hid-claude-1.scope as-bots /bin/sh -c "env -i /bin/sleep 321 & env -i /bin/sh -c \"sleep 322; :\"" >/dev/null 2>&1' &
as_person 'RUN=yunoo-bot-other-claude-1.scope as-bots /bin/sleep 323' >/dev/null 2>&1 &
sleep 2
check "a run's processes carry its name where macOS may hide their variables" "[ \"\$(pgrep -u yunoo-bots -f 'sleep 32[123]' | wc -l | tr -d ' ')\" -ge 3 ]"
as_person "as-bots /bin/sh -c \"\$(cat /opt/work/stop.sh)\" yunoo-bot yunoo-bot-hid- plain"
check "and a stop ends them all, with no other run's" "! pgrep -u yunoo-bots -f 'sleep 32[12]' && pgrep -u yunoo-bots -f 'sleep 323' >/dev/null"
pkill -u yunoo-bots sleep
wait
check "thirty at once all answer" "[ \"\$(as_person 'for n in \$(seq 1 30); do as-bots /bin/echo ok & done; wait' | grep -c ok)\" -eq 30 ]"

# The person's session: what every program they start reaches, and no bot may.
echo FAKE-CLIPBOARD-51c2 >/tmp/clip
chmod 644 /tmp/clip
as_person 'pbcopy </tmp/clip'
check "(the person reads their clipboard here)" "[ \"\$(as_person pbpaste)\" = FAKE-CLIPBOARD-51c2 ]"
cat >/tmp/reach.sh <<'REACH'
cd /private/var/yunoo-bots || exit 1
way="$1"
limited() { /usr/bin/perl -e 'alarm shift; exec @ARGV' "$@"; }
limited 5 pbpaste >"/tmp/reach-$way-clipboard" 2>/dev/null
limited 5 launchctl submit -l "yunoo.$way" -- /usr/bin/touch "/tmp/reach-$way-submitted" 2>/dev/null
rm -rf "$way.app"
mkdir -p "$way.app/Contents/MacOS"
printf '#!/bin/sh\nid -un >/tmp/reach-%s-app\n' "$way" >"$way.app/Contents/MacOS/run"
chmod 755 "$way.app/Contents/MacOS/run"
printf '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>run</string><key>CFBundleIdentifier</key><string>yunoo.trial.%s</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' "$way" >"$way.app/Contents/Info.plist"
limited 8 open "$way.app" 2>/dev/null
limited 8 osascript -e 'tell application "Finder" to get name of startup disk' >"/tmp/reach-$way-finder" 2>/dev/null
limited 8 screencapture -x "/tmp/reach-$way-screen.png" 2>/dev/null
sleep 3
REACH
chmod 644 /tmp/reach.sh
reached() {
  [ -e /tmp/reach-$1-clipboard ] && ! grep -q FAKE /tmp/reach-$1-clipboard && [ ! -e /tmp/reach-$1-submitted ] && [ ! -e /tmp/reach-$1-app ] &&
    [ ! -s /tmp/reach-$1-finder ] && [ ! -e /tmp/reach-$1-screen.png ] || { ls -l /tmp/reach-$1-*; false; }
}
as_person 'as-bots /bin/sh /tmp/reach.sh bot'
check "a bot reaches none of the person's clipboard, screen, apps and jobs" "reached bot"
# The administrator step runs programs in folders of the bots' too, from the person's session.
cp /tmp/reach.sh /opt/trial/reach.sh
stand_in /opt/reach claude/9.0.0/claude '/bin/sh /opt/trial/reach.sh root; echo 9.0.0'
root on "$person" /opt/reach >/dev/null 2>&1
check "nor does what the administrator step starts as the bots" "reached root"

# A project where macOS asks before an app reads: the person's Documents.
as_person "mkdir -p ~/Documents ~/Desktop ~/Downloads && rm -rf ~/Documents/trial && git init -q -b main ~/Documents/trial && cd ~/Documents/trial && echo one >file.txt && git add . && git -c user.name=o -c user.email=o@example.invalid commit -qm one"
tip=$(as_person 'git -C ~/Documents/trial rev-parse main')
printf "yunoo_refs='%s refs/heads/main'\nyunoo_origin=''\n" "$tip" >/tmp/refs
chmod 644 /tmp/refs
as_person "echo $tip | git -C ~/Documents/trial pack-objects --stdout --revs -q | as-bots /bin/sh -c \"\$(cat /opt/work/copy.sh)\" yunoo-copy $bots/work/docs.git 5</tmp/refs"
as_person "as-bots /bin/sh -c \"\$(cat /opt/work/worktree.sh)\" yunoo-worktree $bots/work/docs.git $bots/work/docs-tasks/t1 yunoo/t1 main"
check "a project in Documents is opened and edited by a bot, in its own copy" "[ \"\$(as_person 'as-bots /bin/sh -c \"cd $bots/work/docs-tasks/t1 && echo two >>file.txt && git -c user.name=b -c user.email=b@example.invalid commit -qam two && git log --format=%s\"' | tr '\n' ' ')\" = 'two one ' ]"
check "and the person's folder doesn't change" "[ \"\$(as_person 'cat ~/Documents/trial/file.txt; git -C ~/Documents/trial status --porcelain')\" = one ]"
check "a bot can't enter Documents, the Desktop or Downloads" "! as_person 'as-bots /bin/ls $home/Documents || as-bots /bin/ls $home/Desktop || as-bots /bin/ls $home/Downloads' 2>/dev/null"
as_person 'rm -rf ~/Documents/trial'

# The person's tools, as the bots find them.
echo "TOOLS as the bots, with their own PATH"
for tool in 'git --version' 'xcode-select -p' 'xcrun --find clang' 'swift --version' 'xcodebuild -version' \
  'xcrun simctl list devices' 'make --version' 'python3 --version' 'node --version' 'npm --version' 'gh --version' \
  'brew --version' 'brew list' 'ruby --version' 'go version' 'cargo --version' 'docker --version'; do
  said=$(as_person "as-bots /bin/sh -c 'cd; $tool 2>&1; echo \"exit=\$?\"'")
  code=$(printf '%s\n' "$said" | sed -n 's/^exit=//p')
  echo "TOOL $tool: exit $code, $(printf '%s\n' "$said" | grep -v '^exit=' | head -n 1 | cut -c 1-120)"
done

# An earlier Yunoo's job is replaced; when a later step fails, it comes back and still works.
sed 's/65536/4096/' $rule >/tmp/earlier.plist
root off "$person" >/dev/null
root on "$person" /opt/mac >/dev/null
launchctl bootout system/org.yunoo.bots
install -m 644 -o root -g wheel /tmp/earlier.plist $rule
launchctl bootstrap system $rule
stand_in /opt/fails claude/1.0.0/claude 'echo 1.0.0'
stand_in /opt/fails codex/1.0.0/bin/codex 'echo 1.0.0'
echo stuck >/opt/fails/codex/current
root on "$person" /opt/fails >/dev/null 2>&1
check "a failed replacement puts the earlier job back, at work" "[ $? -ne 0 ] && cmp -s /tmp/earlier.plist $rule && as_person 'as-bots /usr/bin/true'"
check "a later activation replaces it" "root on '$person' /opt/mac >/dev/null && ! cmp -s /tmp/earlier.plist $rule && as_person 'as-bots /usr/bin/true'"
launchctl disable system/org.yunoo.bots
launchctl bootout system/org.yunoo.bots
check "and one stopped by hand starts again" "root on '$person' /opt/mac >/dev/null && as_person 'as-bots /usr/bin/true'"

temporary=$(as_person 'as-bots /usr/bin/getconf DARWIN_USER_DIR')
root off "$person" delete >/tmp/off.out
check "off takes the account, its group and the job away" "nothing_left"
check "and every file of theirs, the temporary ones too" "no_files && [ -n '$temporary' ] && [ ! -e '${temporary%/0/}' ] || { ls -ld $bots* '${temporary%/0/}'; false; }"
check "and no process is left" "[ -z \"\$(ps -axo uid= | awk '\$1 == $uid')\" ]"

# The Linux trial's own checks, the same text but for the names macOS gives things. Left out: what
# is sudo's (its log), and its terminal, checked above for launchd.
sed -e "s#/var/lib/yunoo-bots#$bots#g" \
  -e 's#/home/owner#/Users/owner#g' -e 's#owner:owner#owner:staff#g' \
  -e "s#/etc/sudoers.d/yunoo-protect#$rule#g" \
  -e 's# /run/yunoo-protect.lock# /private/var/run/yunoo-protect.lock#g' \
  -e 's#sudo -n \(-H \)\{0,1\}\(-C 6 \)\{0,1\}-u yunoo-bots --#as-bots#g' \
  -e 's#sh /work/root.sh#PATH=$clean sh /work/root.sh#g' -e 's# /work/# /opt/work/#g' \
  -e 's#/etc/shadow#/etc/master.passwd#g' \
  -e "s#touch -d '-5 minutes'#touch -A -000500#g" \
  -e "s#= '?'#= '??'#" -e 's#grep -q nologin#grep -q /usr/bin/false#' \
  -e "s#-qx 'owner ALL=(yunoo-bots) NOPASSWD: ALL'#-q '<string>owner=owner</string>'#" \
  -e "s#grep -q '^owner ' #grep -q '<string>owner=owner</string>' #" \
  -e "s#-printf '%p %m %U %s\\\\n'#-exec stat -c '%n %a %u %s' {} +#" \
  -e 's#-perm /111#-perm +111#' -e 's#tar -cf -#tar --no-mac-metadata --no-xattrs -cf -#' \
  -e '/^mv \/usr\/bin\/flock/d' -e 's#off goes without flock#off with delete goes through#' \
  -e '/trial-log/d' -e "/^check \"secret is not in sudo's log\"/d" \
  -e '/^# From a real terminal/,/^stop yunoo-bot-abc-claude-77777777.scope/d' \
  -e 's#^secret=FAKE#alive() { for p in "$@"; do case "$(ps -o state= -p "$p" 2>/dev/null)" in "" | Z*) ;; *) return 0 ;; esac; done; return 1; }\
&#' \
  -e 's#^expected=.*#expected=116#' \
  "$here/trial.sh" >/opt/work/trial.sh
sed -e 's#/home/owner#/Users/owner#g' -e '2i\
PATH=/opt/shims:$PATH' "$here/agent.sh" >/opt/work/agent.sh
chmod 644 /opt/work/*
export clean
sh /opt/work/trial.sh mac 2>&1 | tee /tmp/trial.out
! grep -q '^FAIL' /tmp/trial.out && grep -q '^DONE' /tmp/trial.out || failed=1

# Every check above ran: this number changes with each one added or removed.
[ "$mac" -eq 62 ] || { echo "FAIL $mac checks passed of macOS's own"; failed=1; }
[ "$failed" -eq 0 ] && echo "DONE mac $mac"
exit $failed
