#!/bin/sh
# What protection holds, checked as root in a throwaway container: $1 is plain or systemd.
# The scripts under test (root.sh, launch.sh, stop.sh) come from apps/server/scripts/protect-scripts.ts.
mode="$1"
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1"; }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }
count() { pgrep -u yunoo-bots sleep 2>/dev/null | wc -l | tr -d ' '; }

id owner >/dev/null 2>&1 || useradd -m -s /bin/sh owner
chmod 750 /home/owner
echo private >/home/owner/private.txt && chmod 600 /home/owner/private.txt
mkdir -p /home/owner/.yunoo/userdata && echo key >/home/owner/.yunoo/userdata/secret
chmod 700 /home/owner/.yunoo/userdata && chown -R owner:owner /home/owner
cp /work/agent.sh /usr/local/bin/agent.sh && chmod 755 /usr/local/bin/agent.sh

if [ "$mode" = plain ]; then
  # A step that fails halfway: every earlier step is undone.
  mkdir -p /run/systemd/system
  printf '#!/bin/sh\nexit 1\n' >/usr/local/bin/loginctl && chmod +x /usr/local/bin/loginctl
  sh /work/root.sh on owner >/dev/null 2>&1
  check "failure halfway exits non-zero" "[ $? -ne 0 ]"
  check "failure halfway leaves no account" "! id yunoo-bots >/dev/null 2>&1"
  check "failure halfway leaves no group" "! getent group yunoo-work >/dev/null"
  check "failure halfway leaves no sudo rule" "[ ! -e /etc/sudoers.d/yunoo-protect ]"
  check "failure halfway leaves no home" "[ ! -d /var/lib/yunoo-bots ]"
  rm -f /usr/local/bin/loginctl && rmdir /run/systemd/system
fi

out=$(sh /work/root.sh on owner)
check "on succeeds" "[ $? -eq 0 ]"
check "systemd detected as $mode" "[ \"$out\" = systemd=$([ $mode = systemd ] && echo yes || echo no) ]"
check "account has no login shell" "getent passwd yunoo-bots | grep -q nologin"
check "sudo rule lets owner run as bots only" "grep -qx 'owner ALL=(yunoo-bots) NOPASSWD: ALL' /etc/sudoers.d/yunoo-protect"
check "owner still can't become root" "! su owner -s /bin/sh -c 'sudo -n true' 2>/dev/null"

launch() {
  su owner -s /bin/sh -c "cd /tmp && FOO=bar TOKEN=leak sudo -n -H -u yunoo-bots --preserve-env=FOO -- /bin/sh -c \"\$(cat /work/launch.sh)\" yunoo-bot $1 $mode /usr/bin:/bin /usr/local/bin/agent.sh >/tmp/launch.out 2>&1 &"
  sleep 3
}
launch yunoo-bot-abc-claude-11111111.scope
check "agent runs as yunoo-bots" "[ \"$(cat /tmp/agent-user)\" = yunoo-bots ]"
check "chosen variable passes" "[ \"$(cat /tmp/agent-foo)\" = bar ]"
check "other variable does not" "[ \"$(cat /tmp/agent-token)\" = unset ]"
check "umask 002" "[ \"$(cat /tmp/agent-umask)\" = 0002 ]"
check "agent can't read owner's file" "[ \"$(cat /tmp/agent-private)\" = denied ]"
check "agent can't read Yunoo's secrets" "[ \"$(cat /tmp/agent-secret)\" = denied ]"
check "agent can't use sudo" "[ \"$(cat /tmp/agent-sudo)\" = denied ]"
check "agent and its detached child run" "[ \$(count) -eq 2 ]"
pid=$(pgrep -u yunoo-bots -f 'sleep 301')
check "owner can't kill a bot's process" "! su owner -s /bin/sh -c 'kill $pid' 2>/dev/null"
su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /work/stop.sh)\" yunoo-bot yunoo-bot-abc-claude-11111111.scope $mode"
sleep 1
check "stop kills the agent and its detached child" "[ \$(count) -eq 0 ]"

launch yunoo-bot-abc-codex-22222222.scope
launch yunoo-bot-abc-claude-33333333.scope
launch yunoo-bot-xyz-claude-44444444.scope
su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /work/stop.sh)\" yunoo-bot yunoo-bot-abc- $mode"
sleep 1
check "a server's start stops only its own runs" "[ \$(count) -eq 2 ]"

if [ "$mode" = systemd ]; then
  # In a systemd scope, a child that leaves the run's process group and environment stops too.
  printf '#!/bin/sh\n(setsid env -i sleep 302 &)\nexec sleep 303\n' >/usr/local/bin/agent2.sh
  chmod 755 /usr/local/bin/agent2.sh
  su owner -s /bin/sh -c "cd /tmp && sudo -n -H -u yunoo-bots -- /bin/sh -c \"\$(cat /work/launch.sh)\" yunoo-bot yunoo-bot-abc-claude-55555555.scope systemd /usr/bin:/bin /usr/local/bin/agent2.sh >/dev/null 2>&1 &"
  sleep 3
  su owner -s /bin/sh -c "sudo -n -u yunoo-bots -- /bin/sh -c \"\$(cat /work/stop.sh)\" yunoo-bot yunoo-bot-abc-claude-55555555.scope systemd"
  sleep 1
  check "stop empties the run's systemd scope" "! pgrep -u yunoo-bots -f 'sleep 30[23]' >/dev/null"
fi

su yunoo-bots -s /bin/sh -c 'echo kept >/var/lib/yunoo-bots/keep'
sh /work/root.sh off owner
check "off removes the account" "! id yunoo-bots >/dev/null 2>&1"
check "off stops every bot process" "[ -z \"$(pgrep -u 999 2>/dev/null; ps -eo user= | grep -c yunoo-bots | grep -v '^0$')\" ]"
check "off removes the sudo rule" "[ ! -e /etc/sudoers.d/yunoo-protect ]"
check "off keeps the account's files" "[ -e /var/lib/yunoo-bots/keep ]"
sh /work/root.sh on owner >/dev/null
check "on again gives the files back" "[ \"$(stat -c %U /var/lib/yunoo-bots/keep)\" = yunoo-bots ]"
sh /work/root.sh off owner
