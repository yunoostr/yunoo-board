// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- plain node, on a machine without the repo's packages.
/**
 * What protection holds on Windows, checked on a throwaway machine of GitHub's from an account that
 * is an administrator there, so Windows asks nobody. It needs none of the repo's packages.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeZlib from "node:zlib";

import {
  BOT_COPY_SCRIPT,
  BOT_FILE_ARG,
  BOT_GITCONFIG,
  BOT_RUN_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_AGENTS,
  BOTS_GIVEN,
  BOTS_HOME,
  BOTS_WORK,
} from "../src/protect/scripts.ts";
import { WIN_PROGRAM_FILE, WIN_ROOT, WIN_SCRIPTS, winAsBots } from "../src/protect/winLaunch.ts";
import { askWindows, WIN_SETUP_FILES } from "../src/protect/winSetup.ts";

// A folder whose name holds what a person's may: spaces, and each kind of apostrophe.
const setup = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo d’arc l'autre-"));
for (const [name, text] of Object.entries(WIN_SETUP_FILES)) {
  NodeFS.writeFileSync(NodePath.join(setup, name), text);
}

const HIDDEN_KEY =
  "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon\\SpecialAccounts\\UserList";

let failed = 0;
let last = "";
const check = (what: string, holds: () => boolean) => {
  let isHeld = false;
  try {
    isHeld = holds();
  } catch (error) {
    last += `\n${String(error)}`;
  }
  console.log(`${isHeld ? "PASS" : "FAIL"} ${what}`);
  if (isHeld) return;
  failed++;
  console.log(last.trim().split("\n").slice(-60).join("\n").replace(/^/gm, "  "));
};
const say = (result: NodeChildProcess.SpawnSyncReturns<string>) => {
  last = `code ${result.status} ${result.error ?? ""}\n${result.stdout}\n${result.stderr}`;
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const run = (command: string, args: ReadonlyArray<string>, input: string | Buffer = "") =>
  say(NodeChildProcess.spawnSync(command, args, { encoding: "utf8", input, timeout: 60_000 }));
/** The administrator step, its questions answered yes. */
const step = (action: "ready" | "on" | "off", isErasing = false, words = "go\ngo\ngo\n") => {
  const { command, args } = askWindows(setup, action, isErasing);
  return run(command, args, words);
};
/** Something run as the bots, the way the server does it. */
const bots = (
  script: string,
  args: ReadonlyArray<string> = [],
  options: {
    readonly run?: string;
    readonly values?: string;
    readonly input?: string | Buffer;
  } = {},
) => {
  const asked = winAsBots(script, args, BOT_GITCONFIG, {
    input: options.values !== undefined,
    ...(options.run === undefined ? {} : { run: options.run }),
  });
  if (options.values === undefined) return run(asked.command, asked.args, options.input);
  // Descriptor 5, as the server hands it over.
  const file = NodePath.join(setup, "values");
  NodeFS.writeFileSync(file, options.values);
  const values = NodeFS.openSync(file, "r");
  try {
    return say(
      NodeChildProcess.spawnSync(asked.command, asked.args, {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe", "ignore", "ignore", values],
        input: options.input ?? "",
        timeout: 20_000,
      }),
    );
  } finally {
    NodeFS.closeSync(values);
  }
};
const powershell = (script: string) =>
  run("powershell.exe", [
    "-NoProfile",
    "-Command",
    `$env:PSModulePath = "$PSHOME\\Modules"\n${script}`,
  ]);
const accountExists = () => run("net.exe", ["user", "yunoo-bots"]).code === 0;
const serviceExists = () => run("sc.exe", ["query", "yunoo-bots"]).code === 0;
const hiddenValue = () =>
  run("reg.exe", ["query", `HKLM\\${HIDDEN_KEY}`, "/v", "yunoo-bots", "/reg:64"]);
const profiles = () =>
  NodeFS.readdirSync(NodePath.dirname(home)).filter((name) => name.startsWith("yunoo-bots"));
