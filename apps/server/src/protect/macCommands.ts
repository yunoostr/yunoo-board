/**
 * What the scripts of scripts.ts call that macOS lacks or spells another way, as shell functions
 * of the same names that take the forms used there: one text then serves both systems. Perl comes
 * with macOS, and does what no command there does. Only for plain node too: no package here.
 */

import { MAC_RUN_NAME, PERL } from "./macLaunch.ts";

/**
 * Runs what follows for `<seconds>` at most, then ends it with all it started: TERM, and KILL two
 * seconds later. A program and its first arguments, for where a shell function can't go.
 */
export const MAC_TIMEOUT = `${PERL} -e 'use POSIX ":sys_wait_h";
my ($limit, @run) = @ARGV;
setpgrp(0, 0);
my $pid = fork;
defined $pid or exit 125;
if (!$pid) { exec { $run[0] } @run; exit 127 }
my $end = sub {
  $SIG{TERM} = "IGNORE";
  kill "TERM", -$$;
  for (1 .. 20) { exit 124 if waitpid($pid, WNOHANG) == $pid; select undef, undef, undef, 0.1 }
  kill "KILL", -$$;
};
$SIG{$_} = $end for qw(ALRM TERM INT HUP);
alarm $limit;
1 while waitpid($pid, 0) != $pid;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);'`;

/** The open file 3, by name: its attributes are those of the file that is open. */
export const MAC_OPEN_FILE = "/dev/fd/3";

export const MAC_TAR_FLAGS = ["--no-mac-metadata", "--no-xattrs", "--no-acls", "--no-fflags"];

/** For every script. Each function runs in a shell of its own, so it changes no variable. */
export const MAC_COMMANDS = `PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
LC_ALL=C
export PATH LC_ALL
# -e: only what is there, which is all it ever does here.
realpath() (
  [ "$1" != -e ] || shift
  [ "$1" != -- ] || shift
  [ -e "$1" ] && command realpath -- "$1" 2>/dev/null
)
# -c and -Lc, with the letters used here.
stat() (
  follow=
  [ "$1" != -Lc ] || follow=-L
  format=$(printf '%s' "$2" | sed 's/%n/%N/g; s/%Y/%m/g; s/%s/%z/g; s/%U/%Su/g; s/%G/%Sg/g')
  shift 2
  [ "$1" != -- ] || shift
  # The file that is open, whatever its name leads to since.
  if [ "$1" = ${MAC_OPEN_FILE} ]; then command stat -f "$format" <&3; else command stat $follow -f "$format" "$@"; fi
)
readlink() (
  [ "$1" = ${MAC_OPEN_FILE} ] || { command readlink "$@"; exit; }
  # F_GETPATH: where the file that is open is now.
  ${PERL} -e 'my $path = "\\0" x 1024; fcntl(STDIN, 50, $path) or exit 1; $path =~ s/\\0.*//s; print $path' <&3
)
# Its numbers come without the spaces it puts before them.
wc() { command wc "$@" | tr -d ' '; }
# Plain files as they are: no attributes of macOS's own, sent beside them as hidden files.
tar() {
  case " $* " in
    # It takes an archive cut short, or none, for a whole one: the end has to be there.
    *" -xf - "*) LC_ALL=en_US.UTF-8 ${PERL} -e '$SIG{PIPE} = "IGNORE";
open(my $tar, "|-", "/usr/bin/tar", @ARGV) or exit 1;
my ($end, $goes) = ("", 1);
while (sysread(STDIN, my $part, 65536)) {
  $end = substr($end . $part, -1024);
  for (my $at = 0; $goes && $at < length($part);) {
    my $wrote = syswrite($tar, $part, length($part) - $at, $at);
    $goes = defined($wrote) and $at += $wrote;
  }
}
exit(close($tar) && $end eq "\\0" x 1024 ? 0 : 1)' -- ${MAC_TAR_FLAGS.join(" ")} "$@" ;;
    *) LC_ALL=en_US.UTF-8 command tar ${MAC_TAR_FLAGS.join(" ")} "$@" ;;
  esac
}
`;

