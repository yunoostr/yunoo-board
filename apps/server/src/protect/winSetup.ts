/**
 * How Windows is asked for an administrator: its own window, once, by Windows PowerShell, which
 * every Windows has. What it lets through compiles WIN_PROGRAM where only administrators write, and
 * runs its `admin`. Plain node reads this file.
 */
// @effect-diagnostics nodeBuiltinImport:off -- plain node reads this file, for the trials.
import * as NodeCrypto from "node:crypto";

import { WIN_ALL } from "./winLaunch.ts";
import { WIN_PROGRAM } from "./winProgram.ts";

/** The program's text, by which a set up one is known. */
export const WIN_VERSION = NodeCrypto.createHash("sha256").update(WIN_PROGRAM).digest("hex");

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

/**
 * As administrator: `$pipe` to answer on, `$what` on or off, for the account `$sid` named `$name`,
 * from the text in `$folder`, read once and only if it is the one that was agreed to.
 */
const STEP = `$ErrorActionPreference = 'Stop'
$file = Join-Path $folder 'program.cs'
$hash = '${WIN_VERSION}'
$code = 1
$root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'yunoo-bots'
$programs = Join-Path $root 'program'
$made = $null
$admins = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'
function Open-Folder($at) {
  $rights = New-Object Security.AccessControl.DirectorySecurity
  $rights.SetSecurityDescriptorSddlForm('O:BAG:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;;0x1200a9;;;BU)')
  if ($at -eq $programs) { $rights.SetSecurityDescriptorSddlForm('O:BAG:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)') }
  # Leaves one already there as it is, so what stands there is looked at in any case.
  [void][IO.Directory]::CreateDirectory($at, $rights)
  $there = [IO.Directory]::GetAccessControl($at).GetOwner([Security.Principal.SecurityIdentifier])
  $isLink = ([IO.File]::GetAttributes($at) -band [IO.FileAttributes]::ReparsePoint) -ne 0
  if ($isLink -or ($there -ne $admins -and $there.Value -ne 'S-1-5-18')) { throw "$at isn't Yunoo's. Remove it as an administrator, then try again." }
  [IO.Directory]::SetAccessControl($at, $rights)
}
try {
  $bytes = [IO.File]::ReadAllBytes($file)
  $found = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '').ToLower()
  if ($found -ne $hash) { throw 'What this window was opened for has changed since. Nothing was done.' }
  Open-Folder $root
  Open-Folder $programs
  Get-ChildItem -LiteralPath $programs -Filter 'new-*' | Remove-Item -Force -ErrorAction SilentlyContinue
  # The compiler works there too, out of everyone else's reach.
  $env:TEMP = $env:TMP = $programs
  $made = Join-Path $programs "new-$([Guid]::NewGuid().ToString('N')).exe"
  Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($bytes)) -OutputAssembly $made -OutputType ConsoleApplication -ReferencedAssemblies System.ServiceProcess
  $more = if ($what -eq 'on') { $hash } elseif ($erase) { 'delete' } else { '-' }
  & $made admin $pipe $what $sid $name $more
  $code = $LASTEXITCODE
} catch {
  $why = $_.Exception.Message
  try {
    $client = New-Object IO.Pipes.NamedPipeClientStream('.', $pipe, [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::None, [Security.Principal.TokenImpersonationLevel]::Anonymous)
    $client.Connect(5000)
    $writer = New-Object IO.StreamWriter($client)
    foreach ($line in $why -split "\`r?\`n") { $writer.WriteLine("err $line") }
    $writer.WriteLine('end 1')
    $writer.Flush()
    $client.WaitForPipeDrain()
  } catch { }
} finally {
  if ($made) { Remove-Item -LiteralPath $made -Force -ErrorAction SilentlyContinue }
  # Nothing of an activation that didn't go through stays, nor of a protection turned off.
  if (Test-Path -LiteralPath $root) {
    if (-not (Get-Service yunoo-bots -ErrorAction SilentlyContinue)) {
      Remove-Item -LiteralPath $programs -Recurse -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath (Join-Path $root 'lock') -Force -ErrorAction SilentlyContinue
      try { [IO.Directory]::Delete($root) } catch { }
    }
  }
}
exit $code`;

/** What would refuse protection, looked at without any right: exits 1 after saying why. */
const READY = `function Refuse($why) { [Console]::Error.WriteLine($why); exit 1 }
$drive = New-Object IO.DriveInfo ([IO.Path]::GetPathRoot([Environment]::GetFolderPath('CommonApplicationData')))
if ($drive.DriveFormat -notin 'NTFS', 'ReFS') { Refuse "The disk $($drive.Name) keeps no account's files from another's, so protection can't hold there." }
$git = foreach ($key in 'HKLM:\\SOFTWARE\\GitForWindows', 'HKLM:\\SOFTWARE\\WOW6432Node\\GitForWindows') { (Get-ItemProperty $key -ErrorAction SilentlyContinue).InstallPath }
if (-not $git) { Refuse 'The bots need Git for Windows, installed for every account of this computer. Install it so, then try again.' }
$home_ = [Environment]::GetFolderPath('UserProfile')
$all = ${WIN_ALL.map((sid) => `'${sid}'`).join(", ")}
$enter = [Security.AccessControl.FileSystemRights]'ReadData, ExecuteFile'
foreach ($rule in [IO.Directory]::GetAccessControl($home_).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
  $here = -not ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly)
  if ($here -and $rule.AccessControlType -eq 'Allow' -and $all -contains $rule.IdentityReference.Value -and ($rule.FileSystemRights -band $enter)) {
    $close = 'icacls "' + $home_ + '" /inheritance:d /remove:g ${WIN_ALL.map((sid) => `*${sid}`).join(" ")}'
    [Console]::Out.WriteLine("close=$close")
    Refuse "Every account on this computer can open $home_, so the bots could read files there. Close it with: $close. Then try again."
  }
}
`;

