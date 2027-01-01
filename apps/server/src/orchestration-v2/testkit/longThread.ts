import {
  BotId,
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  ContextHandoffId,
  EventId,
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../ProjectionStore.ts";
import {
  buildBoundedThreadProjection,
  encodeThreadHistoryCursor,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
} from "../threadHistoryPaging.ts";
import { buildBoundedThreadStreamSnapshot } from "../ThreadStream.ts";
import { projectThreadProjectionForWire } from "../WireProjection.ts";

const driver = ProviderDriverKind.make("codex");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = {
  instanceId: providerInstanceId,
  model: "gpt-5.4",
} satisfies ModelSelection;

/** As `TurnItemPositionStore` spaces them. */
const ORDINALS_PER_RUN = 1_000_000;
const RUNS_PER_CYCLE = 12;
const FIRST_DAY = "2026-01-01T";
const at = (minute: number) =>
  DateTime.makeUnsafe(
    `${FIRST_DAY}${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
  );

type ItemBase =
  | "id"
  | "threadId"
  | "runId"
  | "nodeId"
  | "providerThreadId"
  | "providerTurnId"
  | "nativeItemRef"
  | "ordinal"
  | "startedAt"
  | "completedAt"
  | "updatedAt";
type ItemDefaults = "parentItemId" | "status" | "title";
type Details<Item> = Item extends OrchestrationV2TurnItem
  ? Omit<Item, ItemBase | ItemDefaults> & Partial<Pick<Item, ItemDefaults>>
  : never;
type ItemDetails = Details<OrchestrationV2TurnItem>;
type EventBody<Event> = Event extends OrchestrationV2DomainEvent
  ? Pick<Event, "type" | "payload">
  : never;

export const longThreadId = ThreadId.make("thread:long");
const longThreadForkId = ThreadId.make("thread:long-fork");

export interface LongThreadOptions {
  /** Each cycle is twelve runs that hold every kind of row a thread shows. */
  readonly cycles: number;
  /** Plain tool rows in each run, beside the rows that make the run what it is. */
  readonly toolsPerRun: number;
  /** The same for the runs long enough to fold, which takes more than 150 rows. */
  readonly toolsPerLongRun: number;
  readonly outputBytes: number;
  /** Leaves out the run at work and the queued one, so nothing is left to do. */
  readonly idle?: boolean;
}

/**
 * Writes an invented thread as the server would, one cycle through `ProjectionStore.apply`, then
 * copies that cycle with SQL. Unless `idle`, the last run is still at work, with an approval and a
 * question open.
 */
export const buildLongThread = Effect.fn("buildLongThread")(function* (options: LongThreadOptions) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const threadId = longThreadId;
  const providerThreadId = ProviderThreadId.make("provider-thread:long");
  const scopeId = CheckpointScopeId.make("scope:long");
  const output = "line of tool output\n".repeat(Math.ceil(options.outputBytes / 20));
  let eventCount = 0;
  const apply = (body: EventBody<OrchestrationV2DomainEvent>, target = threadId) =>
    store.apply({
      id: EventId.make(`event:long:${(eventCount += 1)}`),
      threadId: target,
      occurredAt: at(0),
      driver,
      providerInstanceId,
      ...body,
    } as OrchestrationV2DomainEvent);

  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: ProjectId.make("project:long"),
    title: "A very long thread",
    providerInstanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: providerThreadId,
    botId: BotId.make("bot-one"),
    lineage: { parentThreadId: null, rootThreadId: threadId, relationshipToParent: null },
    forkedFrom: null,
    lastVisitedAt: null,
    settledOverride: null,
    settledAt: null,
    archivedAt: null,
    createdAt: at(0),
    updatedAt: at(0),
    deletedAt: null,
  };
  yield* apply({ type: "thread.created", payload: thread });
  yield* apply({
    type: "provider-thread.updated",
    payload: {
      id: providerThreadId,
      driver,
      providerInstanceId,
      providerSessionId: ProviderSessionId.make("session:long"),
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: { driver, nativeId: "native-long", strength: "strong" },
      nativeConversationHeadRef: null,
      status: "active",
      firstRunOrdinal: 1,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      contextUsage: null,
      nativeMetadata: null,
      goal: null,
      createdAt: at(0),
      updatedAt: at(0),
    },
  });
  yield* apply({
    type: "checkpoint-scope.created",
    payload: {
      id: scopeId,
      threadId,
      runId: null,
      nodeId: NodeId.make("node:long:scope"),
      parentScopeId: null,
      providerThreadId,
      kind: "root_run",
      ordinalWithinParent: 0,
      advancesAppRunCount: true,
      cwd: "/workspace",
      createdAt: at(0),
    },
  });
  yield* apply({
    type: "checkpoint.captured",
    payload: {
      id: CheckpointId.make("checkpoint:long:baseline"),
      threadId,
      scopeId,
      runId: null,
      nodeId: NodeId.make("node:long:scope"),
      parentCheckpointId: null,
      ordinalWithinScope: 0,
      appRunOrdinal: null,
      ref: CheckpointRef.make("refs/long/0"),
      status: "ready",
      files: [],
      capturedAt: at(0),
    },
  });

  /** One run, its attempts and its rows. `tag` keeps a copied cycle's ids apart. */
  const writeRun = Effect.fn("buildLongThread.run")(function* (
    tag: string,
    ordinal: number,
    spec: {
      readonly status?: OrchestrationV2Run["status"];
      readonly started?: boolean;
      readonly attempts?: number;
      readonly checkpoint?: boolean;
    },
    write: (run: {
      readonly id: (kind: string) => string;
      readonly runId: RunId;
      readonly add: (
        details: ItemDetails,
      ) => Effect.Effect<TurnItemId, Effect.Error<ReturnType<typeof store.apply>>>;
      readonly tools: (
        count: number,
      ) => Effect.Effect<void, Effect.Error<ReturnType<typeof store.apply>>>;
    }) => Effect.Effect<void, Effect.Error<ReturnType<typeof store.apply>>>,
  ) {
    const id = (kind: string) => `${kind}:long:${tag}:${ordinal}`;
    const runId = RunId.make(id("run"));
    const rootNodeId = NodeId.make(id("node"));
    const status = spec.status ?? "completed";
    const live = status === "running";
    const startedAt = spec.started === false ? null : at(ordinal);
    const completedAt = live || status === "queued" ? null : at(ordinal + 1);
    const attempts = spec.started === false ? 0 : (spec.attempts ?? 1);
    const attemptId = (n: number) => RunAttemptId.make(`${id("attempt")}:${n}`);
    const turnId = (n: number) => ProviderTurnId.make(`${id("turn")}:${n}`);
    const attemptRoot = (n: number) =>
      n === attempts ? rootNodeId : NodeId.make(`${id("node")}:attempt-${n}`);
    yield* apply({
      type: "run.created",
      payload: {
        id: runId,
        threadId,
        ordinal,
        providerInstanceId,
        modelSelection,
        providerThreadId: attempts === 0 ? null : providerThreadId,
        userMessageId: MessageId.make(`${id("item")}:0`),
        rootNodeId,
        activeAttemptId: attempts === 0 ? null : attemptId(attempts),
        status,
        requestedAt: at(ordinal),
        startedAt,
        completedAt,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    const settledWork = live ? ("running" as const) : ("completed" as const);
    for (let n = 1; n <= attempts; n += 1) {
      const last = n === attempts;
      yield* apply({
        type: "node.updated",
        payload: {
          id: attemptRoot(n),
          threadId,
          runId,
          parentNodeId: null,
          rootNodeId: attemptRoot(n),
          kind: "root_turn",
          status: last ? settledWork : "interrupted",
          countsForRun: last,
          providerThreadId,
          providerTurnId: turnId(n),
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: null,
          startedAt,
          completedAt,
        },
      });
      yield* apply({
        type: "run-attempt.created",
        payload: {
          id: attemptId(n),
          runId,
          attemptOrdinal: n,
          rootNodeId: attemptRoot(n),
          providerInstanceId,
          providerThreadId,
          providerTurnId: turnId(n),
          reason: n === 1 ? "initial" : "steering_restart",
          status: last ? settledWork : "superseded",
          startedAt,
          completedAt,
        },
      });
      yield* apply({
        type: "provider-turn.updated",
        payload: {
          id: turnId(n),
          providerThreadId,
          nodeId: attemptRoot(n),
          runAttemptId: attemptId(n),
          nativeTurnRef: null,
          // Two per run, so copied cycles never meet.
          ordinal: ordinal * 2 + n,
          status: last ? settledWork : "interrupted",
          startedAt,
          completedAt,
        },
      });
    }
    let offset = 0;
    const add = Effect.fn("buildLongThread.item")(function* (details: ItemDetails) {
      const itemId = TurnItemId.make(`${id("item")}:${offset}`);
      const early = attempts > 1 && offset > 0 && offset < 6;
      const work = details.type !== "user_message" && details.type !== "assistant_message";
      const nodeId = work ? NodeId.make(`${id("node")}:${offset}`) : rootNodeId;
      if (work) {
        const root = early ? attemptRoot(1) : rootNodeId;
        yield* apply({
          type: "node.updated",
          payload: {
            id: nodeId,
            threadId,
            runId,
            parentNodeId: root,
            rootNodeId: root,
            kind: "tool_call",
            status: details.status === "waiting" ? "waiting" : "completed",
            countsForRun: true,
            providerThreadId,
            providerTurnId: early ? turnId(1) : attempts === 0 ? null : turnId(attempts),
            nativeItemRef: null,
            runtimeRequestId: null,
            checkpointScopeId: null,
            startedAt,
            completedAt,
          },
        });
      }
      yield* apply({
        type: "turn-item.updated",
        payload: {
          parentItemId: null,
          status: "completed",
          title: null,
          ...details,
          id: itemId,
          threadId,
          runId,
          nodeId,
          providerThreadId,
          providerTurnId: attempts === 0 ? null : turnId(early ? 1 : attempts),
          nativeItemRef: null,
          ordinal: ordinal * ORDINALS_PER_RUN + offset,
          startedAt: at(ordinal),
          completedAt: at(ordinal),
          updatedAt: at(ordinal),
        },
      });
      if (details.type === "user_message" || details.type === "assistant_message") {
        yield* apply({
          type: "message.updated",
          payload: {
            createdBy: details.type === "user_message" ? details.createdBy : "agent",
            creationSource: details.type === "user_message" ? details.creationSource : "provider",
            ...(details.type === "user_message" && details.senderThreadId !== undefined
              ? { senderThreadId: details.senderThreadId }
              : {}),
            id: details.messageId,
            threadId,
            runId,
            nodeId,
            role: details.type === "user_message" ? "user" : "assistant",
            text: details.text,
            attachments: [],
            streaming: false,
            createdAt: at(ordinal),
            updatedAt: at(ordinal),
          },
        });
      }
      offset += 1;
      return itemId;
    });
    const tools = Effect.fn("buildLongThread.tools")(function* (count: number) {
      for (let n = 0; n < count; n += 1) {
        yield* add(
          n % 5 === 0
            ? { type: "reasoning", text: `Thought ${n}`, streaming: false }
            : n % 5 === 1
              ? { type: "file_change", fileName: `src/${n}.ts`, diffStr: output, additions: 1 }
              : n % 5 === 2
                ? { type: "dynamic_tool", toolName: "read_file", input: { n }, output }
                : n % 5 === 3
                  ? { type: "file_search", pattern: "needle", results: [{ fileName: "a.ts" }] }
                  : { type: "command_execution", input: `echo ${n}`, output, exitCode: 0 },
        );
      }
    });
    yield* write({ id, runId, add, tools });
    if (spec.checkpoint !== false && attempts > 0) {
      const checkpointId = CheckpointId.make(id("checkpoint"));
      const files = [{ path: `src/${ordinal}.ts`, kind: "modified", additions: 2, deletions: 1 }];
      yield* apply({
        type: "checkpoint.captured",
        payload: {
          id: checkpointId,
          threadId,
          scopeId,
          runId,
          nodeId: rootNodeId,
          parentCheckpointId: null,
          ordinalWithinScope: ordinal,
          appRunOrdinal: ordinal,
          ref: CheckpointRef.make(`refs/long/${ordinal}`),
          status: "ready",
          files,
          capturedAt: at(ordinal + 1),
        },
      });
      yield* add({ type: "checkpoint", checkpointId, scopeId, files });
    }
  });

  const prompt = (
    id: (kind: string) => string,
    text: string,
    from: {
      readonly offset?: number;
      readonly intent?: "turn_start" | "queued_turn" | "steer" | "promoted_queued_to_steer";
      readonly sender?: string;
    } = {},
  ): ItemDetails => ({
    type: "user_message",
    messageId: MessageId.make(`${id("item")}:${from.offset ?? 0}`),
    inputIntent: from.intent ?? "turn_start",
    text,
    attachments: [],
    ...(from.sender === undefined
      ? { createdBy: "user", creationSource: "web" }
      : {
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: ThreadId.make(from.sender),
        }),
  });
  let replies = 0;
  const reply = (
    id: (kind: string) => string,
    text: string,
    phase?: "commentary" | "final_answer",
  ): ItemDetails => ({
    type: "assistant_message",
    messageId: MessageId.make(`${id("reply")}:${(replies += 1)}`),
    text,
    streaming: false,
    ...(phase === undefined ? {} : { phase }),
  });
  const tool = (toolName: string, extra: { readonly output?: object } = {}): ItemDetails => ({
    type: "dynamic_tool",
    toolName,
    input: { toolName },
    output: extra.output ?? "ok",
  });
  const request = Effect.fn("buildLongThread.request")(function* (
    id: string,
    nodeId: NodeId,
    turnId: ProviderTurnId,
    kind: "command" | "user_input",
    pending: boolean,
  ) {
    const requestId = RuntimeRequestId.make(id);
    yield* apply({
      type: "runtime-request.updated",
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: turnId,
        nativeRequestRef: null,
        kind,
        status: pending ? "pending" : "resolved",
        responseCapability: {
          type: "live",
          providerSessionId: ProviderSessionId.make("session:long"),
        },
        createdAt: at(1),
        resolvedAt: pending ? null : at(2),
      },
    });
    return requestId;
  });
  const question = {
    id: "pick",
    header: "Pick",
    question: "Which one?",
    options: [{ label: "First", description: "The first one" }],
  };
  const long = "A complete answer that says what was done, and why. ".repeat(8);
  const n = options.toolsPerRun;
  const many = options.toolsPerLongRun;

  const t = "c0";
  yield* writeRun(t, 1, {}, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Do the work"));
      yield* add({ type: "command_execution", input: "Preparing workspace", output: "" });
      yield* add(reply(id, "I will look first.", "commentary"));
      yield* tools(many);
      yield* add(reply(id, long, "final_answer"));
      yield* add(tool("mcp__yunoo__link_pull_request"));
      yield* add(tool("mcp__yunoo__watch_pull_request"));
      yield* add(reply(id, "Watching the PR."));
    }),
  );
  // Mail from another bot, answered with mail.
  yield* writeRun(t, 2, {}, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Handoff from another bot", { sender: "bot-main:two" }));
      yield* tools(n);
      yield* add(reply(id, long));
      yield* add(tool("mcp__yunoo__send_to_bot", { output: { sentMessage: { id: "mail" } } }));
      yield* add(reply(id, "Sent."));
    }),
  );
  // A question and an approval, both answered.
  yield* writeRun(t, 3, {}, ({ id, add, tools }) =>
    Effect.gen(function* () {
      const nodeId = NodeId.make(id("node"));
      const turnId = ProviderTurnId.make(`${id("turn")}:1`);
      yield* add(prompt(id, "Ask me first"));
      yield* tools(many);
      yield* add(reply(id, long));
      yield* add({
        type: "user_input_request",
        requestId: yield* request(id("question"), nodeId, turnId, "user_input", false),
        questions: [question],
      });
      yield* add(prompt(id, "The first", { intent: "steer", offset: many + 3 }));
      yield* add({
        type: "approval_request",
        requestId: yield* request(id("approval"), nodeId, turnId, "command", false),
        requestKind: "command",
        prompt: "Run it?",
      });
      yield* add(tool("AskUserQuestion"));
      yield* add(reply(id, "Done as you asked."));
    }),
  );
  // Threads and tasks the bot opened.
  yield* writeRun(t, 4, {}, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Split the work"));
      yield* tools(n);
      yield* add(tool("mcp__yunoo__create_threads", { output: { threads: 2 } }));
      for (const child of ["a", "b"]) {
        yield* add({
          type: "thread_created",
          targetThreadId: ThreadId.make(`${id("child")}:${child}`),
          targetRunId: null,
          targetProviderInstanceId: providerInstanceId,
          targetModel: "gpt-5.4",
        });
      }
      const subagentId = NodeId.make(id("subagent"));
      const task = {
        origin: "app_owned",
        driver,
        providerInstanceId,
        childThreadId: ThreadId.make(`${id("child")}:task`),
        prompt: "Check it",
        result: "Checked",
      } as const;
      yield* apply({
        type: "subagent.updated",
        payload: {
          ...task,
          id: subagentId,
          threadId,
          runId: RunId.make(id("run")),
          parentNodeId: NodeId.make(id("node")),
          createdBy: "agent",
          providerThreadId: null,
          nativeTaskRef: null,
          title: "Check",
          model: null,
          status: "completed",
          startedAt: at(4),
          completedAt: at(5),
          updatedAt: at(5),
        },
      });
      yield* add({ ...task, type: "subagent", subagentId });
      yield* add(tool("mcp__yunoo__delegate_task"));
      yield* add(reply(id, long));
    }),
  );
  // Steered twice; the first attempt was replaced.
  yield* writeRun(t, 5, { attempts: 2 }, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Start"));
      yield* add({ type: "run_interrupt_request", message: "Stop" });
      yield* add({ type: "run_interrupt_result", message: "Stopped" });
      yield* tools(many);
      yield* add(reply(id, long));
      yield* add(prompt(id, "Also this", { intent: "steer", offset: many + 4 }));
      yield* add(tool("read_file"));
      yield* add(reply(id, "Yes, that too."));
      yield* add(prompt(id, "And that", { intent: "promoted_queued_to_steer", offset: many + 7 }));
      yield* add(reply(id, long));
    }),
  );
  // A wake, not a person's message.
  yield* writeRun(t, 6, {}, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add({
        type: "notification",
        source: { kind: "subagent", childThreadId: ThreadId.make("thread:long-child") },
        outcome: "completed",
        summary: "A task finished",
      });
      yield* tools(n);
      yield* add(reply(id, "Noted."));
    }),
  );
  yield* writeRun(t, 7, { status: "failed" }, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "This one fails"));
      yield* tools(n);
      const parentItemId = yield* add(tool("read_file"));
      yield* add({
        type: "error",
        status: "failed",
        parentItemId,
        failure: { class: "provider_error", message: "Broken", code: null, retryable: true },
      });
    }),
  );
  yield* writeRun(t, 8, { status: "rolled_back" }, ({ id, add, tools }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Taken back"));
      yield* tools(n);
      yield* add(reply(id, long));
    }),
  );
  yield* writeRun(t, 9, { status: "cancelled", started: false }, ({ id, add }) =>
    add(prompt(id, "Never sent", { intent: "queued_turn" })).pipe(Effect.asVoid),
  );
  // Another provider took over, after a compaction and a change of bot.
  yield* writeRun(t, 10, {}, ({ id, runId, add, tools }) =>
    Effect.gen(function* () {
      const contextHandoffId = ContextHandoffId.make(id("handoff"));
      yield* apply({
        type: "context-handoff.updated",
        payload: {
          id: contextHandoffId,
          threadId,
          targetRunId: runId,
          fromProviderThreadIds: [providerThreadId],
          toProviderThreadId: providerThreadId,
          coveredRunOrdinals: { from: 1, to: 9 },
          strategy: "full_thread_summary",
          status: "ready",
          summaryMessageId: null,
          summaryText: long,
          history: {
            messages: [
              {
                role: "user",
                text: output,
                threadId,
                runId,
                itemId: TurnItemId.make(`${id("item")}:0`),
                providerThreadId,
                status: "completed",
                kind: "user_message",
              },
            ],
            coverage: "full",
            omittedItems: 1,
          },
          delivery: {
            nativeThreadId: "native-long",
            status: "injected",
            runId,
            itemIds: [TurnItemId.make(`${id("item")}:0`)],
            omittedItemIds: [TurnItemId.make(`${id("item")}:1`)],
          },
          createdByProviderInstanceId: providerInstanceId,
          createdAt: at(10),
          updatedAt: at(10),
        },
      });
      yield* add(prompt(id, "Go on with the other one"));
      yield* add({
        type: "system_notice",
        message: "The thread changed bots",
        level: "info",
        botSwitch: { from: BotId.make("bot-one"), to: BotId.make("bot-two") },
      });
      yield* add({ type: "compaction", driver, summary: "Short summary" });
      yield* add({
        type: "handoff",
        contextHandoffId,
        fromProviderThreadIds: [providerThreadId],
        toProviderThreadId: providerThreadId,
        fromProviderInstanceIds: [providerInstanceId],
        toProviderInstanceId: providerInstanceId,
        strategy: "full_thread_summary",
        summary: long,
      });
      yield* tools(n);
      yield* add(reply(id, long));
    }),
  );
  // Plans, and work whose output the thread shows in place.
  yield* writeRun(t, 11, {}, ({ id, runId, add, tools }) =>
    Effect.gen(function* () {
      const nodeId = NodeId.make(id("node"));
      const steps = [{ id: "one", text: "First step", status: "completed" }] as const;
      const todo = PlanId.make(id("todo"));
      const plan = PlanId.make(id("plan"));
      const shared = { threadId, runId, nodeId, status: "completed" } as const;
      yield* apply({
        type: "plan.updated",
        payload: { ...shared, id: todo, kind: "todo_list", steps },
      });
      yield* apply({
        type: "plan.updated",
        payload: { ...shared, id: plan, kind: "proposed_plan", markdown: "# Plan" },
      });
      yield* add(prompt(id, "Plan it"));
      yield* add({ type: "todo_list", planId: todo, steps });
      yield* tools(n);
      yield* add(tool("html_render", { output: { htmlRender: { id: "one" } } }));
      yield* add(tool("mcp__yunoo__send_to_user", { output: { sentMessage: "Read this" } }));
      yield* add({ type: "web_search", patterns: ["yunoo"], results: [] });
      yield* add({ type: "proposed_plan", planId: plan, markdown: "# Plan", streaming: false });
    }),
  );
  yield* writeRun(t, 12, { checkpoint: false }, ({ id, add }) =>
    Effect.gen(function* () {
      yield* add(prompt(id, "Quick question"));
      yield* add(reply(id, "Quick answer."));
    }),
  );

  // Copy the cycle. Ids carry `:c0:` and times the first day, so both move with one replace.
  const runShift = (cycle: number) => cycle * RUNS_PER_CYCLE;
  const shifts: Readonly<Record<string, ReadonlyArray<readonly [string, string, number]>>> = {
    runs: [["ordinal", "$.ordinal", 1]],
    run_attempts: [],
    nodes: [],
    subagents: [],
    provider_turns: [["ordinal", "$.ordinal", 2]],
    runtime_requests: [],
    messages: [],
    plans: [],
    turn_items: [["ordinal", "$.ordinal", ORDINALS_PER_RUN]],
    checkpoints: [
      ["ordinal_within_scope", "$.ordinalWithinScope", 1],
      ["app_run_ordinal", "$.appRunOrdinal", 1],
    ],
    context_handoffs: [],
  };
  const copies = Effect.gen(function* () {
    for (const [name, moved] of Object.entries(shifts)) {
      const table = `orchestration_v2_projection_${name}`;
      const columns = yield* sql<{ readonly name: string; readonly pk: number }>`
        SELECT name, pk FROM pragma_table_info(${table})`;
      const key = columns.find((column) => column.pk === 1)!.name;
      for (let cycle = 1; cycle < options.cycles; cycle += 1) {
        const day = DateTime.formatIso(DateTime.add(at(0), { days: cycle })).slice(0, 11);
        const moveText = (column: string) =>
          `replace(replace(${column}, ':c0:', ':c${cycle}:'), '${FIRST_DAY}', '${day}')`;
        const values = columns.map((column) => {
          const shift = moved.find(([name]) => name === column.name);
          if (shift !== undefined) return `${column.name} + ${runShift(cycle) * shift[2]}`;
          if (column.name !== "payload_json") {
            return `CASE WHEN typeof(${column.name}) = 'text' THEN ${moveText(column.name)} ELSE ${column.name} END`;
          }
          const ordinals = moved
            .map(([name, path, each]) => `, '${path}', ${name} + ${runShift(cycle) * each}`)
            .join("");
          return ordinals === ""
            ? moveText("payload_json")
            : `json_set(${moveText("payload_json")}${ordinals})`;
        });
        yield* sql.unsafe(
          `INSERT INTO ${table} (${columns.map((column) => column.name).join(", ")})
           SELECT ${values.join(", ")} FROM ${table} WHERE ${key} LIKE '%:c0:%'`,
        );
      }
    }
  });
  yield* sql.withTransaction(copies);

  const lastOrdinal = options.cycles * RUNS_PER_CYCLE;
  const liveRun = lastOrdinal + 1;
  if (options.idle !== true) {
    yield* writeRun(
      "live",
      liveRun,
      { status: "running", checkpoint: false },
      ({ id, add, tools }) =>
        Effect.gen(function* () {
          const nodeId = NodeId.make(id("node"));
          const turnId = ProviderTurnId.make(`${id("turn")}:1`);
          yield* add(prompt(id, "A long turn, still at work"));
          yield* tools(620);
          yield* add({
            type: "approval_request",
            status: "waiting",
            requestId: yield* request(id("approval"), nodeId, turnId, "command", true),
            requestKind: "command",
            prompt: "Run it?",
          });
          yield* add({
            type: "user_input_request",
            status: "waiting",
            requestId: yield* request(id("question"), nodeId, turnId, "user_input", true),
            questions: [question],
          });
          yield* add({ type: "command_execution", status: "running", input: "sleep 60" });
        }),
    );
    yield* writeRun("live", liveRun + 1, { status: "queued", started: false }, ({ id, add }) =>
      add(prompt(id, "Next, when you are done", { intent: "queued_turn" })).pipe(Effect.asVoid),
    );
  }

  // A fork taken in the middle shows the long thread's rows above its own.
  const forkedRun = Math.max(1, Math.floor(options.cycles / 2)) * RUNS_PER_CYCLE;
  yield* apply(
    {
      type: "thread.created",
      payload: {
        ...thread,
        id: longThreadForkId,
        title: "A fork of it",
        lineage: {
          parentThreadId: threadId,
          rootThreadId: threadId,
          relationshipToParent: "fork",
        },
        forkedFrom: {
          type: "run",
          threadId,
          runId: RunId.make(
            `run:long:c${Math.max(0, Math.floor(options.cycles / 2) - 1)}:${options.cycles === 1 ? forkedRun : RUNS_PER_CYCLE}`,
          ),
        },
      },
    },
    longThreadForkId,
  );
});

/** Every read a client makes of the thread: its opening, each older page, its jumps, its index. */
export const readLongThread = Effect.fn("readLongThread")(function* (options: {
  readonly cycles: number;
  readonly record: (scenario: string, response: object) => void;
}) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const { record } = options;
  const middle = Math.floor(options.cycles / 2);
  const item = (cycle: number, run: number, offset: number) =>
    TurnItemId.make(`item:long:c${cycle}:${run}:${offset}`);

  for (const threadId of [longThreadId, longThreadForkId]) {
    for (const deferWork of ["turn", true, false] as const) {
      const scenario = `${threadId} open ${deferWork}`;
      const opened = yield* store.getThreadSnapshotWindow(threadId, {
        rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
        userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
        deferWork,
        pruneOffWindowMessages: true,
      });
      record(
        scenario,
        buildBoundedThreadStreamSnapshot({
          ...opened,
          compactTurnItems: true,
          dedupeBodies: true,
          compactItemBodies: true,
          pruneOffWindowMessages: true,
        }),
      );
      const bounded = buildBoundedThreadProjection({
        ...opened,
        projection: projectThreadProjectionForWire(opened.projection),
        pruneOffWindowMessages: true,
      });
      const mode =
        deferWork === "turn" ? "deferred-turns" : deferWork === true ? "deferred" : undefined;
      let cursor = bounded.historyCursor;
      let expanded = 0;
      while (cursor !== null) {
        const page: Effect.Success<ReturnType<typeof store.getThreadHistoryPage>> =
          yield* store.getThreadHistoryPage(threadId, cursor, undefined, false, mode);
        record(`${scenario} older pages`, page);
        // Folded work opens into the rows it hides.
        for (const row of page.items) {
          if (row.item.deferredWork === undefined) continue;
          expanded += 1;
          if (expanded % 5 !== 1) continue;
          record(
            `${scenario} folded work`,
            yield* store.getThreadHistoryPage(
              threadId,
              row.item.deferredWork.cursor,
              String(row.sourceItemId),
              false,
              "work",
            ),
          );
        }
        cursor = page.nextCursor;
      }
      if (bounded.historyCursor === null || deferWork === false) continue;
      for (const [name, target] of [
        ["near", item(options.cycles - 1, 2, 0)],
        ["middle", item(middle - 1, 5, 0)],
      ] as const) {
        for (const jump of [mode!, deferWork === "turn" ? "detached-turns" : "detached"] as const) {
          // The fork holds nothing newer than its own start.
          if (threadId === longThreadForkId && name === "near") continue;
          record(
            `${scenario} jump`,
            yield* store.getThreadHistoryPage(
              threadId,
              bounded.historyCursor,
              String(target),
              false,
              jump,
            ),
          );
        }
      }
      record(
        `${scenario} conversation only`,
        yield* store.getThreadHistoryPage(threadId, bounded.historyCursor, undefined, true, mode),
      );
    }
  }
  for (const [name, window] of [
    ["at a row", { anchorItemId: item(middle, 3, 0) }],
    ["at a run", { requiredRunId: RunId.make(`run:long:c${middle}:5`) }],
    ["for an old app", {}],
  ] as const) {
    for (const deferWork of ["turn", false] as const) {
      const { projection } = yield* store.getThreadSnapshotWindow(longThreadId, {
        rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
        deferWork,
        ...window,
      });
      record(`window ${name}`, projectThreadProjectionForWire(projection));
    }
  }
  for (const view of ["messages", "activity"] as const) {
    for (const page of [
      {},
      { afterPosition: 5_000 },
      { afterPosition: 12_345 },
      { beforePosition: Number.POSITIVE_INFINITY },
      { beforePosition: 9_999 },
      { itemId: item(middle, 5, 4) },
      { itemId: item(middle, 8, 0) },
    ]) {
      record(
        `timeline ${view}`,
        yield* store.getTimelinePage(longThreadId, { view, limit: 60, ...page }),
      );
    }
  }
  // A cursor in the middle, as a client that kept one sends it.
  record(
    "page from a kept cursor",
    yield* store.getThreadHistoryPage(
      longThreadId,
      encodeThreadHistoryCursor({
        snapshotSequence: 0,
        sourceThreadId: longThreadId,
        sourceItemId: item(middle, 4, 2),
        position: 0,
        ordinal: (middle * RUNS_PER_CYCLE + 4) * ORDINALS_PER_RUN + 2,
      }),
      undefined,
      false,
      "deferred-turns",
    ),
  );
});
