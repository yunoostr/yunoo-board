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
for account in trialowner trialgone; do id "$account" >/dev/null 2>&1 || useradd -m -K HOME_MODE=0750 -s /bin/sh "$account"; done
agents=/var/lib/yunoo-bots.agents
# Stand-ins for the bots' agents of $1, in place before protection goes on so nothing is
# downloaded: newer than any release, so nothing replaces them. Claude Code's says which account
# it runs as, where, and the variables it got, then changes a file as an agent would, and reads
# each file it is given, which it must not change. It doesn't say
# whether it is signed in, so turns start: sign-in.cjs stands in for that part, further down.
stand_ins() {
  mkdir -p $agents/claude/99.0.0 $agents/codex/99.0.0/bin
  printf '#!/bin/sh\nexit 0\n' >$agents/codex/99.0.0/bin/codex
  printf '#!/bin/sh\n[ "$1" = auth ] && exit 0\necho "account=$(id -un) folder=$(pwd)"\necho "variables=$(env | cut -d= -f1 | sort | tr "\\\\n" " ")"\necho agent-work >agent.txt 2>/dev/null\nfor file do cat "$file"; echo changed >>"$file" && echo "wrote $file"; done 2>&1\nexit 0\n' >$agents/claude/99.0.0/claude
  ln -sfn 99.0.0 $agents/claude/current && ln -sfn 99.0.0 $agents/codex/current
  chmod 755 $agents/claude/99.0.0/claude $agents/codex/99.0.0/bin/codex && chown -hR "$1:$1" $agents/claude $agents/codex
  [ "$(stat -c %U $agents)" = "$1" ] || chown "$1:$1" $agents
}
chmod 750 /home/trialowner
cd /opt/yunoo-trial
yunoo() { /usr/local/bin/node apps/server/src/bin.ts protect "$@" 2>&1; }
# On for the owner, with the stand-ins.
on() { stand_ins trialowner && yunoo --user trialowner; }
as_owner() {
  setpriv --reuid trialowner --regid trialowner --init-groups env HOME=/home/trialowner \
    PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node apps/server/src/bin.ts protect "$@" 2>&1
}
as_shell() { setpriv --reuid trialowner --regid trialowner --init-groups env HOME=/home/trialowner PATH=/usr/local/bin:/usr/bin:/bin sh -c "$1"; }
state=/home/trialowner/.yunoo/userdata/protect.json

