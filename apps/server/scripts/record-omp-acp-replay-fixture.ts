/**
 * Records an OhMyPi ACP replay transcript through the real orchestrator and OmpAdapterV2. Run from
 * apps/server, signed in with `omp login`:
 *   node scripts/record-omp-acp-replay-fixture.ts --scenario simple --model anthropic/claude-haiku-5-5
 * `--model` defaults to OMP_MODEL_SELECTION, which replay pins: change both together.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ProviderReplayEntry } from "@yunoo/contracts";
import { OmpSettings } from "@yunoo/provider-omp/settings";
import { makeOmpAcpRuntime, makeOmpAdapterV2, OMP_PROVIDER } from "@yunoo/provider-omp/testing";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { resolveSelfInvocation } from "@yunoo/shared/nodeRuntime";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as EffectAcpProtocol from "@yunoo/effect-acp/protocol";

import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import { ACP_PROTOCOL } from "@yunoo/provider-acp/server/adapter";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "../src/orchestration-v2/ProviderAdapterRegistry.ts";
import { provideDeterministicTestRuntime } from "../src/orchestration-v2/testkit/DeterministicRuntime.ts";
import { ORCHESTRATOR_REPLAY_FIXTURES } from "../src/orchestration-v2/testkit/fixtures/index.ts";
import { materializeFixtureInput } from "../src/orchestration-v2/testkit/fixtures/shared.ts";
import { runOrchestratorV2Scenario } from "../src/orchestration-v2/testkit/OrchestratorScenario.ts";
import * as ProviderReplayHarness from "../src/orchestration-v2/testkit/ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@yunoo/provider-testing/replayWorkspace";
import { buildRuntimeInstructions } from "@yunoo/provider-core/server/runtimeInstructions";

const wallClock = Clock.Clock.defaultValue();
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const HOME_PLACEHOLDER = "/home/omp-replay";
const USER_PLACEHOLDER = "omp-replay";
// A recording is public, so anything personal the real omp prints is replaced before the write.
const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{8,}/gu, "sk-<redacted>"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu, "Bearer <redacted>"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu, "user@example.com"],
];

interface JsonRpcMessage {
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: unknown;
}

type WireMessage =
  | { readonly direction: "incoming" | "outgoing"; readonly message: JsonRpcMessage }
  /** One ACP process ended and the adapter spawned the next (a mode change or an idle release). */
  | { readonly direction: "respawn" };

function readArgValues(name: string): ReadonlyArray<string> {
  const args = process.argv.slice(2);
  return args.flatMap((arg, index) => (arg === name && args[index + 1] ? [args[index + 1]!] : []));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, map));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, map)]),
  );
}

/**
 * Tees raw ACP lines in wire order. A later process (the relaunch a mode change or an idle
 * release forces) is marked as a respawn, which replay turns into a fresh replay agent that
 * continues the transcript.
 */
function makeWireTee() {
  const wire: Array<WireMessage> = [];
  let runtimeCount = 0;
  const attachRuntime = () => {
    runtimeCount += 1;
    if (runtimeCount > 1) wire.push({ direction: "respawn" });
    let incomingBuffer = "";
    const push = (direction: "incoming" | "outgoing", line: string) => {
      if (line.trim().length === 0) return;
      wire.push({ direction, message: decodeJson(line) as JsonRpcMessage });
    };
    return {
      logIncoming: true,
      logOutgoing: true,
      logger: (event: EffectAcpProtocol.AcpProtocolLogEvent) =>
        Effect.sync(() => {
          if (event.stage !== "raw" || typeof event.payload !== "string") return;
          if (event.direction === "outgoing") {
            for (const line of event.payload.split("\n")) push("outgoing", line);
            return;
          }
          incomingBuffer += event.payload;
          const lines = incomingBuffer.split("\n");
          incomingBuffer = lines.pop() ?? "";
          for (const line of lines) push("incoming", line);
        }),
    };
  };
  // omp settles every turn through the session/prompt response, so it is done once each
  // prompt yunoo sent has been answered.
  const hasPendingWork = () => {
    const pending = new Set<string>();
    for (const wireMessage of wire) {
      if (wireMessage.direction === "respawn") {
        pending.clear();
        continue;
      }
      const { direction, message } = wireMessage;
      if (direction === "outgoing" && message.method === "session/prompt") {
        pending.add(String(message.id));
      } else if (direction === "incoming" && message.method === undefined) {
        pending.delete(String(message.id));
      }
    }
    return pending.size > 0;
  };
  return { wire, attachRuntime, hasPendingWork };
}

