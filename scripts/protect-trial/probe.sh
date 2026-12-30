#!/bin/sh
# Facts about this macOS, as root on a throwaway runner.
t() { echo "--- $*"; }
t version; sw_vers; csrutil status; uname -m
t tools; for c in realpath timeout flock lockf shlock setsid setpriv runuser getent gtimeout perl lsof pgrep pkill dscl sysadminctl dseditgroup chroot visudo git tar brew gh node claude codex; do printf '%s=%s\n' "$c" "$(command -v $c)"; done
/usr/bin/perl -v | sed -n 2p; sudo -V | head -1; tar --version; id
grep -n includedir /etc/sudoers; ls -ld /etc/sudoers.d /private/var /private/var/run /opt /opt/homebrew /usr/local/bin /Users /Users/runner /Users/Shared; ls -led /Users/runner
t uids; dscl . -list /Users UniqueID | awk '$2>=200 && $2<1000' | sort -k2 -n | tail -15; dscl . -list /Groups PrimaryGroupID | awk '$2>=200 && $2<1000'| sort -k2 -n | tail -15
t create
dscl . -create /Groups/yunoo-work; dscl . -create /Groups/yunoo-work PrimaryGroupID 498; dscl . -create /Groups/yunoo-work Password '*'
dscl . -create /Users/yunoo-bots; dscl . -create /Users/yunoo-bots UniqueID 498; dscl . -create /Users/yunoo-bots PrimaryGroupID 498
dscl . -create /Users/yunoo-bots NFSHomeDirectory /private/var/yunoo-bots; dscl . -create /Users/yunoo-bots UserShell /usr/bin/false; dscl . -create /Users/yunoo-bots IsHidden 1; dscl . -create /Users/yunoo-bots Password '*'; dscl . -create /Users/yunoo-bots RealName 'Yunoo bots'
id yunoo-bots; dscl . -read /Users/yunoo-bots; dscl . -read /Groups/yunoo-work
mkdir -m 700 /private/var/yunoo-bots; chown yunoo-bots:yunoo-work /private/var/yunoo-bots
t loginwindow; defaults read /Library/Preferences/com.apple.loginwindow 2>&1 | head -20
t owner; sysadminctl -addUser trialowner -password trial-Pass-1 2>&1 | tail -3; createhomedir -c -u trialowner 2>&1 | tail -1; ls -led /Users/trialowner; ls -le /Users/trialowner; id trialowner
echo secret >/Users/trialowner/a.txt; chown trialowner /Users/trialowner/a.txt; chmod 644 /Users/trialowner/a.txt
t sudo; printf '%s\n' 'Defaults>yunoo-bots !requiretty, !use_pty, closefrom_override' 'trialowner ALL=(yunoo-bots) NOPASSWD: ALL' >/etc/sudoers.d/yunoo-protect; chmod 440 /etc/sudoers.d/yunoo-protect; visudo -c
cat >/tmp/in.sh <<'E2'
id; pwd; env; echo "fd5=$(cat <&5)"
cat /Users/trialowner/a.txt; ls /Users/trialowner /Users/runner | head -3; ls /Users
sudo -n true
( : </dev/tty ) 2>/dev/null && echo tty || echo notty
E2
chmod 644 /tmp/in.sh; echo five >/tmp/five; chmod 644 /tmp/five
cd /tmp
sudo -u trialowner sh -c 'sudo -n -H -C 6 -u yunoo-bots -- /bin/sh /tmp/in.sh 5</tmp/five'
sudo -u trialowner sh -c 'sudo -n true; echo root=$?'
t perlids
/usr/bin/perl -e 'use POSIX; POSIX::setsid(); my($u,$g)=splice @ARGV,0,2; $(=$g; $)="$g $g"; $<=$u; $>=$u; exec @ARGV' 498 498 /usr/bin/env -i PATH=/usr/bin:/bin sh -c 'id; cat /Users/trialowner/a.txt; touch /private/var/yunoo-bots/x && ls -l /private/var/yunoo-bots'
/usr/bin/perl -e 'my($u,$g)=splice @ARGV,0,2; $(=$g; $)="$g $g"; $<=$u; $>=$u; exec @ARGV' 477 477 /usr/bin/env -i PATH=/usr/bin:/bin sh -c 'id'
t env-visible
cp /bin/sleep /private/var/yunoo-bots/mysleep; chmod 755 /private/var/yunoo-bots/mysleep; chmod 711 /private/var/yunoo-bots
codesign -dv /private/var/yunoo-bots/mysleep 2>&1 | grep -i flags
bots() { sudo -n -H -u yunoo-bots -- "$@"; }
bots /bin/sh -c 'cd /; export YUNOO_BOT_RUN=mark-1; /bin/sleep 61 & /private/var/yunoo-bots/mysleep 62 & (perl -e "use POSIX; fork && exit; setsid; exec @ARGV" /bin/sleep 63 &) ; perl -e "sleep 5" & /bin/sh -c "sleep 64; true" & sleep 1; ps -Eww -U yunoo-bots -o pid,ppid,pgid,sess,command; echo ...; ps -Eww -axo pid,command | grep -c YUNOO_BOT_RUN; for p in $(pgrep -u yunoo-bots); do printf "%s sid=" $p; perl -e "print syscall(310, shift)+0, qq(\n)" $p; done; echo comm; ps -U yunoo-bots -o pid,comm; lsof -nP -a -u yunoo-bots -d txt -Fn | grep "^n/" | sort -u | head' 2>&1 | cut -c1-260
t owner-sees-bots-env; ps -Eww -U yunoo-bots -o pid,command | cut -c1-200 | head -4; sudo -u trialowner ps -Eww -U yunoo-bots -o pid,command | cut -c1-200
t launchd-domain; launchctl print user/498 2>&1 | head -8; ps -U yunoo-bots -o pid,ppid,command | cut -c1-150
time launchctl bootout user/498; echo boot=$?; pkill -KILL -u yunoo-bots; sleep 0.5; pgrep -lu yunoo-bots
t flock; perl -e 'open(F,">&=9") or die; flock(F,6) or exit 1' 9>/private/var/run/yl; echo $?
( exec 9>/private/var/run/yl; perl -e 'open(F,">&=9") or die; exit(flock(F,6)?0:1)'; echo first=$?; ( exec 9>/private/var/run/yl;  perl -e 'open(F,">&=9") or die; exit(flock(F,6)?0:1)'; echo second=$? ) )
t fd; echo hi >/tmp/f1; exec 3</tmp/f1; stat -f %d:%i <&3; stat -f %d:%i /tmp/f1; stat -Lf %d:%i /dev/fd/3; perl -e 'my $b="\0"x1024; fcntl(STDIN,50,$b) or die $!; $b=~s/\0.*//s; print "$b\n"' <&3
t realpath; realpath -e /tmp 2>&1; realpath -- /tmp 2>&1; realpath /nonexist 2>&1; echo $?
t misc; echo a | xargs -0r echo 2>&1; diff --no-dereference -r /tmp/f1 /tmp/f1; echo diff=$?; mv -T a b 2>&1 | head -1; mv -h a b 2>&1|head -1; cp -R -- /tmp/f1 /tmp/f2; echo cp=$?; date -u +%Y%m%dT%H%M%SZ; install -d -m 0700 -o root -g wheel /tmp/zz; echo inst=$?; mktemp; mktemp -d /tmp/zz/.new.XXXXXX; du -sk /tmp/zz; printf x | cmp -s - /tmp/f1; echo cmp=$?; echo q | tar --null -T - -cf /dev/null 2>&1 | head -2; tar --no-same-owner --no-same-permissions --null --no-recursion --hard-dereference --mode=0600 -cf /dev/null /tmp/f1 2>&1 | head -3; touch -d '-5 minutes' /tmp/zz 2>&1; tr -dc '\000' </dev/null; find /tmp/zz -mmin +1; echo find=$?; chmod u+rwX,go+rX,go-w /tmp/zz; echo chmod=$?
t tools-as-bots
for c in "git --version" "xcode-select -p" "xcrun --find swiftc" "swiftc --version" "xcodebuild -version" "xcrun simctl list devices available" "/opt/homebrew/bin/brew --version" "/opt/homebrew/bin/brew list --versions" "/opt/homebrew/bin/gh --version" "/opt/homebrew/bin/node --version" "/usr/local/bin/node --version" "make --version" "clang --version" "python3 --version" "security list-keychains" "security default-keychain" "getconf DARWIN_USER_TEMP_DIR" "ls /Users/runner"; do echo "[$c]"; bots /bin/sh -c "cd /; exec env -i HOME=/private/var/yunoo-bots USER=yunoo-bots PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin $c" 2>&1 | head -4 | cut -c1-200; done
t delete; pkill -KILL -u yunoo-bots; dscl . -delete /Users/yunoo-bots; echo $?; dscl . -delete /Groups/yunoo-work; id yunoo-bots; ls -ld /private/var/yunoo-bots; sudo -n -u '#498' id
t tcc; sudo -u runner ls /Users/runner/Documents /Users/runner/Desktop 2>&1 | head -3; ls -ld /Users/runner/Documents; sqlite3 '/Library/Application Support/com.apple.TCC/TCC.db' 'select service,client,auth_value from access' 2>&1 | head -30
