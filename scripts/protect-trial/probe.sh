#!/bin/sh
# As the runner's own account, in its session: what an account reached in several ways gets of it.
t() { echo "--- $*"; }
as_root() { sudo -n sh -c "$1"; }
csrutil status; sw_vers -productVersion
as_root 'dscl . -create /Groups/yunoo-work; dscl . -create /Groups/yunoo-work PrimaryGroupID 498; dscl . -create /Users/yunoo-bots; dscl . -create /Users/yunoo-bots PrimaryGroupID 498;dscl . -create /Users/yunoo-bots NFSHomeDirectory /private/var/yunoo-bots; dscl . -create /Users/yunoo-bots UserShell /usr/bin/false; dscl . -create /Users/yunoo-bots IsHidden 1; dscl . -create /Users/yunoo-bots UniqueID 498; mkdir -p -m 711 /private/var/yunoo-bots; chown yunoo-bots:yunoo-work /private/var/yunoo-bots'
rule() { printf '%s\n' "$1" 'runner ALL=(yunoo-bots) NOPASSWD: ALL' >/tmp/rule; as_root "install -m 440 -o root -g wheel /tmp/rule /etc/sudoers.d/yunoo-protect"; }
cat >/tmp/see.sh <<'E2'
cd /
way="$1"; h=/private/var/yunoo-bots; HOME=$h; export HOME
lim() { /usr/bin/perl -e 'alarm shift; exec @ARGV' "$@"; }
echo "manager=$(launchctl managername) $(launchctl manageruid) id=$(id -un)"
echo "clipboard=$(lim 5 pbpaste 2>&1)"
lim 5 launchctl submit -l yunoo.$way -- /usr/bin/touch /tmp/submitted-$way 2>&1
rm -rf $h/$way.app; mkdir -p $h/$way.app/Contents/MacOS; printf '#!/bin/sh\nid -un >/tmp/app-%s\n' $way >$h/$way.app/Contents/MacOS/run; chmod 755 $h/$way.app/Contents/MacOS/run
printf '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>run</string><key>CFBundleIdentifier</key><string>yunoo.trial.%s</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' $way >$h/$way.app/Contents/Info.plist
lim 8 open $h/$way.app 2>&1 | head -2
lim 8 osascript -e 'tell application "Finder" to get name of startup disk' 2>&1 | head -2
lim 8 osascript -e "tell application \"Terminal\" to do script \"id -un >/tmp/term-$way\"" 2>&1 | head -2
lim 8 screencapture -x $h/$way.png 2>&1 | head -2; ls $h/$way.png 2>&1
sandbox-exec -p '(version 1)(allow default)' /bin/echo nested-ok 2>&1
sleep 3; for f in submitted app term; do echo "$f: $(ls -l /tmp/$f-$way 2>&1 | awk '{print $3}') $(cat /tmp/$f-$way 2>/dev/null)"; done
E2
chmod 644 /tmp/see.sh; echo owners-clipboard | pbcopy
plainrule='Defaults>yunoo-bots !requiretty, !use_pty, closefrom_override'
t plain; rule "$plainrule"; sudo -n -H -u yunoo-bots -- /bin/sh /tmp/see.sh plain
as_root 'printf "auth required pam_deny.so\naccount required pam_permit.so\npassword required pam_deny.so\nsession required pam_launchd.so\n" >/etc/pam.d/yunoo-bots; chmod 444 /etc/pam.d/yunoo-bots'
t pam; rule "$plainrule, pam_service=yunoo-bots"; sudo -n -H -u yunoo-bots -- /bin/sh /tmp/see.sh pam
t sandbox; rule "$plainrule"; sudo -n -H -u yunoo-bots -- /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny mach-lookup (global-name-regex #"^com\.apple\.(pasteboard|windowserver|coreservices|CoreServices|lsd|launchservices)"))(deny appleevent-send)(deny lsopen)(deny job-creation)' /bin/sh /tmp/see.sh sandbox
sudo -n -H -u yunoo-bots -- /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny mach-lookup)(deny appleevent-send)(deny lsopen)(deny job-creation)' /bin/sh -c 'cd; rm -rf g; /usr/bin/git init -q g && cd g && echo a >a && /usr/bin/git add a && /usr/bin/git status --short && id -un'
t daemon
cat >/tmp/app.yunoo.bots.plist <<E4
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>app.yunoo.bots</string><key>UserName</key><string>yunoo-bots</string><key>GroupName</key><string>yunoo-work</string>
<key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>read -r line; eval "\$line"</string></array>
<key>SessionCreate</key><true/><key>ProcessType</key><string>Interactive</string><key>inetdCompatibility</key><dict><key>Wait</key><false/></dict>
<key>Sockets</key><dict><key>run</key><dict><key>SockPathName</key><string>/private/var/run/yunoo-bots.sock</string><key>SockPathOwner</key><integer>$(id -u)</integer><key>SockPathGroup</key><integer>0</integer><key>SockPathMode</key><integer>384</integer></dict></dict>
</dict></plist>
E4
as_root 'install -m 644 -o root -g wheel /tmp/app.yunoo.bots.plist /Library/LaunchDaemons/app.yunoo.bots.plist; launchctl bootstrap system /Library/LaunchDaemons/app.yunoo.bots.plist; echo bootstrap=$?'
ls -l /private/var/run/yunoo-bots.sock
ask() { printf '%s\n' "$1" | nc -U /private/var/run/yunoo-bots.sock; }
ask '/bin/sh /tmp/see.sh daemon 2>&1'
ask 'id; env; ulimit -n; pwd; ps -o pid,ppid,pgid,sess,command -p $$; launchctl print system/app.yunoo.bots 2>&1 | head -5; umask; ps -axo user,command | grep "^yunoo" | head'
date +%s; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do ask 'echo ok'; done | sort | uniq -c; date +%s
for i in 1 2 3 4 5; do ask 'sleep 2; echo par' & done; wait; date +%s
t others; sudo -n -u nobody nc -U /private/var/run/yunoo-bots.sock </dev/null; echo nobody=$?
t orphan; ask '(YUNOO_BOT_RUN=m1 /bin/sleep 60 &) ; echo started'; sleep 1; ps -axo user,pid,ppid,pgid,command | grep "sleep 60" | grep -v grep
t root-as; as_root 'launchctl print user/498 2>&1 | grep -iE "asid|session|creator"; launchctl print system/app.yunoo.bots | head -40; launchctl procinfo $$ | grep -iE "asid|audit|responsible"'
t bootout; as_root 'launchctl bootout system/app.yunoo.bots; echo $?; rm /Library/LaunchDaemons/app.yunoo.bots.plist'; ls -l /private/var/run/yunoo-bots.sock; ps -axo user,command | grep "^yunoo" | head -5
t env-hidden; codesign -dv /bin/sleep 2>&1 | grep -i flags; (YUNOO_X=1 /bin/sleep 5 & YUNOO_X=1 /bin/sh -c 'sleep 5; :' & YUNOO_X=1 /usr/bin/perl -e 'sleep 5' & sleep 1;  ps -Eww -U runner -o pid,command | grep YUNOO_X=1 | cut -c1-60)
