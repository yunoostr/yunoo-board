// @effect-diagnostics nodeBuiltinImport:off - the fake omp's log is read with node:fs.
import * as NodeFS from "node:fs";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  type ModelSelection,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as AcpRegistrySupport from "@yunoo/provider-acp-registry/server/AcpRegistrySupport";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import {
  type ProviderAdapterV2Error,
  type ProviderAdapterV2Event,
  ProviderAdapterV2RuntimePolicy,
  type ProviderAdapterV2TurnInput,
} from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { OmpSettings } from "../settings.ts";
import { OmpDriver } from "./driver.ts";

const decodeSettings = Schema.decodeSync(OmpSettings);

/**
 * Speaks the part of `omp acp` 19.7.0 a turn uses, with its `model` and `thinking` options. It
 * logs each launch and option write, and dies on the first prompt it ever gets.
 */
const fakeOmpAcp = (logPath: string, diedPath: string) => `
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const log = (entry) => appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + "\\n");
log({ argv: process.argv.slice(2), cwd: process.cwd() });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const choices = (values) => values.map((value) => ({ value, name: value }));
let model = "openrouter/openai/gpt-5.5";
let thinking = "medium";
const configOptions = () => [
  { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: choices(["default", "plan"]) },
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: choices(["openrouter/openai/gpt-5.5", "openrouter/anthropic/claude-haiku-5.5"]) },
  { id: "thinking", name: "Thinking", category: "thought_level", type: "select", currentValue: thinking, options: choices(["off", "auto", "low", "medium", "high"]) },
];
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize") {
    send({ id, result: {
      protocolVersion: 1,
      agentInfo: { name: "omp", title: "omp", version: "19.7.0" },
      authMethods: [],
      agentCapabilities: { loadSession: true, promptCapabilities: { image: true, embeddedContext: true }, sessionCapabilities: { resume: {}, close: {} } },
      _meta: { steering: { supported: true } },
    } });
  } else if (method === "session/new" || method === "session/load" || method === "session/resume") {
    send({ id, result: { sessionId: params.sessionId ?? "omp-session", configOptions: configOptions() } });
  } else if (method === "session/set_config_option") {
    log({ set: [params.configId, params.value] });
    if (params.configId === "model") model = params.value;
    if (params.configId === "thinking") thinking = params.value;
    send({ id, result: { configOptions: configOptions() } });
  } else if (method === "session/prompt") {
    if (!existsSync(${JSON.stringify(diedPath)})) {
      writeFileSync(${JSON.stringify(diedPath)}, "");
      process.stderr.write("loading extensions\\nomp: provider stream crashed\\n");
      process.exit(1);
    }
    send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello from omp" } } } });
    send({ id, result: { stopReason: "end_turn" } });
  } else {
    send({ id, result: {} });
  }
});
`;

const LogEntry = Schema.fromJsonString(
  Schema.Struct({
    argv: Schema.optional(Schema.Array(Schema.String)),
    cwd: Schema.optional(Schema.String),
    set: Schema.optional(Schema.Tuple([Schema.String, Schema.String])),
    mcpServers: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String }))),
  }),
);
const decodeLogEntry = Schema.decodeSync(LogEntry);
const readLog = (logPath: string) =>
  NodeFS.readFileSync(logPath, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => decodeLogEntry(line));

/** Answers any prompt with a thread title, and logs the launch and what `session/new` carries. */
const fakeOmpTitleAcp = (logPath: string, reply: string) => `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const log = (entry) => appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + "\\n");
log({ argv: process.argv.slice(2), cwd: process.cwd() });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const choices = (values) => values.map((value) => ({ value, name: value }));
let model = "openrouter/openai/gpt-5.5";
const configOptions = () => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: choices(["openrouter/openai/gpt-5.5", "openrouter/anthropic/claude-haiku-5.5"]) },
];
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentInfo: { name: "omp", title: "omp", version: "19.7.0" }, authMethods: [], agentCapabilities: { sessionCapabilities: { close: {} } } } });
  } else if (method === "session/new") {
    log({ mcpServers: params.mcpServers });
    send({ id, result: { sessionId: "omp-title", configOptions: configOptions() } });
  } else if (method === "session/set_config_option") {
    log({ set: [params.configId, params.value] });
    if (params.configId === "model") model = params.value;
    send({ id, result: { configOptions: configOptions() } });
  } else if (method === "session/prompt") {
    ${reply}
  } else {
    send({ id, result: {} });
  }
});
`;