/** Whether the machine is as it was before protection. */
const nothingLeft = () => {
  const left = [
    ...(accountExists() ? ["the account"] : []),
    ...(serviceExists() ? ["the service"] : []),
    ...(hiddenValue().code === 0 ? ["its hidden mark"] : []),
    ...(NodeFS.existsSync(WIN_ROOT) ? NodeFS.readdirSync(WIN_ROOT).concat(WIN_ROOT) : []),
    ...profiles(),
  ];
  last = `left: ${left.join(", ")}`;
  return left.length === 0;
};
/** The administrator step, ended with all it started after `after` ms. */
const cut = async (action: "on" | "off", after: number, isErasing = false) => {
  const { command, args } = askWindows(setup, action, isErasing);
  const started = NodeChildProcess.spawn(command, args, { stdio: ["pipe", "ignore", "ignore"] });
  started.stdin.on("error", () => {});
  started.stdin.write("go\ngo\ngo\n");
  await NodeTimersPromises.setTimeout(after);
  run("taskkill.exe", ["/F", "/T", "/PID", String(started.pid)]);
  await NodeTimersPromises.setTimeout(500);
};
/** An agent of the bots', started as a turn is: node stands for it. */
const AGENT = `${BOTS_AGENTS}/claude/current/claude.exe`;
const launchArgs = (name: string, args: ReadonlyArray<string>, names = "") => [
  name,
  "",
  "",
  names,
  AGENT,
  ...args,
];

const home = NodeOS.homedir();
const secret = "FAKE-SECRET-7f3a91";
NodeFS.writeFileSync(NodePath.join(home, "private.txt"), secret);

