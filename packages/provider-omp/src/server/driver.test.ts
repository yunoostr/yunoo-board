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
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as AcpRegistrySupport from "@yunoo/provider-acp-registry/server/AcpRegistrySupport";
import { makeProviderFailure } from "@yunoo/provider-core/server/failure";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import {
  type ProviderAdapterV2Error,
  ProviderAdapterBotSecretsError,
  type ProviderAdapterV2BotSecrets,
  type ProviderAdapterV2Event,
  type ProviderAdapterV2OpenSessionInput,
  ProviderAdapterV2RuntimePolicy,
  type ProviderAdapterV2TurnInput,
} from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import { fallbackTextGenerationModelSelection } from "@yunoo/shared/serverSettings";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { OmpSettings } from "../settings.ts";
import { OmpDriver } from "./driver.ts";

const decodeSettings = Schema.decodeSync(OmpSettings);

/**
 * Speaks the part of `omp acp` 19.7.0 a turn uses, with its `model` and `thinking` options. It
 * logs each launch, session open and option write, keeps each session's last prompt on disk as omp
 * keeps its sessions, and, given `diedPath`, dies on the first prompt it ever gets. A prompt
 * containing "[hold]" streams a thought, then answers only once a `release` file sits beside the log.
 */
const fakeOmpAcp = (logPath: string, diedPath?: string) => `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const sessionFile = (sessionId) => join(dirname(${JSON.stringify(logPath)}), "session-" + sessionId);
import { createInterface } from "node:readline";
const log = (entry) => appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + "\\n");
log({ argv: process.argv.slice(2), cwd: process.cwd(), keys: Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("MADE_UP_"))) });
const instructionsAt = process.argv.indexOf("--append-system-prompt");
if (instructionsAt >= 0) {
  const instructionsPath = process.argv[instructionsAt + 1];
  log({ instructionsPath, instructions: readFileSync(instructionsPath, "utf8") });
}
// Each launch names its new sessions apart, so a resumed session is told from a fresh one.
const launch = readFileSync(${JSON.stringify(logPath)}, "utf8").split("\\n").filter((line) => line.includes('"argv":["acp"')).length;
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
    const sessionId = params.sessionId ?? "omp-session-" + launch;
    log({ method, sessionId });
    send({ id, result: { sessionId, configOptions: configOptions() } });
  } else if (method === "session/set_config_option") {
    log({ set: [params.configId, params.value] });
    if (params.configId === "model") model = params.value;
    if (params.configId === "thinking") thinking = params.value;
    send({ id, result: { configOptions: configOptions() } });
  } else if (method === "session/prompt") {
    const died = ${JSON.stringify(diedPath ?? null)};
    if (died !== null && !existsSync(died)) {
      writeFileSync(died, "");
      process.stderr.write("loading extensions\\nomp: provider stream crashed\\n");
      process.exit(1);
    }
    const file = sessionFile(params.sessionId);
    const previous = existsSync(file) ? readFileSync(file, "utf8") : "nothing";
    const text = params.prompt.map((part) => part.text ?? "").join("");
    log({ prompt: text });
    writeFileSync(file, /<user_request>\\n([^<]*)\\n<\\/user_request>/.exec(text)?.[1] ?? text);
    const answer = () => {
      send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello from omp, you said before: " + previous } } } });
      send({ id, result: { stopReason: "end_turn" } });
    };
    if (!text.includes("[hold]")) return answer();
    send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "holding" } } } });
    const release = join(dirname(${JSON.stringify(logPath)}), "release");
    const wait = setInterval(() => { if (existsSync(release)) { clearInterval(wait); answer(); } }, 20);
  } else {
    send({ id, result: {} });
  }
});
`;

