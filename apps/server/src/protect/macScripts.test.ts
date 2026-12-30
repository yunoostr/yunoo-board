// @effect-diagnostics nodeBuiltinImport:off -- plain node writes out what a Mac would run.
import * as NodeChildProcess from "node:child_process";

import { assert, it, vi } from "vite-plus/test";

import { macAsBots, macJob, PERL } from "./macLaunch.ts";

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

/** What launchd starts for each connection, as the job's file gives it. */
const listener = () => {
  const job = NodeChildProcess.execFileSync(
    "sh",
    ["-c", `owner=root\n${macJob("a", "b", "c")}job`],
    {
      encoding: "utf8",
    },
  );
  const text = /<string>(use strict;[\s\S]*?)<\/string>/.exec(job)?.[1] ?? "";
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
};
const frame = (kind: string, data: string) => {
  const head = Buffer.alloc(5);
  head.write(kind);
  head.writeUInt32BE(Buffer.byteLength(data), 1);
  return Buffer.concat([head, Buffer.from(data)]);
};
const isRunning = (pid: string) => {
  const { stdout } = NodeChildProcess.spawnSync("ps", ["-o", "stat=", "-p", pid], {
    encoding: "utf8",
  });
  return stdout.trim() !== "" && !stdout.startsWith("Z");
};

it.each(["stdin", "stdout"] as const)(
  "ends a command once the owner's side is gone, even what ignores being asked to (%s)",
  async (closed) => {
    const program = macAsBots("/usr/bin:/bin", {}).args[2] ?? "";
    const server = NodeChildProcess.spawn(PERL, ["-e", listener()], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const size = Buffer.alloc(4);
    size.writeUInt32BE(Buffer.byteLength(program));
    server.stdin.write(Buffer.concat([size, Buffer.from(program)]));
    const command = `(trap "" TERM; exec sleep 600) >/dev/null 2>&1 & echo "$!"; wait`;
    server.stdin.write(frame("C", ["", "/usr/bin:/bin", "", "/bin/sh", "-c", command].join("\0")));
    const pid = await new Promise<string>((resolve) =>
      server.stdout.on("data", (said: Buffer) => {
        const found = /\d+(?=\n)/.exec(said.toString());
        if (found) resolve(found[0]);
      }),
    );
    try {
      assert.isTrue(isRunning(pid));
      server[closed].destroy();
      await vi.waitFor(() => assert.isFalse(isRunning(pid)), { timeout: 10_000, interval: 50 });
    } finally {
      if (isRunning(pid)) process.kill(Number(pid), "SIGKILL");
      server.kill("SIGKILL");
    }
  },
);
