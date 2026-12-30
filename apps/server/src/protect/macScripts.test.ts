// @effect-diagnostics nodeBuiltinImport:off -- plain node writes out what a Mac would run.
import * as NodeChildProcess from "node:child_process";

import { assert, it } from "vite-plus/test";

const scriptsUrl = new URL("./scripts.ts", import.meta.url).href;

/** Every script as the system named runs it, by its name. */
const scriptsOn = (platform: "darwin" | "linux") =>
  Object.entries(
    JSON.parse(
      NodeChildProcess.execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `Object.defineProperty(process, "platform", { value: "${platform}" });
const scripts = await import(${JSON.stringify(scriptsUrl)});
console.log(JSON.stringify(Object.fromEntries(Object.entries(scripts).filter(([, value]) => typeof value === "string"))));`,
        ],
        { encoding: "utf8" },
      ),
    ) as Record<string, string>,
  );

it("leaves nothing of Linux alone in what macOS runs", () => {
  const scripts = scriptsOn("darwin");
  assert.isAbove(scripts.length, 20);
  for (const [name, script] of scripts) {
    const found = script.match(
      /\/proc\/|systemctl|systemd-run|loginctl|sudoers|visudo|\/var\/lib|\/etc\/passwd|hard-dereference|mv -Tf|timeout -k/g,
    );
    assert.isNull(found, `${name}: ${found?.join(", ")}`);
  }
});

it("adds nothing of macOS to what Linux runs", () => {
  for (const [name, script] of scriptsOn("linux")) {
    const found = script.match(/launchctl|dscl|sandbox-exec|\/usr\/bin\/perl|\/private\//g);
    assert.isNull(found, `${name}: ${found?.join(", ")}`);
  }
});

it.each(["darwin", "linux"] as const)("writes scripts a shell reads, on %s", (platform) => {
  for (const [name, script] of scriptsOn(platform)) {
    if (!/SCRIPT$|^CHAT_/.test(name)) continue;
    const read = NodeChildProcess.spawnSync("sh", ["-n"], { input: script, encoding: "utf8" });
    assert.strictEqual(read.status, 0, `${name}: ${read.stderr}`);
  }
});
