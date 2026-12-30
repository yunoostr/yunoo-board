/**
 * How macOS runs something as the bots. What sudo starts stays in the owner's session, with its
 * clipboard, screen and launchd: so launchd starts it, for whoever opens a socket only the owner
 * may. A frame there is a letter, a length and bytes: `C` the command, `0` its input, `5` its
 * values (empty: the end), `1` and `2` what it says, `X` its exit code. Plain node reads this file.
 */

export const PERL = "/usr/bin/perl";
/** The launchd job, and the file that declares it: root's, which the bots can't write. */
const MAC_JOB = "org.yunoo.bots";
export const MAC_JOB_FILE = `/Library/LaunchDaemons/${MAC_JOB}.plist`;
/** What the process that starts a run is called in the list of them, before the run's name. */
export const MAC_RUN_NAME = "yunoo-bot-run";
/** Made by launchd as it reads that file, for the owner alone to write to. */
const MAC_SOCKET = "/private/var/run/yunoo-bots.sock";

/**
 * What launchd starts, as the bots, for each connection: it reads the program to run from there, so
 * an update of Yunoo never asks for an administrator again.
 */
const LISTENER = `use strict;
open(STDERR, ">", "/dev/null");
sub take {
  my ($want) = @_;
  my $got = "";
  while (length($got) < $want) {
    my $read = sysread(STDIN, $got, $want - length($got), length($got));
    next if !defined($read) && $!{EINTR};
    return undef if !$read;
  }
  return $got;
}
my $size = take(4);
defined($size) or exit 1;
my $program = take(unpack("N", $size));
defined($program) or exit 1;
eval $program;
exit 1;`;

const WRITE_ALL = `sub put {
  my ($to, $data) = @_;
  my $at = 0;
  while ($at < length($data)) {
    my $wrote = syswrite($to, $data, length($data) - $at, $at);
    next if !defined($wrote) && $!{EINTR};
    return 0 if !defined($wrote);
    $at += $wrote;
  }
  return 1;
}`;

