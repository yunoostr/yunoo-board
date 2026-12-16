import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import { resolveSelfInvocation } from "@yunoo/shared/nodeRuntime";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import {
  type ProviderAdapterV2Error,
  type ProviderAdapterV2Event,
  type ProviderAdapterV2TurnInput,
  ProviderAdapterV2RuntimePolicy,
} from "@yunoo/provider-core/server/ProviderAdapter";
import type { ProviderAdapterV2SessionRuntime } from "@yunoo/provider-core/server/ProviderAdapter";
import {
  decodeAcpReplayTranscript,
  makeAcpReplayCompletenessAssertion,
  makeAcpReplayRuntime,
} from "./AcpAdapterV2.testkit.ts";
import { OmpSettings } from "@yunoo/provider-omp/settings";
import { makeOmpAdapterV2, OMP_PROVIDER } from "@yunoo/provider-omp/testing";

const testLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer().pipe(
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  ),
);

const SESSION_ID = "01a27ed5-6f1b-763b-831c-8ce2db4dcd18";
const FORK_SESSION_ID = "01a27f66-908e-76a5-9a89-bac0c6b68cf9";
const ENABLED_OMP_SETTINGS = Schema.decodeSync(OmpSettings)({ enabled: true });

type Frame = Record<string, unknown>;
const outbound = (method: string, params: unknown = "<any>", label = method): Frame => ({
  type: "expect_outbound",
  label,
  frame: { kind: "request", method, params },
});
const answer = (method: string, result: unknown, label = `${method}.result`): Frame => ({
  type: "emit_inbound",
  label,
  frame: { kind: "response", method, result },
});
const update = (sessionUpdate: Record<string, unknown>): Frame => ({
  type: "emit_inbound",
  label: `update.${String(sessionUpdate.sessionUpdate)}`,
  frame: {
    kind: "notification",
    method: "session/update",
    params: { sessionId: SESSION_ID, update: sessionUpdate },
  },
});
const ompNotification = (method: string, params: unknown): Frame => ({
  type: "emit_inbound",
  label: method,
  frame: { kind: "notification", method, params },
});

/** `initialize` result of `omp acp --approval-mode always-ask` 19.7.0, probed live. */
const OMP_INITIALIZE = {
  protocolVersion: 1,
  agentInfo: { name: "omp", title: "omp", version: "19.7.0" },
  authMethods: [
    {
      id: "agent",
      name: "Use existing local credentials",
      description:
        "Authenticate via the provider keys/OAuth state already configured under ~/.omp.",
    },
  ],
  agentCapabilities: {
    loadSession: true,
    mcpCapabilities: { http: true, sse: true },
    promptCapabilities: { embeddedContext: true, image: true },
    sessionCapabilities: { list: {}, fork: {}, resume: {}, close: {} },
  },
  _meta: { steering: { supported: true } },
};

const choice = (value: string, name = value) => ({ value, name });
/** omp 19.7.0's `session/new` options, with the model list cut to two of its 381 entries. */
const configOptions = (model = "openrouter/openai/gpt-5.5", thinking = "medium") => [
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "default",
    options: [choice("default", "Default"), choice("plan", "Plan")],
  },
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: model,
    options: [
      choice("openrouter/openai/gpt-5.5", "GPT-5.5"),
      choice("openrouter/anthropic/claude-haiku-5.5", "Claude Haiku 5.5"),
    ],
  },
  {
    id: "thinking",
    name: "Thinking",
    category: "thought_level",
    type: "select",
    currentValue: thinking,
    options: [
      choice("off", "Off"),
      choice("auto", "Auto"),
      ...["low", "medium", "high", "xhigh"].map((level) => choice(level)),
    ],
  },
];

const openSession: ReadonlyArray<Frame> = [
  outbound("initialize"),
  answer("initialize", OMP_INITIALIZE),
  outbound("session/new", { cwd: "<workspace>", mcpServers: "<any>" }),
  answer("session/new", {
    sessionId: SESSION_ID,
    configOptions: configOptions(),
    modes: {
      currentModeId: "default",
      availableModes: [
        { id: "default", name: "Default" },
        { id: "plan", name: "Plan" },
      ],
    },
  }),
];
// omp advertises `sessionCapabilities.close`, so yunoo closes the session on teardown.
const closeSession: ReadonlyArray<Frame> = [
  outbound("session/close", { sessionId: SESSION_ID }),
  answer("session/close", {}),
];
const turnPrompt = outbound("session/prompt", { sessionId: SESSION_ID, prompt: "<any>" });

