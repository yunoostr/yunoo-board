import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as RunAppData from "../../../composio/RunAppData.ts";
import * as Workflows from "../../../workflows/Workflows.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as WorkflowHandlers from "./handlers.ts";
import { WorkflowToolkit } from "./tools.ts";

const fullAccess = { sessionId: "session-1", label: "yunoo CLI", access: "full-access" } as const;
const supervised = { sessionId: "session-2", label: "Bot", access: "approval-required" } as const;

const handlersWith = (
  workflows: Partial<Workflows.Workflows["Service"]>,
  scope: Partial<McpInvocationContext.McpInvocationScope> = {},
  readerFor: RunAppData.RunAppData["Service"]["readerFor"] = () => Effect.undefined,
) =>
  McpToolAccess.HandlersLayer.layer(WorkflowHandlers.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        NodeCrypto.layer,
        McpToolAccessTestkit.liveThreadsLayer,
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("environment:workflow"),
          requestNamespace: "client:workflow",
          thread: undefined,
          client: fullAccess,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
          ...scope,
        }),
        Layer.mock(Workflows.Workflows)(workflows),
        Layer.mock(RunAppData.RunAppData)({ readerFor }),
      ),
    ),
  );

const emptyRun = { run: undefined, steps: [], references: [] } as never;
const call = (input: Record<string, unknown>) =>
  Effect.gen(function* () {
    const toolkit = yield* WorkflowToolkit;
    return yield* toolkit.handle("yunoo_workflow", input as never).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
    );
  });

const changes = [
  { action: "start", workflow: "release", idempotencyKey: "trial" },
  { action: "signal", runId: "run-1", wait: "review", value: { choice: "yes" } },
  { action: "resume", runId: "run-1" },
  { action: "cancel", runId: "run-1" },
  { action: "withdraw", runId: "run-1", wait: "review" },
  { action: "store_set", key: "switch", value: true },
  { action: "store_delete", key: "switch" },
];

it.effect("a caller below the broadest mode reads runs but does not start or change them", () =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    const reach = (name: string) => () => Effect.sync(() => void reached.push(name));
    const results = yield* Effect.forEach(
      [...changes, { action: "list" }, { action: "questions" }],
      call,
    ).pipe(
      Effect.provide(
        handlersWith(
          {
            start: () => Effect.sync(() => (reached.push("start"), { runId: "run-1" })),
            signal: () => Effect.sync(() => (reached.push("signal"), "delivered" as const)),
            resume: () => Effect.as(reach("resume")(), true),
            cancel: () => Effect.as(reach("cancel")(), true),
            withdraw: () => Effect.sync(() => (reached.push("withdraw"), "withdrawn" as const)),
            storeSet: reach("storeSet"),
            storeDelete: reach("storeDelete"),
            stored: () => Effect.succeed([]),
            get: () => Effect.succeed(emptyRun),
            list: () => Effect.succeed([]),
            questions: Effect.succeed([]),
          },
          { client: supervised },
        ),
      ),
    );
    for (const result of results.slice(0, changes.length)) {
      expect(result).toMatchObject({ code: "capability_denied" });
    }
    expect(reached).toEqual([]);
    expect(results.slice(changes.length)).toEqual([{ runs: [] }, { questions: [] }]);
  }),
);

it.effect("hook paths go only to a caller at the broadest mode", () =>
  Effect.gen(function* () {
    const hooks = [{ workflow: "release", name: "push", path: "/api/hooks/wf-release.push/token" }];
    const read = (client: McpInvocationContext.McpClientCaller) =>
      call({ action: "hooks" }).pipe(
        Effect.provide(handlersWith({ hooks: Effect.succeed(hooks as never) }, { client })),
      );
    expect(yield* read(fullAccess)).toEqual({ hooks });
    const refused = yield* read(supervised);
    expect(refused).toMatchObject({ code: "capability_denied" });
    expect(JSON.stringify(refused)).not.toContain("token");
  }),
);