/** As the bots: runs one command, in a session of its own, and ends it when the owner's side goes. */
const SERVER = `use POSIX ();
${WRITE_ALL}
$SIG{PIPE} = "IGNORE";
my $frame = sub {
  my $head = take(5);
  return if !defined($head);
  my ($kind, $size) = unpack("aN", $head);
  my $data = $size ? take($size) : "";
  return defined($data) ? ($kind, $data) : ();
};
my ($kind, $asked) = $frame->();
exit 1 if !defined($kind) || $kind ne "C";
my ($takes, $path, $run, @command) = split(/\\0/, $asked, -1);
my @account = getpwuid($<);
%ENV = (HOME => $account[7], USER => $account[0], LOGNAME => $account[0], SHELL => "/bin/sh", PATH => $path);
$ENV{YUNOO_BOT_RUN} = $run if $run ne "";
pipe(my $in, my $toIn);
pipe(my $out, my $fromOut);
pipe(my $err, my $fromErr);
my ($values, $toValues);
pipe($values, $toValues) if $takes;
my $pid = fork;
exit 1 if !defined($pid);
if (!$pid) {
  POSIX::setsid();
  $SIG{PIPE} = "DEFAULT";
  # Out of the way first: one of these may stand where another goes.
  my @from = ($in, $fromOut, $fromErr, $takes ? $values : ());
  my @to = (0, 1, 2, 5);
  POSIX::dup2(fileno($from[$_]), 60 + $_) for 0 .. $#from;
  POSIX::dup2(60 + $_, $to[$_]) for 0 .. $#from;
  for my $open (3 .. 63) { POSIX::close($open) if $open != 5 || !$takes }
  chdir "/";
  exec { $command[0] } @command;
  syswrite(STDERR, "$command[0]: $!\\n");
  POSIX::_exit(127);
}
# Shown in the list of processes, where macOS may hide a program's variables from MAC_RUNS.
$0 = "${MAC_RUN_NAME} $run" if $run ne "";
close($_) for ($in, $fromOut, $fromErr, $takes ? $values : ());
my $feeder = fork;
if (!defined($feeder)) { kill "KILL", $pid, -$pid; exit 1 }
if (!$feeder) {
  close($out);
  close($err);
  my %to = (0 => $toIn, $takes ? (5 => $toValues) : ());
  while (my ($kind, $data) = $frame->()) {
    my $to = $to{$kind} or next;
    next if $data ne "" && put($to, $data);
    close($to);
    delete $to{$kind};
  }
  # The owner's side is gone, which this end says.
  POSIX::_exit(0);
}
close($toIn);
close($toValues) if $takes;
my %from = (1 => $out, 2 => $err);
my $status;
my $heard = 1;
my $gone = 0;
my $told = time;
$SIG{CHLD} = sub { };
while (!$gone && (!defined($status) || $heard)) {
  $gone = 1 if waitpid($feeder, POSIX::WNOHANG()) == $feeder;
  # Told nothing, once a second: that fails too when the owner's side is gone.
  if (time != $told) {
    $told = time;
    put(\\*STDOUT, pack("aN", 1, 0)) or $gone = 1;
  }
  if (!defined($status)) {
    my $ended = waitpid($pid, POSIX::WNOHANG());
    $status = $? if $ended == $pid;
  }
  $heard = 0;
  my $ready = "";
  vec($ready, fileno($from{$_}), 1) = 1 for keys %from;
  # Once it ended, only what it had said already: what it left running may keep these open.
  select($ready, undef, undef, defined($status) ? 0 : 0.2) > 0 or next;
  for my $kind (sort keys %from) {
    next if !vec($ready, fileno($from{$kind}), 1);
    my $read = sysread($from{$kind}, my $data, 65536);
    next if !defined($read) && $!{EINTR};
    if (!$read) { delete $from{$kind}; next }
    $heard = 1;
    put(\\*STDOUT, pack("aN", $kind, $read) . $data) or $gone = 1;
  }
}
if ($gone) {
  # Its group, or itself when it has none yet. Then whatever is left of it two seconds later.
  kill("TERM", -$pid) or defined($status) or kill("TERM", $pid);
  for (1 .. 20) {
    $status = $? if !defined($status) && waitpid($pid, POSIX::WNOHANG()) == $pid;
    last if defined($status) && !kill(0, -$pid);
    select(undef, undef, undef, 0.1);
  }
  kill "KILL", -$pid;
  POSIX::_exit(0);
}
kill "KILL", $feeder;
my $code = $status & 127 ? 128 + ($status & 127) : $status >> 8;
put(\\*STDOUT, pack("aNN", "X", 4, $code));
POSIX::_exit(0);`;

/**
 * As the owner, in place of sudo: `$ARGV[0]` 5 when values may come on that descriptor, then the
 * PATH, the run's name and the command. Ends with the command's exit code; ended, it ends the command.
 */
