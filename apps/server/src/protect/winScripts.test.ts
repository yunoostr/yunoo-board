// @effect-diagnostics nodeBuiltinImport:off -- plain node writes out what Windows would run.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@yunoo/shared/HostProcess";
import { assert, it } from "vite-plus/test";

import { WIN_SCRIPTS, winAsBots } from "./winLaunch.ts";
import { askWindows, WIN_SETUP_FILES, WIN_VERSION } from "./winSetup.ts";

const scriptsUrl = new URL("./scripts.ts", import.meta.url).href;
const sha256 = (text = "") => NodeCrypto.createHash("sha256").update(text).digest("hex");

/** Every script as the system named runs it, by its name, where its shared data is `data`. */
const scriptsOn = (platform: "win32" | "linux", data: string) =>
  JSON.parse(
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `Object.defineProperty(process, "platform", { value: "${platform}" });
const scripts = await import(${JSON.stringify(scriptsUrl)});
const inside = [scripts.BOTS_HOME.toUpperCase().replaceAll("/", "\\\\") + "\\\\work", scripts.BOTS_HOME + "2"];
console.log(JSON.stringify({ ...Object.fromEntries(Object.entries(scripts).filter(([, value]) => typeof value === "string")), inside: inside.map(scripts.inBotsHome).join() }));`,
      ],
      { encoding: "utf8", env: { ...process.env, ProgramData: data } },
    ),
  ) as Record<string, string>;

it("leaves to the bots' service what it does by itself, on Windows alone", () => {
  const named = (scripts: Record<string, string>) =>
    Object.values(scripts).filter((script) => script.startsWith("yunoo:"));
  // The last two are Windows' alone.
  const alone: ReadonlyArray<string> = [WIN_SCRIPTS.opens, WIN_SCRIPTS.writes];
  const shared = Object.values(WIN_SCRIPTS).filter((script) => !alone.includes(script));
  assert.sameMembers(named(scriptsOn("win32", "D:\\Data\\")), shared);
  assert.isEmpty(named(scriptsOn("linux", "")));
});

it("finds the bots' home however Windows writes it", () => {
  const scripts = scriptsOn("win32", "D:\\Data\\");
  assert.strictEqual(scripts.BOTS_HOME, "D:/Data/yunoo-bots/home");
  assert.strictEqual(scripts.inside, "true,false");
});

it("gives administrators only the text that was agreed to", () => {
  assert.strictEqual(WIN_VERSION, sha256(WIN_SETUP_FILES["program.cs"]));
  assert.include(WIN_SETUP_FILES["step.ps1"], `$hash = '${WIN_VERSION}'`);
  assert.include(WIN_SETUP_FILES["ask.ps1"], `'${sha256(WIN_SETUP_FILES["step.ps1"])}'`);
});

it("writes files that Windows PowerShell reads as they are", () => {
  for (const [name, text] of Object.entries(WIN_SETUP_FILES)) {
    // It takes a file without a mark for one in the computer's own old encoding.
    assert.match(text, /^[\t\n\x20-\x7e]*$/, name);
  }
  assert.deepStrictEqual(askWindows("C:\\here", "off", true).args.slice(-3), [
    "C:\\here\\ask.ps1",
    "off",
    "delete",
  ]);
});

it("asks the bots' service for a script with what it needs", () => {
  assert.deepStrictEqual(winAsBots("id", ["a"], "", { input: true, run: "one" }).args, [
    "run",
    "--input",
    "--run",
    "one",
    "--settings",
    "",
    "id",
    "yunoo-bot",
    "a",
  ]);
});

// The script is for Git's shell on Windows, whose tools are Linux's.
it.runIf(HostProcess.Platform.defaultValue() === "linux")(
  "says a chat didn't come back whenever the bots' service stops answering",
  () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-win-chats-"));
    const at = (...names: ReadonlyArray<string>) => NodePath.join(root, ...names);
    const write = (file: string, text: string, mode = 0o644) => {
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, text, { mode });
    };
    try {
      write(at("chats.sh"), scriptsOn("win32", at("data")).WIN_CHATS_SCRIPT!);
      write(at("bin", "cygpath"), '#!/bin/sh\necho "$2"\n', 0o755);
      // The service, which answers as many times as it is told to.
      write(
        at("service"),
        `#!/bin/sh
echo call >>"${at("calls")}"
[ "$(wc -l <"${at("calls")}")" -le "$ANSWERS" ] || exit 1
shift 3
script="$1"
shift
exec sh -c "$script" "$@"
`,
        0o755,
      );
      const theirs = at("data", "yunoo-bots", "home", "chats", "server", "gojo");
      const back = at("owner", "gojo", "chat", "note.txt");
      const run = (way: "back" | "count", answers: number) => {
        for (const name of ["calls", "owner", "data"]) {
          NodeFS.rmSync(at(name), { recursive: true, force: true });
        }
        write(NodePath.join(theirs, "note.txt"), "a note");
        write(at("data", "yunoo-bots", "home.given", "server", "bots-dir"), at("owner"));
        NodeFS.mkdirSync(at("owner", "gojo"), { recursive: true });
        const said = NodeChildProcess.spawnSync(
          "/bin/sh",
          [at("chats.sh"), way, at("service"), ""],
          {
            encoding: "utf8",
            env: { PATH: `${at("bin")}:${process.env.PATH}`, ANSWERS: String(answers) },
          },
        );
        const calls = NodeFS.readFileSync(at("calls"), "utf8").split("\n").length - 1;
        return { calls, isSaid: said.status !== 0 || said.stdout !== "", said };
      };
      const whole = run("back", 100);
      assert.deepStrictEqual([whole.isSaid, NodeFS.readFileSync(back, "utf8")], [false, "a note"]);
      // The last call only notes that the chat is back.
      for (let answers = 0; answers < whole.calls - 1; answers++) {
        const { said } = run("back", answers);
        const isTold = said.status !== 0 || /^unreturned=/m.test(said.stdout);
        assert.isTrue(isTold || NodeFS.existsSync(back), `${answers} answers: ${said.stdout}`);
        assert.isTrue(NodeFS.existsSync(NodePath.join(theirs, "note.txt")));
      }
      const counted = run("count", 100);
      assert.isFalse(counted.isSaid);
      for (let answers = 0; answers < counted.calls; answers++) {
        assert.isTrue(run("count", answers).isSaid, `count, ${answers} answers`);
      }
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);