function frameLabel(kind: string, method: string, params: unknown): string {
  const update = isRecord(params) && isRecord(params.update) ? params.update : undefined;
  const updateType = typeof update?.sessionUpdate === "string" ? `:${update.sessionUpdate}` : "";
  return `${kind}:${method}${updateType}`;
}

/** Pairs JSON-RPC ids with their methods and emits the logical frames acp-replay-agent reads. */
function wireToEntries(wire: ReadonlyArray<WireMessage>): {
  readonly entries: Array<ProviderReplayEntry>;
  readonly droppedFrames: number;
} {
  const entries: Array<ProviderReplayEntry> = [];
  const yunooRequests = new Map<string, string>();
  const agentRequests = new Map<string, string>();
  let droppedFrames = 0;
  for (const wireMessage of wire) {
    if (wireMessage.direction === "respawn") {
      // JSON-RPC ids restart with the process.
      yunooRequests.clear();
      agentRequests.clear();
      entries.push({ type: "runtime_exit", status: "success" });
      continue;
    }
    const { direction, message } = wireMessage;
    const type = direction === "outgoing" ? "expect_outbound" : "emit_inbound";
    if (typeof message.method === "string") {
      const isRequest = message.id !== undefined && message.id !== null;
      if (isRequest) {
        (direction === "outgoing" ? yunooRequests : agentRequests).set(
          String(message.id),
          message.method,
        );
      }
      const kind = isRequest ? "request" : "notification";
      entries.push({
        type,
        label: frameLabel(kind, message.method, message.params),
        frame: {
          kind,
          method: message.method,
          ...(message.params === undefined ? {} : { params: message.params }),
        },
      });
      continue;
    }
    const pending = direction === "outgoing" ? agentRequests : yunooRequests;
    const method = pending.get(String(message.id));
    if (method === undefined) {
      // A response to a request yunoo never saw; yunoo's protocol drops it, so replay
      // never sees it either.
      droppedFrames += 1;
      continue;
    }
    pending.delete(String(message.id));
    entries.push({
      type,
      label: `response:${method}`,
      frame: {
        kind: "response",
        method,
        ...(message.result === undefined ? {} : { result: message.result }),
        ...(message.error === undefined ? {} : { error: message.error }),
      },
    });
  }
  return { entries, droppedFrames };
}

const YUNOO_INSTRUCTIONS_BODY = /<yunoo_instructions>\n[\s\S]*?\n<\/yunoo_instructions>/u;
const PULL_REQUEST_LINKING_BODY = /<pull_request_linking>\n[\s\S]*?\n<\/pull_request_linking>/u;

/** Replaces yunoo-owned request content so prompt wording changes do not invalidate recordings. */
function normalizeOutboundFrame(frame: Record<string, unknown>, runtimeInstructions: string) {
  const params = isRecord(frame.params) ? frame.params : undefined;
  if (params === undefined) return frame;
  switch (frame.method) {
    case "initialize":
      // Pin what yunoo advertises (fs and terminal capabilities decide whether omp routes
      // file and shell work through yunoo); the rest is <any>.
      return {
        ...frame,
        params: Object.fromEntries(
          Object.keys(params).map((key) => [
            key,
            key === "protocolVersion" || key === "clientCapabilities" || key === "_meta"
              ? params[key]
              : "<any>",
          ]),
        ),
      };
    case "session/new":
    case "session/load":
    case "session/resume":
      return { ...frame, params: { ...params, mcpServers: "<any>" } };
    case "session/prompt": {
      if (!Array.isArray(params.prompt)) return frame;
      const prompt = params.prompt.filter(
        (part) => !(isRecord(part) && part.type === "text" && part.text === runtimeInstructions),
      );
      return {
        ...frame,
        params: {
          ...params,
          prompt: prompt.map((part) =>
            isRecord(part) && typeof part.text === "string"
              ? {
                  ...part,
                  text: part.text
                    .replace(
                      YUNOO_INSTRUCTIONS_BODY,
                      "<yunoo_instructions>\n<any>\n</yunoo_instructions>",
                    )
                    .replace(
                      PULL_REQUEST_LINKING_BODY,
                      "<pull_request_linking>\n<any>\n</pull_request_linking>",
                    ),
                }
              : part,
          ),
        },
      };
    }
    default:
      return frame;
  }
}