const CLIENT = `use strict;
use Socket;
use Fcntl;
my $program = shift @ARGV;
${WRITE_ALL}
$SIG{PIPE} = "IGNORE";
my $values;
my $takes = $ARGV[0] eq "5" && open($values, "<&=", 5) ? 1 : "";
$ARGV[0] = $takes;
socket(my $bots, PF_UNIX, SOCK_STREAM, 0) or exit 1;
if (!connect($bots, sockaddr_un("${MAC_SOCKET}"))) {
  print STDERR "This Mac doesn\\x27t start anything as the bots: $!. Run yunoo protect again.\\n";
  exit 1;
}
fcntl($bots, F_SETFL, O_NONBLOCK);
my $asked = join("\\0", @ARGV);
my $waiting = pack("N", length($program)) . $program . pack("aN", "C", length($asked)) . $asked;
# The values first: the command reads them before anything else.
my @from = (($takes ? [5, $values] : ()), [0, \\*STDIN]);
my $said = "";
while (1) {
  my ($read, $write) = ("", "");
  vec($read, fileno($bots), 1) = 1;
  vec($read, fileno($from[0][1]), 1) = 1 if @from && length($waiting) < 262144;
  vec($write, fileno($bots), 1) = 1 if $waiting ne "";
  my $ready = select($read, $write, undef, undef);
  next if $ready < 0;
  if (vec($write, fileno($bots), 1)) {
    my $wrote = syswrite($bots, $waiting, 65536);
    substr($waiting, 0, $wrote, "") if $wrote;
  }
  if (@from && vec($read, fileno($from[0][1]), 1)) {
    my ($kind, $handle) = @{$from[0]};
    my $got = sysread($handle, my $data, 65536);
    if (defined($got) || !$!{EINTR}) {
      $waiting .= pack("aN", $kind, $got || 0) . ($got ? $data : "");
      shift @from if !$got;
    }
  }
  next if !vec($read, fileno($bots), 1);
  my $got = sysread($bots, $said, 65536, length($said));
  next if !defined($got) && ($!{EINTR} || $!{EAGAIN});
  if (!$got) {
    print STDERR "What ran as the bots was cut short.\\n";
    exit 1;
  }
  while (length($said) >= 5) {
    my ($kind, $size) = unpack("aN", $said);
    last if length($said) < 5 + $size;
    my $data = substr($said, 5, $size);
    substr($said, 0, 5 + $size, "");
    exit unpack("N", $data) if $kind eq "X";
    put($kind eq "1" ? \\*STDOUT : \\*STDERR, $data);
  }
}`;

/** The program and first arguments that run what follows as the bots, for `asBots`. */
export const macAsBots = (
  path: string,
  options: { readonly input?: boolean; readonly run?: string },
): { readonly command: string; readonly args: ReadonlyArray<string> } => ({
  command: PERL,
  args: ["-e", CLIENT, SERVER, options.input === true ? "5" : "", path, options.run ?? ""],
});

const xml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * For the root script: the file that declares the job, for `$owner` alone to use, and the job
 * itself, put in launchd's hands and taken back.
 */
export const macJob = (account: string, group: string, path: string) => `job() {
  cat <<YUNOO_JOB
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${MAC_JOB}</string>
  <key>UserName</key><string>${account}</string>
  <key>GroupName</key><string>${group}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${PERL}</string>
    <string>-e</string>
    <string>${xml(LISTENER).replace(/[\\$`]/g, "\\$&")}</string>
    <string>owner=$owner</string>
  </array>
  <key>SessionCreate</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>SoftResourceLimits</key>
  <dict><key>NumberOfFiles</key><integer>65536</integer></dict>
  <key>inetdCompatibility</key>
  <dict><key>Wait</key><false/></dict>
  <key>Sockets</key>
  <dict>
    <key>bots</key>
    <dict>
      <key>SockPathName</key><string>${MAC_SOCKET}</string>
      <key>SockPathOwner</key><integer>$(id -u "$owner" 2>/dev/null)</integer>
      <key>SockPathMode</key><integer>384</integer>
    </dict>
  </dict>
</dict>
</plist>
YUNOO_JOB
}
loaded() { launchctl print system/${MAC_JOB} >/dev/null 2>&1; }
load() {
  # Turned off by hand once, it would stay so.
  launchctl enable system/${MAC_JOB}
  launchctl bootstrap system ${MAC_JOB_FILE} >/dev/null 2>&1
}
# Ends what it started, too.
unload() {
  if loaded; then
    launchctl bootout system/${MAC_JOB} 2>/dev/null
    for try in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
      loaded || break
      sleep 0.5
    done
    ! loaded || return 1
  fi
  rm -f ${MAC_SOCKET}
}
# Whether the owner can start something as the bots.
answers() {
  as_owner ${PERL} -e ${quoted(CLIENT)} ${quoted(SERVER)} "" ${path} "" /usr/bin/true </dev/null
}
`;