it.effect("under an administrator's ceiling, a caller at the ceiling starts runs", () =>
  Effect.gen(function* () {
    const start = { action: "start", workflow: "release", idempotencyKey: "trial" };
    const started: Array<string> = [];
    const workflows = {
      start: (name: string) => Effect.sync(() => (started.push(name), { runId: "run-1" })),
      get: () => Effect.succeed(emptyRun),
    };
    const narrowedTo = (runtimeMode: "auto" | "approval-required") => ({
      runtimeModeCeiling: "auto" as const,
      client: { ...fullAccess, narrowedTo: { runtimeMode, interactionMode: "default" as const } },
    });
    expect(
      yield* call(start).pipe(Effect.provide(handlersWith(workflows, narrowedTo("auto")))),
    ).toEqual({ steps: [], references: [] });
    expect(started).toEqual(["release"]);
    expect(
      yield* call(start).pipe(
        Effect.provide(handlersWith(workflows, narrowedTo("approval-required"))),
      ),
    ).toMatchObject({ code: "capability_denied" });
    expect(started).toEqual(["release"]);
  }),
);

it.effect(
  "the server refuses a thread's call, so no answer sent through the tool lacks a client",
  () =>
    Effect.gen(function* () {
      const named: Array<string | undefined> = [];
      const scope: McpInvocationContext.McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:workflow"),
        requestNamespace: "client:workflow",
        thread: undefined,
        client: fullAccess,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      };
      const thread = {
        threadId: ThreadId.make("thread:triage"),
        providerSessionId: "provider:triage",
        providerInstanceId: ProviderInstanceId.make("codex"),
      };
      const result = yield* Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const answer = (invocation: McpInvocationContext.McpInvocationScope) =>
          server
            .callTool({
              name: "yunoo_workflow",
              arguments: {
                action: "signal",
                runId: "run-1",
                wait: "review",
                value: { choice: "Yes" },
              },
            })
            .pipe(
              Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
              Effect.provideService(
                McpSchema.McpServerClient,
                McpSchema.McpServerClient.of({
                  clientId: 1,
                  protocolVersion: "2025-06-18",
                  clientCapabilities: {},
                  clientInfo: { name: "workflow-test", version: "1" },
                  initializePayload: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: { name: "workflow-test", version: "1" },
                  },
                  getClient: Effect.die("unused"),
                }),
              ),
            );
        // A full-access thread with every capability, and with or without a client beside it.
        const refusals = yield* Effect.forEach(
          [
            { ...scope, client: undefined, thread },
            { ...scope, thread },
          ],
          (invocation) => answer(invocation).pipe(Effect.flip),
        );
        const sent = yield* answer(scope);
        return { refusals: refusals.map((error) => error.message), sent: sent.isError };
      }).pipe(
        Effect.provide(
          McpHttpServer.toolkitRegistration(WorkflowToolkit, WorkflowHandlers.layer).pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(NodeCrypto.layer),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(Layer.mock(RunAppData.RunAppData)({})),
            Layer.provide(
              Layer.mock(Workflows.Workflows)({
                signal: (_address, _value, options) =>
                  Effect.sync(() => (named.push(options.answeredBy), "delivered" as const)),
                get: () => Effect.succeed({ run: { workflow: "release" } } as never),
              }),
            ),
          ),
        ),
      );
      expect(result.refusals).toEqual([
        "Tool 'yunoo_workflow' not found",
        "Tool 'yunoo_workflow' not found",
      ]);
      expect(result.sent).toBe(false);
      expect(named).toEqual(["yunoo CLI"]);
    }),
);

it.effect("a paged list asks for one run more than its limit to say whether more follow", () =>
  Effect.gen(function* () {
    const asked: Array<unknown> = [];
    const runs = ["r1", "r2", "r3"].map((runId) => ({
      runId,
      workflow: "review",
      version: 1,
      title: runId,
      status: "completed" as const,
      detail: null,
      result: null,
      pauses: 0,
      retired: false,
      resumesAt: null,
      parentRunId: null,
      parentStep: null,
      startedAt: "2026-11-20T00:00:00.000Z",
      updatedAt: "2026-11-20T00:00:00.000Z",
      endedAt: "2026-11-20T00:00:00.000Z",
    }));
    const workflows = {
      list: (filter?: { readonly limit?: number }) =>
        Effect.sync(() => (asked.push(filter), runs.slice(0, filter?.limit))),
    };
    const listed = (input: Record<string, unknown>) =>
      call({ action: "list", ...input }).pipe(Effect.provide(handlersWith(workflows)));
    expect(yield* listed({ limit: 2 })).toEqual({ runs: runs.slice(0, 2), more: true });
    expect(yield* listed({ limit: 3, before: "r0" })).toEqual({ runs, more: false });
    expect(yield* listed({})).toEqual({ runs });
    expect(asked).toEqual([{ limit: 3 }, { limit: 4, before: "r0" }, {}]);
  }),
);