interface OmpScriptSession {
  readonly session: ProviderAdapterV2SessionRuntime;
  readonly turnInput: (ordinal: number, text?: string) => ProviderAdapterV2TurnInput;
}

const runOmpScript = Effect.fn("runOmpScript")(function* (input: {
  readonly scenario: string;
  readonly frames: ReadonlyArray<Frame>;
  readonly runtimeMode?: RuntimeMode;
  readonly model?: string;
  readonly options?: ProviderAdapterV2TurnInput["modelSelection"]["options"];
  /** Opens the thread on an existing omp session, as after a server restart. */
  readonly resumeSessionId?: string;
  readonly drive: (session: OmpScriptSession) => Effect.Effect<void, ProviderAdapterV2Error>;
}) {
  const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const replayDir = yield* fileSystem.makeTempDirectoryScoped({
    prefix: `yunoo-omp-${input.scenario}-`,
  });
  const statusPath = path.join(replayDir, "status.json");
  const transcript = yield* decodeAcpReplayTranscript(
    {
      provider: OMP_PROVIDER,
      protocol: "acp.ndjson-jsonrpc",
      version: "1",
      scenario: input.scenario,
      entries: input.frames as never,
    },
    OMP_PROVIDER,
  );
  const instanceId = ProviderInstanceId.make(`omp-${input.scenario}`);
  const scriptPath = yield* path.fromFileUrl(
    new URL("../../../scripts/acp-replay-agent.ts", import.meta.url),
  );
  const adapter = yield* makeOmpAdapterV2({
    instanceId,
    settings: ENABLED_OMP_SETTINGS,
    environment: {},
    selfInvocation: yield* resolveSelfInvocation(),
    makeRuntime: makeAcpReplayRuntime({
      transcript,
      statusPath,
      scriptPath,
      childProcessSpawner,
      fileSystem,
    }),
  });
  const threadId = ThreadId.make(`thread-omp-${input.scenario}`);
  const modelSelection = {
    instanceId,
    model: input.model ?? "default",
    ...(input.options === undefined ? {} : { options: input.options }),
  };
  const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
    runtimeMode: input.runtimeMode ?? "approval-required",
    interactionMode: "default",
    cwd: replayDir,
  });
  yield* Effect.gen(function* () {
    const session = yield* adapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make(`provider-session-omp-${input.scenario}`),
      modelSelection,
      runtimePolicy,
      ...(input.resumeSessionId === undefined
        ? {}
        : { initialNativeThreadId: input.resumeSessionId }),
    });
    const providerThread = yield* session.ensureThread({ threadId, modelSelection, runtimePolicy });
    const now = yield* DateTime.now;
    const turnInput = (ordinal: number, text = "Say hello"): ProviderAdapterV2TurnInput => {
      const suffix = `${threadId}:${ordinal}`;
      return {
        appThread: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make(`project:${threadId}`),
          title: "OhMyPi adapter test",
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
          text,
          attachments: [],
        },
        modelSelection,
        runtimePolicy,
      };
    };
    yield* input.drive({ session, turnInput });
  }).pipe(Effect.scoped);
  // Closing the session stops the replay agent; every scripted frame must be used.
  yield* makeAcpReplayCompletenessAssertion(fileSystem, statusPath, transcript);
});

const collectTurn = (events: Stream.Stream<ProviderAdapterV2Event, ProviderAdapterV2Error>) =>
  events.pipe(
    Stream.takeUntil((event) => event.type === "turn.terminal"),
    Stream.runCollect,
    Effect.map((collected) => Array.from(collected)),
  );

const terminalOf = (events: ReadonlyArray<ProviderAdapterV2Event>) => {
  const terminal = events.find((event) => event.type === "turn.terminal");
  return terminal?.type === "turn.terminal" ? terminal : undefined;
};