check("a home open to every account is refused, with the command that closes it", () => {
  run("icacls.exe", [home, "/grant", "*S-1-5-32-545:(OI)(CI)RX"]);
  const open = step("ready");
  const close = /^close=(.+)$/m.exec(open.out)?.[1];
  const closed =
    close !== undefined &&
    say(NodeChildProcess.spawnSync(close, { encoding: "utf8", shell: true })).code === 0;
  return open.code === 1 && open.err.includes("Close it with") && closed;
});
check("nothing would refuse protection here", () => step("ready").code === 0);
check("an account of that name that Yunoo didn't make is left as it is", () => {
  run("net.exe", ["user", "yunoo-bots", "aA1!aA1!aA1!", "/add"]);
  const on = step("on");
  const off = step("off", true);
  const isThere = accountExists();
  run("net.exe", ["user", "yunoo-bots", "/delete"]);
  last = `${on.err}\n${off.err}\nstill there: ${isThere}`;
  return on.code === 1 && on.err.includes("Yunoo didn't make") && off.code === 0 && isThere;
});
check("given up at the window's answer, nothing is made", () => {
  const given = step("on", false, "");
  return given.code === 1 && nothingLeft();
});
check("given up once the account is there, nothing of it stays", () => {
  const given = step("on", false, "go\nno\n");
  return given.code === 1 && given.out.includes("yunoo-ready") && nothingLeft();
});
check("one administrator step makes the bots' account and its service", () => {
  const made = step("on");
  return made.code === 0 && made.out.includes("yunoo-ready") && accountExists();
});
check("the sign-in screen doesn't show it, and it is no administrator", () => {
  const shown = hiddenValue();
  const groups = powershell("(Get-LocalGroupMember -SID S-1-5-32-544).Name");
  return / 0x0\s*$/m.test(shown.out) && groups.code === 0 && !groups.out.includes("yunoo-bots");
});
check("a program starts under it", () => {
  const who = bots("id -un; pwd");
  return who.code === 0 && who.out === "yunoo-bots\n/c/ProgramData/yunoo-bots/home\n";
});
check("it gets nothing of the person's variables", () => {
  process.env.YUNOO_TRIAL_TOKEN = "leak";
  const said = bots("env");
  return said.code === 0 && !said.out.includes("YUNOO_TRIAL_TOKEN") && !said.out.includes(home);
});
check("a file open to everyone in a folder closed to the bots stays closed to them", () => {
  const closed = NodeFS.mkdtempSync(NodePath.join(home, "closed-"));
  NodeFS.mkdirSync(NodePath.join(closed, "open"));
  const file = NodePath.join(closed, "open", "file.txt");
  NodeFS.writeFileSync(file, secret);
  run("icacls.exe", [NodePath.dirname(file), "/grant", "*S-1-1-0:(OI)(CI)F"]);
  const read = bots('cat "$1"', [file]);
  return read.code !== 0 && !read.out.includes(secret) && read.err.includes("denied");
});
check("its input, output, errors and exit code come and go", () => {
  const said = bots('cat; echo "$2" >&2; exit 7', ["a", "b 'c' \"d\" \\ *"], { input: "in put\n" });
  return said.code === 7 && said.out === "in put\n" && said.err.trim() === "b 'c' \"d\" \\ *";
});
check("values come on their own descriptor", () => {
  const said = bots('eval "$(cat <&5)"; echo "[$yunoo_x]"', [], { values: "yunoo_x='it'\\''s'\n" });
  return said.out.trim() === "[it's]";
});
check("it can't read the person's files", () => {
  const read = bots('cat "$1"; ls "$2"', [`${home}/private.txt`, home]);
  return read.code !== 0 && !read.out.includes(secret) && read.out === "";
});
check("nor one kept open to everyone by the folder it was moved from", () => {
  const open = NodeFS.mkdtempSync("C:\\yunoo-open-");
  NodeFS.writeFileSync(NodePath.join(open, "file.txt"), secret);
  const read = bots('cat "$1"', [NodePath.join(open, "file.txt")]);
  const moved = NodePath.join(home, "moved.txt");
  NodeFS.renameSync(NodePath.join(open, "file.txt"), moved);
  const again = bots('cat "$1"', [moved]);
  NodeFS.rmdirSync(open);
  return (
    read.out === secret && again.code !== 0 && again.out === "" && again.err.includes("denied")
  );
});
check("nor write among them, nor in protection's own folders", () => {
  const wrote = bots('for at in "$@"; do echo x >"$at/bot.txt" && echo "wrote $at"; done; true', [
    home,
    WIN_ROOT,
    `${WIN_ROOT}/program`,
    BOTS_GIVEN,
    BOTS_AGENTS,
  ]);
  return wrote.code === 0 && wrote.out === "";
});
check("Yunoo can tell what the bots could open", () => {
  const open = NodeFS.mkdtempSync("C:\\yunoo-open-");
  run("icacls.exe", [open, "/grant", "*S-1-5-32-545:(OI)(CI)RX"]);
  const opened = bots(WIN_SCRIPTS.opens, [open]);
  const closed = bots(WIN_SCRIPTS.opens, [home]);
  NodeFS.rmSync(open, { recursive: true });
  return opened.code === 0 && closed.code === 1;
});
check("another account of the computer can't ask for the bots", () => {
  const said = powershell(`$ErrorActionPreference = 'Stop'
$word = ConvertTo-SecureString "aA1!$([Guid]::NewGuid())" -AsPlainText -Force
[void](New-LocalUser other -Password $word)
$out = 'C:\\Users\\Public\\other.txt'
try {
  $as = New-Object Management.Automation.PSCredential 'other', $word
  $done = Start-Process '${WIN_PROGRAM_FILE}' -ArgumentList 'run', '"echo reached"', 'yunoo-bot' -Credential $as -WorkingDirectory C:\\ -RedirectStandardError $out -RedirectStandardOutput "$out.said" -PassThru -Wait
  Get-Content $out, "$out.said"
} finally { Remove-LocalUser other; Remove-Item "$out*" }`);
  return said.out.includes("doesn't let this account") && !said.out.includes("reached");
});

check("the service answers the person's side only", () => {
  const said = bots('"$1" run "echo reached" yunoo-bot', [WIN_PROGRAM_FILE]);
  return said.code === 1 && !said.out.includes("reached") && said.err.includes("work for");
});
check("it starts only when its pipe is its own, and starts again after", () => {
  const said = powershell(`$ErrorActionPreference = 'Stop'
Stop-Service yunoo-bots
$rights = New-Object IO.Pipes.PipeSecurity
$rights.AddAccessRule((New-Object IO.Pipes.PipeAccessRule((New-Object Security.Principal.SecurityIdentifier 'S-1-1-0'), 'FullControl', 'Allow')))
$held = New-Object IO.Pipes.NamedPipeServerStream('yunoo-bots', [IO.Pipes.PipeDirection]::InOut, -1, [IO.Pipes.PipeTransmissionMode]::Byte, [IO.Pipes.PipeOptions]::None, 0, 0, $rights)
try { Start-Service yunoo-bots; 'started' } catch { 'refused' }
$held.Dispose()
Start-Service yunoo-bots`);
  return said.code === 0 && /^refused/m.test(said.out) && bots("exit 0").code === 0;
});
check("it starts whatever earlier runs left", () => {
  const left = `${BOTS_HOME}/.yunoo-runs/left`.replaceAll("/", "\\");
  const denied = bots('mkdir -p "$1" && icacls.exe "$1" /deny "*S-1-1-0:F"', [left]);
  const again = powershell("Restart-Service yunoo-bots");
  return denied.code === 0 && again.code === 0 && bots("exit 0").code === 0;
});