it.effect("even at the broadest mode, an agent leaves an automation's runs to its owner", () =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    const reach = (name: string) => () => Effect.sync(() => void reached.push(name));
    const automationRun = {
      run: { workflow: "automation:a1b2" },
      steps: [],
      references: [],
      questions: [],
    } as never;
    const results = yield* Effect.forEach(
      [
        { action: "start", workflow: "automation:a1b2", idempotencyKey: "trial" },
        { action: "signal", workflow: "automation:a1b2", channel: "c", value: 1 },
        ...changes.slice(1, 5),
      ],
      call,
    ).pipe(
      Effect.provide(
        handlersWith({
          start: () => Effect.sync(() => (reached.push("start"), { runId: "run-1" })),
          signal: () => Effect.sync(() => (reached.push("signal"), "delivered" as const)),
          resume: () => Effect.as(reach("resume")(), true),
          cancel: () => Effect.as(reach("cancel")(), true),
          withdraw: () => Effect.sync(() => (reached.push("withdraw"), "withdrawn" as const)),
          get: () => Effect.succeed(automationRun),
        }),
      ),
    );
    for (const result of results) {
      expect(result).toMatchObject({ code: "invalid_request" });
    }
    expect(reached).toEqual([]);
  }),
);

const WHY = "It comes from an app.";
const privateRun = (runId: string) => ({
  runId,
  workflow: "review",
  version: 1,
  title: "private title",
  status: "completed" as const,
  detail: "private detail",
  result: "private result",
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: "private step",
  tags: ["private tag"],
  subject: { kind: "url", key: "k", address: "private", title: "private", url: "private" },
  progress: { done: 1, failed: 0, step: null },
  startedAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
  endedAt: "2026-11-20T00:00:00.000Z",
});
/** What a bot reads of `hidden`, which holds data of an app it does not have. */
const hiddenRun = {
  runId: "hidden",
  workflow: "review",
  version: 1,
  title: "(withheld)",
  status: "completed",
  detail: WHY,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
  endedAt: "2026-11-20T00:00:00.000Z",
};
/** A server with the runs `hidden` and `shown`, and who asked what may be read of them. */
const withApps = (scope: Partial<McpInvocationContext.McpInvocationScope> = {}) => {
  const asked: Array<ThreadId | null> = [];
  const stored = [
    { key: "switch", value: true },
    { key: "switch-private", value: "private value" },
  ];
  const runs = [privateRun("hidden"), privateRun("shown")];
  const question = (runId: string) => ({
    runId,
    name: "private question",
    request: { title: "private title" },
    kind: "approval",
    askedAt: "2026-11-20T00:00:00.000Z",
    thread: { threadId: "private", environmentId: null },
  });
  const layer = handlersWith(
    {
      get: (runId) =>
        Effect.succeed({
          run: privateRun(runId),
          steps: [privateStep],
          children: [privateRun("private child")],
          references: ["private reference"],
        } as never),
      list: (filter) =>
        Effect.succeed(
          runs
            .slice(filter?.before === undefined ? 0 : runs.findIndex(isRun(filter.before)) + 1)
            .slice(0, filter?.limit),
        ),
      questions: Effect.succeed([question("hidden"), question("shown")]),
      start: () => Effect.succeed({ runId: "hidden" }),
      resume: () => Effect.succeed(true),
      cancel: () => Effect.succeed(true),
      withdraw: () => Effect.succeed("withdrawn" as const),
      stored: (prefix) => Effect.succeed(stored.filter(({ key }) => key.startsWith(prefix))),
      storeSet: () => Effect.void,
      storeDelete: () => Effect.void,
    },
    scope,
    (threadId) =>
      Effect.sync(() => {
        asked.push(threadId);
        return threadId === "person"
          ? undefined
          : {
              withheld: (runIds: ReadonlyArray<string>) =>
                Effect.succeed(
                  new Map(runIds.includes("hidden") ? [["hidden", WHY] as const] : []),
                ),
              storeWithheld: Effect.succeed(WHY),
            };
      }),
  );
  return { asked, layer };
};
const privateStep = {
  name: "private step",
  kind: "step",
  status: "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: "private result",
  said: null,
  startedAt: "2026-11-20T00:00:00.000Z",
  endedAt: "2026-11-20T00:00:00.000Z",
};
const isRun = (runId: string) => (run: { readonly runId: string }) => run.runId === runId;