out=$(as_owner --delete)
check "--delete alone is refused" "printf '%s' \"\$out\" | grep -q 'goes with --off'"
out=$(yunoo)
check "an administrator must name the account" "printf '%s' \"\$out\" | grep -q 'name the account Yunoo runs under'"
# No network: nothing changed, and nothing is left behind.
out=$(unshare -n /usr/local/bin/node apps/server/src/bin.ts protect --user trialowner 2>&1)
check "without a network, it says so and changes nothing" "printf '%s' \"\$out\" | grep -q 'Nothing changed: try again later' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ] && [ -z \"\$(ls -d /var/lib/yunoo-bots* /etc/sudoers.d/yunoo-protect /var/tmp/yunoo-agents-* 2>/dev/null)\" ]"
# Bots protection stops: one on another agent, one whose provider holds a key, saved as a secret.
# And one that starts without its provider's launch arguments, but with its idle compaction.
as_shell "mkdir -p /home/trialowner/.yunoo/userdata/bot-settings"
bot_on() {
  as_shell "mkdir -p /home/trialowner/.yunoo/bots/$1 && echo '{\"name\":\"$1\"}' >/home/trialowner/.yunoo/bots/$1/bot.json && echo '{\"model\":{\"instanceId\":\"$2\",\"model\":\"m\"}}' >/home/trialowner/.yunoo/userdata/bot-settings/$1.json"
}
bot_on on-claude claudeAgent
bot_on on-omp omp
bot_on on-key work
bot_on on-args args
as_shell "echo '{\"providerInstances\":{\"work\":{\"driver\":\"claudeAgent\",\"environment\":[{\"name\":\"ANTHROPIC_API_KEY\",\"value\":\"\",\"sensitive\":true,\"valueRedacted\":true}]},\"args\":{\"driver\":\"claudeAgent\",\"config\":{\"launchArgs\":\"--settings FAKE-KEY-1\",\"idleCompaction\":\"off\"}}}}' >/home/trialowner/.yunoo/userdata/settings.json"
chmod 711 /home/trialowner
out=$(yunoo --user trialowner)
check "a home folder open to every account stops it before any download, and says what to do" "printf '%s' \"\$out\" | grep -q 'Close it with: chmod o-rwx /home/trialowner. Then try again' && ! printf '%s' \"\$out\" | grep -q '^Downloading' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
chmod 750 /home/trialowner
# The agents themselves, from their publishers.
out=$(yunoo --user trialowner)
check "an administrator turns it on for the owner" "printf '%s' \"\$out\" | grep -q 'Protection is on' && id yunoo-bots >/dev/null 2>&1"
check "it first names the bots that won't start, and why, without the key" "printf '%s' \"\$out\" | sed '/^Downloading/,\$d' | grep -q -- '- on-omp: it runs on omp' && printf '%s' \"\$out\" | grep -q -- '- on-key: .*ANTHROPIC_API_KEY' && ! printf '%s' \"\$out\" | grep -q 'on-claude\|FAKE-KEY'"
check "and the one that goes without its launch arguments, without showing them" "printf '%s' \"\$out\" | sed '/^Downloading/,\$d' | grep -qx -- '- on-args: launch arguments' && ! printf '%s' \"\$out\" | grep -q -- '- on-args: it'"
check "it leaves no download behind" "[ -z \"\$(ls -d /var/tmp/yunoo-agents-* 2>/dev/null)\" ]"
as_bots() { runuser -u yunoo-bots -- env -i HOME=/var/lib/yunoo-bots PATH=/usr/bin:/bin "$@"; }
check "the bots have a Claude Code of their own, signed in nowhere" "as_bots $agents/claude/current/claude auth status --json | grep -q '\"loggedIn\": *false'"
check "and a Codex of their own, signed in nowhere" "as_bots $agents/codex/current/bin/codex login status 2>&1 | grep -qi 'not logged in'"
check "the owner's state file is the owner's" "[ \"\$(stat -c %U $state)\" = trialowner ]"
chmod 755 /home/trialowner
check "status says when the owner's home was opened since, and protection stays on" "as_owner status | grep -q 'can open /home/trialowner, .*chmod o-rwx /home/trialowner' && as_owner status | grep -q 'This account can start them'"
chmod 750 /home/trialowner
check "and nothing of it once closed" "! as_owner status | grep -q 'can open'"
out=$(as_owner status)
check "status says the owner can start bots" "printf '%s' \"\$out\" | grep -q 'This account can start them'"
check "and which agents they run" "printf '%s' \"\$out\" | grep -qE 'agents: Claude Code [0-9.]+, Codex [0-9.]+\\.$'"
# The stand-ins, for all that follows. First an old Claude Code, which the server then updates.
stand_ins trialowner
as_shell "mkdir $agents/claude/0.0.1 && cp $agents/claude/99.0.0/claude $agents/claude/0.0.1/ && ln -sfn 0.0.1 $agents/claude/current"
# The bots' copy of a repository of the owner's, as a task brings it, given one send $1 ms.
repo=/home/trialowner/repo
server() { as_shell "/usr/local/bin/node apps/server/scripts/protect-trial-server.ts $1 /home/trialowner/.yunoo $2" 2>&1; }
copy() { server copy "$repo $1"; }
out=$(server agents '')
check "the server brings the bots a newer Claude Code by itself" "[ \"\$(readlink $agents/claude/current)\" != 0.0.1 ] && as_bots $agents/claude/current/claude --version | grep -q 'Claude Code'"
stand_ins trialowner
out=$(unshare -n /usr/local/bin/node apps/server/src/bin.ts protect --user trialowner 2>&1)
check "without a network, on again goes on with the agents already there" "printf '%s' \"\$out\" | grep -q 'Bots keep Claude Code 99.0.0' && printf '%s' \"\$out\" | grep -q 'Protection is on'"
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
# Ten seconds: sudo may take a few to start the bots' side.
copy 10000 >/tmp/copy.out &
# The send's processes on the bots' side, by the run name they carry, read as the bots (root may
# lack the right to); not the account's systemd manager, nor what the server's start tidies.
sending() {
  runuser -u yunoo-bots -- sh -c 'for p in $(pgrep -u yunoo-bots); do
    tr "\000" "\n" <"/proc/$p/environ" 2>/dev/null | grep -q "^YUNOO_BOT_RUN=yunoo-bot-.*copy-" && echo "$p"
  done'
}
for _ in $(seq 1 100); do
  [ -n "$(sending)" ] && break
  sleep 0.1
done
bots=$(sending | tr '\n' ' ')
[ -n "$bots" ] && kill -STOP $bots
# Not waited for: processes left behind would hold its output open, and the checks say so.
for _ in $(seq 1 600); do
  [ -s /tmp/copy.out ] && break
  sleep 0.1