describe("OmpAdapterV2", () => {
  it.effect("writes the thread's model and thinking level to omp's options", () =>
    runOmpScript({
      scenario: "model-and-thinking",
      model: "openrouter/anthropic/claude-haiku-5.5",
      options: [{ id: "thinking", value: "high" }],
      frames: [
        ...openSession,
        outbound("session/set_config_option", {
          sessionId: SESSION_ID,
          configId: "model",
          value: "openrouter/anthropic/claude-haiku-5.5",
        }),
        answer("session/set_config_option", {
          configOptions: configOptions("openrouter/anthropic/claude-haiku-5.5"),
        }),
        outbound("session/set_config_option", {
          sessionId: SESSION_ID,
          configId: "thinking",
          value: "high",
        }),
        answer("session/set_config_option", {
          configOptions: configOptions("openrouter/anthropic/claude-haiku-5.5", "high"),
        }),
        turnPrompt,
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hi" } }),
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          yield* session.startTurn(turnInput(1));
          assert.equal(terminalOf(yield* collectTurn(session.events))?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("leaves omp's model alone on OhMyPi default and skips a level omp dropped", () =>
    runOmpScript({
      scenario: "default-model",
      // `max` is stored on the thread but this model's options no longer offer it.
      options: [{ id: "thinking", value: "max" }],
      frames: [
        ...openSession,
        turnPrompt,
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          yield* session.startTurn(turnInput(1));
          assert.equal(terminalOf(yield* collectTurn(session.events))?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("shows omp's approval choices, even in Full access, and sends the one picked", () =>
    runOmpScript({
      scenario: "approval",
      runtimeMode: "full-access",
      frames: [
        ...openSession,
        turnPrompt,
        {
          type: "emit_inbound",
          label: "session/request_permission",
          frame: {
            kind: "request",
            method: "session/request_permission",
            // omp 19.7.0's choices for a tool that may grant the rest of the session.
            params: {
              sessionId: SESSION_ID,
              toolCall: {
                toolCallId: "call-bash",
                title: "bash",
                kind: "execute",
                rawInput: { command: "vp test run" },
              },
              options: [
                { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
                {
                  optionId: "allow_always",
                  name: "Always allow in this session",
                  kind: "allow_always",
                },
                { optionId: "reject_once", name: "Reject", kind: "reject_once" },
              ],
            },
          },
        },
        {
          type: "expect_outbound",
          label: "session/request_permission.result",
          frame: {
            kind: "response",
            method: "session/request_permission",
            result: { outcome: { outcome: "selected", optionId: "allow_always" } },
          },
        },
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          const pending = yield* Deferred.make<ProviderAdapterV2Event>();
          const turn = yield* collectTurn(
            session.events.pipe(
              Stream.tap((event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.type === "approval_request" &&
                event.turnItem.status === "waiting"
                  ? Deferred.succeed(pending, event)
                  : Effect.void,
              ),
            ),
          ).pipe(Effect.forkChild);
          yield* session.startTurn(turnInput(1));
          const card = yield* Deferred.await(pending);
          if (card.type !== "turn_item.updated" || card.turnItem.type !== "approval_request") {
            return yield* Effect.die("omp's request must reach the chat");
          }
          assert.deepEqual(card.turnItem.options, [
            { decision: "accept", label: "Allow once" },
            { decision: "acceptForSession", label: "Always allow in this session" },
            { decision: "decline", label: "Reject" },
            { decision: "cancel", label: "Cancel" },
          ]);
          yield* session.respondToRuntimeRequest({
            requestId: card.turnItem.requestId,
            decision: "acceptForSession",
          });
          assert.equal(terminalOf(yield* Fiber.join(turn))?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("steers a running turn through _session/steering", () =>
    runOmpScript({
      scenario: "steering",
      frames: [
        ...openSession,
        turnPrompt,
        update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Running the tests" },
        }),
        outbound("_session/steering", {
          sessionId: SESSION_ID,
          prompt: [{ type: "text", text: "Only the unit tests" }],
        }),
        answer("_session/steering", { outcome: "injected", queue: "steering" }),
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          const started = yield* Deferred.make<ProviderAdapterV2Event>();
          const turn = yield* collectTurn(
            session.events.pipe(
              Stream.tap((event) =>
                event.type === "provider_turn.updated"
                  ? Deferred.succeed(started, event).pipe(Effect.asVoid)
                  : Effect.void,
              ),
            ),
          ).pipe(Effect.forkChild);
          const input = turnInput(1);
          yield* session.startTurn(input);
          const providerTurn = yield* Deferred.await(started);
          if (providerTurn.type !== "provider_turn.updated") return yield* Effect.die("no turn");
          yield* session.steerTurn({
            threadId: input.threadId,
            runId: input.runId,
            providerThread: input.providerThread,
            providerTurnId: providerTurn.providerTurn.id,
            message: { ...turnInput(2, "Only the unit tests").message },
          });
          assert.equal(terminalOf(yield* Fiber.join(turn))?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("shows omp's automatic compaction like any agent's", () =>
    runOmpScript({
      scenario: "compaction",
      frames: [
        ...openSession,
        turnPrompt,
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "On it" } }),
        // omp 19.7.0 `#handleLifetimeEvent` for `auto_compaction_start` / `_end`.
        ompNotification("_omp/compaction/start", {
          sessionId: SESSION_ID,
          reason: "threshold",
          action: "compact",
        }),
        ompNotification("_omp/compaction/end", {
          sessionId: SESSION_ID,
          action: "compact",
          aborted: false,
          willRetry: false,
          tokensBefore: 182000,
        }),
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          yield* session.startTurn(turnInput(1));
          const turn = yield* collectTurn(session.events);
          const compactions = turn.flatMap((event) =>
            event.type === "turn_item.updated" && event.turnItem.type === "compaction"
              ? [event.turnItem.status]
              : [],
          );
          assert.deepEqual(compactions.slice(0, 1), ["running"]);
          assert.equal(compactions.at(-1), "completed");
          assert.equal(terminalOf(turn)?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("reports omp's quota error as a usage limit with its reset time", () =>
    runOmpScript({
      scenario: "usage-limit",
      frames: [
        ...openSession,
        turnPrompt,
        {
          type: "emit_inbound",
          label: "session/prompt.error",
          frame: {
            kind: "response",
            method: "session/prompt",
            // omp 19.7.0 `#resolvePromptOutcome` for a provider error.
            error: {
              code: -32603,
              message:
                "Provider request failed: You have hit your ChatGPT usage limit. Try again in ~30 min.",
              data: { provider: "openai-codex", model: "gpt-5.5", httpStatus: 429 },
            },
          },
        },
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          yield* session.startTurn(turnInput(1));
          const terminal = terminalOf(yield* collectTurn(session.events));
          if (terminal?.status !== "failed") return yield* Effect.die("the turn must fail");
          assert.equal(terminal.failure.class, "usage_limit");
          assert.include(terminal.failure.message, "ChatGPT usage limit");
          // "Try again in ~30 min" becomes a reset time (ompPromptFailure's unit test checks it).
          assert.isString(terminal.failure.resetAt);
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("reopens a thread's omp session with session/load after a restart", () =>
    runOmpScript({
      scenario: "resume-after-restart",
      resumeSessionId: SESSION_ID,
      frames: [
        outbound("initialize"),
        answer("initialize", OMP_INITIALIZE),
        outbound("session/load", {
          sessionId: SESSION_ID,
          cwd: "<workspace>",
          mcpServers: "<any>",
        }),
        answer("session/load", { configOptions: configOptions() }),
        turnPrompt,
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hi" } }),
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          assert.isTrue(session.canResumeAfterRestart);
          yield* session.startTurn(turnInput(1));
          const events = yield* collectTurn(session.events);
          assert.equal(terminalOf(events)?.status, "completed");
          assert.notExists(
            events.find(
              (event) =>
                event.type === "turn_item.updated" && event.turnItem.type === "system_notice",
            ),
          );
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("forks a thread natively with session/fork on the same omp", () =>
    runOmpScript({
      scenario: "native-fork",
      frames: [
        ...openSession,
        outbound("session/fork", {
          sessionId: SESSION_ID,
          cwd: "<workspace>",
          mcpServers: "<any>",
        }),
        // omp 19.7.0 answers a fork with the new session's id and options, probed live.
        answer("session/fork", { sessionId: FORK_SESSION_ID, configOptions: configOptions() }),
        outbound("session/close", { sessionId: FORK_SESSION_ID }),
        answer("session/close", {}),
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          const source = turnInput(1).providerThread;
          assert.isTrue(session.providerSession.capabilities.threads.canForkThread);
          // omp forks the session as it is, with no turn to fork from.
          assert.isFalse(session.providerSession.capabilities.threads.canForkFromTurn);
          const forked = yield* session.forkThread({
            sourceProviderThread: source,
            targetThreadId: ThreadId.make("thread-omp-native-fork-target"),
          });
          assert.equal(forked.nativeThreadRef?.nativeId, FORK_SESSION_ID);
          assert.equal(forked.forkedFrom?.providerThreadId, source.id);
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("stops a running command and closes its card", () =>
    runOmpScript({
      scenario: "stop",
      frames: [
        ...openSession,
        turnPrompt,
        update({
          sessionUpdate: "tool_call",
          toolCallId: "call-sleep",
          title: "bash",
          kind: "execute",
          status: "in_progress",
          rawInput: { command: "sleep 60" },
        }),
        {
          type: "expect_outbound",
          label: "session/cancel",
          frame: { kind: "notification", method: "session/cancel", params: "<any>" },
        },
        answer("session/prompt", { stopReason: "cancelled" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          const running = yield* Deferred.make<ProviderAdapterV2Event>();
          const turn = yield* collectTurn(
            session.events.pipe(
              Stream.tap((event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.type === "command_execution" &&
                event.turnItem.status === "running"
                  ? Deferred.succeed(running, event)
                  : Effect.void,
              ),
            ),
          ).pipe(Effect.forkChild);
          const input = turnInput(1);
          yield* session.startTurn(input);
          const command = yield* Deferred.await(running);
          const providerTurnId =
            command.type === "turn_item.updated" ? command.turnItem.providerTurnId : null;
          if (providerTurnId === null) return yield* Effect.die("no running command");
          yield* session.interruptTurn({ providerThread: input.providerThread, providerTurnId });
          const events = yield* Fiber.join(turn);
          assert.equal(terminalOf(events)?.status, "interrupted");
          const lastCommand = events.findLast(
            (event) =>
              event.type === "turn_item.updated" && event.turnItem.type === "command_execution",
          );
          assert.notEqual(
            lastCommand?.type === "turn_item.updated" ? lastCommand.turnItem.status : undefined,
            "running",
          );
        }),
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("turns omp's ask form into a question and returns the answer", () =>
    runOmpScript({
      scenario: "ask",
      frames: [
        ...openSession,
        turnPrompt,
        {
          type: "emit_inbound",
          label: "elicitation/create",
          frame: {
            kind: "request",
            method: "elicitation/create",
            params: {
              mode: "form",
              sessionId: SESSION_ID,
              message: "Which tests?",
              requestedSchema: {
                type: "object",
                properties: {
                  q1: {
                    type: "string",
                    title: "Which tests should run?",
                    description: "Tests",
                    oneOf: [
                      { const: "unit", title: "Unit" },
                      { const: "all", title: "All" },
                    ],
                  },
                  q1__other: { type: "string", title: "Other (type your own)" },
                },
              },
            },
          },
        },
        {
          type: "expect_outbound",
          label: "elicitation/create.result",
          frame: {
            kind: "response",
            method: "elicitation/create",
            result: { action: "accept", content: { q1: "unit" } },
          },
        },
        answer("session/prompt", { stopReason: "end_turn" }),
        ...closeSession,
      ],
      drive: ({ session, turnInput }) =>
        Effect.gen(function* () {
          const asked = yield* Deferred.make<ProviderAdapterV2Event>();
          const turn = yield* collectTurn(
            session.events.pipe(
              Stream.tap((event) =>
                event.type === "turn_item.updated" && event.turnItem.type === "user_input_request"
                  ? Deferred.succeed(asked, event)
                  : Effect.void,
              ),
            ),
          ).pipe(Effect.forkChild);
          yield* session.startTurn(turnInput(1));
          const question = yield* Deferred.await(asked);
          if (
            question.type !== "turn_item.updated" ||
            question.turnItem.type !== "user_input_request"
          ) {
            return yield* Effect.die("omp's ask must reach the composer");
          }
          assert.equal(question.turnItem.questions[0]?.question, "Which tests should run?");
          yield* session.respondToRuntimeRequest({
            requestId: question.turnItem.requestId,
            answers: { q1: "unit" },
          });
          assert.equal(terminalOf(yield* Fiber.join(turn))?.status, "completed");
        }),
    }).pipe(Effect.provide(testLayer)),
  );
});