const LogEntry = Schema.fromJsonString(
  Schema.Struct({
    promptedOn: Schema.optional(Schema.String),
    argv: Schema.optional(Schema.Array(Schema.String)),
    cwd: Schema.optional(Schema.String),
    /** The variables named `MADE_UP_…` it was launched with. */
    keys: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    set: Schema.optional(Schema.Tuple([Schema.String, Schema.String])),
    method: Schema.optional(Schema.String),
    sessionId: Schema.optional(Schema.String),
    instructionsPath: Schema.optional(Schema.String),
    instructions: Schema.optional(Schema.String),
    prompt: Schema.optional(Schema.String),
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
const fakeOmpTitleAcp = (
  logPath: string,
  reply: string,
  models: {
    /** What `omp models --json` prints, whatever the user's `enabledModels` setting. */
    readonly listed: ReadonlyArray<string>;
    /** What a session offers, which follows `enabledModels`; it starts on the first one. */
    readonly offered: ReadonlyArray<string>;
    readonly refusesModelChange?: boolean;
  } = {
    listed: [],
    offered: ["openrouter/openai/gpt-5.5", "openrouter/anthropic/claude-haiku-5.5"],
  },
) => `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const log = (entry) => appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + "\\n");
if (process.argv.includes("--version")) {
  process.stdout.write("19.7.0");
  process.exit(0);
}
if (process.argv[2] === "models") {
  process.stdout.write(JSON.stringify({ models: ${JSON.stringify(
    models.listed.map((slug) => {
      const [provider, ...id] = slug.split("/");
      return { provider, id: id.join("/") };
    }),
  )} }));
  process.exit(0);
}
log({ argv: process.argv.slice(2), cwd: process.cwd() });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const choices = (values) => values.map((value) => ({ value, name: value }));
const offered = ${JSON.stringify(models.offered)};
let model = offered[0];
const configOptions = () => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: choices(offered) },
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
    if (${models.refusesModelChange === true}) {
      send({ id, error: { code: -32603, message: "Unknown ACP model: " + params.value } });
      return;
    }
    if (params.configId === "model") model = params.value;
    send({ id, result: { configOptions: configOptions() } });
  } else if (method === "session/prompt") {
    log({ promptedOn: model });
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

/** Opens a thread on a fake omp, with a turn builder for the given runtime mode. */
const openOmpThread = Effect.fn("openOmpThread")(function* (input: {
  readonly name: string;
  readonly diesOnFirstPrompt: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly bot?: ProviderAdapterV2RuntimePolicy["bot"];
  readonly botSecrets?: ProviderAdapterV2OpenSessionInput["botSecrets"];
}) {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: `omp-${input.name}-` });
  const workspace = `${directory}/project`;
  yield* fs.makeDirectory(workspace);
  const logPath = `${directory}/omp.log`;
  const binaryPath = writeFakeCli({
    directory,
    name: "omp",
    source: fakeOmpAcp(logPath, input.diesOnFirstPrompt ? `${directory}/died` : undefined),
  });
  const instanceId = ProviderInstanceId.make(`omp_${input.name}`);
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
  const threadId = ThreadId.make(`thread-omp-${input.name}`);
  const options: ModelSelection["options"] = [{ id: "thinking", value: "high" }];
  const modelSelection = {
    instanceId,
    model: "openrouter/anthropic/claude-haiku-5.5",
    options,
  };
  const policy = (runtimeMode: RuntimeMode) =>
    ProviderAdapterV2RuntimePolicy.make({
      runtimeMode,
      interactionMode: "default",
      cwd: workspace,
      ...(input.bot === undefined ? {} : { bot: input.bot }),
    });
  const runtimePolicy = policy(input.runtimeMode);
  const session = yield* adapter.openSession({
    threadId,
    providerSessionId: ProviderSessionId.make(`provider-session-omp-${input.name}`),
    modelSelection,
    runtimePolicy,
    ...(input.botSecrets === undefined ? {} : { botSecrets: input.botSecrets }),
  });
  const providerThread = yield* session.ensureThread({
    threadId,
    modelSelection,
    runtimePolicy,
  });
  const now = yield* DateTime.now;
  const turnInput = (
    ordinal: number,
    runtimeMode: RuntimeMode = input.runtimeMode,
    text = "Say hello",
  ): ProviderAdapterV2TurnInput => {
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
        runtimeMode,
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
        text,
        attachments: [],
      },
      modelSelection,
      runtimePolicy: policy(runtimeMode),
    };
  };
  return { session, turnInput, logPath, workspace, directory };
});

/** The `--approval-mode` of each `omp acp` launch, in order. */
const launchedModes = (logPath: string) =>
  readLog(logPath).flatMap((entry) =>
    entry.argv?.[0] === "acp" ? [entry.argv[entry.argv.indexOf("--approval-mode") + 1]] : [],
  );

const turnStatus = (events: ReadonlyArray<ProviderAdapterV2Event>) => {
  const terminal = events.find((event) => event.type === "turn.terminal");
  return terminal?.type === "turn.terminal" ? terminal.status : undefined;
};

/** The turn's answer as its last assistant message update shows it. */
const assistantText = (events: ReadonlyArray<ProviderAdapterV2Event>) =>
  events
    .flatMap((event) =>
      event.type === "turn_item.updated" && event.turnItem.type === "assistant_message"
        ? [event.turnItem.text]
        : [],
    )
    .at(-1);

describe("OmpDriver", () => {
  it.layer(driverLayer, { excludeTestServices: true })("with a fake omp", (it) => {
    it.effect("runs a thread on omp acp and relaunches it after omp dies", () =>
      Effect.gen(function* () {
        const { session, turnInput, logPath, workspace } = yield* openOmpThread({
          name: "driver",
          diesOnFirstPrompt: true,
          runtimeMode: "approval-required",
        });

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
        // The relaunch after the crash resumes the thread's session; the second omp opens no empty one.
        const secondLaunch = log.findLastIndex((entry) => entry.argv?.[0] === "acp");
        const sessionRequests = log
          .slice(secondLaunch)
          .flatMap((entry) => (entry.method === undefined ? [] : [entry.method]));
        assert.deepEqual(sessionRequests, ["session/resume"]);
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

    it.effect("relaunches omp acp with the new approval mode and resumes the same session", () =>
      Effect.gen(function* () {
        const { session, turnInput, logPath } = yield* openOmpThread({
          name: "mode-switch",
          diesOnFirstPrompt: false,
          runtimeMode: "approval-required",
        });

        yield* session.startTurn(turnInput(1, "approval-required", "My name is Ada"));
        const first = yield* collectTurn(session.events);
        assert.equal(assistantText(first), "Hello from omp, you said before: nothing");

        // Supervised to Full access between two turns.
        yield* session.startTurn(turnInput(2, "full-access", "What is my name?"));
        const second = yield* collectTurn(session.events);
        const completed = second.find((event) => event.type === "turn.terminal");
        assert.equal(
          completed?.type === "turn.terminal" ? completed.status : undefined,
          "completed",
        );
        // The resumed omp session still has the first message.
        assert.equal(assistantText(second), "Hello from omp, you said before: My name is Ada");

        // A third turn in the same mode reuses the running omp.
        yield* session.startTurn(turnInput(3, "full-access", "Thanks"));
        yield* collectTurn(session.events);

        const log = readLog(logPath);
        assert.deepEqual(
          log.flatMap((entry) => (entry.argv?.[0] === "acp" ? [entry.argv] : [])),
          [
            ["acp", "--approval-mode", "always-ask", "--no-lsp"],
            ["acp", "--approval-mode", "yolo", "--no-lsp"],
          ],
        );
        // The relaunched omp resumes the thread's session without opening an empty one first.
        const relaunch = log.findIndex((entry) => entry.argv?.includes("yolo") === true);
        assert.deepEqual(
          log
            .slice(relaunch)
            .flatMap((entry) =>
              entry.method === undefined ? [] : [[entry.method, entry.sessionId]],
            ),
          [["session/resume", "omp-session-1"]],
        );
      }),
    );

    it.effect("launches a bot's thread with its instructions, skills and permissions", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const bot = {
          instructions: "<bot>\nYou are Arthur. Always start your answer with Arthur:\n</bot>",
          soulPath: "/bots/arthur/SOUL.md",
          memoryDir: "/bots/arthur/memory",
          memoryIndexPath: "/bots/arthur/MEMORY.md",
          skillsDir: "/bots/arthur/skills",
          skills: ["tdd"],
          ownSkillDirs: ["/bots/arthur/skills/review"],
        };
        const { session, turnInput, logPath, workspace } = yield* openOmpThread({
          name: "bot",
          diesOnFirstPrompt: false,
          runtimeMode: "approval-required",
          bot,
        });
        const botTurn = (ordinal: number, runtimeMode: RuntimeMode) => {
          const input = turnInput(ordinal, runtimeMode, `Task ${ordinal}`);
          return { ...input, runtimePolicy: { ...input.runtimePolicy, bot } };
        };

        yield* session.startTurn(botTurn(1, "approval-required"));
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");

        const firstLaunch = readLog(logPath).find((entry) => entry.argv?.[0] === "acp");
        const instructionsPath =
          firstLaunch?.argv?.[firstLaunch.argv.indexOf("--append-system-prompt") + 1] ?? "";
        assert.deepEqual(firstLaunch?.argv, [
          "acp",
          "--approval-mode",
          "always-ask",
          "--no-lsp",
          "--append-system-prompt",
          instructionsPath,
          "--skills",
          "tdd",
          "--skill",
          "/bots/arthur/skills/review",
        ]);
        // omp read the bot's instructions from a file outside the thread's folder.
        assert.notEqual(instructionsPath, "");
        assert.isFalse(instructionsPath.startsWith(NodeFS.realpathSync(workspace)));
        assert.equal(
          readLog(logPath).find((entry) => entry.instructionsPath === instructionsPath)
            ?.instructions,
          bot.instructions,
        );
        // Turns do not send them again.
        const prompts = readLog(logPath).flatMap((entry) =>
          entry.prompt === undefined ? [] : [entry.prompt],
        );
        assert.isFalse(prompts.some((prompt) => prompt.includes("You are Arthur")));

        // A relaunch for another mode replaces the file, and the old one is gone.
        yield* session.startTurn(botTurn(2, "full-access"));
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
        const launches = readLog(logPath).flatMap((entry) =>
          entry.argv?.[0] === "acp" ? [entry.argv] : [],
        );
        assert.equal(launches[1]?.[2], "yolo");
        const secondFile = launches[1]?.[launches[1].indexOf("--append-system-prompt") + 1] ?? "";
        assert.notEqual(secondFile, instructionsPath);
        assert.isFalse(yield* fs.exists(instructionsPath));
        assert.isTrue(yield* fs.exists(secondFile));
      }),
    );

    it.effect("launches each bot's omp with its own keys, and again once they change", () =>
      Effect.gen(function* () {
        // Every value is made up.
        const open = Effect.fnUntraced(function* (name: string, value: string) {
          let keys: ProviderAdapterV2BotSecrets | undefined = {
            MADE_UP_SHOP: Redacted.make(value),
          };
          const bot = (secretsRevision: string) => ({
            instructions: "<bot>\nYou help.\n</bot>",
            soulPath: `/bots/${name}/SOUL.md`,
            memoryDir: `/bots/${name}/memory`,
            memoryIndexPath: `/bots/${name}/MEMORY.md`,
            skillsDir: `/bots/${name}/skills`,
            skills: [],
            ownSkillDirs: [],
            secretsRevision,
          });
          const thread = yield* openOmpThread({
            name: `keys-${name}`,
            diesOnFirstPrompt: false,
            runtimeMode: "full-access",
            bot: bot("one"),
            botSecrets: (threadId) =>
              Effect.suspend(() =>
                keys === undefined
                  ? Effect.fail(new ProviderAdapterBotSecretsError({ threadId }))
                  : Effect.succeed(keys),
              ),
          });
          const startTurn = (ordinal: number, revision: string) => {
            const input = thread.turnInput(ordinal);
            return thread.session.startTurn({
              ...input,
              runtimePolicy: { ...input.runtimePolicy, bot: bot(revision) },
            });
          };
          return {
            startTurn,
            turn: (ordinal: number, revision: string) =>
              startTurn(ordinal, revision).pipe(
                Effect.andThen(collectTurn(thread.session.events)),
                Effect.map(assistantText),
              ),
            change: (next: typeof keys) => void (keys = next),
            launched: () =>
              readLog(thread.logPath).flatMap(({ argv, keys }) =>
                argv?.[0] === "acp" ? [keys] : [],
              ),
          };
        });
        const [hugo, lea] = yield* Effect.all([open("hugo", "hugo-1"), open("lea", "lea-1")], {
          concurrency: "unbounded",
        });
        yield* Effect.all([hugo.turn(1, "one"), lea.turn(1, "one")], { concurrency: "unbounded" });
        assert.deepEqual(hugo.launched(), [{ MADE_UP_SHOP: "hugo-1" }]);
        assert.deepEqual(lea.launched(), [{ MADE_UP_SHOP: "lea-1" }]);

        // Its session goes on in the new process, without the key it no longer has.
        hugo.change({ MADE_UP_MAIL: Redacted.make("hugo-2") });
        assert.equal(yield* hugo.turn(2, "two"), "Hello from omp, you said before: Say hello");
        yield* lea.turn(2, "one");
        assert.deepEqual(hugo.launched().slice(1), [{ MADE_UP_MAIL: "hugo-2" }]);
        assert.lengthOf(lea.launched(), 1);

        // Keys that cannot be read start nothing, and the message sent again does.
        hugo.change(undefined);
        const refused = yield* Effect.flip(hugo.startTurn(3, "three"));
        assert.include(
          makeProviderFailure({ cause: refused, class: "unknown" }).message,
          "This bot's keys could not be read",
        );
        assert.lengthOf(hugo.launched(), 2);
        hugo.change({});
        yield* hugo.turn(4, "three");
        assert.deepEqual(hugo.launched().slice(2), [{}]);
      }),
    );

    it.effect("relaunches omp acp as always-ask when Full access goes back to Supervised", () =>
      Effect.gen(function* () {
        const { session, turnInput, logPath } = yield* openOmpThread({
          name: "back-to-supervised",
          diesOnFirstPrompt: false,
          runtimeMode: "full-access",
        });
        yield* session.startTurn(turnInput(1, "full-access"));
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
        yield* session.startTurn(turnInput(2, "approval-required"));
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
        assert.deepEqual(launchedModes(logPath), ["yolo", "always-ask"]);
      }),
    );

    it.effect(
      "relaunches an omp that died in Full access as always-ask for a Supervised turn",
      () =>
        Effect.gen(function* () {
          const { session, turnInput, logPath } = yield* openOmpThread({
            name: "died-in-full-access",
            diesOnFirstPrompt: true,
            runtimeMode: "full-access",
          });
          yield* session.startTurn(turnInput(1, "full-access"));
          assert.equal(turnStatus(yield* collectTurn(session.events)), "failed");
          yield* session.startTurn(turnInput(2, "approval-required"));
          assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
          // Never back to yolo: the relaunch takes the Supervised turn's mode.
          assert.deepEqual(launchedModes(logPath), ["yolo", "always-ask"]);
        }),
    );

    it.effect("keeps a running turn in its mode and relaunches only after it ends", () =>
      Effect.gen(function* () {
        const { session, turnInput, logPath, directory } = yield* openOmpThread({
          name: "switch-mid-turn",
          diesOnFirstPrompt: false,
          runtimeMode: "approval-required",
        });
        yield* session.startTurn(turnInput(1, "approval-required", "[hold] long task"));
        // omp is mid-turn once its first thought arrives.
        yield* session.events.pipe(
          Stream.filter(
            (event) => event.type === "turn_item.updated" && event.turnItem.type === "reasoning",
          ),
          Stream.runHead,
        );

        // A Full access turn sent meanwhile is refused; omp keeps running the Supervised turn.
        const refused = yield* Effect.flip(session.startTurn(turnInput(2, "full-access")));
        assert.equal(refused._tag, "ProviderAdapterTurnStartError");
        assert.include(String(refused.cause), "is still active");
        assert.deepEqual(launchedModes(logPath), ["always-ask"]);

        NodeFS.writeFileSync(`${directory}/release`, "");
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
        assert.deepEqual(launchedModes(logPath), ["always-ask"]);

        yield* session.startTurn(turnInput(3, "full-access"));
        assert.equal(turnStatus(yield* collectTurn(session.events)), "completed");
        assert.deepEqual(launchedModes(logPath), ["always-ask", "yolo"]);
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

    it.effect.each([
      { name: "its sessions do not offer", offered: ["anthropic/claude-opus-5-6"] },
      {
        name: "it refuses to switch to",
        offered: ["anthropic/claude-opus-5-6", "anthropic/claude-haiku-5-5"],
        refusesModelChange: true,
      },
    ])("sends nothing to omp when $name the light model it lists", ({ name: _, ...session }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-light-model-" });
        const logPath = `${directory}/omp.log`;
        const instanceId = ProviderInstanceId.make("omp");
        const instance = yield* OmpDriver.create({
          instanceId,
          displayName: "OhMyPi",
          accentColor: undefined,
          enabled: true,
          environment: [],
          config: decodeSettings({
            enabled: true,
            binaryPath: writeFakeCli({
              directory,
              name: "omp",
              source: fakeOmpTitleAcp(
                logPath,
                `send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: '{"title":"Written by a large model"}' } } } });
    send({ id, result: { stopReason: "end_turn" } });`,
                {
                  listed: ["anthropic/claude-opus-5-6", "anthropic/claude-haiku-5-5"],
                  ...session,
                },
              ),
            }),
          }),
        });
        const { models } = yield* instance.snapshot.refresh;
        const modelSelection = fallbackTextGenerationModelSelection({}, (id) => id === instanceId, {
          modelsOf: () => models.map((model) => model.slug),
        });
        assert.deepEqual(modelSelection, { instanceId, model: "anthropic/claude-haiku-5-5" });

        const generated = yield* instance.textGeneration
          .generateThreadTitle({
            cwd: directory,
            message: "the login page redirects me twice",
            modelSelection: modelSelection!,
          })
          .pipe(Effect.result);
        assert.deepEqual(
          readLog(logPath).filter((entry) => entry.promptedOn !== undefined),
          [],
        );
        assert.equal(generated._tag, "Failure");
        if (generated._tag === "Failure") {
          assert.equal(generated.failure.modelNotOffered, true);
          assert.include(generated.failure.detail, "anthropic/claude-haiku-5-5");
        }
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
