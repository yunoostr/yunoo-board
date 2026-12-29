// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type ManagedPolicySummary,
  McpServerName,
  type McpStdioTransport,
  type McpServerTransport,
  type McpServerTryResult,
} from "@yunoo/contracts";
import { shownTransport } from "@yunoo/shared/shownMcpServer";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { FetchHttpClient } from "effect/http";

import * as ServerSettings from "../serverSettings.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import * as McpServerTrial from "./McpServerTrial.ts";

/** Answers the MCP handshake and a list of two tools; `KEY` in its environment is what it expects. */
const SERVER = `
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const [mode, pids] = process.argv.slice(2);
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
fs.writeFileSync(pids, process.pid + " " + child.pid);
// A server that won't leave when asked to.
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
if (mode === "exit") { child.kill(); process.exit(1); }
const own = Object.keys(process.env).some((name) => name.startsWith("YUNOO_"));
let text = "";
process.stdin.on("data", (chunk) => {
  text += chunk;
  for (let end; (end = text.indexOf("\\n")) >= 0; text = text.slice(end + 1)) {
    const { id, method } = JSON.parse(text.slice(0, end));
    if (mode === "silent" || id === undefined) continue;
    const tool = (name) => ({ name, inputSchema: { type: "object" } });
    const result = method === "initialize"
      ? { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } }
      : { tools: process.env.KEY === "right-key" && !own ? [tool("a"), tool("b")] : [] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  }
});
`;