// omp announces every command, skill and prompt the recording user has installed. Only these
// built-ins stay: yunoo runs `compact` (compactViaAdvertisedCommand) and the rest show real names.
const KEPT_COMMANDS = new Set(["compact", "context", "effort", "model", "session", "tools"]);

/**
 * Drops what is the recording account's own from omp's frames: its user-scoped commands and
 * skills, and every model of the providers other than the one the recording runs on (omp lists
 * hundreds, one provider per account).
 */
function normalizeInboundValue(value: unknown, modelProvider: string): unknown {
  if (Array.isArray(value))
    return value.map((entry) => normalizeInboundValue(entry, modelProvider));
  if (!isRecord(value)) return value;
  const normalized = Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, normalizeInboundValue(entry, modelProvider)]),
  );
  if (Array.isArray(normalized.availableCommands)) {
    normalized.availableCommands = normalized.availableCommands.filter(
      (command) => isRecord(command) && KEPT_COMMANDS.has(String(command.name)),
    );
  }
  if (normalized.id === "model" && Array.isArray(normalized.options)) {
    normalized.options = normalized.options.filter(
      (option) =>
        isRecord(option) &&
        (String(option.value).startsWith(`${modelProvider}/`) ||
          option.value === normalized.currentValue),
    );
  }
  return normalized;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/** Collects omp session ids in first-seen order. */
function collectSessionIds(entries: ReadonlyArray<ProviderReplayEntry>): ReadonlyArray<string> {
  const ids: Array<string> = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value.length > 0 && !ids.includes(value)) ids.push(value);
  };
  for (const entry of entries) {
    if (entry.type === "runtime_exit" || !isRecord(entry.frame)) continue;
    const frame = entry.frame;
    if (frame.kind === "response" && frame.method === "session/new" && isRecord(frame.result)) {
      add(frame.result.sessionId);
    }
    if (entry.type === "emit_inbound" && isRecord(frame.params)) add(frame.params.sessionId);
  }
  return ids;
}

function normalizeEntries(input: {
  readonly entries: ReadonlyArray<ProviderReplayEntry>;
  readonly workspace: string;
  readonly home: string;
  readonly user: string;
  readonly model: string;
  readonly runtimeInstructions: string;
}): Array<ProviderReplayEntry> {
  const sessionIds = collectSessionIds(input.entries);
  const replacements: Array<readonly [string, string]> = [
    ...sessionIds.map(
      (id, index) =>
        [id, `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`] as const,
    ),
    // A HOME of "/" (root) or "" would replace every slash, method names included.
    ...(input.workspace.length <= 1 ? [] : [[input.workspace, "<workspace>"] as const]),
    ...(input.home.length <= 1 ? [] : [[input.home, HOME_PLACEHOLDER] as const]),
  ];
  // omp's message, request and tool-call ids, numbered in first-seen order.
  const otherIds: Array<string> = [];
  const numberOtherIds = (text: string) =>
    text.replace(UUID, (id) => {
      if (id.startsWith("00000000-0000-4000-8000-")) return id;
      if (!otherIds.includes(id)) otherIds.push(id);
      return `00000000-0000-4000-9000-${String(otherIds.indexOf(id) + 1).padStart(12, "0")}`;
    });
  // Shell output (e.g. `ls -l`) names the recording user.
  const user = /^[a-z_][a-z0-9_-]*$/iu.test(input.user) ? input.user : "";
  const userPattern = user.length === 0 ? undefined : new RegExp(`\\b${user}\\b`, "gu");
  const replaceAll = (text: string) => {
    const replaced = replacements.reduce(
      (current, [from, to]) => (from.length === 0 ? current : current.replaceAll(from, to)),
      text,
    );
    const named =
      userPattern === undefined ? replaced : replaced.replace(userPattern, USER_PLACEHOLDER);
    const redacted = SECRET_PATTERNS.reduce(
      (current, [pattern, to]) => current.replace(pattern, to),
      named,
    );
    return numberOtherIds(redacted);
  };
  return input.entries.map((entry) => {
    if (entry.type === "runtime_exit" || !isRecord(entry.frame)) return entry;
    const frame =
      entry.type === "expect_outbound"
        ? normalizeOutboundFrame(entry.frame, input.runtimeInstructions)
        : normalizeInboundValue(entry.frame, input.model.split("/")[0] ?? "");
    return {
      ...entry,
      ...(entry.label === undefined ? {} : { label: replaceAll(entry.label) }),
      frame: mapStrings(frame, replaceAll),
    };
  });
}

