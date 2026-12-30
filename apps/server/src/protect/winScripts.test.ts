// @effect-diagnostics nodeBuiltinImport:off -- plain node writes out what Windows would run.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";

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
