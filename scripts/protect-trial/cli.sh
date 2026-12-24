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
if [ "$passed" -eq 9 ]; then echo "DONE cli $passed"; else echo "FAIL $passed of 9 checks passed"; exit 1; fi