const upstream = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ readonly url: string; readonly close: () => void }>((resolve) => {
        const server = NodeHttp.createServer((request, response) => {
          const chunks: Array<Buffer> = [];
          request.on("data", (chunk: Buffer) => chunks.push(chunk));
          request.on("end", () => {
            const path = request.url ?? "";
            if (path === "/page") return void response.end("<p>Hello</p>");
            if (path === "/moved") return void response.writeHead(302, { location: "/open" }).end();
            if (path === "/slow") return;
            if (path !== "/open" && request.headers.authorization !== "Bearer right-key") {
              return void response.writeHead(401).end("secret of the server");
            }
            if (request.method !== "POST") return void response.writeHead(405).end();
            const { id, method } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (id === undefined) return void response.writeHead(202).end();
            const result =
              method === "initialize"
                ? {
                    protocolVersion: "2025-11-25",
                    capabilities: { tools: {} },
                    serverInfo: { name: "t", version: "1" },
                  }
                : { tools: [{ name: "a", inputSchema: { type: "object" } }] };
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
          });
        });
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;
          resolve({
            url: `http://127.0.0.1:${port}`,
            close: () => {
              server.closeAllConnections();
              server.close();
            },
          });
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

const layerFor = (
  saved: Record<string, McpServerTransport> = {},
  options: { readonly signIn?: boolean; readonly policy?: ManagedPolicySummary } = {},
) =>
  McpServerTrial.layer.pipe(
    Layer.provide(
      Layer.mock(McpClientOAuth.McpClientOAuth)({
        holdsToken: () => Effect.succeed(false),
        answers: () => Effect.succeed(true),
        status: () => Effect.succeed(options.signIn === true ? "signedOut" : "noSignIn"),
      }),
    ),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest(
        {
          mcpServers: Object.fromEntries(
            Object.entries(saved).map(([name, transport]) => [name, { enabled: true, transport }]),
          ),
        },
        options.policy,
      ),
    ),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(NodeServices.layer),
  );

const http = (url: string, key?: string): McpServerTransport => ({
  type: "http",
  url,
  headers:
    key === undefined ? [] : [{ name: "Authorization", value: `Bearer ${key}`, sensitive: true }],
});

const tryIt = (transport: McpServerTransport, server?: string) =>
  Effect.gen(function* () {
    const trial = yield* McpServerTrial.McpServerTrial;
    return yield* trial.run({
      transport,
      ...(server === undefined ? {} : { server: McpServerName.make(server) }),
    });
  });
const reasonOf = (result: McpServerTryResult) =>
  result.outcome === "failed" ? result.reason : result.outcome;

/** A command and the ids of the processes it starts, once it has. */
const command = Effect.fn("command")(function* (mode: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-mcp-trial-" });
  const script = path.join(folder, "server.cjs");
  const pids = path.join(folder, "pids");
  yield* fs.writeFileString(script, SERVER);
  const transport = (key: string): McpServerTransport => ({
    type: "stdio",
    command: process.execPath,
    args: [script, mode, pids],
    env: [{ name: "KEY", value: key, sensitive: false }],
  });
  const started = Effect.callback<ReadonlyArray<number>>((resume) => {
    const read = () => {
      const text = NodeFS.existsSync(pids) ? NodeFS.readFileSync(pids, "utf8") : "";
      if (!/^\d+ \d+$/.test(text)) return;
      watcher.close();
      resume(Effect.succeed(text.split(" ").map(Number)));
    };
    const watcher = NodeFS.watch(folder, read);
    read();
    return Effect.sync(() => watcher.close());
  });
  return { transport, started };
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    // A stopped process waits as a zombie until its parent notices.
    return !/^State:\s+Z/m.test(NodeFS.readFileSync(`/proc/${pid}/status`, "utf8"));
  } catch {
    return false;
  }
};

it.live("counts the tools of a server that answers, and says why another doesn't", () =>
  Effect.gen(function* () {
    const { url } = yield* upstream;
    yield* Effect.gen(function* () {
      assert.deepEqual(yield* tryIt(http(`${url}/open`)), { outcome: "answered", tools: 1 });
      assert.deepEqual(yield* tryIt(http(`${url}/key`, "right-key")), {
        outcome: "answered",
        tools: 1,
      });
      assert.equal(reasonOf(yield* tryIt(http(`${url}/key`))), "key-missing");
      const refused = yield* tryIt(http(`${url}/key`, "wrong-key"));
      assert.deepEqual(refused, { outcome: "failed", reason: "key-refused" });
      assert.equal(reasonOf(yield* tryIt(http(`${url}/page`))), "not-a-server");
      // A key goes to the address typed, never where that sends it.
      assert.equal(reasonOf(yield* tryIt(http(`${url}/moved`, "right-key"))), "not-a-server");
      assert.equal(reasonOf(yield* tryIt(http("http://127.0.0.1:1/mcp"))), "unreachable");
      assert.deepEqual(yield* tryIt(http("https://${YB_482_NOT_SET}/mcp")), {
        outcome: "failed",
        reason: "variable-missing",
        variables: ["YB_482_NOT_SET"],
      });
    }).pipe(Effect.provide(layerFor()));
    assert.deepEqual(
      yield* tryIt(http(`${url}/key`)).pipe(Effect.provide(layerFor({}, { signIn: true }))),
      { outcome: "sign-in" },
    );
  }).pipe(Effect.scoped),
);

it.live("tries a saved server with the values its client can't see", () =>
  Effect.gen(function* () {
    const { url } = yield* upstream;
    const saved = http(`${url}/hidden-path`, "right-key");
    yield* Effect.gen(function* () {
      const shown = shownTransport(saved);
      assert.equal(reasonOf(yield* tryIt(shown, "base")), "answered");
      // Another server's name, or none, gives nothing away.
      assert.equal(reasonOf(yield* tryIt(shown)), "hidden-value");
    }).pipe(Effect.provide(layerFor({ base: saved })));
  }).pipe(Effect.scoped),
);

it.live("tries a saved server's variable or header under the new name it is given", () =>
  Effect.gen(function* () {
    const { url } = yield* upstream;
    const { transport } = yield* command("answer");
    const renamed = (name: string, server: string, variable: string) => ({
      name,
      value: "",
      sensitive: true,
      valueRedacted: true,
      storedAs: { server, variable },
    });
    const header = (server: string): McpServerTransport => ({
      type: "http",
      url: `${url}/key`,
      headers: [renamed("Authorization", server, "X-Old")],
    });
    const variable = (server: string): McpServerTransport => ({
      ...(shownTransport(transport("right-key")) as McpStdioTransport),
      env: [renamed("KEY", server, "OLD_KEY")],
    });
    const web: McpServerTransport = {
      type: "http",
      url: `${url}/key`,
      headers: [{ name: "X-Old", value: "Bearer right-key", sensitive: true }],
    };
    const local: McpServerTransport = {
      ...(transport("right-key") as McpStdioTransport),
      env: [{ name: "OLD_KEY", value: "right-key", sensitive: true }],
    };
    yield* Effect.gen(function* () {
      assert.deepEqual(yield* tryIt(header("web"), "web"), { outcome: "answered", tools: 1 });
      assert.deepEqual(yield* tryIt(variable("local"), "local"), {
        outcome: "answered",
        tools: 2,
      });
      // Only the server being changed gives its values.
      assert.equal(reasonOf(yield* tryIt(header("web"), "other")), "key-missing");
      assert.equal(reasonOf(yield* tryIt(header("web"))), "key-missing");
    }).pipe(Effect.provide(layerFor({ web, local, other: http(`${url}/open`) })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("runs a command without the server's own variables and leaves no process behind", () =>
  Effect.gen(function* () {
    const { transport, started } = yield* command("answer");
    assert.deepEqual(yield* tryIt(transport("right-key")), { outcome: "answered", tools: 2 });
    assert.deepEqual((yield* started).filter(alive), []);

    const exits = yield* command("exit");
    assert.equal(reasonOf(yield* tryIt(exits.transport("right-key"))), "command-stopped");
    assert.deepEqual((yield* exits.started).filter(alive), []);

    const missing = yield* tryIt({
      type: "stdio",
      command: "yb-482-no-such-command",
      args: [],
      env: [],
    });
    assert.equal(reasonOf(missing), "command-not-found");
  }).pipe(Effect.scoped, Effect.provide(layerFor())),
);

it.live("stops the command and what it started when the window closes", () =>
  Effect.gen(function* () {
    const { transport, started } = yield* command("silent");
    const trying = yield* Effect.forkChild(tryIt(transport("right-key")));
    const pids = yield* started;
    assert.deepEqual(pids.filter(alive), pids);
    yield* Fiber.interrupt(trying);
    assert.deepEqual(pids.filter(alive), []);
  }).pipe(Effect.scoped, Effect.provide(layerFor())),
);

it.live("runs nothing where an administrator keeps the servers", () =>
  Effect.gen(function* () {
    const { transport } = yield* command("answer");
    const refused = yield* Effect.flip(tryIt(transport("right-key")));
    assert.equal(refused.operation, "write-managed-setting");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      layerFor(
        {},
        { policy: { organization: "Example", lockedSettings: ["mcpServers"] } as never },
      ),
    ),
  ),
);
