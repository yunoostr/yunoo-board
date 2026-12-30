#!/bin/sh
# As the runner's own account, in its session: what an account reached with sudo sees of it.
t() { echo "--- $*"; }
as_root() { sudo -n sh -c "$1"; }
as_root 'dscl . -create /Groups/yunoo-work; dscl . -create /Groups/yunoo-work PrimaryGroupID 498; dscl . -create /Users/yunoo-bots; dscl . -create /Users/yunoo-bots PrimaryGroupID 498;dscl . -create /Users/yunoo-bots NFSHomeDirectory /private/var/yunoo-bots; dscl . -create /Users/yunoo-bots UserShell /usr/bin/false; dscl . -create /Users/yunoo-bots IsHidden 1; dscl . -create /Users/yunoo-bots UniqueID 498; mkdir -p -m 700 /private/var/yunoo-bots; chown yunoo-bots:yunoo-work /private/var/yunoo-bots'
rule() { printf '%s\n' "$1" 'runner ALL=(yunoo-bots) NOPASSWD: ALL' >/tmp/rule; as_root "install -m 440 -o root -g wheel /tmp/rule /etc/sudoers.d/yunoo-protect; visudo -c"; }
t pam; cat /etc/pam.d/sudo /etc/pam.d/su; ls /etc/pam.d
t session; launchctl managername; launchctl managerpid; echo owners-clipboard | pbcopy; pbpaste
cat >/tmp/see.sh <<'E2'
cd /
echo "manager=$(launchctl managername) $(launchctl managerpid) $(launchctl manageruid)"
echo "clipboard=$(perl -e 'alarm 5; exec @ARGV' pbpaste 2>&1)"
echo stolen | perl -e 'alarm 5; exec @ARGV' pbcopy 2>&1
perl -e 'alarm 10; exec @ARGV' osascript -e 'tell application "Finder" to get name of startup disk' 2>&1 | head -2
perl -e 'alarm 10; exec @ARGV' osascript -e 'tell application "System Events" to get name of every process whose background only is false' 2>&1 | head -2
rm -f /private/var/yunoo-bots/s.png; perl -e 'alarm 10; exec @ARGV' screencapture -x /private/var/yunoo-bots/s.png 2>&1 | head -2; ls -l /private/var/yunoo-bots/
perl -e 'alarm 10; exec @ARGV' open -a Calculator 2>&1 | head -2; sleep 2; ps axo user,comm | grep -i calculator | grep -v grep
perl -e 'alarm 10; exec @ARGV' security list-keychains 2>&1 | head; security default-keychain 2>&1
launchctl print gui/501 2>&1 | head -3; launchctl asuser 501 id 2>&1 | head -2
launchctl submit -l yunoo.trial -- /usr/bin/touch /tmp/submitted-by-bots 2>&1; sleep 1; ls -l /tmp/submitted-by-bots
ps -axo user,command | awk '$1=="yunoo-b"||$1=="yunoo-bots"' | head
E2
chmod 644 /tmp/see.sh
t plain; rule 'Defaults>yunoo-bots !requiretty, !use_pty, closefrom_override'; sudo -n -H -u yunoo-bots -- /bin/sh /tmp/see.sh; echo "owner's clipboard now: $(pbpaste)"; rm -f /tmp/submitted-by-bots 2>/dev/null; as_root 'rm -f /tmp/submitted-by-bots'; launchctl remove yunoo.trial; pkill Calculator
as_root 'cat >/etc/pam.d/yunoo-bots <<E3
auth required pam_deny.so
account required pam_permit.so
password required pam_deny.so
session required pam_launchd.so
E3
chmod 444 /etc/pam.d/yunoo-bots'
echo owners-clipboard | pbcopy
t pam_launchd; rule 'Defaults>yunoo-bots !requiretty, !use_pty, closefrom_override, pam_service=yunoo-bots'; time sudo -n -H -u yunoo-bots -- /bin/sh /tmp/see.sh; echo "owner's clipboard now: $(pbpaste)"
t runner-root; sudo -n true; echo $?
launchctl print user/498 2>&1 | head -20; ps -U yunoo-bots -o pid,ppid,command
time as_root 'launchctl bootout user/498'; ps -U yunoo-bots -o pid,ppid,command
t collaboration; osascript -l JavaScript -e "ObjC.import('Collaboration'); const a=$.CBIdentityAuthority.localIdentityAuthority; ['yunoo-bots','runner'].map(n=>n+' hidden='+$.CBIdentity.identityWithNameAuthority(n,a).isHidden).join(' ')" 2>&1
