#!/bin/sh
# What protection holds, checked as root in a throwaway container: $1 is plain or systemd.
# The scripts under test (root.sh, launch.sh, stop.sh) come from apps/server/scripts/protect-scripts.ts.
mode="$1"
passed=0
pass() { echo "PASS $1"; passed=$((passed + 1)); }
fail() { echo "FAIL $1"; }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }
# Whether any of the processes named still runs; one dead but not yet reaped (state Z) doesn't.
alive() {
  for p in "$@"; do
    state=$(sed 's/.*) //' "/proc/$p/stat" 2>/dev/null | cut -d' ' -f1)
    [ -n "$state" ] && [ "$state" != Z ] && return 0
  done
  return 1
}
count() { pgrep -u yunoo-bots sleep 2>/dev/null | wc -l | tr -d ' '; }
secret=FAKE-SECRET-7f3a91

# The mounted folder may be readable by root only: the owner reads the scripts from a copy, as the
# server hands them over in its arguments rather than from a file.
mkdir -p /opt/trial && cp /work/root.sh /work/launch.sh /work/stop.sh /work/copy.sh /work/aside.sh /work/worktree.sh /work/commit.sh /work/chat.sh /work/read.sh /opt/trial/
chmod 755 /opt/trial && chmod 644 /opt/trial/*
id owner >/dev/null 2>&1 || useradd -m -K HOME_MODE=0750 -s /bin/sh owner
id other >/dev/null 2>&1 || useradd -m -K HOME_MODE=0750 -s /bin/sh other
chmod 750 /home/owner
echo private >/home/owner/private.txt && chmod 600 /home/owner/private.txt
mkdir -p /home/owner/.yunoo/userdata && echo key >/home/owner/.yunoo/userdata/secret
chmod 700 /home/owner/.yunoo/userdata && chown -R owner:owner /home/owner
cp /work/agent.sh /usr/local/bin/agent.sh && chmod 755 /usr/local/bin/agent.sh
# Stand-ins for the agents `yunoo protect` downloads, as it hands them over: $1 the folder, $2 the
# agent, $3 its version, $4 what starting it does.
stand_in() {
  program=$([ "$2" = codex ] && echo bin/codex || echo claude)
  mkdir -p "$(dirname "$1/$2/$3/$program")" && printf '#!/bin/sh\n%s\n' "$4" >"$1/$2/$3/$program" && chmod 755 "$1/$2/$3/$program"
}
stand_in /opt/agents claude 1.0.0 'echo 1.0.0'
stand_in /opt/agents codex 1.0.0 'echo 1.0.0'
stand_in /opt/broken claude 2.0.0 'echo "no such library" >&2; exit 1'
stand_in /opt/newer claude 1.1.0 'echo 1.1.0'
# One that starts, but can't be put in place: a file stands where its link is made.
stand_in /opt/stuck claude 1.0.0 'echo 1.0.0'
stand_in /opt/stuck codex 1.0.0 'echo 1.0.0'
echo stuck >/opt/stuck/codex/current
agents=/var/lib/yunoo-bots.agents
# What sudo writes down for each command, to look for the secret in.
echo 'Defaults logfile=/var/log/sudo.log' >/etc/sudoers.d/trial-log && chmod 440 /etc/sudoers.d/trial-log

# A home folder every account can open, or only go through, stops the activation.
for open in 755 711; do
  chmod $open /home/owner
  sh /work/root.sh on owner /opt/agents >/tmp/home.out 2>&1
  check "an owner's home open to every account ($open) stops the activation, and says what to do" "[ $? -ne 0 ] && grep -qx 'close=chmod o-rwx /home/owner' /tmp/home.out && grep -q 'can open /home/owner, .* Then try again' /tmp/home.out"
  check "and leaves that folder and the machine as they were ($open)" "[ \"\$(stat -c %a /home/owner)\" = $open ] && ! id yunoo-bots >/dev/null 2>&1 && ! getent group yunoo-work >/dev/null && [ -z \"\$(ls -d /var/lib/yunoo-bots* /etc/sudoers.d/yunoo-protect 2>/dev/null)\" ]"
done
chmod 750 /home/owner
check "asked first whether it can go on, it changes nothing" "sh /work/root.sh ready owner && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e /var/lib/yunoo-bots ]"
sh /work/root.sh on owner >/tmp/none.out 2>&1
check "without agents to install, nothing goes on" "[ $? -ne 0 ] && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $agents ]"
sh /work/root.sh on owner /opt/broken >/tmp/broken.out 2>&1
check "an agent that doesn't start here stops the activation, and says why" "[ $? -ne 0 ] && grep -q 'no such library' /tmp/broken.out"
check "and leaves the machine as it was" "! id yunoo-bots >/dev/null 2>&1 && ! getent group yunoo-work >/dev/null && [ -z \"\$(ls -d /var/lib/yunoo-bots* /etc/sudoers.d/yunoo-protect 2>/dev/null)\" ]"
sh /work/root.sh on owner /opt/stuck >/tmp/stuck.out 2>&1
check "agents that can't be put in place stop the activation" "[ $? -ne 0 ] && grep -q \"Could not install the bots' codex\" /tmp/stuck.out"
check "and leave the machine as it was too" "! id yunoo-bots >/dev/null 2>&1 && ! getent group yunoo-work >/dev/null && [ -z \"\$(ls -d /var/lib/yunoo-bots* /etc/sudoers.d/yunoo-protect 2>/dev/null)\" ]"
if [ "$mode" = plain ]; then
  # A step that fails halfway: every earlier step is undone.
  mkdir -p /run/systemd/system
  printf '#!/bin/sh\nexit 1\n' >/usr/local/bin/loginctl && chmod +x /usr/local/bin/loginctl
  sh /work/root.sh on owner /opt/agents >/dev/null 2>&1
  check "failure halfway exits non-zero" "[ $? -ne 0 ]"
  check "failure halfway leaves no account" "! id yunoo-bots >/dev/null 2>&1"
  check "failure halfway leaves no group" "! getent group yunoo-work >/dev/null"
  check "failure halfway leaves no sudo rule" "[ ! -e /etc/sudoers.d/yunoo-protect ]"
  check "failure halfway leaves no home" "[ ! -d /var/lib/yunoo-bots ]"
  rm -f /usr/local/bin/loginctl && rmdir /run/systemd/system
  # Killed once the account is made, before it gets its folder.
  printf '#!/bin/sh\nkill -KILL $PPID\n' >/usr/local/bin/chown && chmod +x /usr/local/bin/chown
  sh /work/root.sh on owner /opt/agents >/dev/null 2>&1
  rm -f /usr/local/bin/chown
  check "an activation cut short leaves the account without its folder, closed already" "id yunoo-bots >/dev/null 2>&1 && [ \"\$(stat -c '%U %a' /var/lib/yunoo-bots)\" = 'root 700' ]"
  check "and the next one finishes it" "sh /work/root.sh on owner /opt/agents >/dev/null && [ \"\$(stat -c '%U %G %a' /var/lib/yunoo-bots)\" = 'yunoo-bots yunoo-work 700' ] && [ -d /var/lib/yunoo-bots/work ]"
  # The same over files kept from before: they still are the first owner's bots'.
  su yunoo-bots -s /bin/sh -c 'echo kept >/var/lib/yunoo-bots/keep'
  sh /work/root.sh off owner >/dev/null
  printf '#!/bin/sh\nkill -KILL $PPID\n' >/usr/local/bin/chmod && /bin/chmod +x /usr/local/bin/chmod
  sh /work/root.sh on owner /opt/agents >/dev/null 2>&1
  rm -f /usr/local/bin/chmod
  sh /work/root.sh on other /opt/agents >/tmp/other.out 2>&1
  check "one cut short over kept files is finished by its owner alone" "[ $? -ne 0 ] && grep -q 'kept from owner' /tmp/other.out && id yunoo-bots >/dev/null 2>&1 && [ ! -e /etc/sudoers.d/yunoo-protect ] && sh /work/root.sh on owner /opt/agents >/dev/null && [ \"\$(stat -c %U /var/lib/yunoo-bots/keep)\" = yunoo-bots ]"
  sh /work/root.sh off owner delete >/dev/null
fi

out=$(sh /work/root.sh on owner /opt/agents)
check "on succeeds" "[ $? -eq 0 ]"
check "systemd detected as $mode" "[ \"$out\" = systemd=$([ $mode = systemd ] && echo yes || echo no) ]"
check "account has no login shell" "getent passwd yunoo-bots | grep -q nologin"
check "sudo rule lets owner run as bots only" "grep -qx 'owner ALL=(yunoo-bots) NOPASSWD: ALL' /etc/sudoers.d/yunoo-protect"
check "owner still can't become root" "! su owner -s /bin/sh -c 'sudo -n true' 2>/dev/null"
check "on again changes nothing, with the agents already there" "sh /work/root.sh on owner >/dev/null"
chmod 755 /var/lib/yunoo-bots
check "on again closes the bots' folder, were it left open" "sh /work/root.sh on owner >/dev/null && [ \"\$(stat -c %a /var/lib/yunoo-bots)\" = 700 ]"
chmod 755 /home/owner
check "a home opened since stops a new activation, and protection stays on" "! sh /work/root.sh on owner /opt/agents >/dev/null 2>&1 && id yunoo-bots >/dev/null 2>&1 && [ -e /etc/sudoers.d/yunoo-protect ]"
chmod 750 /home/owner
in_bots() { su yunoo-bots -s /bin/sh -c "$1"; }
check "the bots' agents are the owner's to write and their group's to run" "[ \"\$(stat -c '%U %G %a' $agents)\" = 'owner yunoo-work 750' ] && [ \"\$(in_bots $agents/claude/current/claude)\" = 1.0.0 ] && [ \"\$(in_bots $agents/codex/current/bin/codex)\" = 1.0.0 ]"
check "a bot can't change, replace or add one" "! in_bots 'cd $agents/claude && { echo x >>1.0.0/claude || rm -f current || mv 1.0.0 x || touch new; }' 2>/dev/null && [ \"\$(cat $agents/claude/1.0.0/claude)\" = \"\$(cat /opt/agents/claude/1.0.0/claude)\" ]"
sh /work/root.sh on owner /opt/broken >/dev/null 2>&1
check "one that doesn't start leaves the bots on the one they have" "[ $? -ne 0 ] && [ \"\$(readlink $agents/claude/current)\" = 1.0.0 ] && [ \"\$(ls -A $agents | tr '\n' ' ')\" = 'claude codex ' ]"
sh /work/root.sh on owner /opt/newer >/dev/null
check "a newer one takes its place, the earlier kept for the bots that run it" "[ \"\$(readlink $agents/claude/current)\" = 1.1.0 ] && [ -x $agents/claude/1.0.0/claude ] && [ \"\$(readlink $agents/codex/current)\" = 1.0.0 ]"
sh /work/root.sh on other /opt/agents >/tmp/other.out 2>&1
check "a second owner is refused" "[ $? -ne 0 ] && grep -q 'on for owner' /tmp/other.out"
check "the first owner keeps the rule" "grep -q '^owner ' /etc/sudoers.d/yunoo-protect"
flock /run/yunoo-protect.lock sleep 4 &
sleep 1
sh /work/root.sh on owner /opt/agents >/tmp/lock.out 2>&1
check "two activations at once: the second waits its turn" "[ $? -ne 0 ] && grep -q 'from another command' /tmp/lock.out"
wait
# An activation killed while an agent it tries still runs leaves protection free to change.
stand_in /opt/hung claude 3.0.0 'sleep 20'
sh /work/root.sh on owner /opt/hung >/dev/null 2>&1 &
hung=$!
for _ in $(seq 1 100); do [ "$(count)" -gt 0 ] && break; sleep 0.1; done
held=$(flock -n /run/yunoo-protect.lock true && echo no || echo yes)
kill -KILL $hung && wait $hung 2>/dev/null
check "one that is killed doesn't keep the others waiting" "[ $held = yes ] && [ \"\$(count)\" -gt 0 ] && flock -n /run/yunoo-protect.lock true"
pkill -u yunoo-bots sleep
# And an agent that leaves a process behind doesn't either.
stand_in /opt/leaves claude 3.0.0 'sleep 20 >/dev/null 2>&1 & exit 1'
sh /work/root.sh on owner /opt/leaves >/dev/null 2>&1
check "nor does what an agent leaves running" "[ \"\$(count)\" -gt 0 ] && flock -n /run/yunoo-protect.lock true"
pkill -u yunoo-bots sleep

# What the server writes on the launch's descriptor 5: the variables' values, then the files'.
printf "yunoo_env_FOO='bar'\nyunoo_file_1='%s'\n" "$secret" >/tmp/input && chown owner /tmp/input && chmod 600 /tmp/input
# $1 the run, $2 how the owner starts it (a command before sudo, or nothing).
launch() {
  rm -f /tmp/agent-*
  su owner -s /bin/sh -c "cd /tmp && FOO=owner TOKEN=leak DISPLAY=:0 XAUTHORITY=/home/owner/.Xauthority KRB5CCNAME=FILE:/tmp/krb $2 sudo -n -H -C 6 -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/launch.sh)\" yunoo-bot $1 $mode /usr/bin:/bin FOO /usr/local/bin/agent.sh @yunoo-bot-file:$1:1 5</tmp/input >/tmp/launch.out 2>&1 &"
  sleep 3
}
stop() {
  su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/stop.sh)\" yunoo-bot $1 $mode"
  sleep 1
}
launch yunoo-bot-abc-claude-11111111.scope setsid
check "agent runs as yunoo-bots" "[ \"$(cat /tmp/agent-user)\" = yunoo-bots ]"
check "chosen variable passes with the server's value" "[ \"$(cat /tmp/agent-foo)\" = bar ]"
names=$(grep -vxE 'PWD|OLDPWD|SHLVL|_|XDG_RUNTIME_DIR|INVOCATION_ID' /tmp/agent-env | tr '\n' ' ')
check "agent gets the chosen variables alone" "[ \"$names\" = 'FOO GIT_CONFIG_SYSTEM HOME LOGNAME PATH SHELL USER YUNOO_BOT_RUN ' ]"
check "agent has no terminal" "[ \"$(cat /tmp/agent-tty)\" = '?' ]"
check "umask 002" "[ \"$(cat /tmp/agent-umask)\" = 0002 ]"
check "secret value reaches the agent as a file" "[ \"$(cat /tmp/agent-file)\" = $secret ]"
check "that file is the bots' account's alone" "[ \"$(cat /tmp/agent-file-mode)\" = 'yunoo-bots 600' ]"
check "secret is on no command line" "! ps -eo args= | grep -v grep | grep -q $secret"
check "secret is not in sudo's log" "grep -q yunoo-bots /var/log/sudo.log && ! grep -q $secret /var/log/sudo.log"
check "agent can't read owner's file" "[ \"$(cat /tmp/agent-private)\" = denied ]"
check "agent can't read Yunoo's secrets" "[ \"$(cat /tmp/agent-secret)\" = denied ]"
check "agent can't use sudo" "[ \"$(cat /tmp/agent-sudo)\" = denied ]"
check "agent and its detached child run" "[ \$(count) -eq 2 ]"
pid=$(pgrep -u yunoo-bots -f 'sleep 301')
check "owner can't kill a bot's process" "! su owner -s /bin/sh -c 'kill $pid' 2>/dev/null"
file=$(cat /tmp/agent-arg)
stop yunoo-bot-abc-claude-11111111.scope
check "stop kills the agent and its detached child" "[ \$(count) -eq 0 ]"
check "stop deletes the run's files" "[ ! -e \"$file\" ]"

# From a real terminal: an agent never starts holding the owner's terminal.
rm -f /tmp/agent-*
as_owner="setpriv --reuid owner --regid owner --init-groups"
timeout 20 script -qec "$as_owner sh -c 'cd /tmp && sudo -n -H -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/launch.sh)\" yunoo-bot yunoo-bot-abc-claude-66666666.scope $mode /usr/bin:/bin \"\" /usr/local/bin/agent.sh x'" /dev/null >/tmp/tty.out 2>&1
check "from a terminal, the launch refuses to start the agent" "grep -q \"can't start with a terminal\" /tmp/tty.out && [ ! -e /tmp/agent-user ]"
timeout 20 script -qec "$as_owner sh -c 'cd /tmp && setsid sudo -n -H -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/launch.sh)\" yunoo-bot yunoo-bot-abc-claude-77777777.scope $mode /usr/bin:/bin \"\" /usr/local/bin/agent.sh x >/dev/null 2>&1 &'; sleep 3" /dev/null >/dev/null 2>&1
check "from a terminal in a new session, the agent runs without it" "[ \"$(cat /tmp/agent-tty 2>/dev/null)\" = '?' ]"
stop yunoo-bot-abc-claude-77777777.scope

launch yunoo-bot-abc-codex-22222222.scope setsid
launch yunoo-bot-abc-claude-33333333.scope setsid
launch yunoo-bot-xyz-claude-44444444.scope setsid
stop yunoo-bot-abc-
check "a server's start stops only its own runs" "[ \$(count) -eq 2 ]"

if [ "$mode" = systemd ]; then
  # In a systemd scope, a child that leaves the run's process group and environment stops too.
  printf '#!/bin/sh\n(setsid env -i sleep 302 &)\nexec sleep 303\n' >/usr/local/bin/agent2.sh
  chmod 755 /usr/local/bin/agent2.sh
  su owner -s /bin/sh -c "cd /tmp && setsid sudo -n -H -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/launch.sh)\" yunoo-bot yunoo-bot-abc-claude-55555555.scope systemd /usr/bin:/bin '' /usr/local/bin/agent2.sh >/dev/null 2>&1 &"
  sleep 3
  stop yunoo-bot-abc-claude-55555555.scope
  check "stop empties the run's systemd scope" "! pgrep -u yunoo-bots -f 'sleep 30[23]' >/dev/null"
fi

if [ "$mode" = plain ]; then
  # A reactivation that fails leaves the protection already on as it was.
  mkdir -p /run/systemd/system
  printf '#!/bin/sh\nexit 1\n' >/usr/local/bin/loginctl && chmod +x /usr/local/bin/loginctl
  sh /work/root.sh on owner /opt/agents >/dev/null 2>&1
  check "a failed reactivation exits non-zero" "[ $? -ne 0 ]"
  check "a failed reactivation keeps the account and its rule" "id yunoo-bots >/dev/null 2>&1 && [ -e /etc/sudoers.d/yunoo-protect ]"
  check "a failed reactivation keeps the owner's access" "su owner -s /bin/sh -c 'sudo -n -u yunoo-bots true'"
  # A rule from an earlier Yunoo is replaced; when a later step fails, it comes back as it was.
  printf '%s\n' "Defaults>yunoo-bots !requiretty, !use_pty" "owner ALL=(yunoo-bots) NOPASSWD: ALL" >/etc/sudoers.d/yunoo-protect
  cp /etc/sudoers.d/yunoo-protect /tmp/old-rule
  temps=$(ls /tmp | grep -c '^tmp\.')
  sh /work/root.sh on owner /opt/agents >/dev/null 2>&1
  check "a failed replacement puts the earlier rule back" "[ $? -ne 0 ] && cmp -s /tmp/old-rule /etc/sudoers.d/yunoo-protect"
  check "a failed replacement leaves no temporary file" "[ \"\$(ls /tmp | grep -c '^tmp\\.')\" -eq $temps ]"
  rm -f /usr/local/bin/loginctl && rmdir /run/systemd/system
  sh /work/root.sh on owner /opt/agents >/dev/null
  check "a later activation replaces the earlier rule" "grep -q closefrom_override /etc/sudoers.d/yunoo-protect"
  # Without flock, nothing changes and the message says what to install.
  mv /usr/bin/flock /usr/bin/flock.away
  sh /work/root.sh on owner /opt/agents >/tmp/flock.out 2>&1
  check "without flock, the activation says what to install" "[ $? -ne 0 ] && grep -q 'needs flock' /tmp/flock.out"
  mv /usr/bin/flock.away /usr/bin/flock
fi

# A run's files left without a process are deleted at the next stop, whichever server left them.
su yunoo-bots -s /bin/sh -c "mkdir -p ~/.yunoo-runs/yunoo-bot-old-claude-1.scope ~/.yunoo-runs/yunoo-bot-new-claude-2.scope && touch -d '-5 minutes' ~/.yunoo-runs/yunoo-bot-old-claude-1.scope"
launch yunoo-bot-live-claude-3.scope setsid
su yunoo-bots -s /bin/sh -c "touch -d '-5 minutes' ~/.yunoo-runs/yunoo-bot-live-claude-3.scope"
stop yunoo-bot-none-
check "a stop keeps the files of a run still alive, however old" "[ -e /var/lib/yunoo-bots/.yunoo-runs/yunoo-bot-live-claude-3.scope/1 ]"
stop yunoo-bot-live-
check "a stop deletes files a run left behind" "[ ! -e /var/lib/yunoo-bots/.yunoo-runs/yunoo-bot-old-claude-1.scope ] && [ -e /var/lib/yunoo-bots/.yunoo-runs/yunoo-bot-new-claude-2.scope ]"

# The bots' own copy of a repository of the owner's: branches only, never the owner's folder.
repo=/home/owner/repo
su owner -s /bin/sh -c "git init -q -b main $repo && cd $repo && git remote add origin https://ghp_FAKETOKEN42@example.invalid/demo.git && git -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m one && git checkout -q -b feature && git -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m two && git checkout -q main && echo SECRET=1 >.env && echo draft >notes.txt && git add notes.txt && git stash -q"
state() { (find $repo -printf '%p %m %U %s\n' | sort; su owner -s /bin/sh -c "git -C $repo config --list --local") | sha256sum; }
copy=/var/lib/yunoo-bots/work/demo.git
as_owner() { su owner -s /bin/sh -c "$1"; }
# As the server does: the owner's refs and where it pushes (without credentials) on descriptor 5,
# and on stdin a pack past what it sent last, keeping only objects the owner still has; when that
# fails, everything once; when that fails too, the copy is set aside and made again.
send() {
  as_owner "git -C $repo pack-objects --stdout --revs --thin --delta-base-offset -q </tmp/copy-revs | sudo -n -H -C 6 -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/copy.sh)\" yunoo-copy $copy 5</tmp/copy-input"
}
stamps=0
aside() {
  stamps=$((stamps + 1))
  as_owner "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/aside.sh)\" yunoo-aside $copy 2026-12-24T00-00-0$stamps-000Z" >/tmp/aside.out
}
bring() {
  refs=$(as_owner "git -C $repo for-each-ref --format='%(objectname) %(refname)' refs/heads/ refs/tags/")
  tips=$(printf '%s\n' $refs | grep -E '^[0-9a-f]{40}$')
  present=$(cat /tmp/copy-sent 2>/dev/null | as_owner "git -C $repo cat-file --batch-check='%(objectname)'" | grep -xE '[0-9a-f]{40}')
  rm -f /tmp/copy-input /tmp/copy-revs
  printf "yunoo_refs='%s'\nyunoo_origin='%s'\n" "$refs" "https://example.invalid/demo.git" >/tmp/copy-input
  (printf '%s\n' $tips; for sha in $present; do echo "^$sha"; done) >/tmp/copy-revs
  chown owner /tmp/copy-input /tmp/copy-revs && chmod 600 /tmp/copy-input
  rm -f /tmp/aside.out
  if ! send; then
    rm -f /tmp/copy-revs && printf '%s\n' $tips >/tmp/copy-revs && chown owner /tmp/copy-revs
    send || { aside && send; } || return 1
  fi
  printf '%s\n' $tips >/tmp/copy-sent
}
in_copy() { su yunoo-bots -s /bin/sh -c "git -C $1"; }
bring
check "the bots' copy has the owner's branches as owner/* only" "in_copy '$copy rev-parse -q --verify refs/remotes/owner/main' >/dev/null && in_copy '$copy rev-parse -q --verify refs/remotes/owner/feature' >/dev/null && [ -z \"\$(in_copy '$copy for-each-ref refs/heads/')\" ]"
check "the copy is the bots' alone" "[ \"\$(stat -c '%U %a' $copy)\" = 'yunoo-bots 700' ]"
# A file of the bots', read as Yunoo does for the app: $1 the folder, $2 the file.
reads() { su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/read.sh)\" yunoo-read $1 $2 1000" 2>/dev/null; }
su yunoo-bots -s /bin/sh -c "cd $copy && mkdir -p ~/.codex && echo FAKE-SIGN-IN >~/.codex/auth.json && ln -s ~/.codex/auth.json linked && ln ~/.codex/auth.json hard"
check "the owner reads the bots' files, but never a sign-in, under any name" "reads $copy HEAD | grep -q 'refs/heads/' && ! { reads $copy linked; reads $copy hard; reads /var/lib/yunoo-bots .codex/auth.json; } | grep -q ."
su yunoo-bots -s /bin/sh -c "cd $copy && rm -rf linked hard ~/.codex"
check "the copy holds no untracked file and no stash" "! in_copy '$copy log --all --format=%H -- .env; git -C $copy rev-parse -q --verify refs/stash' | grep -q ."
check "the copy pushes where the owner's repository does, without its token" "[ \"\$(in_copy '$copy remote get-url origin')\" = https://example.invalid/demo.git ]"
check "the token is in no command line and not in sudo's log" "! grep -q FAKETOKEN42 /var/log/sudo.log && ! in_copy '$copy config --list' | grep -q FAKETOKEN42"
as_owner "cd $repo && git -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m three"
# The owner rewrites a branch: what the copy had of it is gone from the owner's repository.
as_owner "cd $repo && git checkout -q feature && git -c user.name=o -c user.email=o@example.invalid commit -q --amend --allow-empty -m two-again && git checkout -q main"
bring
check "the next task brings the owner's new commits" "[ \"\$(in_copy '$copy rev-parse refs/remotes/owner/main')\" = \"\$(as_owner 'git -C $repo rev-parse main')\" ]"
check "and a rewritten branch, sent again" "[ \"\$(in_copy '$copy rev-parse refs/remotes/owner/feature')\" = \"\$(as_owner 'git -C $repo rev-parse feature')\" ]"
# Rewritten again and cleaned away on the owner's side: what was sent before is gone there.
as_owner "cd $repo && git checkout -q feature && git -c user.name=o -c user.email=o@example.invalid commit -q --amend --allow-empty -m two-third && git checkout -q main && git reflog expire --expire=now --all && git gc -q --prune=now"
check "a branch rewritten then cleaned away on the owner's side still updates" "bring && [ \"\$(in_copy '$copy rev-parse refs/remotes/owner/feature')\" = \"\$(as_owner 'git -C $repo rev-parse feature')\" ]"
# foo becomes foo/bar, then the reverse; a tag of the bots' own stays, even one the owner names too.
su yunoo-bots -s /bin/sh -c "git -C $copy tag bots-own refs/remotes/owner/main && git -C $copy tag v2 refs/remotes/owner/main"
as_owner "cd $repo && git branch foo && git tag v1 && git tag v2 feature"
bring
check "the owner's tags show as tags, but where the bots have their own" "[ \"\$(in_copy '$copy rev-parse refs/tags/v1')\" = \"\$(as_owner 'git -C $repo rev-parse v1')\" ] && [ \"\$(in_copy '$copy rev-parse refs/tags/v2')\" = \"\$(in_copy '$copy rev-parse refs/remotes/owner/main')\" ] && [ \"\$(in_copy '$copy rev-parse refs/owner-tags/v2')\" = \"\$(as_owner 'git -C $repo rev-parse v2')\" ]"
as_owner "cd $repo && git branch -m foo foo/bar"
check "a branch renamed to a path under its old name comes through" "bring && in_copy '$copy rev-parse -q --verify refs/remotes/owner/foo/bar' >/dev/null"
as_owner "cd $repo && git branch -m foo/bar foo && git tag -d v1 >/dev/null"
check "and back, with the owner's deleted tag gone and the bots' own kept" "bring && in_copy '$copy rev-parse -q --verify refs/remotes/owner/foo' >/dev/null && ! in_copy '$copy rev-parse -q --verify refs/owner-tags/v1' >/dev/null && ! in_copy '$copy rev-parse -q --verify refs/tags/v1' >/dev/null && in_copy '$copy rev-parse -q --verify refs/tags/bots-own' >/dev/null"
check "an update with nothing new goes through" "bring"
# A copy that can't take anything more is set aside and made again; with no work in it, it goes.
su yunoo-bots -s /bin/sh -c "chmod 555 $copy/objects/pack"
check "a copy that can't be updated is made again, the old one gone once git counted no work" "bring && [ -f /tmp/aside.out ] && [ ! -s /tmp/aside.out ] && ! ls -d /var/lib/yunoo-bots/work/demo-aside-* >/dev/null 2>&1 && in_copy '$copy rev-parse -q --verify refs/remotes/owner/main' >/dev/null"
# A copy git can't count all through is kept, whatever it holds: here a commit on no remote, and a
# configuration it can't read, its HEAD gone, or its objects closed.
bots_commit() { su yunoo-bots -s /bin/sh -c "c=\$(git -C $copy -c user.name=b -c user.email=b@example.invalid commit-tree -p refs/remotes/owner/main -m kept 'refs/remotes/owner/main^{tree}') && git -C $copy update-ref refs/heads/kept \$c"; }
for damage in "chmod 000 $copy/config" "rm $copy/HEAD" "chmod 000 $copy/objects"; do
  bots_commit
  su yunoo-bots -s /bin/sh -c "$damage"
  check "a copy set aside that git can't read is kept ($damage)" "bring && grep -q '^kept=/var/lib/yunoo-bots/work/demo-aside-' /tmp/aside.out && grep -qx 'unreadable=demo-aside-.*' /tmp/aside.out"
  su yunoo-bots -s /bin/sh -c "chmod -R u+rwX /var/lib/yunoo-bots/work/demo-aside-* && rm -rf /var/lib/yunoo-bots/work/demo-aside-*"
done
# Work on any ref of the bots' own counts: a tag, a ref of its own, a pull request's, and a
# remote the bots added and never pushed to.
for ref in refs/tags/bots-only refs/work/x refs/pull/1/head refs/remotes/mine/feat; do
  su yunoo-bots -s /bin/sh -c "c=\$(git -C $copy -c user.name=b -c user.email=b@example.invalid commit-tree -p refs/remotes/owner/main -m only 'refs/remotes/owner/main^{tree}') && git -C $copy update-ref $ref \$c && chmod 555 $copy/objects/pack"
  check "a copy set aside with a commit only on $ref is kept" "bring && grep -q '^kept=/var/lib/yunoo-bots/work/demo-aside-' /tmp/aside.out && grep -qE '^unpushed=demo-aside-[0-9TZ-]+[.]git' /tmp/aside.out"
  su yunoo-bots -s /bin/sh -c "chmod -R u+rwX /var/lib/yunoo-bots/work/demo-aside-* && rm -rf /var/lib/yunoo-bots/work/demo-aside-*"
done
# Three copies waiting: a fourth stops the update, and the copy stays as it is.
su yunoo-bots -s /bin/sh -c "for n in 1 2 3; do mkdir /var/lib/yunoo-bots/work/demo-aside-waiting\$n.git; done && chmod 555 $copy/objects/pack"
check "with three copies set aside, a fourth waits for the owner to clear them" "! bring && [ -d $copy ] && [ \"\$(ls -d /var/lib/yunoo-bots/work/demo-aside-* | wc -l)\" -eq 3 ]"
su yunoo-bots -s /bin/sh -c "rmdir /var/lib/yunoo-bots/work/demo-aside-waiting* && chmod 755 $copy/objects/pack"
# From here, only the bots act: the owner's folder must not change.
before=$(state)
bring
su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/worktree.sh)\" yunoo-worktree $copy /var/lib/yunoo-bots/work/demo-tasks/t1 yunoo/t1 main"
check "a task's worktree starts from the owner's branch" "in_copy '/var/lib/yunoo-bots/work/demo-tasks/t1 log --format=%s -1' | grep -qx three && [ ! -e /var/lib/yunoo-bots/work/demo-tasks/t1/.env ]"
check "a worktree outside the bots' work folder is refused" "! su owner -s /bin/sh -c \"sudo -n -u yunoo-bots -- /bin/sh -c \\\"\\\$(cat /opt/trial/worktree.sh)\\\" yunoo-worktree $copy /tmp/elsewhere yunoo/t2 main\" 2>/dev/null"
check "the bots can't write in the owner's repository" "! su yunoo-bots -s /bin/sh -c 'touch $repo/x' 2>/dev/null"
check "the owner's folder is unchanged: files, modes, config" "[ \"\$(state)\" = \"$before\" ]"
# A bot's work: one branch pushed, one commit not, a changed file and a stash.
su yunoo-bots -s /bin/sh -c "git init -q --bare /var/lib/yunoo-bots/work/remote.git && git -C $copy remote set-url origin /var/lib/yunoo-bots/work/remote.git && cd /var/lib/yunoo-bots/work/demo-tasks/t1 && git -c user.name=b -c user.email=b@example.invalid commit -q --allow-empty -m pushed && git push -q origin yunoo/t1 && git -c user.name=b -c user.email=b@example.invalid commit -q --allow-empty -m kept && echo w >work.txt && echo s >stashed.txt && git add stashed.txt && git stash -q && echo c >changed.txt"
# Another task goes on from a commit that is in the copy only, named by its hash, as the bots.
commit() { su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/commit.sh)\" yunoo-bot $1 $2"; }
kept=$(commit /var/lib/yunoo-bots/work/demo-tasks/t1 HEAD)
su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/worktree.sh)\" yunoo-worktree $copy /var/lib/yunoo-bots/work/demo-tasks/t3 yunoo/t3 $kept"
check "a task goes on from another's commit, in a worktree of the bots'" "in_copy '/var/lib/yunoo-bots/work/demo-tasks/t3 log --format=%s -1' | grep -qx kept && [ \"\$(stat -c %U /var/lib/yunoo-bots/work/demo-tasks/t3)\" = yunoo-bots ]"
check "a commit is looked for in the bots' work folder only" "[ -z \"\$(commit $copy no-such-branch)\" ] && ! commit $repo HEAD && ! commit $copy/../../../../..$repo HEAD"
in_copy "$copy worktree remove --force /var/lib/yunoo-bots/work/demo-tasks/t3" && in_copy "$copy branch -q -D yunoo/t3"
# With work in it, the copy set aside stays and says so.
su yunoo-bots -s /bin/sh -c "chmod 555 $copy/objects/pack"
check "a copy set aside with work on no remote is kept, and said" "bring && grep -qE \"\$(printf '^unpushed=demo-aside-[0-9TZ-]+[.]git\\t1\\t0\\t2\\t1$')\" /tmp/aside.out && in_copy '$copy rev-parse -q --verify refs/remotes/owner/main' >/dev/null"

# A bot's main chat: its folder is a copy of the owner's, brought once, and what it reads of its
# owner's (instructions, memory) is a copy it can't change.
given=/var/lib/yunoo-bots.given
mine=/home/owner/.yunoo/bots/gojo
chat=/var/lib/yunoo-bots/chats/0123456789ab/gojo
note_bots_dir() { as_owner "umask 022 && mkdir -p $given/0123456789ab/gojo && echo /home/owner/.yunoo/bots >$given/0123456789ab/bots-dir && echo 'Be kind.' >$given/0123456789ab/gojo/SOUL.md"; }
bring_chat() { as_owner "tar -cf - -C $mine/chat . | sudo -n -H -u yunoo-bots -- /bin/sh -c \"\$(cat /opt/trial/chat.sh)\" yunoo-chat $chat $1 $2"; }
as_owner "mkdir -p $mine/chat $mine/memory && echo one >$mine/chat/plan.md && echo same >$mine/chat/same.md && echo note >$mine/memory/note.md && echo '{}' >$mine/bot.json && mkdir $mine/chat/store && echo 'ref: refs/heads/main' >$mine/chat/store/HEAD && echo mine >$mine/chat/store/config && chmod 700 /home/owner/.yunoo/bots"
note_bots_dir
check "what the bots are given is the owner's to write and their group's to read" "[ \"\$(stat -c '%U %G %a' $given)\" = 'owner yunoo-work 750' ]"
check "a bot reads its instructions" "in_bots 'cat $given/0123456789ab/gojo/SOUL.md' | grep -q kind"
check "a bot can't change, delete, replace or add to them" "! in_bots 'cd $given/0123456789ab/gojo && { echo x >>SOUL.md || rm -f SOUL.md || mv SOUL.md x || touch new || mkdir new || chmod 777 . ; }' 2>/dev/null && grep -qx 'Be kind.' $given/0123456789ab/gojo/SOUL.md && [ \"\$(ls $given/0123456789ab/gojo)\" = SOUL.md ]"
check "a bot can't reach its settings, nor its folder of the owner's" "! in_bots 'cat $mine/bot.json || ls $mine || touch $mine/chat/x' 2>/dev/null"
check "another account can't read what the bots are given" "! su other -s /bin/sh -c 'ls $given' 2>/dev/null"
check "the chat's files come to the bots" "bring_chat first 20261229T100000Z && in_bots 'cat $chat/plan.md' | grep -qx one && [ \"\$(stat -c '%U %a' $chat)\" = 'yunoo-bots 700' ]"
in_bots "cd $chat && echo two >plan.md && mkdir -p notes .git sub && echo new >'notes/a new one.md' && echo x >.git/config && echo x >sub/CLAUDE.md && ln -s /home/owner/private.txt link.txt && ln -s /etc linked && printf '#!/bin/sh\n' >run.sh && chmod 755 run.sh && rm store/HEAD && echo changed >store/config"
check "they come once: what the bot wrote since stays" "bring_chat first 20261229T100001Z && in_bots 'cat $chat/plan.md' | grep -qx two"
sh /work/root.sh count owner >/tmp/count.out
check "the count says what of a chat won't come back" "grep -qx \"\$(printf 'stays=5\t$chat')\" /tmp/count.out"
memory=$(find $mine/memory $mine/bot.json -type f -exec sha256sum {} + | sha256sum)

# Off: every process of the account stops, its connections go, its other files stay.
running=$(pgrep -u yunoo-bots | tr '\n' ' ')
home=/var/lib/yunoo-bots
su yunoo-bots -s /bin/sh -c "echo kept >$home/keep && mkdir -p $home/.claude $home/.codex && echo claude-sign-in >$home/.claude/.credentials.json && echo codex-sign-in >$home/.codex/auth.json && echo t >$home/.git-credentials && ln -s /etc/shadow $home/.claude.json"
# A link the account made must not lead the deletion to another file.
mkdir -p /etc/trial-gh/gh && echo root >/etc/trial-gh/gh/hosts.yml
su yunoo-bots -s /bin/sh -c "rm -rf $home/.config && ln -s /etc/trial-gh $home/.config"
sh /work/root.sh off owner >/tmp/off.out
check "off removes the account" "! id yunoo-bots >/dev/null 2>&1"
check "off names the sign-in it could not remove" "grep -qx 'kept=$home/.config/gh/hosts.yml' /tmp/off.out && [ \"\$(grep -c '^kept=' /tmp/off.out)\" -eq 1 ]"
check "off brings the chat back as the owner's, both versions of a file that differs kept" "grep -qx two $mine/chat/plan.md && grep -qx one $mine/chat/plan.md.before-* && grep -qx new '$mine/chat/notes/a new one.md' && [ -z \"\$(find $mine ! -user owner)\" ]"
check "off brings back no link, no hidden file, no agent's instructions, no program" "[ \"\$(cd $mine/chat && find . -type f | grep -v before- | sort | tr '\n' ' ')\" = './notes/a new one.md ./plan.md ./run.sh ./same.md ./store/HEAD ./store/config ' ] && [ -z \"\$(find $mine/chat -type l -o -type f -perm /111)\" ] && [ ! -e $mine/chat/.git ]"
check "off leaves a repository of the owner's in the chat as it was" "[ \"\$(cat $mine/chat/store/config)\" = mine ] && [ \"\$(ls $mine/chat/store | tr '\n' ' ')\" = 'HEAD config ' ]"
check "off says what stays, and keeps it" "grep -qx \"\$(printf 'stays=5\t$chat')\" /tmp/off.out && ! grep -q '^unreturned=' /tmp/off.out && [ -e $chat/.git/config ]"
check "off leaves the bot's memory and settings as they were" "[ \"\$(find $mine/memory $mine/bot.json -type f -exec sha256sum {} + | sha256sum)\" = \"$memory\" ]"
check "off removes what the bots were given" "[ ! -e $given ]"
check "off had bot processes to stop" "[ -n \"$running\" ]"
check "off stops every bot process" "! alive $running"
check "off removes the sudo rule" "[ ! -e /etc/sudoers.d/yunoo-protect ]"
check "off signs the account out" "[ ! -e $home/.claude/.credentials.json ] && [ ! -e $home/.codex/auth.json ] && [ ! -e $home/.git-credentials ]"
check "off keeps the agents' sign-ins where root alone reads" "[ \"\$(stat -c '%U %a' $home.signins)\" = 'root 700' ] && [ \"\$(cat $home.signins/.c* | sort | tr '\n' ' ')\" = 'claude-sign-in codex-sign-in ' ] && ! grep -q sign-in /tmp/off.out"
check "but nothing a link of the account's leads to" "grep -qx 'lost=$home/.claude.json' /tmp/off.out && [ ! -L $home/.claude.json ] && [ -s /etc/shadow ]"
check "off removes the bots' agents" "[ ! -e $agents ]"
check "off deletes nothing through the account's links" "[ -e /etc/trial-gh/gh/hosts.yml ]"
check "off keeps the account's other files" "[ -e $home/keep ]"
sh /work/root.sh on other /opt/agents >/tmp/other.out 2>&1
check "another owner never gets those files" "[ $? -ne 0 ] && grep -q 'kept from owner' /tmp/other.out && ! id yunoo-bots >/dev/null 2>&1"
# A home kept before owners were noted goes back to whoever turns protection on, and is noted.
rm -f $home.owner
sh /work/root.sh on owner /opt/agents >/dev/null
check "a home kept without a note comes back, noted" "id yunoo-bots >/dev/null 2>&1 && [ \"\$(cat $home.owner)\" = owner ]"
check "and the bots' sign-ins are back, theirs alone" "[ \"\$(cat $home/.claude/.credentials.json $home/.codex/auth.json | tr '\n' ' ')\" = 'claude-sign-in codex-sign-in ' ] && [ \"\$(stat -c '%U %a' $home/.codex/auth.json)\" = 'yunoo-bots 600' ] && [ -z \"\$(ls -A $home.signins)\" ]"
sh /work/root.sh off owner >/dev/null
sh /work/root.sh on owner /opt/agents >/dev/null
check "on again gives the files back" "[ \"$(stat -c %U $home/keep)\" = yunoo-bots ]"
# On again: the owner's folder is the newer one, and what the bots had is set aside, not erased.
note_bots_dir
check "a chat brought again keeps the bots' earlier folder aside" "bring_chat second 20261229T110000Z && in_bots 'ls $chat' | grep -q before- && in_bots 'cat $chat.aside-20261229T110000Z/.git/config' | grep -qx x"
# A chat that can't go back, as the owner's folder is now a link: nothing is erased.
in_bots "echo three >$chat/plan.md"
as_owner "mv $mine/chat $mine/elsewhere && ln -s $mine/elsewhere $mine/chat"
sh /work/root.sh off owner delete >/tmp/unreturned.out
check "off with delete erases nothing while a chat can't come back" "grep -qx 'unreturned=$chat' /tmp/unreturned.out && [ -e $chat/plan.md ] && grep -qx two $mine/elsewhere/plan.md && ! id yunoo-bots >/dev/null 2>&1"
as_owner "rm $mine/chat && mv $mine/elsewhere $mine/chat"
sh /work/root.sh off owner >/tmp/off.out
check "and brings it back once it can, the account already gone" "! grep -q '^unreturned=' /tmp/off.out && grep -qx three $mine/chat/plan.md && [ \"\$(cat $mine/chat/plan.md.before-* | sort | tr '\n' ' ')\" = 'one two ' ] && [ ! -e $given ]"
# Work set aside before any off brought it back: off keeps it while it can't, then brings it.
sh /work/root.sh on owner /opt/agents >/dev/null
note_bots_dir
bring_chat third 20261229T120000Z && in_bots "echo unsaved >$chat/late.md" && bring_chat fourth 20261229T130000Z
aside=$chat.aside-20261229T130000Z
as_owner "mv $mine/chat $mine/elsewhere && ln -s $mine/elsewhere $mine/chat"
sh /work/root.sh off owner delete >/tmp/unreturned.out
check "off with delete erases nothing while work set aside can't come back" "grep -qx 'unreturned=$aside' /tmp/unreturned.out && grep -qx unsaved $aside/late.md"
as_owner "rm $mine/chat && mv $mine/elsewhere $mine/chat"
sh /work/root.sh off owner >/tmp/off.out
check "and brings it back apart once it can" "! grep -q '^unreturned=' /tmp/off.out && grep -q '^apart=$mine/chat/from-protection-' /tmp/off.out && grep -qx unsaved $mine/chat/from-protection-*/late.md && [ ! -e $given ]"
# A bot removed since: said, and nothing left to wait for.
sh /work/root.sh on owner /opt/agents >/dev/null
note_bots_dir
bring_chat fifth 20261229T140000Z && as_owner "mv $mine $mine.away"
sh /work/root.sh off owner >/tmp/off.out
sh /work/root.sh off owner >>/tmp/off.out
check "a removed bot's chat is said to stay, and holds nothing up" "grep -qx \"\$(printf 'stays=all\t$chat')\" /tmp/off.out && ! grep -q '^unreturned=' /tmp/off.out"
as_owner "mv $mine.away $mine"
sh /work/root.sh on owner /opt/agents >/dev/null
# Counted with the account already gone, as after an --off long before --off --delete.
sh /work/root.sh off owner >/dev/null
sh /work/root.sh count owner >/tmp/count.out
check "the count names the copy's work not pushed, and not what was pushed" "grep -qE \"\$(printf '^unpushed=demo-aside-[0-9TZ-]+[.]git\\t1\\t0\\t2\\t1$')\" /tmp/count.out"
check "the count changes nothing" "ls -d $home/work/demo-aside-*.git >/dev/null 2>&1 && ! id yunoo-bots >/dev/null 2>&1"
mv /usr/bin/flock /usr/bin/flock.away
sh /work/root.sh off owner delete >/tmp/delete.out
check "off goes without flock" "[ $? -eq 0 ] && ! id yunoo-bots >/dev/null 2>&1"
mv /usr/bin/flock.away /usr/bin/flock
check "off with delete erases the account's files, its sign-ins too" "[ ! -e $home ] && [ ! -e $home.owner ] && [ ! -e $home.signins ] && [ ! -e $agents ]"
# A home made again starts a new note, whatever an older one said.
echo other >$home.owner
mkdir -m 700 $home.signins && echo other-sign-in >$home.signins/.codex_auth.json
sh /work/root.sh on owner /opt/agents >/dev/null
check "a home made again is noted for its new owner" "[ \"\$(cat $home.owner)\" = owner ]"
check "and gets no sign-in kept from another" "[ ! -e $home/.codex/auth.json ] && [ ! -e $home.signins ]"
sh /work/root.sh off owner delete >/dev/null
# An owner whose account was removed since: off still undoes the protection made for it.
useradd -m -K HOME_MODE=0750 gone && sh /work/root.sh on gone /opt/agents >/dev/null && userdel -r gone 2>/dev/null
sh /work/root.sh off gone delete >/dev/null
check "off works for an owner whose account is gone" "[ $? -eq 0 ] && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e /etc/sudoers.d/yunoo-protect ]"
# An early exit must never pass for a success: every check has to have run. These numbers change
# with each check added or removed above, in either mode.
expected=$([ "$mode" = plain ] && echo 134 || echo 120)
if [ "$passed" -eq "$expected" ]; then echo "DONE $mode $passed"; else echo "FAIL $passed of $expected checks passed in $mode"; fi