done
sleep 1
out=$(cat /tmp/copy.out)
took=$(printf '%s' "$out" | sed -n 's/^failed \([0-9]*\) .*/\1/p')
check "a send past its time fails, and nothing is sent again" "printf '%s' \"\$out\" | grep -q 'took too long' && [ \"\${took:-99999}\" -lt 20000 ]"
check "and leaves no process behind, the owner's or the bots'" "[ -n \"$bots\" ] && [ -z \"\$(sending)\" ] && ! pgrep -u yunoo-bots -x git >/dev/null && ! pgrep -u trialowner -x git >/dev/null"
# Git that Yunoo runs in the bots' folders runs as them: settings there that start a program (a
# file system monitor, hooks) never start it as the owner. Each start notes who ran it.
tree=/var/lib/yunoo-bots/work/trial-tasks/t1
rm -rf /tmp/who && mkdir -m 1777 /tmp/who
runuser -u yunoo-bots -- sh -c "mkdir -p ~/hooks && printf '#!/bin/sh\nid -un >\"\$(mktemp /tmp/who/XXXXXX)\"\n' >~/hooks/who && chmod 755 ~/hooks/who && for hook in pre-commit post-checkout; do cp ~/hooks/who ~/hooks/\$hook; done && git -C $work config core.hooksPath ~/hooks && git -C $work config core.fsmonitor ~/hooks/who"
# `vcs` runs git through VcsProcess, `git` through the git driver, as most of the server does.
ran() { rm -f /tmp/who/*; server "$1" "$2" >/dev/null; [ -n "$(ls /tmp/who)" ] && [ "$(cat /tmp/who/* | sort -u)" = yunoo-bots ]; }
check "a worktree Yunoo adds there starts the copy's programs as the bots only" "ran vcs '$work --git-dir=. worktree add -q -b t1 $tree refs/remotes/owner/main'"
check "so does a status" "ran git '$tree status --porcelain'"
check "a diff" "ran git '$tree diff'"
check "and a commit" "ran git '$tree -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m bot'"
out=$(server git "$tree push origin t1")
check "Yunoo pushes nothing from there, and says what to do" "printf '%s' \"\$out\" | grep -q '^failed .*Ask the bot to push'"
# A folder a bot made outside its home is the bots' too. Git's own refusal of it can't be relied
# on: a machine may set git to open any folder, as this runner does.
echo "INFO the owner's git opens folders of others where: $(as_shell 'git -C / config --show-origin --get-all safe.directory' | tr '\n' ' ')"
runuser -u yunoo-bots -- sh -c "printf '#!/bin/sh\nid -un >\"\$(mktemp /tmp/who/XXXXXX)\"\n' >/tmp/who-hook && chmod 755 /tmp/who-hook && git init -q /tmp/bot-work && git -C /tmp/bot-work config core.fsmonitor /tmp/who-hook"
check "a folder a bot made outside its home is opened as the bots, never as the owner" "ran git '/tmp/bot-work status --porcelain' || { echo \"  ran as: \$(cat /tmp/who/* 2>/dev/null | sort -u | tr '\n' ' ')\"; false; }"
# A folder of the owner's inside a repository the bots made: git finds their `.git` up the way.
runuser -u yunoo-bots -- sh -c "git init -q /tmp/bot-up && git -C /tmp/bot-up config core.fsmonitor /tmp/who-hook && chmod 1777 /tmp/bot-up"
as_shell "mkdir /tmp/bot-up/owners"
check "a folder of the owner's inside a repository the bots made is opened as the bots" "ran git '/tmp/bot-up/owners status --porcelain' || { echo \"  ran as: \$(cat /tmp/who/* 2>/dev/null | sort -u | tr '\n' ' ')\"; false; }"
rm -rf /tmp/bot-up
# Same with a bare repository the bots made, which git would take for a repository: Yunoo's own
# git refuses a bare repository it only finds (safe.bareRepository), as either account.
runuser -u yunoo-bots -- sh -c "git init -q --bare /tmp/bot-bare.git && git -C /tmp/bot-bare.git config core.fsmonitor /tmp/who-hook && chmod 1777 /tmp/bot-bare.git"
as_shell "mkdir /tmp/bot-bare.git/owners"
rm -f /tmp/who/*
out=$(server git '/tmp/bot-bare.git/owners status')
check "a bare repository the bots made around a folder of the owner's runs nothing as the owner" "printf '%s' \"\$out\" | grep -q 'cannot use bare repository' && ! cat /tmp/who/* 2>/dev/null | grep -qx trialowner"
rm -rf /tmp/bot-bare.git
# A bot's task end to end, as the server starts it: copy, worktree, then the agent as the bots,
# in that worktree, with none of the owner's variables; its change shows in a diff Yunoo runs.
repo2=/home/trialowner/repo2
as_shell "git init -q -b main $repo2 && git -C $repo2 -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m one"
out=$(server task "$repo2")
tree2=$(printf '%s' "$out" | sed -n 's/^ok //p')
check "a bot's task starts in a worktree of the bots' copy, its agent there as the bots" "[ -n \"\$tree2\" ] && printf '%s' \"\$out\" | grep -qx \"account=yunoo-bots folder=\$tree2\""
check "the agent gets Yunoo's variables and none of the owner's" "printf '%s' \"\$out\" | grep -q 'TRIAL_SET_BY_YUNOO' && ! printf '%s' \"\$out\" | grep -q 'XDG_CONFIG_HOME\|SUDO_USER'"
check "its change shows in a status Yunoo runs there" "server git \"\$tree2 status --porcelain\" | grep -q 'agent.txt'"
runuser -u yunoo-bots -- sh -c "git -C ${tree2%-tasks/*}.git worktree remove --force $tree2 && git -C ${tree2%-tasks/*}.git branch -q -D trial-task"
# A bot's main chat, through the server's own code: before protection it wrote a note; under
# protection it answers in its folder there and finds that note; off again, all of it is back.
bot=/home/trialowner/.yunoo/bots/gojo
as_shell "mkdir -p $bot/chat $bot/memory && echo 'Be kind.' >$bot/SOUL.md && echo '- the note' >$bot/MEMORY.md && echo 'blue notebook' >$bot/memory/n.md && echo '{}' >$bot/bot.json && echo before >$bot/chat/before.txt"
kept=$(find $bot -type f ! -path '*/chat/*' -exec sha256sum {} + | sort)
out=$(server chat gojo)
chat=$(printf '%s' "$out" | sed -n 's/^ok //p')
check "a protected bot answers in its main chat, in a folder of the bots'" "[ -n \"\$chat\" ] && printf '%s' \"\$out\" | grep -qx \"account=yunoo-bots folder=\$chat\" && runuser -u yunoo-bots -- grep -qx before \$chat/before.txt"
check "and finds its instructions and its memory from before" "printf '%s' \"\$out\" | grep -qx 'Be kind.' && printf '%s' \"\$out\" | grep -qx 'blue notebook'"
check "without being able to change them" "! printf '%s' \"\$out\" | grep -q '^wrote' && [ \"\$(find $bot -type f ! -path '*/chat/*' -exec sha256sum {} + | sort)\" = \"$kept\" ]"
as_shell "echo 'green notebook' >$bot/memory/n2.md && rm $bot/memory/n.md"
out=$(server chat gojo)
check "its next turn has the memory as it is now, and no note taken away" "printf '%s' \"\$out\" | grep -qx 'green notebook' && ! printf '%s' \"\$out\" | grep -qx 'blue notebook'"
runuser -u yunoo-bots -- sh -c "echo bots-own >$chat/own.txt"
on >/dev/null
out=$(server chat gojo)
check "turning protection on again while it is on leaves the chat's folder as it is" "printf '%s' \"\$out\" | grep -q '^ok ' && runuser -u yunoo-bots -- grep -qx bots-own $chat/own.txt"
# An off refused the password, then on again: the same activation goes on.
out=$(as_owner --off)
check "an off without the password changes nothing for the bots' files" "printf '%s' \"\$out\" | grep -q 'needs your password' && printf '%s' \"\$out\" | grep -q 'Protection is still on' && [ -e $state ] && id yunoo-bots >/dev/null 2>&1"
on >/dev/null
out=$(server chat gojo)
check "and on again after it keeps the chat's folder as it is" "printf '%s' \"\$out\" | grep -q '^ok ' && runuser -u yunoo-bots -- grep -qx bots-own $chat/own.txt && [ -z \"\$(runuser -u yunoo-bots -- sh -c 'ls -d $chat.aside-* 2>/dev/null')\" ]"
# A skill's trial: in the bots' copy, reading the draft; nothing changes in the owner's folder.
as_shell "mkdir -p $bot/skill-drafts/d1 && echo 'draft skill' >$bot/skill-drafts/d1/SKILL.md && echo mine >$repo2/untracked.txt"
sums() { (cd $repo2 && find . ! -name . -printf '%p %m %u %s %T@\n' | sort; git --no-optional-locks -c safe.directory=$repo2 -C $repo2 status --porcelain) | sha256sum; }
before=$(sums)
out=$(server task "$repo2 $bot/skill-drafts/d1")
tree2=$(printf '%s' "$out" | sed -n 's/^ok //p')
check "a skill's trial reads its draft and works in the bots' copy" "printf '%s' \"\$out\" | grep -qx 'draft skill' && runuser -u yunoo-bots -- test -e \$tree2/agent.txt"
check "and the owner's folder has not changed" "[ \"\$(sums)\" = \"$before\" ] && [ ! -e $repo2/agent.txt ]"
runuser -u yunoo-bots -- sh -c "git -C ${tree2%-tasks/*}.git worktree remove --force $tree2 && git -C ${tree2%-tasks/*}.git branch -q -D trial-task"
# Bots that hand work on, with Yunoo's own launches, mail and scheduled tasks: each thread opens in a
# folder of the bots', under their account, from the commit it goes on from.
team() { as_shell "/usr/local/bin/node apps/server/scripts/protect-trial-team.ts $1 /home/trialowner/.yunoo $repo2" 2>&1; }
line() { printf '%s\n' "$out" | grep "^$1 "; }
of_bots() { tree3=$(line "$1" | cut -d' ' -f2); case "$tree3" in /var/lib/yunoo-bots/work/*-tasks/*) [ "$(stat -c %U "$tree3")" = yunoo-bots ] ;; *) false ;; esac; }
before=$(sums)
out=$(team team)
check "a thread a protected bot opens works in the bots' copy, as the bots" "of_bots gojo && line gojo | grep -q ' one auto-accept-edits as-bots$'"
check "its mail opens the other bot's thread there, from the commit it was sent from" "of_bots megumi && line megumi | grep -q ' from-gojo auto-accept-edits as-bots$'"
out=$(team fire)
check "a task it schedules runs there too, no freer than the bot" "of_bots saved-now && line saved-now | grep -q ' one auto-accept-edits as-bots$'"
check "and the owner's folder has not changed by any of it" "[ \"\$(sums)\" = \"$before\" ] && ! as_shell \"git -C $repo2 log --all --format=%s\" | grep -qx from-gojo"
runuser -u yunoo-bots -- sh -c "rm -rf /var/lib/yunoo-bots/work/trial-team-*"
# A copy set aside, as an update that failed leaves it: status says where and how big.
runuser -u yunoo-bots -- sh -c "mkdir ${work%.git}-aside-2026-12-24T00-00-00-000Z.git && head -c 3000000 /dev/zero >${work%.git}-aside-2026-12-24T00-00-00-000Z.git/kept"
out=$(as_owner status)
check "status lists the copies set aside, with their size" "printf '%s' \"\$out\" | grep -q -- '- ${work%.git}-aside-2026-12-24T00-00-00-000Z.git (3 MB)'"
runuser -u yunoo-bots -- rm -rf "${work%.git}-aside-2026-12-24T00-00-00-000Z.git" /tmp/bot-work
runuser -u yunoo-bots -- sh -c "git -C $work worktree remove --force $tree && git -C $work branch -q -D t1"
# The bots' own sign-in, through the real command and the server's own turn, with stand-ins for both
# agents and for the service they sign in to: nothing here reaches a real one.
sign_in_agents() {
  for program in claude/99.0.0/claude codex/99.0.0/bin/codex; do
    { echo '#!/usr/local/bin/node' && cat scripts/protect-trial/sign-in.cjs; } >$agents/$program
  done
}
sign_in_agents
/usr/local/bin/node scripts/protect-trial/sign-in.cjs >/tmp/sign-in-port &
service=$!
for _ in $(seq 1 100); do
  [ -s /tmp/sign-in-port ] && break
  sleep 0.1
done
runuser -u yunoo-bots -- sh -c 'cat >~/sign-in-port' </tmp/sign-in-port
said=/home/trialowner/login.out
# `yunoo protect login` in a terminal, where $1 is typed once it shows $2. The machine's process
# list is noted while it signs in.
login() {
  typed="$1"
  asks="$2"
  shift 2
  as_shell ": >$said"
  {
    for _ in $(seq 1 300); do
      grep -q "$asks" $said && break
      sleep 0.1
    done
    printf '%s\r' "$typed"
    for _ in $(seq 1 15); do
      ps axww -o args >>/tmp/sign-in-ps
      sleep 0.2
    done
  } | as_shell "timeout 60 script -qfec '/usr/local/bin/node apps/server/src/bin.ts protect login $*' $said" >/dev/null 2>&1
  out=$(cat $said)
}
out=$(server chat gojo)
check "a bot whose agent isn't signed in doesn't start, and says what to do" "printf '%s' \"\$out\" | grep -q \"aren't signed in to Claude Code. Sign them in with .yunoo protect login claude\" && ! printf '%s' \"\$out\" | grep -q '^ok '"
login BAD-CODE authorize claude
check "a code the service refuses signs nobody in" "printf '%s' \"\$out\" | grep -q 'could not finish sign-in' && as_owner status | grep -q 'sign-in: Claude Code not connected, Codex not connected'"
login GOOD-CODE authorize claude
check "a good one signs the bots in to Claude Code" "printf '%s' \"\$out\" | grep -q 'The bots are signed in to Claude Code'"
out=$(server chat gojo)
check "and the bot starts with that account" "printf '%s' \"\$out\" | grep -qx 'signed in with an account'"
token=sk-ant-oat01-FAKE-TOKEN-FAKE-TOKEN-FAKE-TOKEN
login "$token" Token claude --token
out="$out
$(server chat gojo)"
check "a long-lived token signs them in too, and the bot starts with it" "printf '%s' \"\$out\" | grep -q 'The bots are signed in to Claude Code' && printf '%s' \"\$out\" | grep -qx 'signed in with a token'"
rm -f /tmp/codex.out
as_owner login codex >/tmp/codex.out &
codex=$!
for _ in $(seq 1 300); do
  grep -q TRIAL-CODE /tmp/codex.out && break
  sleep 0.1
done
/usr/local/bin/node -e 'fetch(`http://127.0.0.1:${process.argv[1]}/approve`)' "$(cat /tmp/sign-in-port)"
wait $codex
out="$(cat /tmp/codex.out)
$(as_owner status)"
check "a device code signs them in to Codex, and status says so" "printf '%s' \"\$out\" | grep -q 'The bots are signed in to Codex' && printf '%s' \"\$out\" | grep -q 'sign-in: Claude Code connected, Codex connected'"
secrets='FAKE-TOKEN\|FAKE-SECRET\|GOOD-CODE'
check "no code, token or sign-in shows in the machine's process list or in the owner's files" "[ -s /tmp/sign-in-ps ] && ! grep -q \"\$secrets\" /tmp/sign-in-ps && ! grep -rqs \"\$secrets\" /home/trialowner && [ ! -e /home/trialowner/.claude ] && [ ! -e /home/trialowner/.codex ]"
yunoo --off --user trialowner >/dev/null
on >/dev/null
sign_in_agents
out="$(as_owner status)
$(server chat gojo)"
check "off then on again finds the bots' sign-ins" "printf '%s' \"\$out\" | grep -q 'sign-in: Claude Code connected, Codex connected' && printf '%s' \"\$out\" | grep -qx 'signed in with a token'"
kill $service
# The bots' one sign-in to GitHub, through the real command, with a stand-in for gh and for GitHub,
# git's side included. `turn` is what the bot's agent runs, launched by the server in a worktree of
# the bots' copy whose address is an ssh one.
hub=$(mktemp -d /var/tmp/yunoo-hub.XXXXXX) && chmod 755 $hub
git init -q --bare $hub/trial/repo.git
/usr/local/bin/node scripts/protect-trial/github.cjs $hub >/tmp/github-port &
service=$!
for _ in $(seq 1 100); do
  [ -s /tmp/github-port ] && break
  sleep 0.1
done
port=$(cat /tmp/github-port)
{ echo '#!/usr/local/bin/node' && cat scripts/protect-trial/github.cjs; } >/usr/local/bin/gh && chmod 755 /usr/local/bin/gh
chmod 644 $hub/cert.pem
runuser -u yunoo-bots -- sh -c "echo $port >~/github-port && printf '[http \"https://github.com/\"]\n\tproxy = http://127.0.0.1:$port\n\tsslCAInfo = $hub/cert.pem\n' >~/.gitconfig"
as_shell "git -C $repo2 remote add origin git@github.com:trial/repo.git && printf 'OWNERS-KEY' >/home/trialowner/.git-credentials && git config --global user.email owners@example.invalid"
# Not what Yunoo itself keeps there: its state and its compiled code.
owners() { (cd /home/trialowner && find . \( -path ./.yunoo -o -path ./.cache/yunoo/compile-cache \) -prune -o -type f -exec sha256sum {} + | sort -k 2); }
turn() {
  printf '#!/bin/sh\n[ "$1" = auth ] && exit 0\nexec 2>&1\n%s\n' "$1" >$agents/claude/99.0.0/claude
  server task "$repo2"
  runuser -u yunoo-bots -- sh -c "cd /var/lib/yunoo-bots/work && for copy in *.git; do for tree in \"\${copy%.git}\"-tasks/*; do [ -d \"\$tree\" ] && git -C \"\$copy\" worktree remove --force \"\$PWD/\$tree\"; done; git -C \"\$copy\" branch -q -D trial-task; done" >/dev/null 2>&1
}
# The server's own calls to GitHub's API, taken to the stand-in too.
through_hub() { (export NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:$port NODE_EXTRA_CA_CERTS=$hub/cert.pem && "$@"); }
bots_key() { runuser -u yunoo-bots -- grep -o 'gho_[A-Za-z0-9]*' /var/lib/yunoo-bots/.config/gh/hosts.yml 2>/dev/null; }
# The person's side of `yunoo protect login github`: the page's code, then what it said.
login_github() {
  rm -f /tmp/github.out
  as_owner login github >/tmp/github.out &
  login=$!
  for _ in $(seq 1 300); do
    grep -q TRIA-L123 /tmp/github.out && break
    sleep 0.1
  done
  ps axww -o args >>/tmp/github-ps
  /usr/local/bin/node -e 'fetch(`http://127.0.0.1:${process.argv[1]}/approve`)' "$port"
  wait $login
  out=$(cat /tmp/github.out)
}
owners >/tmp/owners-before
out=$(turn 'git push origin HEAD:none')
check "a bot without a sign-in to GitHub starts, can't push, and says why" "printf '%s' \"\$out\" | grep -q '^ok ' && printf '%s' \"\$out\" | grep -q 'yunoo protect login github'"
login_github
check "the browser signs the bots in to GitHub, once it said what they will be able to do" "printf '%s' \"\$out\" | sed '/TRIA-L123/,\$d' | grep -q 'read and write every repository' && printf '%s' \"\$out\" | grep -q 'The bots are signed in to GitHub'"
out=$(as_owner status)
check "status then says as which account" "printf '%s' \"\$out\" | grep -q 'GitHub connected as trial-bots\\.'"
out=$(turn 'git commit -q --allow-empty -m bot && git push -q origin HEAD:by-ssh && git push -q https://github.com/trial/repo.git HEAD:by-https && git fetch -q origin && git log -1 --format="by %an <%ae>"; gh api user; git push git@gitlab.com:trial/repo.git HEAD:x')
check "a bot pushes and fetches by ssh and https addresses, and gh works" "[ \"\$(git --git-dir=$hub/trial/repo.git for-each-ref --format='%(refname:short)' | tr '\n' ' ')\" = 'by-https by-ssh ' ] && printf '%s' \"\$out\" | grep -qx trial-bots"
check "its commits carry the account's public name and noreply address" "printf '%s' \"\$out\" | grep -qx 'by Trial Bots <42+trial-bots@users.noreply.github.com>' && ! printf '%s' \"\$out\" | grep -q 'PRIVATE-MAIL\|owners@'"
check "elsewhere than GitHub it can't push, and says so" "printf '%s' \"\$out\" | grep -q 'only at github.com'"
# A thread that pushed and is still open when the owner takes the key back.
turn 'git push -q origin HEAD:open && touch ~/pushed; for _ in $(seq 1 300); do [ -e ~/taken-back ] && break; sleep 0.1; done; git push origin HEAD:late' >/tmp/open.out 2>&1 &
open=$!
for _ in $(seq 1 300); do
  runuser -u yunoo-bots -- test -e /var/lib/yunoo-bots/pushed && break
  sleep 0.1
done
key=$(bots_key)
takes() { [ "$(/usr/local/bin/node -e 'fetch(`http://127.0.0.1:${process.argv[1]}/user`, { headers: { authorization: `Bearer ${process.argv[2]}` } }).then((r) => console.log(r.status))' "$port" "$1")" = 200 ]; }
takes "$key" && was=live || was=dead
said=$(through_hub as_owner logout github)
runuser -u yunoo-bots -- touch /var/lib/yunoo-bots/taken-back
wait $open
out="$said
$(cat /tmp/open.out)"
check "signing out ends the key at GitHub, and an open thread's next push" "[ $was = live ] && ! takes $key && printf '%s' \"\$out\" | grep -q 'GitHub no longer takes their key' && printf '%s' \"\$out\" | grep -q 'no sign-in to GitHub' && git --git-dir=$hub/trial/repo.git rev-parse -q --verify open >/dev/null && ! git --git-dir=$hub/trial/repo.git rev-parse -q --verify late >/dev/null"
# A token for chosen repositories, given on the standard input; then off, which takes it back too.
token=github_pat_FAKEKEYFAKEKEYFAKEKEYFAKEKEYFAKEKEY
out=$(printf '%s\n' "$token" | as_owner login github --with-token)
check "a token for chosen repositories signs them in too" "printf '%s' \"\$out\" | grep -q 'The bots are signed in to GitHub' && ! printf '%s' \"\$out\" | grep -q FAKEKEY && turn 'gh api user' | grep -qx trial-bots"
out=$(grep -l FAKEKEY /tmp/github-ps /tmp/github.out /tmp/open.out; grep -rls FAKEKEY /home/trialowner)
check "no key shows in the process list, the logs or the owner's files" "[ -s /tmp/github-ps ] && [ -z \"\$out\" ]"
out=$(owners | diff /tmp/owners-before -)
check "and the owner's own files haven't changed" "[ -s /tmp/owners-before ] && [ -z \"\$out\" ]"
out=$(through_hub yunoo --off --user trialowner)
check "off ends the bots' key at GitHub, and says so" "printf '%s' \"\$out\" | grep -q 'Protection is off' && printf '%s' \"\$out\" | grep -q 'GitHub no longer takes their key' && ! takes $token"
on >/dev/null
login_github
key=$(bots_key)
out=$(through_hub yunoo --off --user trialgone)
check "an off refused as protection is another account's leaves the bots' key" "printf '%s' \"\$out\" | grep -q 'Protection is on for trialowner' && [ -e $state ] && takes $key && [ \"\$(bots_key)\" = $key ]"
out=$(through_hub flock /run/yunoo-protect.lock /usr/local/bin/node apps/server/src/bin.ts protect --off --user trialowner 2>&1)
check "so does one refused as protection is changing" "printf '%s' \"\$out\" | grep -q 'Protection is changing' && ! printf '%s' \"\$out\" | grep -q 'signed out' && [ -e $state ] && takes $key && [ \"\$(bots_key)\" = $key ]"
# GitHub doesn't revoke: while Yunoo waits for it to, another command takes the lock.
/usr/local/bin/node -e 'fetch(`http://127.0.0.1:${process.argv[1]}/down`)' "$port"
through_hub yunoo --off --user trialowner >/tmp/late.out &
late=$!
for _ in $(seq 1 300); do
  [ -z "$(bots_key)" ] && break
  sleep 0.1
done
flock /run/yunoo-protect.lock sh -c "while kill -0 $late 2>/dev/null; do sleep 0.1; done" &
wait $late
out=$(cat /tmp/late.out)
check "an off that fails past that leaves protection on, and says what became of the key" "printf '%s' \"\$out\" | grep -q 'may still work.*did not confirm.*settings/applications' && printf '%s' \"\$out\" | grep -q 'Protection is changing' && printf '%s' \"\$out\" | grep -q 'already signed out of GitHub, as said above' && printf '%s' \"\$out\" | grep -q 'Protection is still on' && [ -e $state ]"
out=$(through_hub yunoo --off --user trialowner)
check "off goes on when GitHub didn't revoke, and still says what may work" "printf '%s' \"\$out\" | grep -q 'Protection is off' && printf '%s' \"\$out\" | grep -q 'may still work.*settings/applications' && takes $key && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e /var/lib/yunoo-bots/.config/gh/hosts.yml ]"
kill $service
rm -rf $hub /usr/local/bin/gh
as_shell "git -C $repo2 remote remove origin; rm -f /home/trialowner/.git-credentials /home/trialowner/.gitconfig"
on >/dev/null
sign_in_agents
server chat gojo >/dev/null
out=$(yunoo --off --user trialowner)
check "off turns it off and signs the bots out" "printf '%s' \"\$out\" | grep -q 'signed out' && [ ! -e $agents ] && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
check "what it wrote in its chat is back in the owner's folder" "grep -qx agent-work $bot/chat/agent.txt && grep -qx before $bot/chat/before.txt && [ \"\$(stat -c %U $bot/chat/agent.txt)\" = trialowner ]"
check "and its memory is still there" "grep -qx 'green notebook' $bot/memory/n2.md && [ ! -e /var/lib/yunoo-bots.given ]"
out=$(as_owner status)
check "status then says it is off" "printf '%s' \"\$out\" | grep -q 'Protection is off'"
# The task saved under protection, run once it is off, then on again: always the account of the day.
out=$(team fire)
check "with protection off, a task saved under it runs in the owner's own worktree, as the owner" "line saved-before | grep -q ' /home/trialowner/.*as-owner$' && [ ! -e /var/lib/yunoo-bots/work/trial-team-* ]"
on >/dev/null
out=$(team fire)
check "with protection on again, it runs in the bots' copy, as the bots" "of_bots saved-before && line saved-before | grep -q 'as-bots$'"
runuser -u yunoo-bots -- sh -c "rm -rf /var/lib/yunoo-bots/work/trial-team-*"
# A chat that can't come back, then on again, a turn, and off with delete: its work is not lost.
on >/dev/null
server chat gojo >/dev/null
runuser -u yunoo-bots -- sh -c "echo unsaved >$chat/late.md"
as_shell "mv $bot/chat $bot/away && ln -s $bot/away $bot/chat"
out=$(yunoo --off --delete --yes --user trialowner)
check "off with delete says which chat can't come back, and erases nothing" "printf '%s' \"\$out\" | grep -qx -- '- $chat' && grep -qx unsaved $chat/late.md"
as_shell "rm $bot/chat && mv $bot/away $bot/chat"
on >/dev/null
server chat gojo >/dev/null
out=$(yunoo --off --delete --yes --user trialowner)
check "and brings its work back once it can, before it erases" "printf '%s' \"\$out\" | grep -q 'are gone' && grep -qx unsaved $bot/chat/late.md && [ ! -e /var/lib/yunoo-bots ]"
on >/dev/null
out=$(yunoo --off --delete --user trialowner)
check "off with delete erases the bots' files" "printf '%s' \"\$out\" | grep -q 'are gone' && [ ! -e /var/lib/yunoo-bots ]"
stand_ins trialgone && yunoo --user trialgone >/dev/null && userdel -r trialgone 2>/dev/null
out=$(yunoo --off --delete --user trialgone)
check "off works for an owner whose account is gone" "printf '%s' \"\$out\" | grep -q 'Protection is off' && [ ! -e /etc/sudoers.d/yunoo-protect ]"

# An owner whose sudo asks for a password, typed in a terminal as on most servers.
password=trial-password
usermod -aG sudo trialowner && echo "trialowner:$password" | chpasswd
asked=/home/trialowner/protect.out
# Waits until the terminal shows $1 for the $2th time, or notes that it didn't in time.
shown() {
  while [ "$(grep -o "$1" $asked | wc -l)" -lt "$2" ]; do
    if [ "$(date +%s)" -ge "$until" ]; then
      echo "Not shown within 30 seconds: $1 ($2)" >>/tmp/not-shown
      return 1
    fi
    sleep 0.1
  done
  # As a person, who reads it first.
  sleep 0.3
}
# `yunoo protect $1` in a terminal, for 30 seconds at most: Enter at the question $4, if any, then
# the password $2 each time sudo asks, $3 times.
in_terminal() {
  as_shell ": >$asked"
  : >/tmp/not-shown
  until=$(($(date +%s) + 30))
  {
    if [ -z "${4-}" ] || { shown "$4" 1 && printf '\r'; }; then
      for time in $(seq 1 "$3"); do
        shown 'password for trialowner' "$time" && printf '%s\r' "$2" || break
      done
      shown 'TRIAL-2' 1
    fi
  } | as_shell "timeout -k 5 30 script -qfec '/usr/local/bin/node apps/server/src/bin.ts protect $1; echo TRIAL-\$((1 + 1))' $asked" >/dev/null 2>&1
  out=$(cat $asked /tmp/not-shown)
}
# Bots that won't start are on this account, so turning protection on asks a question first: what
# is typed after it must still reach sudo, and stay hidden.
question='Turn protection on anyway?'
stand_ins trialowner
in_terminal '' wrong-password 3 "$question"
check "a refused password turns nothing on" "printf '%s' \"\$out\" | grep -q 'incorrect password' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
check "a password typed after a question stays hidden" "! printf '%s' \"\$out\" | grep -q 'wrong-password'"
in_terminal '' $password 1 "$question"
check "the password, asked once in the terminal, turns it on" "printf '%s' \"\$out\" | grep -q 'Protection is on' && ! printf '%s' \"\$out\" | grep -q $password && [ \"\$(grep -o 'password for trialowner' $asked | wc -l)\" -eq 1 ] && as_owner status | grep -q 'This account can start them'"
kept=$(cat $state)
in_terminal --off wrong-password 3
check "a refused password leaves it on, and says so" "printf '%s' \"\$out\" | grep -q 'Protection is still on' && [ \"\$(cat $state)\" = \"\$kept\" ] && as_owner status | grep -q 'This account can start them'"
# Another command that changes protection meanwhile: the off stops after the password.
flock /run/yunoo-protect.lock sleep 60 &
lock=$!
sleep 0.5
out=$(yunoo --off --user trialowner)
check "an off that fails later leaves it on too, the owner's state as it was" "printf '%s' \"\$out\" | grep -q 'Protection is changing from another command' && printf '%s' \"\$out\" | grep -q 'Protection is still on' && [ \"\$(cat $state)\" = \"\$kept\" ] && [ \"\$(stat -c %U $state)\" = trialowner ] && as_owner status | grep -q 'This account can start them'"
pkill -P $lock
wait $lock 2>/dev/null
in_terminal --off $password 1
check "run again with the password, it goes off" "printf '%s' \"\$out\" | grep -q 'Protection is off' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
yunoo --off --delete --yes --user trialowner >/dev/null

# From the app: the machine's own window asks for the password, through polkit. No such window can
# show here, so a rule of this throwaway machine answers $1 for it.
[ -x /usr/bin/pkexec ] || { apt-get update && apt-get install -y pkexec; } >/dev/null 2>&1
polkit_says() {
  echo "polkit.addRule(function (action, subject) {
    if (action.id === 'org.freedesktop.policykit.exec' && subject.user === 'trialowner') return polkit.Result.$1;
  });" >/etc/polkit-1/rules.d/00-yunoo-trial.rules
  systemctl restart polkit
}
from_app() {
  as_shell "WAYLAND_DISPLAY=wayland-0 timeout -k 5 90 /usr/local/bin/node apps/server/scripts/protect-trial-server.ts ${1:-window} /home/trialowner/.yunoo" 2>&1
}
stand_ins trialowner
out=$(from_app)
check "from the app, a machine that can't ask gives the command instead" "printf '%s' \"\$out\" | grep -qx 'ok command' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
polkit_says NO
out=$(from_app)
check "an account the machine doesn't let through changes nothing" "printf '%s' \"\$out\" | grep -q '^failed notAllowed: ' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
polkit_says YES
chmod 755 /home/trialowner
out=$(from_app)
check "a home folder open to every account stops it there too, and says what to do" "printf '%s' \"\$out\" | grep -q '^failed failed: .*Close it with: chmod o-rwx /home/trialowner' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ]"
chmod 750 /home/trialowner
out=$(from_app)
check "once the machine says yes, it turns on, as the command does" "printf '%s' \"\$out\" | grep -qx 'ok window' && [ \"\$(stat -c %U $state)\" = trialowner ] && as_owner status | grep -q 'This account can start them'"
kept=$(cat $state)
polkit_says NO
out=$(from_app window-off)
check "nor does turning it off, for an account the machine doesn't let through" "printf '%s' \"\$out\" | grep -q '^failed notAllowed: ' && [ \"\$(cat $state)\" = \"\$kept\" ] && as_owner status | grep -q 'This account can start them'"
polkit_says YES
flock /run/yunoo-protect.lock sleep 60 &
lock=$!
sleep 0.5
out=$(from_app window-off)
check "from the app too, an off that fails later leaves it on, and says why" "printf '%s' \"\$out\" | grep -q '^failed failed: ' && printf '%s' \"\$out\" | grep -q 'Protection is changing from another command' && [ \"\$(cat $state)\" = \"\$kept\" ] && as_owner status | grep -q 'This account can start them'"
pkill -P $lock
wait $lock 2>/dev/null
out=$(from_app window-off)
check "once the machine says yes, it goes off, as with the command" "printf '%s' \"\$out\" | grep -q '^ok window' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $state ] && [ ! -e /home/trialowner/.yunoo/userdata/protect.off.json ]"
rm -f /etc/polkit-1/rules.d/00-yunoo-trial.rules
yunoo --off --delete --yes --user trialowner >/dev/null

# Every check has to have run; the number changes with each check added or removed above.
if [ "$passed" -eq 91 ]; then echo "DONE cli $passed"; else echo "FAIL $passed of 91 checks passed"; exit 1; fi
