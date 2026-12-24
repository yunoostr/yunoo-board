#!/bin/sh
# The real `yunoo protect` command, run as root on a throwaway machine (the CI runner): $1 is the
# checkout with its dependencies installed, $2 the node to run it with.
set -u
src="$1"
node="$2"
passed=0
pass() { echo "PASS $1"; passed=$((passed + 1)); }
fail() { echo "FAIL $1"; printf '%s\n' "${out-}" | tail -n 3 | sed 's/^/  /'; }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

# Every account must reach the command and node, as the owner and the bots do on a server.
rm -rf /opt/yunoo-trial && cp -a "$src" /opt/yunoo-trial && chmod -R a+rX /opt/yunoo-trial
[ "$node" -ef /usr/local/bin/node ] || install -m 0755 "$node" /usr/local/bin/node
printf '#!/bin/sh\necho stand-in agent\n' >/usr/local/bin/claude && chmod 755 /usr/local/bin/claude
for account in trialowner trialgone; do id "$account" >/dev/null 2>&1 || useradd -m -s /bin/sh "$account"; done
chmod 750 /home/trialowner
cd /opt/yunoo-trial
yunoo() { /usr/local/bin/node apps/server/src/bin.ts protect "$@" 2>&1; }
as_owner() {
  setpriv --reuid trialowner --regid trialowner --init-groups env HOME=/home/trialowner \
    PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node apps/server/src/bin.ts protect "$@" 2>&1
}
state=/home/trialowner/.yunoo/userdata/protect.json

out=$(as_owner --delete)
check "--delete alone is refused" "printf '%s' \"\$out\" | grep -q 'goes with --off'"
out=$(yunoo)
check "an administrator must name the account" "printf '%s' \"\$out\" | grep -q 'name the account Yunoo runs under'"
out=$(yunoo --user trialowner)
check "an administrator turns it on for the owner" "printf '%s' \"\$out\" | grep -q 'Protection is on' && id yunoo-bots >/dev/null 2>&1"
check "the owner's state file is the owner's" "[ \"\$(stat -c %U $state)\" = trialowner ]"
out=$(as_owner status)
check "status says the owner can start bots" "printf '%s' \"\$out\" | grep -q 'This account can start them'"
# The bots' copy of a repository of the owner's, as a task brings it, given one send $1 ms.
repo=/home/trialowner/repo
as_shell() { setpriv --reuid trialowner --regid trialowner --init-groups env HOME=/home/trialowner PATH=/usr/local/bin:/usr/bin:/bin sh -c "$1"; }
server() { as_shell "/usr/local/bin/node apps/server/scripts/protect-trial-server.ts $1 /home/trialowner/.yunoo $2" 2>&1; }
copy() { server copy "$repo $1"; }
as_shell "git init -q -b main $repo && git -C $repo -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m one"
out=$(copy 60000)
check "a task's send brings the owner's branches to the bots' copy" "printf '%s' \"\$out\" | grep -q '^ok /var/lib/yunoo-bots/work/'"
work=${out#ok }
# A send that hangs on both sides: the owner's newest commit is a pipe nobody writes to, and the
# bots' processes are frozen, so they don't end when the owner's side does.
as_shell "git -C $repo -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m two"
object=$(as_shell "git -C $repo rev-parse HEAD" | sed 's|^\(..\)|\1/|')
as_shell "rm -f $repo/.git/objects/$object && mkfifo $repo/.git/objects/$object"
rm -f /tmp/copy.out
copy 3000 >/tmp/copy.out &
# Once the send's git runs on the bots' side: before it, the server's start tidies as them too.
for _ in $(seq 1 100); do
  pgrep -u yunoo-bots -x git >/dev/null && break
  sleep 0.1
done
bots=$(pgrep -u yunoo-bots | tr '\n' ' ')
[ -n "$bots" ] && kill -STOP $bots
# Not waited for: processes left behind would hold its output open, and the checks say so.
for _ in $(seq 1 300); do
  [ -s /tmp/copy.out ] && break
  sleep 0.1
done
sleep 1
out=$(cat /tmp/copy.out)
took=$(printf '%s' "$out" | sed -n 's/^failed \([0-9]*\) .*/\1/p')
check "a send past its time fails, and nothing is sent again" "printf '%s' \"\$out\" | grep -q 'took too long' && [ \"\${took:-99999}\" -lt 6000 ]"
check "and leaves no process behind, the owner's or the bots'" "! pgrep -u yunoo-bots >/dev/null && ! pgrep -u trialowner -x git >/dev/null"
# Git that Yunoo runs in the bots' folders runs as them: settings there that start a program (a
# file system monitor, hooks) never start it as the owner. Each start notes who ran it.
tree=/var/lib/yunoo-bots/work/trial-tasks/t1
rm -rf /tmp/who && mkdir -m 1777 /tmp/who
runuser -u yunoo-bots -- sh -c "mkdir -p ~/hooks && printf '#!/bin/sh\nid -un >\"\$(mktemp /tmp/who/XXXXXX)\"\n' >~/hooks/who && chmod 755 ~/hooks/who && for hook in pre-commit post-checkout; do cp ~/hooks/who ~/hooks/\$hook; done && git -C $work config core.hooksPath ~/hooks && git -C $work config core.fsmonitor ~/hooks/who"
ran() { rm -f /tmp/who/*; server git "$1" >/dev/null; [ -n "$(ls /tmp/who)" ] && [ "$(cat /tmp/who/* | sort -u)" = yunoo-bots ]; }
check "a worktree Yunoo adds there starts the copy's programs as the bots only" "ran '$work --git-dir=. worktree add -q -b t1 $tree refs/remotes/owner/main'"
check "so does a status" "ran '$tree status --porcelain'"
check "a diff" "ran '$tree diff'"
check "and a commit" "ran '$tree -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m bot'"
check "Yunoo pushes nothing from there, and says what to do" "server git '$tree push origin t1' | grep -q 'Ask the bot to push'"
runuser -u yunoo-bots -- sh -c "git -C $work worktree remove --force $tree && git -C $work branch -q -D t1"
out=$(yunoo --off --user trialowner)
check "off turns it off and signs the bots out" "printf '%s' \"\$out\" | grep -q 'signed out' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
out=$(as_owner status)
check "status then says it is off" "printf '%s' \"\$out\" | grep -q 'Protection is off'"
yunoo --user trialowner >/dev/null
out=$(yunoo --off --delete --user trialowner)
check "off with delete erases the bots' files" "printf '%s' \"\$out\" | grep -q 'are gone' && [ ! -e /var/lib/yunoo-bots ]"
yunoo --user trialgone >/dev/null && userdel -r trialgone 2>/dev/null
out=$(yunoo --off --delete --user trialgone)
check "off works for an owner whose account is gone" "printf '%s' \"\$out\" | grep -q 'Protection is off' && [ ! -e /etc/sudoers.d/yunoo-protect ]"

# Every check has to have run; the number changes with each check added or removed above.
if [ "$passed" -eq 17 ]; then echo "DONE cli $passed"; else echo "FAIL $passed of 17 checks passed"; exit 1; fi