// A local command never reaches the registry, so the catalog gets no network.
const noNetwork = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die("no network in this test")),
);

const driverLayer = AcpRegistrySupport.layerFromHost.pipe(
  Layer.provide(noNetwork),
  Layer.provideMerge(TestProviderHost.layer({ runBackgroundWork: false })),
  Layer.provideMerge(IdAllocator.layer),
  Layer.provideMerge(McpProviderSessions.layer),
  Layer.provideMerge(
    Layer.succeed(
      ProviderEventLoggers.ProviderEventLoggers,
      ProviderEventLoggers.NoOpProviderEventLoggers,
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const collectTurn = (events: Stream.Stream<ProviderAdapterV2Event, ProviderAdapterV2Error>) =>
  events.pipe(
    Stream.takeUntil((event) => event.type === "turn.terminal"),
    Stream.runCollect,
    Effect.map((collected) => Array.from(collected)),
  );

describe("OmpDriver", () => {
  it.layer(driverLayer, { excludeTestServices: true })("with a fake omp", (it) => {
    it.effect("runs a thread on omp acp and relaunches it after omp dies", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-driver-test-" });
        const workspace = `${directory}/project`;
        yield* fs.makeDirectory(workspace);
        const logPath = `${directory}/omp.log`;
        const binaryPath = writeFakeCli({
          directory,
          name: "omp",
          source: fakeOmpAcp(logPath, `${directory}/died`),
        });
        const instanceId = ProviderInstanceId.make("omp_test");
        const instance = yield* OmpDriver.create({
          instanceId,
          displayName: "OhMyPi",
          accentColor: undefined,
          enabled: true,
          environment: [],
          config: decodeSettings({ enabled: true, binaryPath, launchArgs: "--no-lsp" }),
        });
        assert.equal(instance.driverKind, "omp");

        const adapter = instance.orchestrationAdapter;
        const threadId = ThreadId.make("thread-omp-driver");
        const options: ModelSelection["options"] = [{ id: "thinking", value: "high" }];
        const modelSelection = {
          instanceId,
          model: "openrouter/anthropic/claude-haiku-5.5",
          options,
        };
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: workspace,
        });
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-omp-driver"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        const turnInput = (ordinal: number): ProviderAdapterV2TurnInput => {
          const suffix = `${threadId}:${ordinal}`;
          return {
            appThread: {
              createdBy: "user",
              creationSource: "web",
              id: threadId,
              projectId: ProjectId.make(`project:${threadId}`),
              title: "OhMyPi driver test",
              providerInstanceId: instanceId,
              modelSelection,
              runtimeMode: runtimePolicy.runtimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              activeProviderThreadId: providerThread.id,
              lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
            threadId,
            runId: RunId.make(`run:${suffix}`),
            runOrdinal: ordinal,
            providerTurnOrdinal: ordinal,
            attemptId: RunAttemptId.make(`attempt:${suffix}`),
            rootNodeId: NodeId.make(`node:${suffix}`),
            providerThread,
            message: {
              createdBy: "user",
              creationSource: "web",
              messageId: MessageId.make(`message:${suffix}`),
              text: "Say hello",
              attachments: [],
            },
            modelSelection,
            runtimePolicy,
          };
        };

        yield* session.startTurn(turnInput(1));
        const died = (yield* collectTurn(session.events)).find(
          (event) => event.type === "turn.terminal",
        );
        if (died?.type !== "turn.terminal" || died.status !== "failed") {
          return yield* Effect.die("a dead omp must fail its turn");
        }
        assert.equal(
          died.failure.message,
          "OhMyPi stopped unexpectedly.\nloading extensions\nomp: provider stream crashed",
        );

        yield* session.startTurn(turnInput(2));
        const answered = yield* collectTurn(session.events);
        const completed = answered.find((event) => event.type === "turn.terminal");
        assert.equal(
          completed?.type === "turn.terminal" ? completed.status : undefined,
          "completed",
        );

        const log = readLog(logPath);
        // The status probe's `--version` runs in yunoo's home; threads run `omp acp`.
        const launches = log.filter((entry) => entry.argv?.[0] === "acp");
        assert.equal(launches.length, 2, "the next message relaunches omp acp");
        for (const launch of launches) {
          assert.deepEqual(launch.argv, ["acp", "--approval-mode", "always-ask", "--no-lsp"]);
          assert.equal(launch.cwd, NodeFS.realpathSync(workspace));
        }
        // The thread's model and effort, written to omp's own options on each launch.
        assert.deepEqual(
          log.flatMap((entry) => (entry.set === undefined ? [] : [entry.set])),
          [
            ["model", "openrouter/anthropic/claude-haiku-5.5"],
            ["thinking", "high"],
            ["model", "openrouter/anthropic/claude-haiku-5.5"],
            ["thinking", "high"],
          ],
        );
      }),
    );

    it.effect(
      "generates a thread title on omp acp, with always-ask approvals and no MCP server",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-title-test-" });
          const logPath = `${directory}/omp.log`;
          const binaryPath = writeFakeCli({
            directory,
            name: "omp",
            source: fakeOmpTitleAcp(
              logPath,
              `send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: '{"title":"Fix the login redirect"}' } } } });
    send({ id, result: { stopReason: "end_turn" } });`,
            ),
          });
          const instance = yield* OmpDriver.create({
            instanceId: ProviderInstanceId.make("omp_title"),
            displayName: "OhMyPi",
            accentColor: undefined,
            enabled: true,
            environment: [],
            config: decodeSettings({ enabled: true, binaryPath, launchArgs: "--no-lsp" }),
          });
          const generated = yield* instance.textGeneration.generateThreadTitle({
            cwd: directory,
            message: "the login page redirects me twice",
            modelSelection: {
              instanceId: instance.instanceId,
              model: "openrouter/anthropic/claude-haiku-5.5",
            },
          });
          assert.equal(generated.title, "Fix the login redirect");
          const log = readLog(logPath);
          const argv = log.find((entry) => entry.argv?.[0] === "acp")?.argv ?? [];
          const sessionDir = argv[argv.indexOf("--session-dir") + 1] ?? "";
          assert.deepEqual(argv, [
            "acp",
            "--approval-mode",
            "always-ask",
            "--no-lsp",
            "--session-dir",
            sessionDir,
            "--thinking",
            "low",
          ]);
          assert.equal(NodeFS.existsSync(sessionDir), false, "the session directory is removed");
          assert.deepEqual(log.find((entry) => entry.mcpServers !== undefined)?.mcpServers, []);
          assert.deepEqual(
            log.flatMap((entry) => (entry.set === undefined ? [] : [entry.set])),
            [["model", "openrouter/anthropic/claude-haiku-5.5"]],
          );
        }),
    );

    it.effect("fails with the usual error when omp stops during a generation", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-title-dies-" });
        const binaryPath = writeFakeCli({
          directory,
          name: "omp",
          source: fakeOmpTitleAcp(`${directory}/omp.log`, "process.exit(1);"),
        });
        const instance = yield* OmpDriver.create({
          instanceId: ProviderInstanceId.make("omp_title_dies"),
          displayName: "OhMyPi",
          accentColor: undefined,
          enabled: true,
          environment: [],
          config: decodeSettings({ enabled: true, binaryPath }),
        });
        const failure = yield* Effect.flip(
          instance.textGeneration.generateThreadTitle({
            cwd: directory,
            message: "the login page redirects me twice",
            modelSelection: { instanceId: instance.instanceId, model: "default" },
          }),
        );
        assert.equal(failure._tag, "TextGenerationError");
        assert.equal(failure.operation, "generateThreadTitle");
      }),
    );

    it.effect("fails a thread with a clear message when omp is missing", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-driver-missing-" });
        const instance = yield* OmpDriver.create({
          instanceId: ProviderInstanceId.make("omp_missing"),
          displayName: "OhMyPi",
          accentColor: undefined,
          enabled: true,
          environment: [],
          config: decodeSettings({ enabled: true, binaryPath: `${directory}/no-such-omp` }),
        });
        const threadId = ThreadId.make("thread-omp-missing");
        const modelSelection = { instanceId: instance.instanceId, model: "default" };
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: directory,
        });
        const opened = yield* Effect.exit(
          instance.orchestrationAdapter
            .openSession({
              threadId,
              providerSessionId: ProviderSessionId.make("provider-session-omp-missing"),
              modelSelection,
              runtimePolicy,
            })
            .pipe(
              Effect.flatMap((session) =>
                session.ensureThread({ threadId, modelSelection, runtimePolicy }),
              ),
            ),
        );
        assert.isTrue(opened._tag === "Failure", "a missing omp cannot start a thread");
        // The open fails on spawning `omp acp`, not on a placeholder.
        assert.include(String(opened), "Failed to spawn ACP process");
        assert.include(String(opened), "no-such-omp acp --approval-mode always-ask");
      }),
    );
  });
});
