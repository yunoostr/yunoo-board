// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- plain node, around the real command.
/**
 * What scripts/protect-trial/mac-cli.sh checks on a throwaway Mac, on GitHub's throwaway Windows:
 * the real `yunoo protect` command and the server's own code, from an account that is an
 * administrator there, so Windows asks nobody. Run from the checkout, with its dependencies
 * installed.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { BOT_GITCONFIG, BOTS_AGENTS, BOTS_HOME, WIN_CHATS_SCRIPT } from "../src/protect/scripts.ts";
import { WIN_PROGRAM_FILE, WIN_ROOT, winAsBots } from "../src/protect/winLaunch.ts";

const TRIAL = "YUNOO_PROTECT_WINDOWS_TRIAL";
const home = NodeOS.homedir();
const yunooHome = NodePath.join(home, ".yunoo");
const state = NodePath.join(yunooHome, "userdata", "protect.json");
const claude = NodePath.join(BOTS_AGENTS, "claude");

let failed = 0;
let out = "";
const check = (what: string, holds: () => boolean) => {
  let isHeld = false;
  try {
    isHeld = holds();
  } catch (error) {
    out += `\n${String(error)}`;
  }
  console.log(`${isHeld ? "PASS" : "FAIL"} ${what}`);
  if (isHeld) return;
  failed++;
  console.log(out.trim().split("\n").slice(-25).join("\n").replace(/^/gm, "  "));
};
const run = (command: string, args: ReadonlyArray<string>) => {
  const said = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    input: "",
    timeout: 300_000,
  });
  out = `${said.stdout}${said.stderr}${said.error ?? ""}`;
  return said.status === 0;
};
const yunoo = (...args: ReadonlyArray<string>) =>
  run(process.execPath, ["apps/server/src/bin.ts", "protect", ...args]);
const serverArgs = (mode: string, args: ReadonlyArray<string>) => [
  "apps/server/scripts/protect-trial-server.ts",
  mode,
  yunooHome,
  ...args,
];
const server = (mode: string, ...args: ReadonlyArray<string>) =>
  run(process.execPath, serverArgs(mode, args));
const bots = (script: string) => {
  const { command, args } = winAsBots(script, [], BOT_GITCONFIG);
  return run(command, args);
};
const git = (folder: string, ...args: ReadonlyArray<string>) =>
  run("git", ["-C", folder, "-c", "user.name=o", "-c", "user.email=o@example.invalid", ...args]);
const says = (what: RegExp) => what.test(out);
const ok = () => /^ok (.+?)\r?$/m.exec(out)?.[1] ?? "";
const accountExists = () =>
  NodeChildProcess.spawnSync("net.exe", ["user", "yunoo-bots"]).status === 0;
const isNothingLeft = () => !accountExists() && !NodeFS.existsSync(WIN_ROOT);
const current = () => NodePath.basename(NodeFS.readlinkSync(NodePath.join(claude, "current")));
const point = (version: string) => {
  NodeFS.rmSync(NodePath.join(claude, "current"), { force: true, recursive: false });
  NodeFS.symlinkSync(NodePath.join(claude, version), NodePath.join(claude, "current"), "junction");
};

check("people are told protection isn't available on Windows yet, and nothing changes", () => {
  yunoo();
  return says(/isn't available on Windows yet/) && isNothingLeft() && !NodeFS.existsSync(state);
});
check("the app offers it no more than the command does", () => {
  server("window");
  return says(/unavailable|failed|BotProtectionError/) && isNothingLeft();
});
check("nor is there anything to turn off", () => {
  yunoo("--off");
  return says(/isn't available on Windows yet/);
});

process.env[TRIAL] = "1";
// The agents themselves, from their publishers.
check("in the trial, the command turns it on", () => {
  yunoo();
  return says(/Protection is on/) && accountExists() && NodeFS.existsSync(state);
});
check("it leaves no download behind", () => {
  out = NodeFS.readdirSync(NodeOS.tmpdir()).join("\n");
  return !says(/^yunoo-(agents|protect|chats)-/m);
});
check("the bots have a Claude Code of their own, signed in nowhere", () => {
  bots(`"${BOTS_AGENTS}/claude/current/claude.exe" auth status --json`);
  return says(/"loggedIn": *false/);
});
check("and a Codex of their own, signed in nowhere", () => {
  bots(`"${BOTS_AGENTS}/codex/current/bin/codex.exe" login status`);
  return says(/not logged in/i);
});
check("status says the person can start bots, their agents and sign-ins", () => {
  yunoo("status");
  return (
    says(/This account can start them/) &&
    says(/agents: Claude Code [0-9.]+, Codex [0-9.]+\.\r?$/m) &&
    says(/Claude Code not connected, Codex not connected/)
  );
});
check("the server brings the bots a newer Claude Code by itself", () => {
  const newest = current();
  NodeFS.cpSync(NodePath.join(claude, newest), NodePath.join(claude, "0.0.1"), { recursive: true });
  point("0.0.1");
  NodeFS.rmSync(NodePath.join(claude, newest), { recursive: true });
  server("agents");
  const isNewer = current() === newest;
  bots(`"${BOTS_AGENTS}/claude/current/claude.exe" --version`);
  return isNewer && says(/Claude Code/);
});

// Stand-ins from here: Claude Code's says which account it runs as, where and with what, changes a
// file as an agent would, and reads each file it is given, which it must not change.
const source = NodePath.join(NodeFS.mkdtempSync(NodePath.join(home, "agent-")), "agent.cs");
NodeFS.writeFileSync(
  source,
  `using System; using System.Collections; using System.IO;
class Agent {
  static void Main(string[] args) {
    if (args.Length > 0 && (args[0] == "auth" || args[0] == "--version")) return;
    Console.WriteLine("account=" + Environment.UserName + " folder=" + Directory.GetCurrentDirectory().Replace('\\\\', '/'));
    foreach (DictionaryEntry one in Environment.GetEnvironmentVariables()) Console.WriteLine("variable=" + one.Key);
    try { File.WriteAllText("agent.txt", "agent-work"); } catch (Exception error) { Console.WriteLine(error.Message); }
    foreach (string file in args) {
      try {
        Console.WriteLine(File.ReadAllText(file));
        File.AppendAllText(file, "changed");
        Console.WriteLine("wrote " + file);
      } catch (Exception error) { Console.WriteLine(error.GetType().Name); }
    }
  }
}`,
);
check("a stand-in takes the agent's place", () => {
  NodeFS.mkdirSync(NodePath.join(claude, "99.0.0"));
  const isMade = run("C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe", [
    "/nologo",
    `/out:${NodePath.join(claude, "99.0.0", "claude.exe")}`,
    source,
  ]);
  point("99.0.0");
  return isMade;
});

const repo = NodePath.join(home, "Documents", "trial-repo");
NodeFS.mkdirSync(repo, { recursive: true });
run("git", ["init", "-q", "-b", "main", repo]);
NodeFS.writeFileSync(NodePath.join(repo, "file.txt"), "one\n");
git(repo, "add", ".");
git(repo, "commit", "-qm", "one");
NodeFS.writeFileSync(NodePath.join(repo, "untracked.txt"), "mine\n");
const sums = () => {
  const hash = NodeCrypto.createHash("sha256");
  const names = NodeFS.readdirSync(repo, { recursive: true, encoding: "utf8" });
  for (const name of names.toSorted()) {
    const file = NodePath.join(repo, name);
    hash.update(name);
    if (NodeFS.statSync(file).isFile()) hash.update(NodeFS.readFileSync(file));
    run("icacls.exe", [file]);
    hash.update(out);
  }
  return hash.digest("hex");
};
const before = sums();
let tree = "";
check(
  "a task in a project in Documents starts in the bots' copy, its agent there as the bots",
  () => {
    process.env.TRIAL_SECRET = "leak";
    server("task", repo);
    tree = ok().replaceAll("\\", "/");
    return (
      tree !== "" &&
      out
        .replaceAll("\r", "")
        .toLowerCase()
        .includes(`account=yunoo-bots folder=${tree}\n`.toLowerCase())
    );
  },
);
check("the agent gets Yunoo's variables and none of the person's", () => {
  return says(/=TRIAL_SET_BY_YUNOO/) && !says(/=(RUNNER_|GITHUB_|TRIAL_SECRET)/);
});
check("its change shows in a status Yunoo runs there", () => {
  server("git", tree, "status", "--porcelain");
  return says(/^exit 0/) && says(/agent\.txt/);
});
check("and the project hasn't changed", () => {
  return sums() === before && !NodeFS.existsSync(NodePath.join(repo, "agent.txt"));
});

// Git that Yunoo runs in the bots' folders runs as them: settings there that start a program never
// start it as the person. Each start notes who ran it.
const who = "C:\\trial-who";
NodeFS.mkdirSync(who);
run("icacls.exe", [who, "/grant", "*S-1-5-32-545:(OI)(CI)M"]);
const noted = () => {
  const names = NodeFS.readdirSync(who).map((name) =>
    NodeFS.readFileSync(NodePath.join(who, name), "utf8").trim(),
  );
  out += `\nran as: ${names.join(", ")}`;
  for (const name of NodeFS.readdirSync(who)) NodeFS.rmSync(NodePath.join(who, name));
  return [...new Set(names)].join();
};
const HOOK = `#!/bin/sh\\nid -un >"$(mktemp /c/trial-who/XXXXXX)"\\n`;
// Git takes Windows' own paths.
const HOOKS = `hooks=$(cygpath -m ~/hooks)`;
const copy = `${tree.split("-tasks/")[0]}.git`;
check("a bot can name programs in its own copy's settings", () =>
  bots(
    `mkdir -p ~/hooks && printf '${HOOK}' >~/hooks/who && cp ~/hooks/who ~/hooks/pre-commit && ${HOOKS} && git -C "${copy}" config core.hooksPath "$hooks" && git -C "${copy}" config core.fsmonitor "$hooks/who"`,
  ),
);
const COMMIT = ["-c", "user.name=o", "-c", "user.email=o@example.invalid", "commit", "-q"];
check("git in the bots' folders starts their programs as the bots only", () => {
  server("git", tree, "status", "--porcelain");
  const status = noted();
  server("git", tree, ...COMMIT, "--allow-empty", "-m", "bot");
  return status === "yunoo-bots" && noted() === "yunoo-bots";
});
check("under other ways to write the same path too", () => {
  server("git", tree.toUpperCase(), "status", "--porcelain");
  const upper = noted();
  const link = NodePath.join(home, "link-to-bots");
  NodeFS.symlinkSync(tree, link, "junction");
  server("git", link, "status", "--porcelain");
  // They may not reach a link in the person's home: then nothing starts.
  return upper === "yunoo-bots" && ["yunoo-bots", ""].includes(noted());
});
check("a folder a bot made outside its home is refused, and starts nothing", () => {
  bots(
    `git init -q C:/trial-who-repo && ${HOOKS} && git -C C:/trial-who-repo config core.fsmonitor "$hooks/who"`,
  );
  noted();
  server("git", "C:\\trial-who-repo", "status", "--porcelain");
  return says(/^failed .*belongs to the protected/) && noted() === "";
});
/** The commands that a refusal of git in `folder` gives, for the person to close it. */
const closing = (folder: string, ...args: ReadonlyArray<string>) => {
  server("git", folder, ...(args.length === 0 ? ["status", "--porcelain"] : args));
  const found = /or close it to other accounts with (.+)\r?\nand then (.+?)\r?$/m.exec(out);
  return says(/^failed .*can write/) && found !== null ? found.slice(1) : [];
};
const EVERYONE = "*S-1-5-11:(OI)(CI)M";
const close = (commands: ReadonlyArray<string>) => {
  for (const each of commands) {
    NodeChildProcess.spawnSync(each, { shell: true, stdio: "ignore" });
  }
};
check("a project of the person's that bots can write is refused, with what closes it", () => {
  const open = "C:\\trial-open";
  run("git", ["init", "-q", open]);
  run("icacls.exe", [open, "/grant", EVERYONE, "/T", "/Q"]);
  // Whatever letter its disk goes by.
  run("subst.exe", ["T:", open]);
  const byLetter = closing("T:\\");
  run("subst.exe", ["T:", "/D"]);
  const commands = closing(open);
  close(commands);
  server("git", open, "status", "--porcelain");
  return byLetter.length === 2 && commands.length === 2 && says(/^exit 0/);
});
check("one whose rights can't be known is refused", () => {
  server("git", "\\\\localhost\\C$\\trial-open", "status", "--porcelain");
  return says(/^failed .*couldn't check/);
});
/** Whether git runs in a new repository only the person can write, until `file` of it is `account`'s. */
const opensUntilOwned = (folder: string, file: string, account: string) => {
  run("git", ["init", "-q", folder]);
  const me = `${NodeOS.userInfo().username}:(OI)(CI)F`;
  // What an owner may do, whoever that is, is said there too.
  run("icacls.exe", [folder, "/inheritance:r", "/grant", me, "*S-1-3-4:(OI)(CI)RX", "/Q"]);
  server("git", folder, "status", "--porcelain");
  if (!says(/^exit 0/)) return false;
  return run("icacls.exe", [NodePath.join(folder, file), "/setowner", account, "/T", "/Q"]);
};
check("one of the bots' own is refused, whoever can write it now", () =>
  ["", ".git\\config", ".git\\hooks\\pre-commit.sample"].every((file, at) => {
    const folder = `C:\\trial-theirs-${at}`;
    if (!opensUntilOwned(folder, file, "yunoo-bots")) return false;
    server("git", folder, "status", "--porcelain");
    return says(/^failed .*belongs to the protected/);
  }),
);
check("one whose owner can't be known is refused", () => {
  const folder = "C:\\trial-unread";
  const config = NodePath.join(folder, ".git", "config");
  if (!opensUntilOwned(folder, ".git\\config", "*S-1-5-18")) return false;
  run("icacls.exe", [config, "/inheritance:r", "/grant:r", "*S-1-5-18:F", "/Q"]);
  run("icacls.exe", [config, "/remove:g", NodeOS.userInfo().username, "*S-1-3-4", "/Q"]);
  server("git", folder, "status", "--porcelain");
  return says(/^failed .*couldn't check/);
});
check("as is one of an account that is gone", () => {
  const password = `aA1!${NodeCrypto.randomUUID().slice(0, 8)}`;
  if (!run("net.exe", ["user", "trial-gone", password, "/add"])) return false;
  const isOwned = opensUntilOwned("C:\\trial-gone", ".git\\config", "trial-gone");
  run("net.exe", ["user", "trial-gone", "/delete"]);
  server("git", "C:\\trial-gone", "status", "--porcelain");
  return isOwned && says(/^failed .*couldn't check/);
});
check("a worktree is closed with its repository, and a bare repository alone", () => {
  const parent = "C:\\trial-parent";
  const [main, tree, bare] = ["main", "tree", "bare.git"].map((name) =>
    NodePath.join(parent, name),
  );
  run("git", ["init", "-q", "-b", "main", main!]);
  git(main!, "commit", "-q", "--allow-empty", "-m", "one");
  git(main!, "worktree", "add", "-q", tree!);
  run("git", ["clone", "-q", "--bare", main!, bare!]);
  run("icacls.exe", [parent, "/grant", EVERYONE, "/T", "/Q"]);
  const ofTree = closing(tree!);
  close(ofTree);
  server("git", tree!, "status", "--porcelain");
  const isTreeOpen = says(/^exit 0/);
  // Named, as Yunoo does: its git opens no bare repository it merely stands in.
  const log = [`--git-dir=${bare}`, "log", "--format=%s"];
  const ofBare = closing(bare!, ...log);
  close(ofBare);
  server("git", bare!, ...log);
  const isBareOpen = says(/^exit 0/) && says(/^one/m);
  const answer = out;
  run("icacls.exe", [parent]);
  const isParentAsBefore = says(/Authenticated Users:.*\(M\)/);
  out = [...ofTree, ...ofBare, answer, out].join("\n");
  return (
    isTreeOpen &&
    isBareOpen &&
    isParentAsBefore &&
    ofTree.length === 2 &&
    ofTree.every((command) => command.includes(`"${main}"`)) &&
    ofBare.length === 2 &&
    ofBare.every((command) => command.includes(`"${bare}"`))
  );
});
check("Yunoo pushes nothing from the bots' folders, and says what to do", () => {
  server("git", tree, "push", "origin", "main");
  return says(/^failed .*Ask the bot to push/);
});

// A bot's main chat: before protection it wrote a note; it finds it, and all of it comes back.
const bot = NodePath.join(yunooHome, "bots", "gojo");
NodeFS.mkdirSync(NodePath.join(bot, "chat"), { recursive: true });
NodeFS.mkdirSync(NodePath.join(bot, "memory"));
for (const [name, text] of Object.entries({
  "SOUL.md": "Be kind.\n",
  "MEMORY.md": "- the note\n",
  "memory/n.md": "blue notebook\n",
  "bot.json": "{}\n",
  "chat/before.txt": "before\n",
})) {
  NodeFS.writeFileSync(NodePath.join(bot, name), text);
}
check("a protected bot answers in its main chat, with its instructions and memory", () => {
  server("chat", "gojo");
  return (
    ok() !== "" &&
    says(/^account=yunoo-bots /m) &&
    says(/^Be kind\./m) &&
    says(/^blue notebook/m) &&
    !says(/^wrote/m)
  );
});
check("on again while it is on goes on with the same agents", () => {
  yunoo();
  return says(/Protection is on/) && current() === "99.0.0";
});

// Yunoo itself runs without an administrator's rights: Windows can start a program so.
const plain = NodePath.join(NodeFS.mkdtempSync(NodePath.join(home, "plain-")), "run.cmd");
const plainOut = `${plain}.txt`;
NodeFS.writeFileSync(
  plain,
  [
    "@echo off",
    `cd /d "${process.cwd()}"`,
    `set ${TRIAL}=1`,
    `whoami /groups > "${plainOut}"`,
    `"${process.execPath}" apps/server/src/bin.ts protect status >> "${plainOut}" 2>&1`,
    `"${process.execPath}" ${serverArgs("chat", ["gojo"]).join(" ")} >> "${plainOut}" 2>&1`,
    `echo finished >> "${plainOut}"`,
  ].join("\r\n"),
);
run("runas.exe", ["/trustlevel:0x20000", `cmd.exe /c "${plain}"`]);
for (let waited = 0; waited < 90; waited++) {
  await NodeTimersPromises.setTimeout(1000);
  if (NodeFS.existsSync(plainOut)) {
    out = NodeFS.readFileSync(plainOut, "utf8");
    if (says(/^finished/m)) break;
  }
}
check("without an administrator's rights, the person starts bots all the same", () => {
  return (
    says(/S-1-5-32-544.*deny only/i) &&
    says(/This account can start them/) &&
    says(/^account=yunoo-bots /m)
  );
});

check("a chat is said not to have come back when nobody answers for it", () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(home, "chats-"));
  const at = (name: string) => NodePath.join(folder, name).replaceAll("\\", "/");
  NodeFS.writeFileSync(at("chats.sh"), WIN_CHATS_SCRIPT);
  // The bots' side answers for the list of chats, then no more.
  NodeFS.writeFileSync(
    at("service"),
    `#!/bin/sh
echo call >>"${at("calls")}"
[ "$(wc -l <"${at("calls")}")" -le 2 ] || exit 1
exec "${WIN_PROGRAM_FILE}" "$@"
`,
  );
  const shell = "C:\\Program Files\\Git\\usr\\bin";
  const said = NodeChildProcess.spawnSync(
    `${shell}\\sh.exe`,
    [at("chats.sh"), "back", at("service"), BOT_GITCONFIG],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${shell};${process.env.PATH}`,
        MSYS_NO_PATHCONV: "1",
        MSYS2_ARG_CONV_EXCL: "*",
      },
    },
  );
  out = `${said.stdout}${said.stderr}`;
  return (
    says(/^unreturned=.*\/gojo\r?$/m) &&
    !NodeFS.existsSync(NodePath.join(bot, "chat", "agent.txt")) &&
    bots('test -f "$(echo ~/chats/*/gojo/agent.txt)"')
  );
});
check("nothing is erased while the bots' copies hold work, which it names", () => {
  yunoo("--off", "--delete");
  return (
    says(/hold work not pushed anywhere/) && says(/Nothing changed/) && NodeFS.existsSync(state)
  );
});

// Off without the variable: whoever tried it can always leave.
delete process.env[TRIAL];
check("off takes the account away and gives the chat's files back", () => {
  yunoo("--off");
  const back = NodePath.join(bot, "chat", "agent.txt");
  return (
    !accountExists() &&
    !NodeFS.existsSync(state) &&
    NodeFS.readFileSync(back, "utf8") === "agent-work" &&
    !NodeFS.readdirSync(bot).some((name) => name.startsWith("chat."))
  );
});
check("and with --delete, every file of the bots", () => {
  yunoo("--off", "--delete", "--yes");
  return isNothingLeft() && !NodeFS.existsSync(BOTS_HOME);
});
check("and then there is nothing to turn off", () => {
  yunoo("--off");
  return says(/isn't available on Windows yet/);
});

console.log(failed === 0 ? "All held." : `${failed} did not hold.`);
process.exitCode = failed === 0 ? 0 : 1;
