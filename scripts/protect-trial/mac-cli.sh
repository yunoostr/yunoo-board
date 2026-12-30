#!/bin/sh
# The real `yunoo protect` command and the server's own code on a throwaway Mac, from the account
# whose session is open, which may use sudo without a password there. Run from the checkout, with
# its dependencies installed.
set -u
passed=0
check() {
  if eval "$2"; then
    echo "PASS $1"
    passed=$((passed + 1))
  else
    echo "FAIL $1"
    printf '%s\n' "${out-}" | tail -n 8 | sed 's/^/  /'
  fi
}
bots=/private/var/yunoo-bots
agents=$bots.agents
state=$HOME/.yunoo/userdata/protect.json
rule=/Library/LaunchDaemons/org.yunoo.bots.plist
yunoo() { node apps/server/src/bin.ts protect "$@" 2>&1; }
server() { node apps/server/scripts/protect-trial-server.ts "$1" "$HOME/.yunoo" ${2-} 2>&1; }
in_bots() { (cd / && sudo -n -H -u yunoo-bots /bin/sh -c "$1"); }
says() { printf '%s\n' "$out" | grep -q -- "$1"; }
nothing() { ! id yunoo-bots >/dev/null 2>&1 && [ -z "$(ls -d $bots* $rule /var/tmp/yunoo-agents-* 2>/dev/null)" ]; }
chmod o-rwx "$HOME"

unset YUNOO_PROTECT_MACOS_TRIAL
out=$(yunoo)
check "people are told protection isn't available on macOS yet, and nothing changes" "says \"isn't available on macOS yet\" && nothing && [ ! -e $state ]"
out=$(server window)
check "the app offers it no more than the command does" "says 'unavailable\\|failed\\|BotProtectionError' && nothing"
out=$(yunoo --off)
check "nor is there anything to turn off" "says \"isn't available on macOS yet\""

export YUNOO_PROTECT_MACOS_TRIAL=1
# The agents themselves, from their publishers.
out=$(yunoo)
check "in the trial, the command turns it on" "says 'Protection is on' && id yunoo-bots >/dev/null 2>&1 && [ -e $state ]"
check "it leaves no download behind" "[ -z \"\$(ls -d /var/tmp/yunoo-agents-* 2>/dev/null)\" ]"
check "the bots have a Claude Code of their own, signed in nowhere" "in_bots '$agents/claude/current/claude auth status --json' | grep -q '\"loggedIn\": *false'"
check "and a Codex of their own, signed in nowhere" "in_bots '$agents/codex/current/bin/codex login status' 2>&1 | grep -qi 'not logged in'"
out=$(yunoo status)
check "status says the person can start bots, their agents and sign-ins" "says 'This account can start them' && says 'agents: Claude Code [0-9.]*, Codex [0-9.]*\\.$' && says 'Claude Code not connected, Codex not connected'"
mkdir $agents/claude/0.0.1 && cp $agents/claude/current/claude $agents/claude/0.0.1/ && ln -sfhn 0.0.1 $agents/claude/current
newest=$(ls $agents/claude | grep -v 'current\|0\.0\.1')
rm -rf "$agents/claude/$newest"
out=$(server agents)
check "the server brings the bots a newer Claude Code by itself" "[ \"\$(readlink $agents/claude/current)\" = '$newest' ] && in_bots '$agents/claude/current/claude --version' | grep -q 'Claude Code'"

# Stand-ins from here: Claude Code's says which account it runs as, where and with what, changes a
# file as an agent would, and reads each file it is given, which it must not change.
mkdir -p $agents/claude/99.0.0
cat >$agents/claude/99.0.0/claude <<'AGENT'
#!/bin/sh
[ "$1" = auth ] && exit 0
echo "account=$(id -un) folder=$(pwd)"
echo "variables=$(env | cut -d= -f1 | sort | tr "\n" " ")"
echo agent-work >agent.txt 2>/dev/null
for file do cat "$file"; echo changed >>"$file" && echo "wrote $file"; done 2>&1
exit 0
AGENT
chmod 755 $agents/claude/99.0.0/claude && ln -sfhn 99.0.0 $agents/claude/current
repo=$HOME/Documents/trial-repo
mkdir -p "$HOME/Documents" && git init -q -b main "$repo" && echo one >"$repo/file.txt" && git -C "$repo" add . &&
  git -C "$repo" -c user.name=o -c user.email=o@example.invalid commit -qm one && echo mine >"$repo/untracked.txt"