/**
 * As the owner: `$action` is ready (only what would refuse), on or off. It says `yunoo-<where>` on
 * a line where the administrator step waits, and hands it the next line of its input: `go`, or the
 * end, which gives up.
 */
const ASK = `param([string]$action, [string]$erase)
$env:PSModulePath = "$PSHOME\\Modules"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
if ($action -ne 'off') {
${READY}}
if ($action -eq 'ready') { exit 0 }
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
$pipe = "yunoo-protect-$([Guid]::NewGuid().ToString('N'))"
$rights = New-Object IO.Pipes.PipeSecurity
foreach ($who in $me.User, (New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544')) {
  $rights.AddAccessRule((New-Object IO.Pipes.PipeAccessRule($who, 'FullControl', 'Allow')))
}
$server = New-Object IO.Pipes.NamedPipeServerStream($pipe, [IO.Pipes.PipeDirection]::InOut, 1, [IO.Pipes.PipeTransmissionMode]::Byte, [IO.Pipes.PipeOptions]::Asynchronous, 0, 0, $rights)
# A name can hold any letter, quotes included: none of them stands in the line itself.
function Plain($text) { "[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('$([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($text)))'))" }
$name = Plain ($me.Name.Split('\\')[-1])
$from = Plain $PSScriptRoot
# What this line names is read once, and is what was meant or nothing. Windows' own modules only.
$step = @"
\`$env:PSModulePath = "\`$PSHOME\\Modules"
\`$folder = $from; \`$pipe = '$pipe'; \`$what = '$action'; \`$erase = '$erase' -eq 'delete'; \`$sid = '$($me.User.Value)'; \`$name = $name
\`$bytes = [IO.File]::ReadAllBytes("\`$folder\\step.ps1")
\`$found = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash(\`$bytes)).Replace('-', '').ToLower()
if (\`$found -ne '${sha256(STEP)}') { exit 1 }
Invoke-Expression ([Text.Encoding]::UTF8.GetString(\`$bytes))
"@
$line = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($step))
$shell = Join-Path $PSHOME 'powershell.exe'
try {
  $asked = Start-Process $shell -Verb RunAs -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $line
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  # 1223: the window was closed, or its answer was no. Said as pkexec does.
  for ($why = $_.Exception; $why; $why = $why.InnerException) { if ($why.NativeErrorCode -eq 1223) { exit 126 } }
  exit 1
}
$connected = $server.BeginWaitForConnection($null, $null)
$until = (Get-Date).AddMinutes(3)
while (-not $connected.AsyncWaitHandle.WaitOne(200)) {
  $over = try { $asked.HasExited } catch { $false }
  if ($over -or (Get-Date) -gt $until) { [Console]::Error.WriteLine("The administrator step ended without an answer."); exit 1 }
}
$server.EndWaitForConnection($connected)
$reader = New-Object IO.StreamReader($server, (New-Object Text.UTF8Encoding $false))
$writer = New-Object IO.StreamWriter($server, (New-Object Text.UTF8Encoding $false))
$writer.AutoFlush = $true
$input_ = [Console]::In
while ($null -ne ($line = $reader.ReadLine())) {
  $what, $rest = $line -split ' ', 2
  switch ($what) {
    'out' { [Console]::Out.WriteLine($rest) }
    'err' { [Console]::Error.WriteLine($rest) }
    'ask' {
      [Console]::Out.WriteLine("yunoo-$rest")
      [Console]::Out.Flush()
      $word = $input_.ReadLine()
      $writer.WriteLine($(if ($word -eq 'go') { 'go' } else { 'no' }))
    }
    'end' {
      # Until it is really over: it clears what it leaves behind.
      try { [void]$asked.WaitForExit(30000) } catch { }
      exit [int]$rest
    }
  }
}
[Console]::Error.WriteLine('The administrator step stopped halfway. Run this again to finish it.')
exit 1
`;

/** What askWindows needs in a folder of the owner's. */
export const WIN_SETUP_FILES: Readonly<Record<string, string>> = {
  "ask.ps1": ASK,
  "step.ps1": STEP,
  "program.cs": WIN_PROGRAM,
};

/** The command that asks Windows for an administrator, once `folder` holds WIN_SETUP_FILES. */
export const askWindows = (folder: string, action: "ready" | "on" | "off", isErasing = false) => ({
  command: "powershell.exe",
  args: [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    `${folder}\\ask.ps1`,
    action,
    isErasing ? "delete" : "keep",
  ],
});