const project = NodePath.join(home, "trial-project");
const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", ["-C", project, ...args], { encoding: "utf8" }).trim();
NodeFS.mkdirSync(project);
git("init", "-q", "-b", "main");
NodeFS.writeFileSync(NodePath.join(project, "file.txt"), "one\n");
git("add", ".");
git("-c", "user.name=p", "-c", "user.email=p@example.invalid", "commit", "-qm", "one");
const copy = `${BOTS_WORK}/trial-1.git`;
const task = `${BOTS_WORK}/trial-1-tasks/t1`;
check("a project of the person's comes to the bots as a copy, with a task's folder", () => {
  const pack = NodeChildProcess.execFileSync(
    "git",
    ["-C", project, "pack-objects", "--all", "--stdout", "-q"],
    { input: "" },
  );
  const values = `yunoo_refs='${git("rev-parse", "HEAD")} refs/heads/main'\nyunoo_origin=''\n`;
  const copied = bots(BOT_COPY_SCRIPT, [copy], { input: pack, values });
  return copied.code === 0 && bots(BOT_WORKTREE_SCRIPT, [copy, task, "bot/t1", "main"]).code === 0;
});
check("a bot works and commits there, and the person's folder doesn't change", () => {
  const wrote = bots('echo two >>"$1/file.txt"', [task]);
  const who = ["-c", "user.name=b", "-c", "user.email=b@example.invalid"];
  const committed = bots(BOT_RUN_SCRIPT, [task, "git", ...who, "commit", "-qam", "two"]);
  const log = bots(BOT_RUN_SCRIPT, [task, "git", "log", "--format=%s"]);
  return (
    wrote.code === 0 &&
    committed.code === 0 &&
    log.out.trim() === "two\none" &&
    git("status", "--porcelain") === "" &&
    NodeFS.readFileSync(NodePath.join(project, "file.txt"), "utf8") === "one\n"
  );
});

const version = NodePath.join(BOTS_AGENTS, "claude", "1.0.0");
NodeFS.mkdirSync(version, { recursive: true });
NodeFS.copyFileSync(process.execPath, NodePath.join(version, "claude.exe"));
NodeFS.symlinkSync(version, NodePath.join(BOTS_AGENTS, "claude", "current"), "junction");
check("an agent the person's side put there answers", () => {
  const tried = bots(WIN_SCRIPTS.try, [AGENT]);
  return tried.code === 0 && tried.out.trim() === process.version;
});
check("it starts as a turn does: in its folder, with its values and files", () => {
  const program =
    "process.stdin.on('data', d => process.stdout.write([process.cwd(), process.env.GIVEN, require('fs').readFileSync(process.argv[1], 'utf8'), d].join('|')))";
  const name = "yunoo-bot-one";
  const said = bots(
    WIN_SCRIPTS.launch,
    launchArgs(name, ["-e", program, `${BOT_FILE_ARG}${name}:1`], "GIVEN"),
    {
      run: name,
      input: "hello",
      values: `yunoo_env_GIVEN='a value'\nyunoo_file_1='a file'\nyunoo_cwd='${task}'\n`,
    },
  );
  return said.code === 0 && said.out === `${NodePath.normalize(task)}|a value|a file|hello`;
});