const OMP_RECORDING_SETTINGS = Schema.decodeSync(OmpSettings)({
  enabled: true,
  binaryPath: process.env.YUNOO_OMP_BIN ?? "omp",
});

const RecorderEnv = Config.all({
  YUNOO_OMP_VERSION: Config.String("YUNOO_OMP_VERSION").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  HOME: Config.String("HOME").pipe(Config.option, Config.map(Option.getOrUndefined)),
  USER: Config.String("USER").pipe(Config.option, Config.map(Option.getOrUndefined)),
});

const recordScenario = Effect.fn("recordOmpScenario")(function* (fixtureName: string) {
  const recorderEnv = yield* RecorderEnv;
  const fixture = ORCHESTRATOR_REPLAY_FIXTURES.find((candidate) => candidate.name === fixtureName);
  const variant = fixture?.providers.find((provider) => provider.driver === OMP_PROVIDER);
  if (fixture === undefined || variant === undefined) {
    return yield* Effect.die(new Error(`No OhMyPi replay fixture named '${fixtureName}'.`));
  }
  const modelSelection = {
    ...variant.modelSelection,
    model: readArgValues("--model")[0] ?? variant.modelSelection.model,
  };
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fixtureInput = fixture.buildInput();
  // Same README and seeded files as the replay workspace, so client-mediated
  // fs reads answer identically at replay time.
  const workspace = yield* checkpointWorkspace(fixtureName, fixtureInput.workspaceFiles);
  const realWorkspace = yield* fs.realPath(workspace);
  const materialized = yield* materializeFixtureInput({
    scenario: fixtureName,
    fixtureInput,
    driver: OMP_PROVIDER,
    modelSelection,
  }).pipe(Effect.provide(IdAllocator.layer), provideDeterministicTestRuntime);
  const scenario = {
    name: `${fixtureName}/omp-record`,
    commands: materialized.commands,
    steps: materialized.steps,
    projectionThreadIds: materialized.projectionThreadIds,
    runtimePolicyOverride: { ...variant.runtimePolicyOverride, cwd: realWorkspace },
  };

  const tee = makeWireTee();
  const layerRegistry = ProviderAdapterRegistry.layerFromAdaptersEffect(
    Effect.gen(function* () {
      const environment = yield* HostProcess.Environment;
      const adapter = yield* makeOmpAdapterV2({
        instanceId: variant.modelSelection.instanceId,
        settings: OMP_RECORDING_SETTINGS,
        environment,
        selfInvocation: yield* resolveSelfInvocation(),
        // Production's runtime factory, with the protocol logger teeing raw lines.
        makeRuntime: (input) =>
          makeOmpAcpRuntime(
            OMP_RECORDING_SETTINGS,
            environment,
            fs,
          )({ ...input, protocolLogging: tee.attachRuntime() }),
      });
      // The scenario runs on the replay TestClock so its clock steps order
      // dispatches as replay will. omp itself runs on wall time, so the
      // adapter's session does too.
      const onWallClock = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, Clock.Clock, wallClock);
      return [
        {
          ...adapter,
          openSession: (input) =>
            adapter.openSession(input).pipe(
              Effect.map((session): ProviderAdapter.ProviderAdapterV2SessionRuntime => ({
                ...session,
                startTurn: (turnInput) => onWallClock(session.startTurn(turnInput)),
                steerTurn: (turnInput) => onWallClock(session.steerTurn(turnInput)),
                interruptTurn: (turnInput) => onWallClock(session.interruptTurn(turnInput)),
                respondToRuntimeRequest: (turnInput) =>
                  onWallClock(session.respondToRuntimeRequest(turnInput)),
              })),
              onWallClock,
            ),
        },
      ];
    }),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        TestProviderHost.layer().pipe(
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
        NodeServices.layer,
        NodeCrypto.layer,
        IdAllocator.layer,
      ),
    ),
  );

  // Same deterministic runtime as replay (TestClock, seeded ids), so the
  // scenario's clock steps order dispatches exactly as they will on replay.
  // The session stays open until every prompt is answered and omp has been
  // quiet for a few seconds, so the transcript holds everything replay emits.
  let quietPolls = 0;
  let seenFrames = -1;
  const waitForOmpIdle = Effect.sleep("1 second").pipe(
    Effect.andThen(
      Effect.sync(() => {
        quietPolls = seenFrames === tee.wire.length ? quietPolls + 1 : 0;
        seenFrames = tee.wire.length;
        return quietPolls >= 3 && !tee.hasPendingWork();
      }),
    ),
    Effect.repeat({ until: (idle) => idle }),
    Effect.timeout("5 minutes"),
    Effect.orDie,
    Effect.asVoid,
    Effect.provideService(Clock.Clock, wallClock),
  );
  const result = yield* runOrchestratorV2Scenario(scenario, { afterSteps: waitForOmpIdle }).pipe(
    Effect.provide(
      ProviderReplayHarness.layerWithRegistry(
        scenario,
        layerRegistry,
        variant.runContinuationWorker === true ? { runContinuationWorker: true } : {},
      ),
    ),
    provideDeterministicTestRuntime,
    Effect.scoped,
  );

  const { entries, droppedFrames } = wireToEntries(tee.wire);
  const closedCleanly = entries.some(
    (entry) =>
      entry.type === "expect_outbound" &&
      isRecord(entry.frame) &&
      entry.frame.method === "session/close",
  );
  const transcript = {
    provider: OMP_PROVIDER,
    protocol: ACP_PROTOCOL,
    version: "1",
    scenario: fixtureName,
    metadata: {
      generatedBy: "live-omp-recorder",
      ompVersion: recorderEnv.YUNOO_OMP_VERSION ?? "unknown",
      model: modelSelection.model,
      normalization: `Session ids are fixed UUIDs and other UUIDs (message and request ids) are numbered in first-seen order, the workspace is <workspace>, HOME is ${HOME_PLACEHOLDER} and the recording user is ${USER_PLACEHOLDER}. The recording account's own commands and skills and the models of its other providers are removed. yunoo-owned prompt text, MCP servers and initialize params other than clientCapabilities and _meta are <any>. API keys, bearer credentials and e-mail addresses are redacted. Timestamps are kept as recorded.`,
      droppedFrames,
    },
    entries: [
      ...normalizeEntries({
        entries,
        workspace: realWorkspace,
        home: recorderEnv.HOME ?? "",
        user: recorderEnv.USER ?? "",
        model: modelSelection.model,
        runtimeInstructions: buildRuntimeInstructions({
          harness: "OhMyPi",
          model: modelSelection.model,
        }),
      }),
      { type: "runtime_exit", status: closedCleanly ? "success" : "cancelled" } as const,
    ],
  };

  // The live orchestration must already satisfy the fixture's assertions
  // before anything is written, so a changed omp response can never replace
  // a good fixture with one that fails replay. `--force` writes it anyway to
  // inspect the frames.
  const liveFailure = (() => {
    try {
      variant.assertOutput(result, transcript);
      return undefined;
    } catch (cause) {
      return cause;
    }
  })();
  if (liveFailure !== undefined && !process.argv.includes("--force")) {
    return yield* Effect.die(
      new Error(`Live orchestration failed ${fixtureName} assertions; nothing was written.`, {
        cause: liveFailure,
      }),
    );
  }

  const outputPath = readArgValues("--out")[0] ?? (yield* path.fromFileUrl(variant.transcriptFile));
  const { entries: transcriptEntries, ...header } = transcript;
  yield* fs.writeFileString(
    outputPath,
    [
      encodeJson({ type: "transcript_start", ...header }),
      ...transcriptEntries.map((entry) => encodeJson(entry)),
      "",
    ].join("\n"),
  );
  yield* Console.log(
    `Wrote ${transcriptEntries.length} OhMyPi ACP replay entries to ${outputPath}`,
  );
});

const scenarios = readArgValues("--scenario").flatMap((value) => value.split(","));
if (scenarios.length === 0) {
  throw new Error("Pass --scenario <fixture name>[,<fixture name>...]");
}
if (scenarios.length > 1 && readArgValues("--out").length > 0) {
  throw new Error("--out cannot be used with multiple scenarios; run them separately.");
}

await Effect.runPromise(
  Effect.forEach(scenarios, (name) => Effect.scoped(recordScenario(name)), {
    discard: true,
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
