/**
 * What protection installs on Windows, compiled there by the C# 5 compiler Windows comes with. A frame
 * on its pipe is a letter, a length and bytes: `C` what to run, `0` its input, `5` its values (empty:
 * the end), `1` and `2` what it says, `X` its exit code. Plain node reads this file.
 */
export const WIN_PROGRAM = String.raw`using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

// Paths longer than 260 characters.
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.6.2")]

namespace YunooBots {
  static class Names {
    public const string Account = "yunoo-bots";
    /** Says which account is Yunoo's to change or remove. */
    public const string Comment = "Made by Yunoo: its protected bots run under this account.";
    public static readonly string Root = Path.Combine(
      Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "yunoo-bots");
    public static readonly string Home = Path.Combine(Root, "home");
    public static readonly string Given = Path.Combine(Root, "home.given");
    public static readonly string Agents = Path.Combine(Root, "home.agents");
    public static readonly string Programs = Path.Combine(Root, "program");
    public static readonly string Program = Path.Combine(Programs, "yunoo-bots.exe");
    /** Whose bots these are: their sid, then their name. */
    public static readonly string Owner = Path.Combine(Root, "owner");
    /** What each run needs while it lasts; the service takes another when this one can't be cleared. */
    public static string Runs = Path.Combine(Home, ".yunoo-runs");
    /** What git obeys in a repository's folder, itself first; the hooks each count too. */
    public static readonly string[] GitSettings = new string[] { "", "config", "config.worktree", "commondir", "hooks" };
    public const string HiddenKey = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList";

    /** Git for Windows, installed for every account of the machine; null without it. */
    public static string Git() {
      foreach (RegistryView view in new RegistryView[] { RegistryView.Registry64, RegistryView.Registry32 }) {
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
        using (RegistryKey key = machine.OpenSubKey(@"SOFTWARE\GitForWindows")) {
          string at = key == null ? null : key.GetValue("InstallPath") as string;
          if (at != null && File.Exists(Path.Combine(at, @"usr\bin\sh.exe"))) return at;
        }
      }
      return null;
    }

    public static SecurityIdentifier AccountSid() {
      try {
        return (SecurityIdentifier)new NTAccount(Environment.MachineName, Account).Translate(typeof(SecurityIdentifier));
      } catch (IdentityNotMappedException) {
        return null;
      }
    }

    public static bool HasServicePipe(NamedPipeClientStream pipe) {
      SecurityIdentifier account = AccountSid();
      return account != null && account.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier)));
    }
  }

  class Refusal : Exception {
    public Refusal(string why) : base(why) { }
  }

  static class Native {
    [StructLayout(LayoutKind.Sequential)] public struct StartupInfo {
      public int cb;
      public IntPtr reserved, desktop, title;
      public int x, y, xSize, ySize, xCount, yCount, fill, flags;
      public short show, cbReserved2;
      public IntPtr reserved2, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)] public struct StartupInfoEx {
      public StartupInfo info;
      public IntPtr attributes;
    }
    [StructLayout(LayoutKind.Sequential)] public struct ProcessInformation {
      public IntPtr process, thread;
      public int processId, threadId;
    }
    [StructLayout(LayoutKind.Sequential)] public struct SecurityAttributes {
      public int length;
      public IntPtr descriptor;
      public bool inherit;
    }
    [StructLayout(LayoutKind.Sequential)] public struct JobLimits {
      public long perProcessTime, perJobTime;
      public uint flags;
      public UIntPtr minimumWorkingSet, maximumWorkingSet;
      public uint activeProcesses;
      public UIntPtr affinity;
      public uint priority, scheduling;
      public ulong readOperations, writeOperations, otherOperations, readBytes, writeBytes, otherBytes;
      public UIntPtr processMemory, jobMemory, peakProcessMemory, peakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] public struct JobAccounting {
      public long userTime, kernelTime, periodUserTime, periodKernelTime;
      public uint pageFaults, processes, activeProcesses, terminatedProcesses;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Luid {
      public uint low;
      public int high;
    }
    [StructLayout(LayoutKind.Sequential)] public struct OnePrivilege {
      public uint count;
      public Luid luid;
      public uint attributes;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct UserInfo1 {
      public string name, password;
      public int passwordAge, privilege;
      public string homeFolder, comment;
      public int flags;
      public string scriptPath;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct UserPassword {
      public string password;
    }
    [StructLayout(LayoutKind.Sequential)] public struct LsaString {
      public ushort length, maximumLength;
      public IntPtr buffer;
    }
    [StructLayout(LayoutKind.Sequential)] public struct LsaAttributes {
      public int length;
      public IntPtr rootDirectory, objectName;
      public int attributes;
      public IntPtr descriptor, quality;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Actions {
      public int resetPeriod;
      public IntPtr message, command;
      public int count;
      public IntPtr actions;
    }

    [StructLayout(LayoutKind.Sequential)] public struct FileFacts {
      public uint attributes, createdLow, createdHigh, readLow, readHigh, writtenLow, writtenHigh;
      public uint volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
    }

    [DllImport("kernel32", SetLastError = true)] public static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileFacts facts);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool SetFileInformationByHandle(SafeFileHandle file, int kind, byte[] info, int size);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] public static extern void GetStartupInfoW(out StartupInfo info);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CreateProcessW(string program, StringBuilder line, IntPtr process, IntPtr thread,
      bool inherit, uint flags, IntPtr environment, string folder, ref StartupInfoEx info, out ProcessInformation made);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value,
      IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32")] public static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool CreatePipe(out SafeFileHandle read, out SafeFileHandle write, ref SecurityAttributes attributes, int size);
    [DllImport("kernel32", SetLastError = true)] public static extern bool SetHandleInformation(SafeFileHandle handle, uint mask, uint flags);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool PeekNamedPipe(SafeHandle pipe, IntPtr buffer, int size, IntPtr read, out int available, IntPtr left);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern SafePipeHandle CreateNamedPipeW(string name, uint open, uint mode, uint most, int output, int input, int wait, ref SecurityAttributes attributes);
    [DllImport("kernel32", SetLastError = true)] public static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out int id);
    [DllImport("kernel32", SetLastError = true)] public static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobLimits limits, int size);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool QueryInformationJobObject(IntPtr job, int kind, out JobAccounting info, int size, IntPtr returned);
    [DllImport("kernel32", SetLastError = true)]
    public static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr info, int size, IntPtr returned);
    [DllImport("kernel32", SetLastError = true)] public static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32", SetLastError = true)] public static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32", SetLastError = true)] public static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32", SetLastError = true)] public static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32", SetLastError = true)] public static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32")] public static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr attributes, uint how, uint flags, IntPtr template);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int GetFinalPathNameByHandleW(SafeFileHandle file, StringBuilder name, int size, int flags);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int GetLongPathNameW(string file, StringBuilder name, int size);
    [DllImport("kernel32")] public static extern int GetFileType(SafeFileHandle file);
    [DllImport("advapi32", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32", SetLastError = true)]
    public static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr info, int size, out int needed);
    [DllImport("advapi32", SetLastError = true)]
    public static extern bool GetKernelObjectSecurity(SafeFileHandle file, int what, byte[] info, int size, out int needed);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool LookupPrivilegeValueW(string system, string name, out Luid luid);
    [DllImport("advapi32", SetLastError = true)]
    public static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref OnePrivilege privileges, int size, IntPtr previous, IntPtr returned);
    [DllImport("netapi32", CharSet = CharSet.Unicode)]
    public static extern int NetUserAdd(string server, int level, ref UserInfo1 user, out int error);
    [DllImport("netapi32", CharSet = CharSet.Unicode)]
    public static extern int NetUserSetInfo(string server, string name, int level, ref UserPassword password, out int error);
    [DllImport("netapi32", CharSet = CharSet.Unicode)]
    public static extern int NetUserGetInfo(string server, string name, int level, out IntPtr info);
    [DllImport("netapi32", CharSet = CharSet.Unicode)] public static extern int NetUserDel(string server, string name);
    [DllImport("netapi32")] public static extern int NetApiBufferFree(IntPtr buffer);
    [DllImport("advapi32")] public static extern uint LsaOpenPolicy(IntPtr system, ref LsaAttributes attributes, uint access, out IntPtr policy);
    [DllImport("advapi32")] public static extern uint LsaAddAccountRights(IntPtr policy, byte[] sid, LsaString[] rights, int count);
    [DllImport("advapi32")] public static extern uint LsaRemoveAccountRights(IntPtr policy, byte[] sid, bool all, IntPtr rights, int count);
    [DllImport("advapi32")] public static extern int LsaNtStatusToWinError(uint status);
    [DllImport("advapi32")] public static extern uint LsaClose(IntPtr policy);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr OpenSCManagerW(string machine, string database, uint access);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateServiceW(IntPtr manager, string name, string shown, uint access, uint type, uint start,
      uint error, string program, string group, IntPtr tag, string after, string account, string password);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr OpenServiceW(IntPtr manager, string name, uint access);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool ChangeServiceConfigW(IntPtr service, uint type, uint start, uint error, string program,
      string group, IntPtr tag, string after, string account, string password, string shown);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool ChangeServiceConfig2W(IntPtr service, uint kind, ref IntPtr info);
    [DllImport("advapi32", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool ChangeServiceConfig2W(IntPtr service, uint kind, ref Actions info);
    [DllImport("advapi32", SetLastError = true)] public static extern bool DeleteService(IntPtr service);
    [DllImport("advapi32")] public static extern bool CloseServiceHandle(IntPtr handle);
    [DllImport("ntdll")] public static extern uint NtUnloadKey2(ref LsaAttributes key, uint flags);
    [DllImport("userenv", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool DeleteProfileW(string sid, string folder, string machine);

    public static Exception Last(string what) {
      return new Refusal(what + ": " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
    }

    /** Turns a privilege of this process on, or with "remove" takes it away for good. */
    public static bool Privilege(string name, bool remove) {
      IntPtr token;
      if (!OpenProcessToken(GetCurrentProcess(), 0x28, out token)) return false;
      try {
        OnePrivilege one = new OnePrivilege();
        one.count = 1;
        one.attributes = remove ? 4u : 2u;
        if (!LookupPrivilegeValueW(null, name, out one.luid)) return false;
        return AdjustTokenPrivileges(token, false, ref one, 0, IntPtr.Zero, IntPtr.Zero) && Marshal.GetLastWin32Error() == 0;
      } finally {
        CloseHandle(token);
      }
    }
  }

  /** A pipe's frames: reads from one thread at a time, writes from any. */
  class Frames {
    readonly Stream stream;
    readonly object writing = new object();
    public Frames(Stream stream) { this.stream = stream; }

    byte[] Take(int size) {
      byte[] got = new byte[size];
      for (int at = 0; at < size; ) {
        int read = stream.Read(got, at, size - at);
        if (read <= 0) return null;
        at += read;
      }
      return got;
    }
    /** False once the other side is gone. */
    public bool Read(out char kind, out byte[] data) {
      kind = '\0';
      data = null;
      try {
        byte[] head = Take(5);
        if (head == null) return false;
        kind = (char)head[0];
        int size = BitConverter.ToInt32(head, 1);
        if (size < 0 || size > 64 * 1024 * 1024) return false;
        data = Take(size);
        return data != null;
      } catch (IOException) {
        return false;
      } catch (ObjectDisposedException) {
        return false;
      }
    }
    public bool Write(char kind, byte[] data, int size) {
      byte[] frame = new byte[5 + size];
      frame[0] = (byte)kind;
      BitConverter.GetBytes(size).CopyTo(frame, 1);
      Buffer.BlockCopy(data, 0, frame, 5, size);
      try {
        lock (writing) {
          stream.Write(frame, 0, frame.Length);
          stream.Flush();
        }
        return true;
      } catch (IOException) {
        return false;
      } catch (ObjectDisposedException) {
        return false;
      }
    }
    public bool Write(char kind, string text) {
      byte[] data = Encoding.UTF8.GetBytes(text);
      return Write(kind, data, data.Length);
    }
  }

  /** Files, without ever going through a link the bots may have left. */
  static class Tree {
    static string Long(string at) { return at.StartsWith(@"\\?\") ? at : @"\\?\" + Path.GetFullPath(at); }
    static bool Look(string at, out FileAttributes kind) {
      kind = 0;
      try {
        kind = File.GetAttributes(at);
        return true;
      } catch (FileNotFoundException) {
        return false;
      } catch (DirectoryNotFoundException) {
        return false;
      }
    }
    public static bool Exists(string at) {
      FileAttributes kind;
      return Look(Long(at), out kind);
    }
    public static bool IsLink(string at) {
      FileAttributes kind;
      return Look(Long(at), out kind) && (kind & FileAttributes.ReparsePoint) != 0;
    }
    /** Where an open file is, as it was opened: the other form asks for rights on each folder above. */
    public static string Opened(SafeFileHandle file) {
      StringBuilder name = new StringBuilder(32768);
      int size = Native.GetFinalPathNameByHandleW(file, name, name.Capacity, 8);
      if (size <= 0 || size >= name.Capacity) throw Native.Last("Could not look at a file");
      return name.ToString();
    }
    /** Where a folder is by the name of its disk, of this computer; null anywhere else. */
    public static string OnThisComputer(string at) {
      using (SafeFileHandle found = Native.CreateFileW(at, 0x80, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (found.IsInvalid) return null;
        StringBuilder name = new StringBuilder(32768);
        int size = Native.GetFinalPathNameByHandleW(found, name, name.Capacity, 1);
        return size > 0 && size < name.Capacity ? name.ToString() : null;
      }
    }
    /** Whose a link itself is, then what it leads to; none when there is nothing at that path. */
    public static List<SecurityIdentifier> Owners(string at) {
      List<SecurityIdentifier> all = new List<SecurityIdentifier>();
      foreach (uint kind in new uint[] { 0x02200000, 0x02000000 })
        using (SafeFileHandle found = Native.CreateFileW(at, 0x20000, 7, IntPtr.Zero, 3, kind, IntPtr.Zero)) {
          if (found.IsInvalid && Marshal.GetLastWin32Error() == 2 && all.Count == 0) return all;
          byte[] info = new byte[1024];
          int needed;
          if (found.IsInvalid || !Native.GetKernelObjectSecurity(found, 1, info, info.Length, out needed)) throw Native.Last("Could not look at " + at);
          SecurityIdentifier owner = new RawSecurityDescriptor(info, 0).Owner;
          if (owner == null) throw new Refusal("Nothing tells whose " + at + " is.");
          all.Add(owner);
        }
      return all;
    }
    static bool IsAt(SafeFileHandle file, string at) { return Opened(file).Equals(at, StringComparison.OrdinalIgnoreCase); }

    /** Keeps a folder from being moved or made to lead elsewhere, by a file held open in it. */
    public static SafeFileHandle Hold(string folder) {
      string at = Long(folder) + @"\.hold-" + Guid.NewGuid().ToString("N");
      SafeFileHandle held = Native.CreateFileW(at, 0x10080, 0, IntPtr.Zero, 1, 0x06000000, IntPtr.Zero);
      if (held.IsInvalid) throw Native.Last("Could not open " + folder);
      if (IsAt(held, at)) return held;
      held.Dispose();
      throw new Refusal(folder + " leads to another folder: remove it, then try again.");
    }
    public static void Delete(string named) {
      if (Exists(named)) Delete(Long(named), false);
    }
    /** Deletes what it holds open, once sure it is where its folder was: names may change meanwhile. */
    static void Delete(string at, bool isInside) {
      // Backup rights, where this has them, open what a bot closed to everyone.
      using (SafeFileHandle held = Native.CreateFileW(at, 0x110181, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
        if (held.IsInvalid) {
          int why = Marshal.GetLastWin32Error();
          if (why == 2 || why == 3) return;
          throw new Refusal("Could not remove " + at + ": " + new Win32Exception(why).Message);
        }
        if (isInside && !IsAt(held, at)) throw new Refusal(at + " changed meanwhile: try again.");
        Native.FileFacts facts;
        if (!Native.GetFileInformationByHandle(held, out facts)) throw Native.Last("Could not look at " + at);
        FileAttributes kind = (FileAttributes)facts.attributes;
        if ((kind & FileAttributes.Directory) != 0 && (kind & FileAttributes.ReparsePoint) == 0)
          foreach (string entry in Directory.GetFileSystemEntries(at)) Delete(entry, true);
        if ((kind & FileAttributes.ReadOnly) != 0) {
          byte[] basic = new byte[40];
          basic[32] = (byte)FileAttributes.Normal;
          Native.SetFileInformationByHandle(held, 0, basic, basic.Length);
        }
        if (!Native.SetFileInformationByHandle(held, 4, new byte[] { 1 }, 1)) throw Native.Last("Could not remove " + at);
      }
    }
    static void Change(string at, bool folder, Action<FileSystemSecurity> change) {
      if (folder) {
        DirectorySecurity rights = new DirectorySecurity();
        change(rights);
        Directory.SetAccessControl(at, rights);
      } else {
        FileSecurity rights = new FileSecurity();
        change(rights);
        File.SetAccessControl(at, rights);
      }
    }
    static void Take(string at, bool folder) {
      SecurityIdentifier administrators = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
      Change(at, folder, delegate(FileSystemSecurity rights) { rights.SetOwner(administrators); });
      Reset(at, folder);
    }
    /** Gives what an earlier bots' account made under a folder the rights that folder hands down. */
    public static void HandDown(string folder, SecurityIdentifier earlier) {
      foreach (string entry in Directory.GetFileSystemEntries(Long(folder))) {
        FileAttributes kind;
        if (!Look(entry, out kind) || (kind & FileAttributes.ReparsePoint) != 0) continue;
        bool isFolder = (kind & FileAttributes.Directory) != 0;
        // Another account's file, which only has a second name here, keeps its own rights.
        SecurityIdentifier made = null;
        try {
          made = (SecurityIdentifier)(isFolder
            ? (FileSystemSecurity)Directory.GetAccessControl(entry, AccessControlSections.Owner)
            : File.GetAccessControl(entry, AccessControlSections.Owner)).GetOwner(typeof(SecurityIdentifier));
        } catch (UnauthorizedAccessException) { }
        if (made != null && !made.Equals(earlier) && !made.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid)) continue;
        try {
          Reset(entry, isFolder);
        } catch (UnauthorizedAccessException) {
          Take(entry, isFolder);
        }
        if (isFolder) HandDown(entry, earlier);
      }
    }
    static void Reset(string at, bool folder) {
      Change(at, folder, delegate(FileSystemSecurity rights) { rights.SetAccessRuleProtection(false, false); });
    }
  }

  /** The owner's side: hands what to run to the service, and stands for it here. */
  static class Client {
    static Stream Inherited(int number) {
      // Node hands a program its descriptors past the first three as the C runtime does.
      Native.StartupInfo info;
      Native.GetStartupInfoW(out info);
      if (info.reserved2 == IntPtr.Zero || info.cbReserved2 < 4) return null;
      int count = Marshal.ReadInt32(info.reserved2);
      if (count <= number || info.cbReserved2 < 4 + count * (1 + IntPtr.Size)) return null;
      if ((Marshal.ReadByte(info.reserved2, 4 + number) & 1) == 0) return null;
      IntPtr handle = Marshal.ReadIntPtr(info.reserved2, 4 + count + number * IntPtr.Size);
      if (handle == IntPtr.Zero || handle == new IntPtr(-1)) return null;
      return new Raw(new SafeFileHandle(handle, false));
    }

    /**
     * What git obeys in a folder that is the bots' account's own; null when nothing is. An owner can
     * give themselves any right back, and may have written it before. Looked at from this side: the
     * bots' account can't read whose a file closed to it is.
     */
    static string Theirs(string folder, SecurityIdentifier bots) {
      List<string> names = new List<string>(Names.GitSettings);
      for (int at = 0; at < names.Count; at++) {
        string file = names[at] == "" ? folder : folder + "\\" + names[at];
        List<SecurityIdentifier> owners = Tree.Owners(file);
        foreach (SecurityIdentifier owner in owners) {
          if (owner.Equals(bots)) return names[at];
          // An account of this computer that is gone may have been theirs, before protection was turned off.
          if (owner.IsEqualDomainSid(bots)) owner.Translate(typeof(NTAccount));
        }
        if (names[at] == "hooks" && owners.Count > 0)
          foreach (string hook in Directory.GetFileSystemEntries(file)) names.Add("hooks\\" + Path.GetFileName(hook));
      }
      return null;
    }
    /** Puts after each folder where it really is, for the service; its exit code when there is no need to ask. */
    static int Look(List<string> asked) {
      try {
        SecurityIdentifier bots = Names.AccountSid();
        if (bots == null) throw new Refusal("The bots' account isn't there.");
        for (int each = asked.Count - 1; each > 5; each--) {
          // A drive's letter is the owner's session's own.
          string there = Tree.OnThisComputer(asked[each]);
          if (there == null) throw new Refusal("Nothing tells who can write " + asked[each] + ".");
          string theirs = Theirs(there, bots);
          if (theirs != null) {
            byte[] said = Encoding.UTF8.GetBytes(Path.Combine(asked[each], theirs) + "\n");
            Console.OpenStandardOutput().Write(said, 0, said.Length);
            return 4;
          }
          asked.Insert(each + 1, there);
        }
        return 0;
      } catch (Exception error) {
        Console.Error.WriteLine(error.Message);
        return 1;
      }
    }

    public static int Begin(string[] args) {
      string run = "", settings = "";
      bool input = false;
      int at = 0;
      for (; at < args.Length && args[at].StartsWith("--"); at++) {
        if (args[at] == "--input") input = true;
        else if (args[at] == "--run") run = args[++at];
        else if (args[at] == "--settings") settings = args[++at];
        else break;
      }
      if (at >= args.Length) return 2;
      List<string> asked = new List<string>(new string[] { "1", run, input ? "1" : "0", settings });
      for (; at < args.Length; at++) asked.Add(args[at]);
      if (asked[4] == "yunoo:writes") {
        int known = Look(asked);
        if (known != 0) return known;
      }
      Stream values = input ? Inherited(5) : null;
      return Call(asked, values, Console.OpenStandardInput(), Console.OpenStandardOutput(), Console.OpenStandardError());
    }

    static void Send(Frames frames, char kind, Stream from) {
      byte[] data = new byte[65536];
      try {
        while (from != null) {
          int read = from.Read(data, 0, data.Length);
          if (read <= 0) break;
          if (!frames.Write(kind, data, read)) return;
        }
      } catch (IOException) { }
      frames.Write(kind, data, 0);
    }

    public static int Call(List<string> asked, Stream values, Stream input, Stream output, Stream error) {
      // Anonymous: whoever answers learns nothing it could act with.
      using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", Names.Account, PipeDirection.InOut,
        PipeOptions.Asynchronous, TokenImpersonationLevel.Anonymous)) {
        try {
          pipe.Connect(10000);
          if (!Names.HasServicePipe(pipe)) throw new IOException("it isn't the bots' account that answers");
        } catch (Exception e) {
          if (!(e is IOException || e is System.TimeoutException || e is UnauthorizedAccessException)) throw;
          byte[] said = Encoding.UTF8.GetBytes("Windows doesn't let this account start the bots: " + e.Message + "\n");
          error.Write(said, 0, said.Length);
          return 1;
        }
        Frames frames = new Frames(pipe);
        if (!frames.Write('C', String.Join("\0", asked.ToArray()))) return 1;
        if (asked[2] == "1") Send(frames, '5', values);
        Thread feeder = new Thread(delegate() { Send(frames, '0', input); });
        feeder.IsBackground = true;
        feeder.Start();
        char kind;
        byte[] data;
        while (frames.Read(out kind, out data)) {
          if (kind == 'X') return BitConverter.ToInt32(data, 0);
          Stream to = kind == '1' ? output : error;
          to.Write(data, 0, data.Length);
          to.Flush();
        }
        return 1;
      }
    }
  }

  /** A pipe's end as a stream: FileStream refuses the kinds node makes. */
  class Raw : Stream {
    readonly SafeFileHandle handle;
    long position;
    [DllImport("kernel32", SetLastError = true)]
    static extern bool WriteFile(SafeFileHandle file, IntPtr data, int size, out int wrote, IntPtr overlapped);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool ReadFile(SafeFileHandle file, IntPtr data, int size, IntPtr read, ref NativeOverlapped overlapped);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool GetOverlappedResult(SafeFileHandle file, ref NativeOverlapped overlapped, out int done, bool wait);
    public Raw(SafeFileHandle handle) { this.handle = handle; }
    public SafeFileHandle Handle { get { return handle; } }
    public override int Read(byte[] data, int at, int size) {
      // Works whether or not the pipe was opened for overlapped use, which node's are.
      using (ManualResetEvent done = new ManualResetEvent(false)) {
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try {
          NativeOverlapped overlapped = new NativeOverlapped();
          overlapped.EventHandle = done.SafeWaitHandle.DangerousGetHandle();
          // Only a file counts it; a pipe reads on from where it is.
          overlapped.OffsetLow = (int)position;
          overlapped.OffsetHigh = (int)(position >> 32);
          int read;
          if (!ReadFile(handle, buffer, size, IntPtr.Zero, ref overlapped) && Marshal.GetLastWin32Error() != 997) return 0;
          if (!GetOverlappedResult(handle, ref overlapped, out read, true)) return 0;
          Marshal.Copy(buffer, data, at, read);
          position += read;
          return read;
        } finally {
          Marshal.FreeHGlobal(buffer);
        }
      }
    }
    public override void Write(byte[] data, int at, int size) {
      GCHandle pinned = GCHandle.Alloc(data, GCHandleType.Pinned);
      try {
        while (size > 0) {
          int wrote;
          if (!WriteFile(handle, Marshal.UnsafeAddrOfPinnedArrayElement(data, at), size, out wrote, IntPtr.Zero)) throw new IOException();
          at += wrote;
          size -= wrote;
        }
      } finally {
        pinned.Free();
      }
    }
    protected override void Dispose(bool all) { handle.Dispose(); base.Dispose(all); }
    public override void Flush() { }
    public override bool CanRead { get { return true; } }
    public override bool CanWrite { get { return true; } }
    public override bool CanSeek { get { return false; } }
    public override long Length { get { throw new NotSupportedException(); } }
    public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
    public override long Seek(long to, SeekOrigin from) { throw new NotSupportedException(); }
    public override void SetLength(long size) { throw new NotSupportedException(); }
  }

  /** One program started as the bots, with all it starts, in a job that ends them together. */
  class BotRun {
    static readonly List<BotRun> alive = new List<BotRun>();
    public readonly string Name;
    readonly IntPtr job;
    IntPtr process;
    /** Whoever started it no longer waits for it. */
    bool hasLeft;
    public Raw Input, Output, Error;

    BotRun(string name) {
      Name = name;
      job = Native.CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
      if (job == IntPtr.Zero) throw Native.Last("Could not make a job");
      Native.JobLimits limits = new Native.JobLimits();
      limits.flags = 0x2000; // Ends with its last handle, so with the service.
      if (!Native.SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits))) throw Native.Last("Could not set up a job");
    }

    /** Quoted as Windows programs read their command line. */
    static string Quoted(string arg) {
      StringBuilder said = new StringBuilder("\"");
      int slashes = 0;
      foreach (char letter in arg) {
        if (letter == '\\') { slashes++; continue; }
        said.Append('\\', letter == '"' ? slashes * 2 + 1 : slashes).Append(letter);
        slashes = 0;
      }
      return said.Append('\\', slashes * 2).Append('"').ToString();
    }

    static void MakePipe(out SafeFileHandle read, out SafeFileHandle write, bool childReads) {
      Native.SecurityAttributes inherit = new Native.SecurityAttributes();
      inherit.length = Marshal.SizeOf(inherit);
      inherit.inherit = true;
      if (!Native.CreatePipe(out read, out write, ref inherit, 65536)) throw Native.Last("Could not make a pipe");
      Native.SetHandleInformation(childReads ? write : read, 1, 0);
    }

    public static BotRun Start(string name, string program, IEnumerable<string> args, IDictionary<string, string> variables, string folder) {
      BotRun run = new BotRun(name);
      StringBuilder line = new StringBuilder(Quoted(program));
      foreach (string arg in args) line.Append(' ').Append(Quoted(arg));
      if (line.Length > 32000) throw new Refusal("This command is too long for Windows.");
      List<string> names = new List<string>(variables.Keys);
      names.Sort(StringComparer.OrdinalIgnoreCase);
      StringBuilder block = new StringBuilder();
      foreach (string variable in names) block.Append(variable).Append('=').Append(variables[variable]).Append('\0');
      SafeFileHandle input, toInput, output, fromOutput, error, fromError;
      MakePipe(out input, out toInput, true);
      MakePipe(out fromOutput, out output, false);
      MakePipe(out fromError, out error, false);
      IntPtr size = IntPtr.Zero;
      Native.InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
      IntPtr list = Marshal.AllocHGlobal(size);
      IntPtr handles = Marshal.AllocHGlobal(IntPtr.Size * 4);
      IntPtr environment = Marshal.StringToHGlobalUni(block.Append('\0').ToString());
      try {
        if (!Native.InitializeProcThreadAttributeList(list, 2, 0, ref size)) throw Native.Last("Could not start " + program);
        Marshal.WriteIntPtr(handles, 0, input.DangerousGetHandle());
        Marshal.WriteIntPtr(handles, IntPtr.Size, output.DangerousGetHandle());
        Marshal.WriteIntPtr(handles, IntPtr.Size * 2, error.DangerousGetHandle());
        Marshal.WriteIntPtr(handles, IntPtr.Size * 3, run.job);
        // It gets these three handles and no other run's, and is in the job from its first moment.
        if (!Native.UpdateProcThreadAttribute(list, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 3), IntPtr.Zero, IntPtr.Zero) ||
          !Native.UpdateProcThreadAttribute(list, 0, new IntPtr(0x2000D), new IntPtr(handles.ToInt64() + IntPtr.Size * 3), new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
          throw Native.Last("Could not start " + program);
        Native.StartupInfoEx info = new Native.StartupInfoEx();
        info.info.cb = Marshal.SizeOf(info);
        info.info.flags = 0x100;
        info.info.input = input.DangerousGetHandle();
        info.info.output = output.DangerousGetHandle();
        info.info.error = error.DangerousGetHandle();
        info.attributes = list;
        Native.ProcessInformation made;
        // A Unicode environment, no window, a group of its own, and the list above.
        if (!Native.CreateProcessW(null, line, IntPtr.Zero, IntPtr.Zero, true, 0x08080600, environment, folder, ref info, out made))
          throw Native.Last("Could not start " + program);
        Native.CloseHandle(made.thread);
        run.process = made.process;
        Native.DeleteProcThreadAttributeList(list);
      } catch {
        toInput.Dispose();
        fromOutput.Dispose();
        fromError.Dispose();
        Native.CloseHandle(run.job);
        throw;
      } finally {
        input.Dispose();
        output.Dispose();
        error.Dispose();
        Marshal.FreeHGlobal(list);
        Marshal.FreeHGlobal(handles);
        Marshal.FreeHGlobal(environment);
      }
      run.Input = new Raw(toInput);
      run.Output = new Raw(fromOutput);
      run.Error = new Raw(fromError);
      lock (alive) alive.Add(run);
      return run;
    }

    public bool HasEnded(int wait) { return Native.WaitForSingleObject(process, (uint)wait) == 0; }
    public int Code() {
      int code;
      return Native.GetExitCodeProcess(process, out code) ? code : 1;
    }
    bool IsLeft() {
      Native.JobAccounting info;
      return Native.QueryInformationJobObject(job, 1, out info, Marshal.SizeOf(typeof(Native.JobAccounting)), IntPtr.Zero) && info.activeProcesses > 0;
    }
    bool Holds(int id) {
      for (int room = 256; ; room *= 4) {
        int size = 8 + room * IntPtr.Size;
        IntPtr ids = Marshal.AllocHGlobal(size);
        try {
          if (Native.QueryInformationJobObject(job, 3, ids, size, IntPtr.Zero)) {
            for (int at = Marshal.ReadInt32(ids, 4) - 1; at >= 0; at--)
              if (Marshal.ReadIntPtr(ids, 8 + at * IntPtr.Size).ToInt64() == id) return true;
            return false;
          }
          // 234: there are more than there is room for.
          if (Marshal.GetLastWin32Error() != 234) throw Native.Last("Could not look at a run");
        } finally {
          Marshal.FreeHGlobal(ids);
        }
      }
    }
    /** Whether a process is one of a run's. */
    public static bool IsHeld(int id) {
      lock (alive) return alive.Exists(delegate(BotRun run) { return run.Holds(id); });
    }
    /** What a run with a name left goes on until that run is stopped; without one it ends here. */
    public void Leave(bool isOver) {
      Input.Dispose();
      Output.Dispose();
      Error.Dispose();
      lock (alive) {
        hasLeft = true;
        if (isOver || Name == "" || !IsLeft()) End();
      }
    }
    void End() {
      Native.TerminateJobObject(job, 1);
      if (!hasLeft || !alive.Remove(this)) return;
      Native.CloseHandle(process);
      Native.CloseHandle(job);
    }
    /** Ends the runs whose name starts so; all of them for null. */
    public static void Stop(string start) {
      lock (alive) {
        foreach (BotRun run in alive.ToArray())
          if (start == null || run.Name.StartsWith(start, StringComparison.Ordinal) || (run.hasLeft && !run.IsLeft())) run.End();
      }
    }
    public static List<string> Alive() {
      List<string> names = new List<string>();
      lock (alive) foreach (BotRun run in alive) names.Add(run.Name);
      return names;
    }
  }

  /** The bots' side: answers each connection as their account. */
  class Service : ServiceBase {
    static readonly string[] Secrets = new string[] {
      @".claude\.credentials.json", @".claude\yunoo-oauth-token", @".codex\auth.json", ".claude.json",
      @".config\gh\hosts.yml", ".git-credentials" };
    readonly SecurityIdentifier owner;
    string git;

    public Service(string owner) {
      this.owner = new SecurityIdentifier(owner);
      ServiceName = Names.Account;
    }

    protected override void OnStart(string[] args) {
      // Without it, Windows would let them reach a file through folders they can't enter. A program
      // that then asks for a folder's one true name is refused it: git and Codex are kept from asking.
      if (!Native.Privilege("SeChangeNotifyPrivilege", true)) throw new InvalidOperationException("The bots' account keeps a right it must not have.");
      ClearRuns();
      Thread accepting = new Thread(Accept);
      accepting.IsBackground = true;
      accepting.Start(ListenFirst());
    }
    /** What earlier runs left goes; what doesn't stays beside, and the next start tries again. */
    static void ClearRuns() {
      string runs = Names.Runs;
      foreach (string left in Directory.GetFileSystemEntries(Names.Home, Path.GetFileName(runs) + "*")) {
        try {
          Tree.Delete(left);
        } catch (Exception e) {
          if (!(e is Refusal || e is IOException || e is UnauthorizedAccessException)) throw;
          Names.Runs = runs + "-" + Guid.NewGuid().ToString("N");
        }
      }
    }
    protected override void OnStop() { BotRun.Stop(null); }

    /** The name is the service's alone: it waits for a former one to be gone, or doesn't start. */
    NamedPipeServerStream ListenFirst() {
      for (int tries = 1; ; tries++) {
        try {
          return Listen(true);
        } catch (Refusal) {
          if (tries == 40) throw;
        }
        Thread.Sleep(250);
      }
    }
    NamedPipeServerStream Listen(bool isFirst) {
      PipeSecurity rights = new PipeSecurity();
      rights.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
      foreach (SecurityIdentifier who in new SecurityIdentifier[] { owner, new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null) })
        rights.AddAccessRule(new PipeAccessRule(who, PipeAccessRights.ReadWrite, AccessControlType.Allow));
      rights.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
      GCHandle written = GCHandle.Alloc(rights.GetSecurityDescriptorBinaryForm(), GCHandleType.Pinned);
      try {
        Native.SecurityAttributes attributes = new Native.SecurityAttributes();
        attributes.length = Marshal.SizeOf(attributes);
        attributes.descriptor = written.AddrOfPinnedObject();
        // Both ways and overlapped, for bytes, from this computer only; the first one, or not at all.
        SafePipeHandle made = Native.CreateNamedPipeW(@"\\.\pipe\" + Names.Account, isFirst ? 0x40080003u : 0x40000003u, 8, 255, 65536, 65536, 0, ref attributes);
        if (made.IsInvalid) throw Native.Last("Could not wait for Yunoo");
        return new NamedPipeServerStream(PipeDirection.InOut, true, false, made);
      } finally {
        written.Free();
      }
    }

    /** Whether who asks is on the owner's side: no run, nor anything else of the bots' account. */
    static bool IsOwners(NamedPipeServerStream pipe) {
      int id;
      if (!Native.GetNamedPipeClientProcessId(pipe.SafePipeHandle, out id) || BotRun.IsHeld(id)) return false;
      IntPtr process = Native.OpenProcess(0x1000, false, id);
      // 5: another account's, which this one can't open. One that is gone already asks nothing.
      if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
      try {
        return !WindowsIdentity.GetCurrent().User.Equals(Admin.UserOf(process));
      } finally {
        Native.CloseHandle(process);
      }
    }

    void Accept(object first) {
      NamedPipeServerStream pipe = (NamedPipeServerStream)first;
      while (true) {
        try {
          pipe.WaitForConnection();
        } catch (IOException) {
          NamedPipeServerStream broken = pipe;
          pipe = Listen(false);
          broken.Dispose();
          continue;
        }
        NamedPipeServerStream asked = pipe;
        // The next one waits before this one is answered: nobody finds the name free.
        pipe = Listen(false);
        Thread answering = new Thread(delegate() { Answer(asked); });
        answering.IsBackground = true;
        answering.Start();
      }
    }

    void Answer(NamedPipeServerStream pipe) {
      using (pipe) {
        Frames frames = new Frames(pipe);
        int code = 1;
        try {
          code = Do(pipe, frames);
        } catch (Exception e) {
          if (e is OutOfMemoryException) throw;
          frames.Write('2', e.Message + "\n");
        }
        if (!frames.Write('X', BitConverter.GetBytes(code), 4)) return;
        try {
          pipe.WaitForPipeDrain();
        } catch (IOException) { }
      }
    }

    int Do(NamedPipeServerStream pipe, Frames frames) {
      char kind;
      byte[] data;
      if (!frames.Read(out kind, out data) || kind != 'C') return 1;
      if (!IsOwners(pipe)) throw new Refusal("Only the account the bots work for starts them.");
      List<string> asked = new List<string>(Encoding.UTF8.GetString(data).Split('\0'));
      if (asked.Count < 5 || asked[0] != "1") throw new Refusal("The bots' account was set up by another version of Yunoo. Run yunoo protect again.");
      MemoryStream values = new MemoryStream();
      while (asked[2] == "1") {
        if (!frames.Read(out kind, out data) || kind != '5') return 1;
        if (data.Length == 0) break;
        values.Write(data, 0, data.Length);
      }
      string script = asked[4];
      List<string> args = asked.GetRange(Math.Min(6, asked.Count), Math.Max(0, asked.Count - 6));
      switch (script) {
        case "yunoo:stop": return Stop(args[0]);
        case "yunoo:used": return Used(frames);
        case "yunoo:opens": return Opens(args[0]);
        case "yunoo:writes": return Writes(frames, args);
        case "yunoo:read": return ReadFile(frames, args[0], args[1], long.Parse(args[2]), true);
        case "yunoo:read-named": return ReadFile(frames, null, args[0], long.Parse(args[1]), false);
      }
      git = Names.Git();
      string id = Guid.NewGuid().ToString("N");
      string files = Path.Combine(Names.Runs, id);
      SortedDictionary<string, string> variables = Variables(asked[1], asked[3]);
      string folder = Names.Home;
      int limit = 0;
      string program;
      try {
        if (script == "yunoo:try") {
          program = args[0];
          args = new List<string>(new string[] { "--version" });
          limit = 60;
        } else if (script.StartsWith("yunoo:")) {
          if (script == "yunoo:sign-in-state") {
            frames.Write('1', Stamp(args[0]) + "\n");
            args.RemoveAt(0);
            limit = 30;
          }
          bool isTurn = script == "yunoo:launch";
          if (!isTurn) {
            variables["BROWSER"] = "true";
            variables["DISABLE_AUTOUPDATER"] = "1";
          }
          Dictionary<string, string> given = Values(Encoding.UTF8.GetString(values.ToArray()));
          // A run's name, how it is held and the owner's own PATH come first, as on Linux.
          files = Path.Combine(Names.Runs, args[0]);
          foreach (string name in args[3].Split(' ')) {
            string value;
            if (given.TryGetValue("yunoo_env_" + name, out value)) variables[name] = value;
          }
          string cwd;
          if (given.TryGetValue("yunoo_cwd", out cwd)) folder = Path.GetFullPath(cwd);
          program = args[4];
          string token = Path.Combine(Names.Home, @".claude\yunoo-oauth-token");
          if (script != "yunoo:sign-in" && Path.GetFileName(program) == "claude.exe" && File.Exists(token))
            variables["CLAUDE_CODE_OAUTH_TOKEN"] = File.ReadAllText(token).Trim();
          string mark = "@yunoo-bot-file:" + args[0] + ":";
          args.RemoveRange(0, 5);
          for (int at = 0; at < args.Count; at++) {
            int found = args[at].LastIndexOf(mark, StringComparison.Ordinal);
            string slot = found < 0 ? "" : args[at].Substring(found + mark.Length);
            if (slot.Length != 1 || slot[0] < '1' || slot[0] > '9') continue;
            string value;
            given.TryGetValue("yunoo_file_" + slot, out value);
            Directory.CreateDirectory(files);
            File.WriteAllText(Path.Combine(files, slot), value ?? "", new UTF8Encoding(false));
            args[at] = args[at].Substring(0, found) + Path.Combine(files, slot);
          }
        } else {
          if (git == null) throw new Refusal("The bots need Git for Windows, installed for every account of this computer.");
          Directory.CreateDirectory(files);
          StringBuilder text = new StringBuilder("set --");
          foreach (string arg in args) text.Append(' ').Append("'" + arg.Replace("'", "'\\''") + "'");
          if (asked[2] == "1") {
            File.WriteAllBytes(Path.Combine(files, "values"), values.ToArray());
            text.Append("\nexec 5<\"$YUNOO_RUN_FILES/values\"");
          }
          variables["YUNOO_RUN_FILES"] = files.Replace('\\', '/');
          variables["PATH"] = git + @"\mingw64\bin;" + git + @"\clangarm64\bin;" + git + @"\usr\bin;" + variables["PATH"];
          File.WriteAllText(Path.Combine(files, "script"), text.Append('\n').Append(script).ToString(), new UTF8Encoding(false));
          program = Path.Combine(git, @"usr\bin\sh.exe");
          args = new List<string>(new string[] { files.Replace('\\', '/') + "/script" });
        }
        // The version itself, not the link to it: an update while it runs changes nothing for it.
        program = Real(program);
        BotRun run = BotRun.Start(asked[1], program, args, variables, folder);
        bool isOver = true;
        try {
          isOver = !Follow(run, pipe, frames, limit);
          return isOver ? 1 : run.Code();
        } finally {
          run.Leave(isOver);
        }
      } finally {
        Tree.Delete(files);
      }
    }

    /** Carries what a run reads and says until it ends; false when its time or its owner's side is over. */
    static bool Follow(BotRun run, NamedPipeServerStream pipe, Frames frames, int limit) {
      Thread feeding = new Thread(delegate() {
        char kind;
        byte[] data;
        try {
          while (frames.Read(out kind, out data) && data.Length > 0) if (kind == '0') run.Input.Write(data, 0, data.Length);
        } catch (IOException) {
        } catch (ObjectDisposedException) { }
        run.Input.Dispose();
      });
      feeding.IsBackground = true;
      feeding.Start();
      Raw[] from = new Raw[] { run.Output, run.Error };
      bool[] isBusy = new bool[2];
      Thread[] saying = new Thread[2];
      for (int each = 0; each < 2; each++) {
        int at = each;
        saying[at] = new Thread(delegate() {
          byte[] data = new byte[65536];
          try {
            while (true) {
              int read = from[at].Read(data, 0, data.Length);
              if (read <= 0) return;
              Volatile.Write(ref isBusy[at], true);
              if (!frames.Write(at == 0 ? '1' : '2', data, read)) return;
              Volatile.Write(ref isBusy[at], false);
            }
          } catch (ObjectDisposedException) { }
        });
        saying[at].IsBackground = true;
        saying[at].Start();
      }
      Stopwatch clock = Stopwatch.StartNew();
      while (!run.HasEnded(250)) {
        int ready;
        // Tells when the owner's side has gone, which ends the run.
        if (!Native.PeekNamedPipe(pipe.SafePipeHandle, IntPtr.Zero, 0, IntPtr.Zero, out ready, IntPtr.Zero)) return false;
        if (limit > 0 && clock.Elapsed.TotalSeconds > limit) return false;
      }
      // Only what it had said already: what it left running may keep these open.
      for (int at = 0; at < 2; at++) {
        while (!saying[at].Join(20)) {
          int left;
          if (!pipe.IsConnected) return false;
          if (Native.PeekNamedPipe(from[at].Handle, IntPtr.Zero, 0, IntPtr.Zero, out left, IntPtr.Zero) && left == 0 && !Volatile.Read(ref isBusy[at])) break;
        }
      }
      return true;
    }

    /** What a program of the bots' starts with: the machine's own variables and their folders. */
    SortedDictionary<string, string> Variables(string run, string settings) {
      SortedDictionary<string, string> all = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
      foreach (string name in new string[] { "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "PATH", "OS",
        "ProgramData", "ALLUSERSPROFILE", "PUBLIC", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles",
        "CommonProgramFiles(x86)", "CommonProgramW6432", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
        "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION" }) {
        string value = Environment.GetEnvironmentVariable(name);
        if (value != null) all[name] = value;
      }
      string home = Names.Home;
      string temporary = Path.Combine(home, "tmp");
      Directory.CreateDirectory(temporary);
      all["USERNAME"] = all["USER"] = all["LOGNAME"] = Names.Account;
      all["USERPROFILE"] = home;
      all["HOME"] = home.Replace('\\', '/');
      all["APPDATA"] = Path.Combine(home, @"AppData\Roaming");
      all["LOCALAPPDATA"] = Path.Combine(home, @"AppData\Local");
      Directory.CreateDirectory(all["APPDATA"]);
      Directory.CreateDirectory(all["LOCALAPPDATA"]);
      all["TEMP"] = all["TMP"] = temporary;
      LinkCodex(Path.Combine(home, ".codex"));
      // It would look in the account's Windows profile instead.
      all["GH_CONFIG_DIR"] = Path.Combine(home, @".config\gh");
      // Paths and arguments go to git as they are written, never turned into Windows ones.
      all["MSYS_NO_PATHCONV"] = "1";
      all["MSYS2_ARG_CONV_EXCL"] = "*";
      all["GCM_INTERACTIVE"] = "never";
      all["GIT_TERMINAL_PROMPT"] = "0";
      if (git != null) {
        all["CLAUDE_CODE_GIT_BASH_PATH"] = Path.Combine(git, @"bin\bash.exe");
        all["PATH"] = all["PATH"].TrimEnd(';') + ";" + Path.Combine(git, "cmd");
      }
      if (run != "") all["YUNOO_BOT_RUN"] = run;
      if (settings != "") {
        string file = Path.Combine(home, @".config\yunoo\gitconfig");
        string text = settings.Replace("@GIT@", (git ?? "").Replace('\\', '/'));
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        lock (Secrets) if (!File.Exists(file) || File.ReadAllText(file) != text) File.WriteAllText(file, text, new UTF8Encoding(false));
        all["GIT_CONFIG_SYSTEM"] = file.Replace('\\', '/');
      }
      return all;
    }

    /**
     * Codex, told where its folder is, asks for its true name, and stops without it: it is left to
     * look in the account's Windows profile, where a link leads to the one in the bots' home.
     */
    static void LinkCodex(string folder) {
      Directory.CreateDirectory(folder);
      string link = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
      lock (Secrets) {
        if (Tree.IsLink(link)) return;
        Tree.Delete(link);
        ProcessStartInfo make = new ProcessStartInfo("cmd.exe", "/d /c mklink /j \"" + link + "\" \"" + folder + "\"");
        make.UseShellExecute = false;
        make.CreateNoWindow = true;
        using (Process made = Process.Start(make)) made.WaitForExit(10000);
        if (!Tree.IsLink(link)) throw new Refusal("Could not link the bots' Codex folder.");
      }
    }

    /** The shell assignments the server writes: a name, then its value between single quotes. */
    static Dictionary<string, string> Values(string text) {
      Dictionary<string, string> all = new Dictionary<string, string>();
      int at = 0;
      while (at < text.Length) {
        int equals = text.IndexOf("='", at, StringComparison.Ordinal);
        if (equals < 0) break;
        string name = text.Substring(at, equals - at).Trim();
        StringBuilder value = new StringBuilder();
        at = equals + 2;
        while (true) {
          int end = text.IndexOf('\'', at);
          if (end < 0) throw new Refusal("The bot's settings don't read.");
          value.Append(text, at, end - at);
          at = end + 1;
          if (String.CompareOrdinal(text, at, "\\''", 0, 3) != 0) break;
          value.Append('\'');
          at += 3;
        }
        all[name] = value.ToString();
      }
      return all;
    }

    static string Stamp(string agent) {
      StringBuilder said = new StringBuilder();
      foreach (string secret in Secrets) {
        if (!secret.StartsWith("." + agent + "\\")) continue;
        FileInfo file = new FileInfo(Path.Combine(Names.Home, secret));
        if (file.Exists) said.Append(secret).Append(' ').Append(file.LastWriteTimeUtc.Ticks).Append(' ').Append(file.Length).Append(' ');
      }
      return said.ToString();
    }

    int Stop(string run) {
      if (run == "" || run.IndexOfAny(new char[] { '/', '\\' }) >= 0 || run.StartsWith(".")) return 2;
      BotRun.Stop(run);
      if (!Directory.Exists(Names.Runs)) return 0;
      List<string> alive = BotRun.Alive();
      foreach (string at in Directory.GetDirectories(Names.Runs)) {
        string name = Path.GetFileName(at);
        bool isOld = name.StartsWith("yunoo-bot-") && !alive.Contains(name) && Directory.GetLastWriteTimeUtc(at) < DateTime.UtcNow.AddMinutes(-1);
        if (name.StartsWith(run, StringComparison.Ordinal) || isOld) Tree.Delete(at);
      }
      return 0;
    }

    /** The programs in the agents' folder that run now. */
    static int Used(Frames frames) {
      foreach (Process process in Process.GetProcesses()) {
        using (process) {
          try {
            string program = process.MainModule.FileName;
            if (program.StartsWith(Names.Agents + "\\", StringComparison.OrdinalIgnoreCase)) frames.Write('1', program + "\n");
          } catch (Win32Exception) {
          } catch (InvalidOperationException) { }
        }
      }
      return 0;
    }

    static int Opens(string at) {
      using (SafeFileHandle found = Native.CreateFileW(at, 0x80000000, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (!found.IsInvalid) return 0;
      }
      return 1;
    }

    enum Reach { None, Closed, Open }
    /**
     * Whether one of the ways to change what is at a path opens: a link itself, or what it leads to.
     * Closed is only what Windows refuses for want of a right; it stops at an answer that isn't one.
     */
    static Reach ToWrite(string at) {
      bool isItself = true;
      foreach (uint kind in new uint[] { 0x02200000, 0x02000000 }) {
        // Writing in it, adding to it, deleting what it holds or itself, its attributes, or taking those rights.
        foreach (uint right in new uint[] { 0x2, 0x4, 0x40, 0x100, 0x10000, 0x40000, 0x80000 })
          using (SafeFileHandle found = Native.CreateFileW(at, right, 7, IntPtr.Zero, 3, kind, IntPtr.Zero)) {
            if (!found.IsInvalid) return Reach.Open;
            int why = Marshal.GetLastWin32Error();
            // In use by another program, it is open to them all the same.
            if (why == 32) return Reach.Open;
            if (why == 2 && isItself) return Reach.None;
            if (why != 5) throw new Win32Exception(why);
          }
        isItself = false;
      }
      return Reach.Closed;
    }
    static bool CanEnter(string folder) {
      using (SafeFileHandle found = Native.CreateFileW(folder, 0x20, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (found.IsInvalid && Marshal.GetLastWin32Error() != 5) throw Native.Last("Could not look at " + folder);
        return !found.IsInvalid;
      }
    }
    /** The folders come in pairs: as the owner names one, then as OnThisComputer does. */
    static int Writes(Frames frames, List<string> folders) {
      for (int each = 0; each + 1 < folders.Count; each += 2) {
        string there = folders[each + 1];
        List<string> names = new List<string>(Names.GitSettings);
        for (int at = 0; at < names.Count; at++) {
          string file = names[at] == "" ? there : there + "\\" + names[at];
          Reach reach = ToWrite(file);
          if (reach == Reach.Open) {
            frames.Write('1', Path.Combine(folders[each], names[at]) + "\n");
            return 3;
          }
          if (names[at] == "" && reach == Reach.None) throw new Refusal("Could not find " + folders[each]);
          // Hooks they can't list are looked at no less: that fails here, and nothing is said closed.
          if (names[at] == "hooks" && reach == Reach.Closed && CanEnter(file))
            foreach (string hook in Directory.GetFileSystemEntries(file)) names.Add("hooks\\" + Path.GetFileName(hook));
        }
      }
      return 0;
    }

    static string Real(SafeFileHandle file) {
      string real = Tree.Opened(file);
      if (real.IndexOf('~') >= 0) {
        // One of its names may be the short form of another.
        StringBuilder name = new StringBuilder(32768);
        int size = Native.GetLongPathNameW(real, name, name.Capacity);
        if (size <= 0 || size >= name.Capacity) throw Native.Last("Could not look at a file");
        real = name.ToString();
      }
      return real.StartsWith(@"\\?\UNC\") ? @"\\" + real.Substring(8) : real.StartsWith(@"\\?\") ? real.Substring(4) : real;
    }
    static string Real(string at) {
      using (SafeFileHandle file = Native.CreateFileW(at, 0x80, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (file.IsInvalid) throw Native.Last("Could not find " + at);
        return Real(file);
      }
    }
    static bool Within(string at, string folder) {
      return at.Equals(folder, StringComparison.OrdinalIgnoreCase) || at.StartsWith(folder.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
    }

    /** What the shell scripts of the same names do on Linux, on the file once it is open. */
    static int ReadFile(Frames frames, string root, string named, long most, bool withSize) {
      string at = root == null ? named : Path.Combine(root, named);
      using (SafeFileHandle handle = Native.CreateFileW(at, 0x80000000, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (handle.IsInvalid) {
          int why = Marshal.GetLastWin32Error();
          if (why == 2 || why == 3) return 3;
          throw new Win32Exception(why);
        }
        string file = Real(handle);
        if (root != null && !Within(file, Real(root))) return 4;
        string home = Real(Names.Home);
        if (file.StartsWith(home + "\\.", StringComparison.OrdinalIgnoreCase)) return 4;
        if (Native.GetFileType(handle) != 1 || Directory.Exists(at)) return 5;
        Native.FileFacts facts, secret;
        if (!Native.GetFileInformationByHandle(handle, out facts)) throw Native.Last("Could not look at " + named);
        foreach (string other in Secrets) {
          using (SafeFileHandle one = Native.CreateFileW(Path.Combine(home, other), 0x80, 7, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
            if (!one.IsInvalid && Native.GetFileInformationByHandle(one, out secret) && secret.volume == facts.volume &&
              secret.indexHigh == facts.indexHigh && secret.indexLow == facts.indexLow) return 4;
          }
        }
        using (FileStream reading = new FileStream(handle, FileAccess.Read)) {
          if (withSize) frames.Write('1', reading.Length + "\n");
          byte[] data = new byte[65536];
          while (most > 0) {
            int read = reading.Read(data, 0, (int)Math.Min(most, data.Length));
            if (read <= 0) break;
            if (!frames.Write('1', data, read)) return 1;
            most -= read;
          }
        }
        return 0;
      }
    }
  }

  /** The administrator step. It changes only what protection makes, never a file of the owner's. */
  class Admin {
    readonly StreamReader reader;
    readonly StreamWriter writer;
    readonly Stack<ThreadStart> undo = new Stack<ThreadStart>();
    readonly SecurityIdentifier owner;
    readonly string ownerName;

    Admin(NamedPipeClientStream pipe, string owner, string ownerName) {
      reader = new StreamReader(pipe, new UTF8Encoding(false));
      writer = new StreamWriter(pipe, new UTF8Encoding(false));
      writer.AutoFlush = true;
      this.owner = new SecurityIdentifier(owner);
      this.ownerName = ownerName;
    }

    void Say(string what, string text) {
      foreach (string line in text.Replace("\r", "").Split('\n')) writer.WriteLine(what + " " + line);
    }
    /** Tells the owner's side where this is, and waits for its word. */
    bool Ask(string where) {
      try {
        writer.WriteLine("ask " + where);
        return reader.ReadLine() == "go";
      } catch (IOException) {
        return false;
      }
    }

    /** admin <pipe> <on|off> <owner's sid> <owner's name> <the program's hash|delete|-> */
    public static int Begin(string[] args) {
      using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", args[1], PipeDirection.InOut, PipeOptions.None, TokenImpersonationLevel.Anonymous)) {
        pipe.Connect(30000);
        Admin admin = new Admin(pipe, args[3], args[4]);
        int code = 1;
        try {
          foreach (string name in new string[] { "SeDebugPrivilege", "SeTakeOwnershipPrivilege", "SeRestorePrivilege", "SeBackupPrivilege" }) Native.Privilege(name, false);
          // Held while protection changes; the system lets go of it whatever happens to this step.
          using (new FileStream(Path.Combine(Names.Root, "lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
            if (args[2] == "on") admin.On(args[5]);
            else admin.Off(args[5] == "delete");
          }
          code = 0;
        } catch (Exception e) {
          admin.Undo();
          string why = e is Refusal ? e.Message
            : e is IOException && (Marshal.GetHRForException(e) & 0xFFFF) == 32 ? "Protection is changing from another command: try again when it ends."
            : e.GetType().Name + ": " + e.Message;
          try { admin.Say("err", why); } catch (IOException) { }
        }
        try { admin.writer.WriteLine("end " + code); pipe.WaitForPipeDrain(); } catch (IOException) { }
        return code;
      }
    }

    void Undo() {
      while (undo.Count > 0) {
        try { undo.Pop()(); } catch (Exception e) {
          try { Say("err", e.Message); } catch (IOException) { }
        }
      }
    }

    static string[] OwnerNoted() { return File.Exists(Names.Owner) ? File.ReadAllText(Names.Owner).Split('\n') : new string[0]; }

    static DirectorySecurity Rights(SecurityIdentifier full, SecurityIdentifier reads, SecurityIdentifier enters) {
      DirectorySecurity rights = new DirectorySecurity();
      SecurityIdentifier administrators = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
      InheritanceFlags down = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
      rights.SetAccessRuleProtection(true, false);
      rights.SetOwner(administrators);
      foreach (SecurityIdentifier who in new SecurityIdentifier[] { new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), administrators, full })
        if (who != null) rights.AddAccessRule(new FileSystemAccessRule(who, FileSystemRights.FullControl, down, PropagationFlags.None, AccessControlType.Allow));
      if (reads != null) rights.AddAccessRule(new FileSystemAccessRule(reads, FileSystemRights.ReadAndExecute, down, PropagationFlags.None, AccessControlType.Allow));
      if (enters != null) rights.AddAccessRule(new FileSystemAccessRule(enters, FileSystemRights.ReadAndExecute, AccessControlType.Allow));
      return rights;
    }
    /** A folder with these rights from its first moment, or given them if it is there. */
    void Folder(string at, DirectorySecurity rights) {
      if (Tree.Exists(at)) {
        using (Tree.Hold(at)) Directory.SetAccessControl(at, rights);
        return;
      }
      undo.Push(delegate() { Tree.Delete(at); });
      Directory.CreateDirectory(at, rights);
    }

    static string AccountComment() {
      IntPtr info;
      if (Native.NetUserGetInfo(null, Names.Account, 1, out info) != 0) return null;
      try {
        return ((Native.UserInfo1)Marshal.PtrToStructure(info, typeof(Native.UserInfo1))).comment ?? "";
      } finally {
        Native.NetApiBufferFree(info);
      }
    }
    static void Check(int code, string what) {
      if (code != 0) throw new Refusal(what + ": " + new Win32Exception(code).Message);
    }
    /** Nobody ever sees it: Windows keeps it for the service. */
    static string NewPassword() {
      byte[] random = new byte[36];
      using (RandomNumberGenerator source = RandomNumberGenerator.Create()) source.GetBytes(random);
      return Convert.ToBase64String(random) + "aA1!";
    }

    static void AccountRights(SecurityIdentifier sid, string[] rights) {
      Native.LsaAttributes attributes = new Native.LsaAttributes();
      IntPtr policy;
      Check(Native.LsaNtStatusToWinError(Native.LsaOpenPolicy(IntPtr.Zero, ref attributes, 0x810, out policy)), "Could not open this computer's security settings");
      byte[] account = new byte[sid.BinaryLength];
      sid.GetBinaryForm(account, 0);
      List<IntPtr> buffers = new List<IntPtr>();
      try {
        if (rights == null) {
          int removed = Native.LsaNtStatusToWinError(Native.LsaRemoveAccountRights(policy, account, true, IntPtr.Zero, 0));
          if (removed != 2) Check(removed, "Could not take back what " + Names.Account + " may do");
          return;
        }
        Native.LsaString[] named = new Native.LsaString[rights.Length];
        for (int at = 0; at < rights.Length; at++) {
          named[at].buffer = Marshal.StringToHGlobalUni(rights[at]);
          named[at].length = (ushort)(rights[at].Length * 2);
          named[at].maximumLength = (ushort)(rights[at].Length * 2 + 2);
          buffers.Add(named[at].buffer);
        }
        Check(Native.LsaNtStatusToWinError(Native.LsaAddAccountRights(policy, account, named, named.Length)), "Could not set what " + Names.Account + " may do");
      } finally {
        foreach (IntPtr buffer in buffers) Marshal.FreeHGlobal(buffer);
        Native.LsaClose(policy);
      }
    }
    static void Hide(bool hidden) {
      using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)) {
        if (hidden) {
          using (RegistryKey key = machine.CreateSubKey(Names.HiddenKey)) key.SetValue(Names.Account, 0, RegistryValueKind.DWord);
        } else {
          using (RegistryKey key = machine.OpenSubKey(Names.HiddenKey, true)) if (key != null) key.DeleteValue(Names.Account, false);
        }
      }
    }

    static IntPtr OpenService(IntPtr manager) { return Native.OpenServiceW(manager, Names.Account, 0xF01FF); }
    static IntPtr Manager() {
      IntPtr manager = Native.OpenSCManagerW(null, null, 0xF003F);
      if (manager == IntPtr.Zero) throw Native.Last("Could not open this computer's services");
      return manager;
    }
    static void StopService() {
      using (ServiceController service = new ServiceController(Names.Account)) {
        try {
          if (service.Status == ServiceControllerStatus.Stopped) return;
          if (service.CanStop) service.Stop();
          service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(15));
        } catch (InvalidOperationException) {
        } catch (System.ServiceProcess.TimeoutException) { }
      }
    }
    static void DeleteService() {
      IntPtr manager = Manager();
      IntPtr service = OpenService(manager);
      try {
        if (service == IntPtr.Zero) return;
        if (!Native.DeleteService(service) && Marshal.GetLastWin32Error() != 1072) throw Native.Last("Could not remove the bots' service");
      } finally {
        if (service != IntPtr.Zero) Native.CloseServiceHandle(service);
        Native.CloseServiceHandle(manager);
      }
    }
    static void StartService() {
      using (ServiceController service = new ServiceController(Names.Account)) {
        if (service.Status != ServiceControllerStatus.Running) {
          if (service.Status != ServiceControllerStatus.StartPending) service.Start();
          service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(60));
        }
      }
    }

    /** Ends every process of the account until none is left: one could start another meanwhile. */
    static void KillAll(SecurityIdentifier sid) {
      for (int attempt = 0; attempt < 100; attempt++) {
        int left = 0;
        foreach (Process process in Process.GetProcesses()) {
          int id = process.Id;
          process.Dispose();
          IntPtr handle = Native.OpenProcess(0x101001, false, id);
          if (handle == IntPtr.Zero) continue;
          try {
            if (!sid.Equals(UserOf(handle))) continue;
            if (Native.WaitForSingleObject(handle, 0) == 0) continue;
            left++;
            Native.TerminateProcess(handle, 1);
            Native.WaitForSingleObject(handle, 1000);
          } finally {
            Native.CloseHandle(handle);
          }
        }
        if (left == 0) return;
      }
      throw new Refusal("Windows doesn't stop what runs as the bots: try again.");
    }
    public static SecurityIdentifier UserOf(IntPtr process) {
      IntPtr token;
      if (!Native.OpenProcessToken(process, 8, out token)) return null;
      IntPtr info = Marshal.AllocHGlobal(512);
      try {
        int needed;
        return Native.GetTokenInformation(token, 1, info, 512, out needed) ? new SecurityIdentifier(Marshal.ReadIntPtr(info)) : null;
      } finally {
        Marshal.FreeHGlobal(info);
        Native.CloseHandle(token);
      }
    }

    /**
     * Closes what Windows still holds of the registry of an account that has nothing left running:
     * its profile service can keep a service account's open until the computer restarts.
     */
    static void Unload(string hive) {
      Native.LsaString name = new Native.LsaString();
      string text = @"\REGISTRY\USER\" + hive;
      name.buffer = Marshal.StringToHGlobalUni(text);
      name.length = (ushort)(text.Length * 2);
      name.maximumLength = (ushort)(text.Length * 2 + 2);
      IntPtr named = Marshal.AllocHGlobal(Marshal.SizeOf(name));
      try {
        Marshal.StructureToPtr(name, named, false);
        Native.LsaAttributes key = new Native.LsaAttributes();
        key.length = Marshal.SizeOf(key);
        key.objectName = named;
        // The case of a name doesn't count.
        key.attributes = 0x40;
        Native.NtUnloadKey2(ref key, 1);
      } finally {
        Marshal.FreeHGlobal(named);
        Marshal.FreeHGlobal(name.buffer);
      }
    }

    void RemoveAccount() {
      StopService();
      SecurityIdentifier sid = AccountComment() == Names.Comment ? Names.AccountSid() : null;
      if (sid != null) KillAll(sid);
      DeleteService();
      if (sid != null) {
        string profile = null;
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey key = machine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\" + sid.Value))
          if (key != null) profile = key.GetValue("ProfileImagePath") as string;
        if (profile != null) {
          // Windows lets go of it a moment after the last process.
          for (int attempt = 0; ; attempt++) {
            if (attempt >= 20)
              foreach (string hive in new string[] { sid.Value + "_Classes", sid.Value }) Unload(hive);
            if (Native.DeleteProfileW(sid.Value, null, null) || Marshal.GetLastWin32Error() == 2) break;
            if (attempt == 40) throw Native.Last("Could not remove " + profile);
            Thread.Sleep(250);
          }
          if (Path.GetFileName(profile).StartsWith(Names.Account, StringComparison.OrdinalIgnoreCase)) Tree.Delete(profile);
        }
        AccountRights(sid, null);
      }
      if (sid != null) Check(Native.NetUserDel(null, Names.Account), "Could not remove the account " + Names.Account);
      Hide(false);
    }

    void On(string version) {
      string[] noted = OwnerNoted();
      bool isNew = AccountComment() == null;
      if (noted.Length > 1 && noted[0] != owner.Value)
        throw new Refusal(isNew
          ? Names.Home + " holds the files kept from " + noted[1] + "'s bots. As that account, erase them with yunoo protect --off --delete, then try again."
          : "Protection is on for " + noted[1] + " on this computer. Turn it off first, as that account.");
      if (!isNew && AccountComment() != Names.Comment)
        throw new Refusal("This computer has an account named " + Names.Account + " that Yunoo didn't make. Remove or rename it, then try again.");
      if (Names.Git() == null) throw new Refusal("The bots need Git for Windows, installed for every account of this computer. Install it so, then try again.");
      if (!Ask("allowed")) throw new Refusal("Given up before anything changed.");

      string password = null;
      if (isNew) {
        Native.UserInfo1 user = new Native.UserInfo1();
        user.name = Names.Account;
        user.password = password = NewPassword();
        user.privilege = 1;
        user.comment = Names.Comment;
        // A normal account whose password never ends, and which can't change it.
        user.flags = 0x1 | 0x40 | 0x200 | 0x10000;
        int wrong;
        // What an earlier account of that name left goes with it, whatever step fails.
        undo.Push(RemoveAccount);
        Check(Native.NetUserAdd(null, 1, ref user, out wrong), "Could not create the account " + Names.Account);
      }
      Hide(true);
      SecurityIdentifier bots = Names.AccountSid();
      if (bots == null) throw new Refusal("Could not find the account " + Names.Account + ".");
      AccountRights(bots, new string[] { "SeServiceLogonRight", "SeDenyInteractiveLogonRight", "SeDenyRemoteInteractiveLogonRight", "SeDenyNetworkLogonRight", "SeDenyBatchLogonRight" });

      Folder(Names.Home, Rights(bots, null, null));
      string earlier = noted.Length > 2 ? noted[2] : "";
      if (noted.Length > 0 && earlier != bots.Value) {
        StopService();
        KillAll(bots);
        Tree.HandDown(Names.Home, earlier == "" ? bots : new SecurityIdentifier(earlier));
      }
      Folder(Path.Combine(Names.Home, "work"), Rights(bots, null, null));
      Folder(Names.Given, Rights(owner, bots, null));
      Folder(Names.Agents, Rights(owner, bots, null));
      if (noted.Length == 0) undo.Push(delegate() { File.Delete(Names.Owner); });
      File.WriteAllText(Names.Owner, owner.Value + "\n" + ownerName + "\n" + bots.Value);

      IntPtr manager = Manager();
      IntPtr service = OpenService(manager);
      try {
        string line = "\"" + Names.Program + "\" service " + owner.Value;
        string versionFile = Path.Combine(Names.Programs, "version");
        if (!File.Exists(Names.Program) || !File.Exists(versionFile) || File.ReadAllText(versionFile) != version) {
          if (service != IntPtr.Zero) StopService();
          File.Delete(versionFile);
          for (int attempt = 0; ; attempt++) {
            try {
              File.Copy(Process.GetCurrentProcess().MainModule.FileName, Names.Program, true);
              break;
            } catch (IOException) {
              if (attempt == 20) throw;
              Thread.Sleep(250);
            }
          }
          File.WriteAllText(versionFile, version);
        }
        if (service == IntPtr.Zero) {
          if (password == null) password = ResetPassword();
          if (!isNew) undo.Push(delegate() { StopService(); DeleteService(); });
          service = Native.CreateServiceW(manager, Names.Account, "Yunoo bots", 0xF01FF, 0x10, 2, 1, line, null, IntPtr.Zero, null, ".\\" + Names.Account, password);
          if (service == IntPtr.Zero)
            throw Marshal.GetLastWin32Error() == 1072
              ? new Refusal("Windows is still removing the bots' earlier service. Restart this computer, then try again.")
              : Native.Last("Could not create the bots' service");
        }
        Configure(service);
        try {
          StartService();
        } catch (InvalidOperationException) {
          // A password Windows lost or that was changed: it gets another one, once.
          password = ResetPassword();
          if (!Native.ChangeServiceConfigW(service, 0xFFFFFFFF, 2, 0xFFFFFFFF, line, null, IntPtr.Zero, null, ".\\" + Names.Account, password, null)) throw Native.Last("Could not set up the bots' service");
          try {
            StartService();
          } catch (InvalidOperationException e) {
            throw new Refusal("Windows doesn't start the bots' service: " + (e.InnerException ?? e).Message);
          }
        }
      } finally {
        password = null;
        if (service != IntPtr.Zero) Native.CloseServiceHandle(service);
        Native.CloseServiceHandle(manager);
      }
      // From here the owner's side tries the bots' agents, and says whether protection goes on.
      if (!Ask("ready")) throw new Refusal("");
      undo.Clear();
      Say("out", "systemd=no");
    }

    static string ResetPassword() {
      Native.UserPassword one = new Native.UserPassword();
      one.password = NewPassword();
      int wrong;
      Check(Native.NetUserSetInfo(null, Names.Account, 1003, ref one, out wrong), "Could not set up the account " + Names.Account);
      return one.password;
    }

    static void Configure(IntPtr service) {
      IntPtr about = Marshal.StringToHGlobalUni("Runs Yunoo's protected bots under an account of their own.");
      // The one right it is left with, which it gives up as it starts.
      IntPtr rights = Marshal.StringToHGlobalUni("SeChangeNotifyPrivilege\0\0");
      IntPtr again = Marshal.AllocHGlobal(8);
      try {
        Marshal.WriteInt32(again, 0, 1);
        Marshal.WriteInt32(again, 4, 1000);
        Native.Actions actions = new Native.Actions();
        actions.resetPeriod = 60;
        actions.count = 1;
        actions.actions = again;
        if (!Native.ChangeServiceConfig2W(service, 1, ref about) || !Native.ChangeServiceConfig2W(service, 6, ref rights) || !Native.ChangeServiceConfig2W(service, 2, ref actions))
          throw Native.Last("Could not set up the bots' service");
      } finally {
        Marshal.FreeHGlobal(about);
        Marshal.FreeHGlobal(rights);
        Marshal.FreeHGlobal(again);
      }
    }

    void Off(bool erase) {
      string[] noted = OwnerNoted();
      if (noted.Length > 1 && noted[0] != owner.Value) throw new Refusal("Protection is on for " + noted[1] + " on this computer. Turn it off as that account.");
      if (!Ask("allowed")) throw new Refusal("Given up before anything changed.");
      RemoveAccount();
      Tree.Delete(Names.Agents);
      // Where a chat still to bring back belongs stays noted, for the owner alone.
      bool isGiven = Ask("given");
      if (isGiven) Tree.Delete(Names.Given);
      if (erase && !isGiven) throw new Refusal("Protection is off, but not everything was brought back: the bots' files are kept in " + Names.Home + ".");
      if (erase) {
        Tree.Delete(Names.Home);
        File.Delete(Names.Owner);
      }
    }
  }

  static class Program {
    static int Main(string[] args) {
      if (args.Length == 0) return 2;
      if (args[0] == "service") {
        ServiceBase.Run(new Service(args[1]));
        return 0;
      }
      if (args[0] == "admin") return Admin.Begin(args);
      if (args[0] == "run") {
        string[] rest = new string[args.Length - 1];
        Array.Copy(args, 1, rest, 0, rest.Length);
        return Client.Begin(rest);
      }
      return 2;
    }
  }
}
`;