/** For the root script alone: accounts, groups and rights. */
export const MAC_ROOT_COMMANDS = `records="/usr/bin/dscl ."
# Nothing of the session it starts in but the names of accounts: no launchd, no app, no clipboard.
alone='(version 1)(allow default)(deny mach-lookup)(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))(deny appleevent-send)(deny lsopen)(deny job-creation)'
# An account or a group is there once it has its number, set last: one left halfway is made again.
number() { $records -read "$1" "$2" 2>/dev/null | sed -n "s/^$2: //p"; }
# A number no account and no group has, among those macOS shows nowhere (below 500).
free_number() {
  used=" $({ $records -list /Users UniqueID; $records -list /Groups PrimaryGroupID; } | awk '{ print $2 }' | tr '\\n' ' ')"
  free=499
  while [ "$free" -ge 400 ]; do
    case "$used" in *" $free "*) free=$((free - 1)) ;; *) echo "$free"; return ;; esac
  done
  return 1
}
getent() (
  case "$1" in
    passwd) name=$(id -un -- "$2" 2>/dev/null) && printf '%s:\\n' "$name" ;;
    group) gid=$(number "/Groups/$2" PrimaryGroupID) && [ -n "$gid" ] && printf '%s:*:%s:\\n' "$2" "$gid" ;;
  esac
)
forget_record() {
  $records -read "$1" RecordName >/dev/null 2>&1 || return 0
  $records -delete "$1" && dscacheutil -flushcache
}
groupadd() (
  forget_record "/Groups/$2"
  gid=$(free_number) &&
    $records -create "/Groups/$2" &&
    $records -create "/Groups/$2" Password '*' &&
    $records -create "/Groups/$2" PrimaryGroupID "$gid" &&
    dscacheutil -flushcache && exit 0
  forget_record "/Groups/$2"
  exit 1
)
groupdel() { forget_record "/Groups/$1"; }
useradd() (
  forget_record "/Users/$9"
  uid=$(free_number) && gid=$(number "/Groups/$3" PrimaryGroupID) && [ -n "$gid" ] &&
    $records -create "/Users/$9" &&
    $records -create "/Users/$9" IsHidden 1 &&
    $records -create "/Users/$9" RealName "Yunoo bots" &&
    $records -create "/Users/$9" Password '*' &&
    $records -create "/Users/$9" UserShell /usr/bin/false &&
    $records -create "/Users/$9" NFSHomeDirectory "$5" &&
    $records -create "/Users/$9" PrimaryGroupID "$gid" &&
    $records -create "/Users/$9" UniqueID "$uid" &&
    dscacheutil -flushcache && exit 0
  forget_record "/Users/$9"
  exit 1
)
userdel() { forget_record "/Users/$1"; }
# The ids alone, in a session of its own, with no other group and nothing to come back from.
setsid() { "$@"; }
setpriv() (
  uid="$2"
  gid="$4"
  shift 5
  # What the bots wrote may run here, started from the owner's session: it reaches none of it.
  [ "$uid" = "$(id -u "$owner" 2>/dev/null)" ] || set -- /usr/bin/sandbox-exec -p "$alone" "$@"
  exec ${PERL} -e 'use POSIX;
my ($uid, $gid) = splice @ARGV, 0, 2;
POSIX::setsid();
$) = "$gid $gid";
POSIX::setgid($gid);
POSIX::setuid($uid);
exit 126 if $< != $uid || $> != $uid || $( != $gid || $) != $gid;
exec { $ARGV[0] } @ARGV;
exit 127' "$uid" "$gid" "$@"
)
runuser() (
  uid=$(id -u "$2") && gid=$(id -g "$2") || exit 1
  shift 3
  setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"
)
# On the descriptor $2 the shell holds open.
flock() { ${PERL} -e 'open(LOCK, ">&=", $ARGV[0]) && flock(LOCK, 6) or exit 1' "$2"; }
`;

/**
 * Prints `<pid> <run>` for each process of this account that belongs to a run: it carries the
 * run's name, or was started by one that does or by the run's starter, or shares a group with one.
 * The starter itself is left out: it ends with the run, and tells the owner's side how that went.
 */
export const MAC_RUNS = `${PERL} -e 'my (%run, %up, %group, %shared, %starts);
open(my $list, "-|", "/bin/ps", "-Eww", "-U", $<, "-o", "pid=,ppid=,pgid=,command=") or exit 1;
while (<$list>) {
  my ($pid, $parent, $group, $rest) = /^ *([0-9]+) +([0-9]+) +([0-9]+) (.*)/ or next;
  ($up{$pid}, $group{$pid}) = ($parent, $group);
  if ($rest =~ /^${MAC_RUN_NAME} ([A-Za-z0-9.-]+)/) { $run{$pid} = $1; $starts{$pid} = 1; next }
  $shared{$group} = $run{$pid} = $1 if $rest =~ /.* YUNOO_BOT_RUN=([A-Za-z0-9.-]+)/;
}
my $more = 1;
while ($more) {
  $more = 0;
  for my $pid (keys %up) {
    next if $run{$pid} || $starts{$group{$pid}};
    my $from = $run{$up{$pid}} || $shared{$group{$pid}} || next;
    $shared{$group{$pid}} = $run{$pid} = $from;
    $more = 1;
  }
}
print "$_ $run{$_}\\n" for grep { !$starts{$_} } keys %run;'`;

/**
 * As the owner: runs what follows as root once macOS's own window got an administrator's password,
 * which goes to macOS alone. That window lends the command no input and holds back what it says, so
 * both go through pipes only the owner opens. Exits 126 when the window was closed.
 */
export const MAC_WINDOW = `umask 077
pipes=$(mktemp -d) || exit 1
trap 'rm -rf "$pipes"' EXIT
mkfifo "$pipes/in" "$pipes/out" "$pipes/err" || exit 1
exec 3>&2 4<&0
{ cat <&4 >"$pipes/in"; } 2>/dev/null &
input=$!
{ cat <"$pipes/out"; } 2>/dev/null &
output=$!
{ cat <"$pipes/err" >&3; } 2>/dev/null &
errors=$!
/usr/bin/osascript -e 'on run argv
set asked to ""
repeat with onePart in argv
set asked to asked & quoted form of (onePart as text) & " "
end repeat
do shell script asked with prompt "Yunoo sets up the account that protects your apps." with administrator privileges
end run' -- /bin/sh -c 'pipes="$1"
shift
exec "$@" <"$pipes/in" >"$pipes/out" 2>"$pipes/err"' yunoo-window "$pipes" "$@" >/dev/null 2>"$pipes/said" 3>&- 4<&- &
window=$!
trap 'kill "$window" "$input" "$output" "$errors" 2>/dev/null; exit 1' TERM INT HUP
wait "$window"
code=$?
said=$(cat "$pipes/said")
case "$said" in
  *"(-128)"*) code=126 ;;
  *"(-1713)"*) echo "No authentication agent found." >&2 ;;
  # What stopped macOS, rather than what it ran.
  *"(-"[0-9]*")"*) printf '%s\\n' "$said" >&2 ;;
esac
# Root's side opened them, or never will.
case "$code" in 0) wait "$output" "$errors" ;; *) sleep 0.2 ;; esac
kill "$input" "$output" "$errors" 2>/dev/null
exit "$code"
`;