sums() { (cd "$repo" && find . -type f -exec stat -f '%N %Lp %Su %z %m' {} + | sort; git --no-optional-locks -C "$repo" status --porcelain) | shasum; }
before=$(sums)
out=$(server task "$repo")
tree=$(printf '%s\n' "$out" | sed -n 's/^ok //p')
check "a task in a project in Documents starts in the bots' copy, its agent there as the bots" "[ -n \"$tree\" ] && says \"^account=yunoo-bots folder=$tree\$\""
check "the agent gets Yunoo's variables and none of the person's" "says TRIAL_SET_BY_YUNOO && ! says 'RUNNER_\\|GITHUB_\\|TRIAL_SECRET'"
out=$(server git "$tree status --porcelain")
check "its change shows in a status Yunoo runs there" "says agent.txt"
check "and the project hasn't changed" "[ \"\$(sums)\" = '$before' ] && [ ! -e '$repo/agent.txt' ]"
# Git that Yunoo runs in the bots' folders runs as them: settings there that start a program never
# start it as the person. Each start notes who ran it.
rm -rf /tmp/who && mkdir -m 1777 /tmp/who
copy=${tree%-tasks/*}.git
in_bots "mkdir -p ~/hooks && printf '#!/bin/sh\nid -un >\"\$(mktemp /tmp/who/XXXXXX)\"\n' >~/hooks/who && chmod 755 ~/hooks/who && cp ~/hooks/who ~/hooks/pre-commit && git -C $copy config core.hooksPath ~/hooks && git -C $copy config core.fsmonitor ~/hooks/who"
ran() {
  sudo -n rm -f /tmp/who/*
  out=$(server "$1" "$2")
  [ -n "$(ls /tmp/who)" ] && [ "$(sudo -n cat /tmp/who/* | sort -u)" = yunoo-bots ]
}
check "git in the bots' folders starts their programs as the bots only" "ran git '$tree status --porcelain' && ran git '$tree -c user.name=o -c user.email=o@example.invalid commit -q --allow-empty -m bot'"
upper=$(printf '%s' "$tree" | sed 's#/yunoo-bots/#/YUNOO-Bots/#')
check "under another case of the same path too" "ran git '$upper status --porcelain'"
in_bots "printf '#!/bin/sh\nid -un >\"\$(mktemp /tmp/who/XXXXXX)\"\n' >/tmp/who-hook && chmod 755 /tmp/who-hook && git init -q /tmp/bot-work && git -C /tmp/bot-work config core.fsmonitor /tmp/who-hook"
check "a folder a bot made outside its home is opened as the bots too" "ran git '/tmp/bot-work status --porcelain'"
out=$(server git "$tree push origin main")
check "Yunoo pushes nothing from there, and says what to do" "says '^failed .*Ask the bot to push'"

# A bot's main chat: before protection it wrote a note; it finds it, and all of it comes back.
bot=$HOME/.yunoo/bots/gojo
mkdir -p "$bot/chat" "$bot/memory" && echo 'Be kind.' >"$bot/SOUL.md" && echo '- the note' >"$bot/MEMORY.md" &&
  echo 'blue notebook' >"$bot/memory/n.md" && echo '{}' >"$bot/bot.json" && echo before >"$bot/chat/before.txt"
out=$(server chat gojo)
chat=$(printf '%s\n' "$out" | sed -n 's/^ok //p')
check "a protected bot answers in its main chat, with its instructions and memory" "[ -n \"$chat\" ] && says \"^account=yunoo-bots folder=$chat\$\" && says '^Be kind.$' && says '^blue notebook$' && ! says '^wrote'"
out=$(yunoo)
check "on again while it is on goes on with the same agents" "says 'Protection is on' && [ \"\$(readlink $agents/claude/current)\" = 99.0.0 ]"
out=$(yunoo --off --delete </dev/null)
check "nothing is erased while the bots' copies hold work, which it names" "says 'hold work not pushed anywhere' && says 'Nothing changed' && [ -e $state ]"

# Off without the variable: whoever tried it can always leave.
unset YUNOO_PROTECT_MACOS_TRIAL
out=$(yunoo --off)
check "off takes the account away and gives the chat's files back" "! id yunoo-bots >/dev/null 2>&1 && [ ! -e $rule ] && [ ! -e $state ] && [ \"\$(cat '$bot/chat/agent.txt')\" = agent-work ] && [ \"\$(stat -f %Su '$bot/chat/agent.txt')\" = \"\$(id -un)\" ]"
out=$(yunoo --off --delete --yes)
check "and with --delete, every file of the bots" "nothing"

# From the app, with macOS's own way to run something as root: an administrator's name and password
# stand in for its window, which nobody can answer here. Only this throwaway checkout holds them.
export YUNOO_PROTECT_MACOS_TRIAL=1
word=$(uuidgen)
sudo -n sysadminctl -addUser trialadmin -password "$word" -admin 2>/dev/null
window=apps/server/src/protect/macCommands.ts
cp $window /tmp/window.ts
sed "s/ with administrator privileges\$/ user name \"trialadmin\" password \"$word\" with administrator privileges/" /tmp/window.ts >$window
out=$(server window)
check "the app turns it on, asking macOS for an administrator" "says '^ok window' && id yunoo-bots >/dev/null 2>&1 && yunoo status | grep -q 'This account can start them'"
out=$(server window-off)
check "and off the same way" "says '^ok window' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $rule ] && [ ! -e $state ]"
sed "s/ with administrator privileges\$/ user name \"trialadmin\" password \"wrong\" with administrator privileges/" /tmp/window.ts >$window
out=$(server window)
check "a wrong password changes nothing" "says '^failed .*password was incorrect' && ! id yunoo-bots >/dev/null 2>&1 && [ ! -e $rule ] && [ ! -e $state ]"
cp /tmp/window.ts $window

# The bots' folder gone, by hand or otherwise, the rest still goes, without the variable.
out=$(yunoo)
sudo -n rm -rf $bots
unset YUNOO_PROTECT_MACOS_TRIAL
out=$(yunoo --off --delete --yes)
check "off takes the rest away when the bots' folder is gone" "nothing && [ ! -e $state ] && ! dscl . -read /Groups/yunoo-work >/dev/null 2>&1"
out=$(yunoo --off)
check "and then there is nothing to turn off" "says \"isn't available on macOS yet\""

# Every check has to have run: this number changes with each one added or removed.
[ "$passed" -eq 27 ] && echo "DONE $passed" || { echo "FAIL $passed of 27 checks passed"; exit 1; }