it.effect("a bot is told why a run is withheld from it, whatever the action, and no more", () =>
  Effect.gen(function* () {
    const { asked, layer } = withApps();
    const by = { callerThreadId: "bot" };
    const one = [
      { action: "read", runId: "hidden" },
      { action: "start", workflow: "review", idempotencyKey: "again" },
      { action: "resume", runId: "hidden" },
      { action: "cancel", runId: "hidden" },
      { action: "withdraw", runId: "hidden", wait: "review" },
    ];
    for (const input of one) {
      const { withdrawal: _said, ...result } = (yield* call({ ...input, ...by }).pipe(
        Effect.provide(layer),
      )) as { readonly withdrawal?: string };
      expect(result, input.action).toEqual({ run: hiddenRun, steps: [] });
    }
    const answers = yield* Effect.forEach(
      [
        { action: "list" },
        { action: "list", tag: "private tag" },
        { action: "list", subject: "private", limit: 1 },
        { action: "questions" },
        { action: "store", key: "switch" },
        { action: "store_set", key: "switch", value: false },
        { action: "store_delete", key: "switch" },
      ],
      (input) => call({ ...input, ...by }),
    ).pipe(Effect.provide(layer));
    const shown = privateRun("shown");
    expect(answers).toEqual([
      { runs: [hiddenRun, shown] },
      // To find it by its tag or its subject would tell that it has it.
      { runs: [shown], withheld: RunAppData.WITHHELD_UNSURE },
      { runs: [shown], more: false, withheld: RunAppData.WITHHELD_UNSURE },
      {
        questions: [
          {
            runId: "hidden",
            name: "(withheld)",
            request: WHY,
            kind: "approval",
            askedAt: "2026-11-20T00:00:00.000Z",
            thread: null,
          },
          expect.objectContaining({ runId: "shown", name: "private question" }),
        ],
      },
      { entries: [], withheld: WHY },
      { entries: [{ key: "switch", value: false }] },
      { entries: [] },
    ]);
    expect(new Set(asked)).toEqual(new Set(["bot"]));
  }),
);

it.effect("a person reads everything, and a linked machine's caller is not taken for one", () =>
  Effect.gen(function* () {
    const read = { action: "read", runId: "hidden" };
    const own = withApps();
    const linked = withApps({ client: { ...fullAccess, linked: true } });
    for (const by of [{}, { callerThreadId: "person" }]) {
      expect(yield* call({ ...read, ...by }).pipe(Effect.provide(own.layer))).toMatchObject({
        run: { title: "private title" },
        steps: [privateStep],
      });
    }
    expect(own.asked).toEqual(["person"]);
    expect(
      yield* call({ ...read, callerThreadId: "person" }).pipe(Effect.provide(linked.layer)),
    ).toEqual({ run: hiddenRun, steps: [] });
    expect(linked.asked).toEqual([null]);
  }),
);

it.effect("what a call gives a run is kept as its thread's, or as nobody's known", () =>
  Effect.gen(function* () {
    const given: Array<string | undefined> = [];
    const note = (from: string | undefined) => Effect.sync(() => void given.push(from));
    const workflows: Partial<Workflows.Workflows["Service"]> = {
      start: (_name, _input, { from }) => Effect.as(note(from), { runId: "run-1" }),
      signal: (_address, _value, { from }) => Effect.as(note(from), "delivered" as const),
      withdraw: (_runId, _name, { from }) => Effect.as(note(from), "withdrawn" as const),
      cancel: (_runId, _reason, at) => Effect.as(note(at?.from), true),
      get: () => Effect.succeed({ run: privateRun("run-1"), steps: [], references: [] } as never),
    };
    const giving = changes.filter(({ action }) =>
      ["start", "signal", "withdraw", "cancel"].includes(action),
    );
    const sources = (more: object, client: McpInvocationContext.McpClientCaller = fullAccess) =>
      Effect.gen(function* () {
        given.length = 0;
        yield* Effect.forEach(giving, (input) => call({ ...input, ...more }));
        return [...given];
      }).pipe(Effect.provide(handlersWith(workflows, { client })));
    const all = (source: string) => giving.map(() => source);
    expect(yield* sources({ callerThreadId: "bot" })).toEqual(all("thread:bot"));
    expect(yield* sources({})).toEqual(all("unknown"));
    // The thread is one of the other machine.
    expect(yield* sources({ callerThreadId: "bot" }, { ...fullAccess, linked: true })).toEqual(
      all("unknown"),
    );
  }),
);