/** A turn that starts a program on its own, which outlives what started it. */
const long = (name: string) => {
  const child = "setInterval(() => {}, 1000)";
  const program = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { detached: true, stdio: 'ignore' }).unref(); console.log('started'); ${child}`;
  const asked = winAsBots(WIN_SCRIPTS.launch, launchArgs(name, ["-e", program]), BOT_GITCONFIG, {
    run: name,
  });
  const started = NodeChildProcess.spawn(asked.command, asked.args, {
    stdio: ["pipe", "pipe", "inherit"],
  });
  return new Promise<NodeChildProcess.ChildProcess>((resolve) => {
    started.stdout.once("data", () => resolve(started));
    started.once("exit", () => resolve(started));
  });
};
const running = () => bots(WIN_SCRIPTS.used).out.trim().split(/\r?\n/).filter(Boolean).length;
await long("yunoo-bot-two");
const three = await long("yunoo-bot-three");
check("a stopped turn ends with all it started, and no other does", () => {
  const before = running();
  const stopped = bots(WIN_SCRIPTS.stop, ["yunoo-bot-two"]);
  return before === 4 && stopped.code === 0 && running() === 2;
});
three.kill();
await NodeTimersPromises.setTimeout(2000);
check("one whose starter is gone ends too", () => running() === 0);

// The agents themselves, from their publishers, over a model played here: it asks for one command,
// then ends. It answers both agents' ways of asking.
const command = "id -un; echo agent-work >agent.txt";
// Codex takes a small program, whose commands run in PowerShell.
const codexAsks = `text(await tools.exec_command({ cmd: "whoami; Set-Content agent.txt agent-work" }))`;
const said: Array<string> = [];
const model = NodeHttp.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const raw = Buffer.concat(chunks);
    const body = (
      request.headers["content-encoding"] === "zstd" ? NodeZlib.zstdDecompressSync(raw) : raw
    ).toString();
    const isClaude = request.url?.includes("/messages") === true;
    const result = (isClaude ? /"tool_result".*/ : /"custom_tool_call_output".*/).exec(body)?.[0];
    if (result !== undefined) said.push(result);
    const asks = result === undefined && body.includes(`"name":"${isClaude ? "Bash" : "exec"}"`);
    // Each event's JSON, as the publishers' servers write it.
    const usage = `"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}`;
    const events = isClaude
      ? [
          `{"type":"message_start","message":{"id":"m","type":"message","role":"assistant","model":"m","content":[],${usage}}}`,
          `{"type":"content_block_start","index":0,"content_block":${asks ? `{"type":"tool_use","id":"t","name":"Bash","input":{}}` : `{"type":"text","text":""}`}}`,
          `{"type":"content_block_delta","index":0,"delta":${asks ? `{"type":"input_json_delta","partial_json":${JSON.stringify(JSON.stringify({ command }))}}` : `{"type":"text_delta","text":"ALL DONE"}`}}`,
          `{"type":"content_block_stop","index":0}`,
          `{"type":"message_delta","delta":{"stop_reason":"${asks ? "tool_use" : "end_turn"}"},${usage}}`,
          `{"type":"message_stop"}`,
        ]
      : [
          `{"type":"response.created","response":{"id":"r"}}`,
          `{"type":"response.output_item.done","output_index":0,"item":${asks ? `{"type":"custom_tool_call","id":"f","call_id":"c","name":"exec","input":${JSON.stringify(codexAsks)}}` : `{"type":"message","id":"m","role":"assistant","content":[{"type":"output_text","text":"ALL DONE"}]}`}}`,
          `{"type":"response.completed","response":{"id":"r",${usage}}}`,
        ];
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(
      events.map((event) => `event: ${JSON.parse(event).type}\ndata: ${event}\n\n`).join(""),
    );
  });
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const address = model.address();
const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
/** A turn of a real agent in the task's folder, on that model. */
const turn = async (script: string, program: string) => {
  said.length = 0;
  const asked = winAsBots(
    `cd "$2" && rm -f agent.txt && ${script}; cat agent.txt`,
    [program, task],
    BOT_GITCONFIG,
  );
  const started = NodeChildProcess.spawn(asked.command, asked.args, {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 90_000,
  });
  let out = "";
  started.stdout.on("data", (chunk) => (out += chunk));
  started.stderr.on("data", (chunk) => (out += chunk));
  await new Promise((resolve) => started.once("close", resolve));
  last = `${out}\n-- ${said.join("\n-- ")}`;
  return (
    out.includes("ALL DONE") && /^agent-work\r?$/m.test(out) && said.join().includes("yunoo-bots")
  );
};
const real = NodePath.join(BOTS_AGENTS, "real");
NodeFS.mkdirSync(real);
NodeChildProcess.spawnSync(
  "npm install --no-audit --prefix . @openai/codex @anthropic-ai/claude-code",
  {
    cwd: real,
    shell: true,
    stdio: "ignore",
  },
);
const program = (name: string) =>
  NodeFS.globSync(`${real.replaceAll("\\", "/")}/node_modules/**/${name}`)
    .map((at) => at.replaceAll("\\", "/"))
    .find((at) => /-(x64|arm64)\//.test(at)) ?? name;
const isClaudeTurn = await turn(
  `ANTHROPIC_BASE_URL=${url} ANTHROPIC_API_KEY=fake "$1" -p --dangerously-skip-permissions go`,
  program("claude.exe"),
);
check("the real Claude Code works there, and its commands run as the bots", () => isClaudeTurn);
const isCodexTurn = await turn(
  `"$1" exec --dangerously-bypass-approvals-and-sandbox -c model_provider=trial -c 'model_providers.trial={name="trial",base_url="${url}/v1",wire_api="responses"}' go`,
  program("codex.exe"),
);
check(
  "so does the real Codex, with its settings in the bots' home",
  () => isCodexTurn && bots("[ -d ~/.codex/sessions ]").code === 0,
);
model.close();

check("off, without erasing, takes all but the bots' files", () => {
  const off = step("off");
  const kept = NodeFS.readdirSync(WIN_ROOT);
  return (
    off.code === 0 && !accountExists() && !serviceExists() && kept.sort().join() === "home,owner"
  );
});
check("a folder of the bots' that leads to the person's gives them no right there", () => {
  NodeFS.renameSync(BOTS_WORK, `${BOTS_WORK}.aside`);
  NodeFS.symlinkSync(home, BOTS_WORK, "junction");
  const on = step("on");
  const rights = run("icacls.exe", [home]);
  NodeFS.rmdirSync(BOTS_WORK);
  NodeFS.renameSync(`${BOTS_WORK}.aside`, BOTS_WORK);
  // The account is gone again: what it could open shows as its number.
  return (
    on.code === 1 &&
    on.err.includes("leads to another folder") &&
    !accountExists() &&
    !/yunoo-bots|S-1-5-21-[\d-]+:/.test(rights.out)
  );
});
check("on again, the bots find their files and can change them", () => {
  const on = step("on");
  const again = bots(
    '[ -d ~/.codex/sessions ] && cat "$1/file.txt" && echo three >>"$1/file.txt" && rm "$1/file.txt"',
    [task],
  );
  return on.code === 0 && again.code === 0 && /^two\r?$/m.test(again.out);
});
check("their files stay while something waits to be brought back", () => {
  // One the bots closed to everyone, which goes with the others next.
  const shut = bots(
    'mkdir -p ~/shut/in && echo x >~/shut/in/file && icacls.exe "$(cygpath -w ~/shut)" /deny "*S-1-1-0:(OI)(CI)F"',
  );
  const off = step("off", true, "go\nno\n");
  return (
    shut.code === 0 &&
    off.code === 1 &&
    off.err.includes("not everything was brought back") &&
    !accountExists() &&
    NodeFS.existsSync(`${BOTS_WORK}/trial-1.git`)
  );
});
check("off takes the account, its service and its folder away", () => {
  const off = step("off", true);
  return off.code === 0 && nothingLeft();
});
for (const after of [2500, 4000, 5500, 7000]) {
  await cut("on", after);
  check(`an activation cut after ${after} ms is undone by off`, () => {
    const off = step("off", true);
    return off.code === 0 && nothingLeft();
  });
}
await cut("on", 5000);
check("one cut on the way is finished by the next", () => {
  const on = step("on");
  return on.code === 0 && bots("true").code === 0;
});
for (const after of [2500, 4000]) {
  await cut("off", after, true);
  check(`an off cut after ${after} ms is finished by the next`, () => {
    const off = step("off", true);
    return off.code === 0 && nothingLeft();
  });
  if (after === 2500) step("on");
}
NodeFS.rmSync(project, { recursive: true, force: true });
NodeFS.rmSync(setup, { recursive: true, force: true });
NodeFS.rmSync(NodePath.join(home, "private.txt"));
console.log(failed === 0 ? "All held." : `${failed} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
