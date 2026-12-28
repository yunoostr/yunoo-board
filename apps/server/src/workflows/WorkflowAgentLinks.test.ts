import { EnvironmentId, OrchestratorMcpFailure, PeerLinkError, RunId } from "@yunoo/contracts";
import { derive } from "@yunoo/provider-core/server/IdAllocator";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as WorkflowAgentLinks from "./WorkflowAgentLinks.ts";
import type { AgentSent } from "./WorkflowAgents.ts";

const isFailure = Schema.is(OrchestratorMcpFailure);

interface Call {
  readonly environmentId: string;
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
  readonly runtimeMode: string;
  readonly workflowEngine: true | undefined;
}

/** The other environment, played by the test: each tool answers from a list, in order. */
const peer = (answers: Record<string, ReadonlyArray<unknown>>, enabled = true) => {
  const calls: Array<Call> = [];
  /** The link there is now; a test that replaces it links again. */
  const over = {
    linkedAt: "2026-12-27T08:00:00.000Z",
    requesterId: null as string | null,
    ownTurnStop: true,
  };
  /** Whether each look at the machine finds it on; it is once these run out. */
  const looks: Array<boolean> = [];
  const left = new Map(Object.entries(answers).map(([tool, list]) => [tool, [...list]]));
  const layer = Layer.merge(
    Layer.succeed(
      PeerMcpClient.PeerMcpClient,
      PeerMcpClient.PeerMcpClient.of({
        call: (input) =>
          Effect.gen(function* () {
            yield* input.onSending?.({ label: "Box", ...over }) ?? Effect.void;
            calls.push({
              environmentId: input.environmentId,
              tool: input.tool,
              arguments: input.arguments,
              runtimeMode: input.limits.runtimeMode,
              workflowEngine: input.workflowEngine,
            });
            const answer = left.get(input.tool)?.shift();
            return isFailure(answer) ? yield* answer : (answer as never);
          }),
      }),
    ),
    Layer.mock(PeerLinks.PeerLinks)({
      enabled: Effect.succeed(enabled),
      resolve: () =>
        Effect.suspend(() =>
          (looks.shift() ?? true)
            ? Effect.succeed({
                link: { label: "Box" },
                capabilities: { linkedBotThreads: true, ownTurnStop: over.ownTurnStop },
              } as never)
            : Effect.fail(new PeerLinkError({ reason: "unreachable", message: "No answer." })),
        ),
      get: (environmentId) =>
        Effect.sync(() => {
          const linkedAt = DateTime.makeUnsafe(over.linkedAt);
          return Option.some({
            environmentId,
            label: "Box",
            urls: ["https://box.example"],
            access: "read-only" as const,
            linkedAt,
            expiresAt: DateTime.add(linkedAt, { days: 30 }),
            lastReachedAt: null,
            lastError: null,
          });
        }),
    }),
  );
  return { calls, layer, looks, over };
};

const input = {
  key: "run-1/write/0",
  origin: { runId: "run-1", workflow: "fix", step: "write" },
  title: "fix: write",
  prompt: "Write the fix.",
  outputSchema: { type: "object" },
  model: undefined,
  project: "/work/app",
  environment: "env-b",
  thread: undefined,
};
const run = (status: string) => ({ recentRuns: [{ runId: "turn-1", status }], items: [] });
const waited = { threadId: "thread-1", runId: "turn-1", status: "idle" };

const assistant = (position: number, runId: string, text: string) => ({
  type: "assistant_message",
  itemId: `item-${position}`,
  position,
  runId,
  text,
  textTruncated: false,
});
const page = (
  items: ReadonlyArray<ReturnType<typeof assistant>>,
  earlierPosition?: number | null,
  hasMore = false,
) => ({
  recentRuns: [],
  items,
  earlierPosition,
  hasMore,
  nextPosition: items.at(-1)?.position ?? null,
});

it.effect("starts a thread there by the project's folder, with the step's key as the request", () =>
  Effect.gen(function* () {
    const there = peer({
      yunoo_project_list: [
        { projects: [{ id: "p-other", workspaceRoot: "/work/other" }], nextCursor: 1 },
        { projects: [{ id: "p-app", workspaceRoot: "/work/app" }], nextCursor: null },
      ],
      yunoo_thread_launch: [{ threadId: "thread-1", runId: "turn-1" }],
    });
    const options = {
      workspace: { type: "worktree", baseRef: "origin/main", startFromOrigin: true },
      runtimeMode: "auto-accept-edits",
    } as const;
    const [turn, continued] = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        Effect.all([
          links.start(
            { ...input, launch: options },
            "env-b",
            "workflow:k",
            EnvironmentId.make("env-a"),
          ),
          // A thread keeps how it started.
          links
            .start(
              { ...input, thread: "thread-1", launch: options },
              "env-b",
              "workflow:c",
              EnvironmentId.make("env-a"),
            )
            .pipe(Effect.flip),
        ]),
      ),
      there.layer,
    );
    assert.deepStrictEqual(turn, { threadId: "thread-1", turnId: "turn-1", environment: "env-b" });
    assert.include(continued.reason, "A continued `thread` keeps how it started");
    const launch = there.calls.at(-1);
    assert.deepStrictEqual(launch?.arguments, {
      projectId: "p-app",
      title: "fix: write",
      runtimeMode: "auto-accept-edits",
      workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true },
      message: "Write the fix.",
      outputSchema: { type: "object" },
      clientRequestId: "workflow:k",
      workflowRun: { environmentId: "env-a", runId: "run-1", workflow: "fix", step: "write" },
    });
    // The link's own access is the ceiling, not a mode narrower than it.
    assert.equal(launch?.runtimeMode, "full-access");
    // Each call says the engine makes it: the machine there takes a bot's job from nobody else.
    assert.deepStrictEqual(
      there.calls.map((made) => made.workflowEngine),
      [true, true, true],
    );
  }),
);

it.effect("registers a folder that is not a project there yet", () =>
  Effect.gen(function* () {
    for (const [project, title] of [
      [input.project, "app"],
      ["/work/team\\api", "team\\api"],
      ["C:\\work\\app", "app"],
    ]) {
      const there = peer({
        yunoo_project_list: [{ projects: [], nextCursor: null }],
        yunoo_project_create: [{ id: "p-new", workspaceRoot: project }],
        yunoo_thread_launch: [{ threadId: "thread-1", runId: "turn-1" }],
      });
      yield* Effect.provide(
        Effect.flatMap(WorkflowAgentLinks.make, (links) =>
          links.start({ ...input, project }, "env-b", "workflow:k", EnvironmentId.make("env-a")),
        ),
        there.layer,
      );
      assert.deepStrictEqual(
        there.calls.map((call) => [call.tool, call.arguments.projectId ?? call.arguments.title]),
        [
          ["yunoo_project_list", undefined],
          ["yunoo_project_create", title],
          ["yunoo_thread_launch", "p-new"],
        ],
      );
    }
  }),
);

it.effect("does not start anything while linked environments is off", () =>
  Effect.gen(function* () {
    const there = peer({}, false);
    const error = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.start(input, "env-b", "workflow:k", EnvironmentId.make("env-a")),
      ),
      there.layer,
    ).pipe(Effect.flip);
    assert.match(error.reason, /Linked environments is off/);
    assert.deepStrictEqual(there.calls, []);
  }),
);

it.effect("waits in pieces, rides out a dropped route, and returns the output and reply", () =>
  Effect.gen(function* () {
    const there = peer({
      yunoo_thread_wait: [
        { ...waited, timedOut: true },
        new OrchestratorMcpFailure({ code: "orchestration_error", message: "unreachable" }),
        { ...waited, timedOut: false, output: { branch: "fix/1" } },
      ],
      yunoo_thread_read: [
        run("completed"),
        {
          recentRuns: [],
          hasMore: false,
          nextPosition: null,
          items: [
            { type: "assistant_message", runId: "turn-0", text: "earlier", textTruncated: false },
            {
              type: "assistant_message",
              runId: "turn-1",
              itemId: "item-9",
              text: "Done, ",
              textTruncated: true,
              nextTextOffset: 6,
            },
          ],
        },
        { recentRuns: [], items: [{ text: "pushed.", textTruncated: false }] },
      ],
    });
    const result = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b"),
      ),
      there.layer,
    ).pipe(Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))));
    assert.deepStrictEqual(result, {
      ending: "completed",
      detail: "",
      reply: "Done, pushed.",
      output: { branch: "fix/1" },
    });
    assert.equal(there.calls.filter((call) => call.tool === "yunoo_thread_wait").length, 3);
  }),
);

it.effect("a restarted turn there gives the result of the turn that continued it", () =>
  Effect.gen(function* () {
    for (const newer of [0, 50]) {
      const history = [
        ...Array.from({ length: newer }, (_, index) => ({
          runId: `newer-${index}`,
          status: "completed",
        })),
        { runId: "turn-2", status: "completed" },
        { runId: "turn-1", status: "interrupted" },
      ];
      const there = peer({
        yunoo_thread_wait: [
          { ...waited, runId: "turn-2", status: "completed", timedOut: false, output: { pr: 7 } },
        ],
        yunoo_thread_read: [
          { recentRuns: history.slice(0, 50), items: [] },
          page([assistant(3, "turn-2", "Done, pushed.")]),
        ],
      });
      const result = yield* Effect.provide(
        Effect.flatMap(WorkflowAgentLinks.make, (links) =>
          links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b"),
        ),
        there.layer,
      );
      assert.deepStrictEqual(result, {
        ending: "completed",
        detail: "",
        reply: "Done, pushed.",
        output: { pr: 7 },
      });
    }
  }),
);

it.effect("a turn someone stopped there is stopped, and a refused link fails at once", () =>
  Effect.gen(function* () {
    const stopped = peer({
      yunoo_thread_wait: [{ ...waited, timedOut: false }],
      yunoo_thread_read: [run("interrupted")],
      yunoo_thread_interrupt: [{ threadId: "thread-1", runId: "turn-1", status: "interrupted" }],
    });
    const result = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b"),
      ),
      stopped.layer,
    );
    assert.deepStrictEqual(result, { ending: "stopped", detail: "interrupted", reply: "" });
    // Stopping names the step's turn, so a person's turn on that thread keeps going.
    yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.interrupt("thread-1", "env-b", "turn-1"),
      ),
      stopped.layer,
    );
    assert.deepInclude(stopped.calls.at(-1)?.arguments, { threadId: "thread-1", runId: "turn-1" });

    const revoked = peer({
      yunoo_thread_wait: [
        new OrchestratorMcpFailure({ code: "capability_denied", message: "link revoked" }),
      ],
    });
    const error = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b"),
      ),
      revoked.layer,
    ).pipe(Effect.flip);
    assert.match(error.reason, /link revoked/);
    assert.equal(revoked.calls.length, 1);
  }),
);

it.effect("a turn that ended without its result is waited past until a later turn gives it", () =>
  Effect.gen(function* () {
    const there = peer({
      yunoo_thread_wait: [
        // The turn ended. The agent is waiting to be woken, and has submitted nothing.
        { ...waited, timedOut: false },
        // Quiet for five minutes, in pieces. A turn that woke in between is under way...
        ...Array.from({ length: 6 }, () => ({ ...waited, timedOut: true })),
        // ...so the wait starts over, and that turn submits.
        { ...waited, timedOut: false, output: { head: "abc" } },
      ],
      yunoo_thread_read: [
        run("completed"),
        { recentRuns: [{ runId: "turn-2", status: "running" }], items: [] },
        { recentRuns: [], hasMore: false, nextPosition: null, items: [] },
      ],
    });
    const result = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b", {
          quiet: Duration.minutes(5),
        }),
      ),
      there.layer,
    ).pipe(Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))));
    assert.deepStrictEqual(result.output, { head: "abc" });
    const waits = there.calls.filter((call) => call.tool === "yunoo_thread_wait");
    assert.isTrue(waits.slice(1).every((call) => call.arguments.untilOutput === true));
  }),
);

it.effect("a thread that stays quiet gives the turn back without a result", () =>
  Effect.gen(function* () {
    const there = peer({
      yunoo_thread_wait: [
        { ...waited, timedOut: false },
        ...Array.from({ length: 6 }, () => ({ ...waited, timedOut: true })),
      ],
      yunoo_thread_read: [
        run("completed"),
        // Nothing has run since the turn the step knows.
        run("completed"),
        { recentRuns: [], hasMore: false, nextPosition: null, items: [] },
      ],
    });
    const result = yield* Effect.provide(
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1" }, "env-b", {
          quiet: Duration.minutes(5),
        }),
      ),
      there.layer,
    ).pipe(Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))));
    assert.deepStrictEqual(result, { ending: "completed", detail: "", reply: "" });
  }),
);

it.effect("a cancellation stop asks once and distinguishes missing turns from link failures", () =>
  Effect.gen(function* () {
    const cases = [
      { code: "thread_not_found", ended: true, final: true },
      { code: "run_not_found", ended: true, final: true },
      { code: "capability_denied", ended: false, final: true },
      { code: "invalid_request", ended: false, final: true },
      { code: "runtime_mode_escalation_denied", ended: false, final: true },
      { code: "orchestration_error", ended: false, final: false },
    ] as const;
    for (const { code, ended, final } of cases) {
      const there = peer({
        yunoo_thread_interrupt: [new OrchestratorMcpFailure({ code, message: code })],
      });
      const stop = Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.interrupt("thread-1", "env-b", "turn-1", { once: true }),
      ).pipe(Effect.provide(there.layer));
      if (ended) {
        assert.strictEqual(yield* stop, "ended");
      } else {
        assert.strictEqual((yield* Effect.flip(stop)).final, final);
      }
      assert.lengthOf(there.calls, 1);
    }
  }),
);

/** What a step keeps of its last start, as the store does: one start, given back until answered. */
const notes = () => {
  const kept: { sent: AgentSent | undefined } = { sent: undefined };
  return {
    kept,
    sent: {
      note: (sent: AgentSent, instead?: boolean) =>
        Effect.sync(() => {
          if (kept.sent !== undefined && instead !== true) return kept.sent;
          kept.sent = sent;
          return undefined;
        }),
      forget: (request: string) =>
        Effect.sync(() => {
          if (kept.sent?.request === request) kept.sent = undefined;
        }),
    },
  };
};
const lostReply = new OrchestratorMcpFailure({ code: "orchestration_error", message: "dropped" });
const turnedDown = new OrchestratorMcpFailure({ code: "capability_denied", message: "read only" });
const noThread = new OrchestratorMcpFailure({ code: "thread_not_found", message: "none" });
/** A step that goes on with `thread-1`, so a start is one call. */
const goOn = { ...input, thread: "thread-1" };
const here = EnvironmentId.make("env-a");
const requests = (there: ReturnType<typeof peer>) =>
  there.calls.map((made) => made.arguments.clientRequestId);
const answer = { threadId: "thread-1", runId: "turn-1" };
const hurried = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))));

it.effect.each<
  readonly [
    link: string,
    over: { linkedAt?: string; first?: null; requesterId?: string | null },
    isSentAgain: boolean,
  ]
>([
  ["the same link", {}, true],
  ["a new link that knows its key", { linkedAt: "2026-12-27T09:00:00.000Z" }, true],
  [
    "a new link that does not know it",
    { linkedAt: "2026-12-27T09:00:00.000Z", requesterId: null },
    false,
  ],
  [
    "a new link, when neither knows a key",
    { linkedAt: "2026-12-27T09:00:00.000Z", first: null, requesterId: null },
    false,
  ],
  [
    "a new link that takes it for another",
    { linkedAt: "2026-12-27T09:00:00.000Z", requesterId: "client:2" },
    false,
  ],
])("a start without an answer is sent again over %s: %s", ([, { first, ...over }, isSentAgain]) =>
  Effect.gen(function* () {
    // Every try of the first engine loses its reply; the next engine finds the start still open.
    const there = peer({ yunoo_thread_send: [...Array(6).fill(lostReply), answer] });
    there.over.requesterId = first === null ? null : "client:1";
    const { kept, sent } = notes();
    const start = Effect.flatMap(WorkflowAgentLinks.make, (links) =>
      links.start({ ...goOn, sent }, "env-b", "k", here),
    ).pipe(Effect.provide(there.layer), hurried);
    assert.isUndefined((yield* Effect.flip(start)).maybeStartedOn);
    assert.equal(kept.sent?.request, "k");
    Object.assign(there.over, over);
    if (isSentAgain) {
      assert.deepStrictEqual(yield* start, {
        threadId: "thread-1",
        turnId: "turn-1",
        environment: "env-b",
      });
    } else {
      assert.equal((yield* Effect.flip(start)).maybeStartedOn, "Box");
    }
    assert.deepStrictEqual(requests(there), Array(isSentAgain ? 7 : 6).fill("k"));
  }),
);

it.effect("a start allowed by a person asks for the earlier one where it can be found", () =>
  Effect.gen(function* () {
    const earlier = {
      request: "k",
      thread: "thread-1",
      environment: "env-b",
      machine: "Box",
      linkedAt: "2026-12-27T08:00:00.000Z",
      requesterId: "client:1",
    };
    const cases = [
      // The machine knows who asks again: the first start is found, and no second one is made.
      { requesterId: "client:1", answers: [answer], asked: ["k"], kept: "k" },
      // Its thread is gone there, so nothing of it is left to look for.
      { requesterId: "client:1", answers: [noThread], asked: ["k"], kept: undefined },
      // Nobody can say: the person hears of it first, and then may allow a new one.
      { requesterId: null, answers: [answer], asked: [], kept: "k", toldBy: undefined },
      { requesterId: null, answers: [answer], asked: ["next"], kept: "next", toldBy: "k" },
    ];
    for (const each of cases) {
      const there = peer({ yunoo_thread_send: each.answers });
      Object.assign(there.over, {
        linkedAt: "2026-12-27T09:00:00.000Z",
        requesterId: each.requesterId,
      });
      const { kept, sent } = notes();
      kept.sent = { ...earlier, ...(each.toldBy === undefined ? {} : { toldBy: each.toldBy }) };
      yield* Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.start({ ...goOn, sent }, "env-b", "next", here),
      ).pipe(Effect.provide(there.layer), Effect.exit);
      assert.deepStrictEqual(requests(there), each.asked);
      assert.equal(kept.sent?.request, each.kept);
      if (each.kept === "k" && each.asked.length === 0) assert.equal(kept.sent?.toldBy, "next");
    }
  }),
);

it.effect("forgets a start its machine turned down at once, but not one it may have taken", () =>
  Effect.gen(function* () {
    for (const { answers, isKept } of [
      { answers: [turnedDown], isKept: false },
      { answers: [lostReply, turnedDown], isKept: true },
    ]) {
      const there = peer({ yunoo_thread_send: answers });
      const { kept, sent } = notes();
      const failure = yield* Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.start({ ...goOn, sent }, "env-b", "k", here),
      ).pipe(Effect.provide(there.layer), Effect.flip, hurried);
      assert.include(failure.reason, "read only");
      assert.equal(kept.sent !== undefined, isKept);
    }
  }),
);

it.effect("takes no thread for an ended one only from a machine that knows who asks", () =>
  Effect.gen(function* () {
    const sent = {
      request: "k",
      thread: null,
      environment: "env-b",
      machine: "Box",
      linkedAt: "2026-12-27T08:00:00.000Z",
      requesterId: null,
    };
    for (const { linkedAt, ended } of [
      { linkedAt: "2026-12-27T08:00:00.000Z", ended: true },
      { linkedAt: "2026-12-27T09:00:00.000Z", ended: false },
    ]) {
      const there = peer({ yunoo_thread_interrupt: [noThread] });
      there.over.linkedAt = linkedAt;
      const stop = Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.interrupt("", "env-b", "k", { once: true }, sent),
      ).pipe(Effect.provide(there.layer));
      if (ended) assert.equal(yield* stop, "ended");
      else assert.equal((yield* Effect.flip(stop)).machine, "Box");
      assert.deepStrictEqual(there.calls[0]?.arguments.launchRequestId, "k");
    }
  }),
);

it.effect("a stop that cannot name a turn of ours is not sent", () =>
  Effect.gen(function* () {
    const there = peer({ yunoo_thread_interrupt: [{ status: "interrupt_requested" }] });
    const { interrupt } = yield* Effect.provide(WorkflowAgentLinks.make, there.layer);
    for (const options of [{ once: true }, undefined]) {
      const failure = yield* Effect.flip(interrupt("thread-1", "env-b", undefined, options));
      assert.deepInclude(failure, { machine: "Box", notAsked: true });
    }
    assert.lengthOf(there.calls, 0);
  }),
);

it.effect(
  "a stop has the machine check whose turn it is, and a late one leaves only for that",
  () =>
    Effect.gen(function* () {
      const message: AgentSent = {
        request: "run 1/write/0",
        thread: "thread-1",
        environment: "env-b",
        machine: "Box",
        linkedAt: "2026-12-27T08:00:00.000Z",
        requesterId: null,
      };
      const launch: AgentSent = { ...message, thread: null };
      const stopOver = (
        reply: unknown,
        [threadId, runId, sent]: readonly [string, string | undefined, AgentSent | undefined],
        { late = true, ownTurnStop = true, isOn = true } = {},
      ) => {
        const there = peer({ yunoo_thread_interrupt: [reply] });
        there.over.ownTurnStop = ownTurnStop;
        there.looks.push(isOn);
        const stop = Effect.flatMap(WorkflowAgentLinks.make, (links) =>
          links.interrupt(threadId, "env-b", runId, { once: true, late }, sent),
        ).pipe(Effect.provide(there.layer));
        return { stop, asked: () => there.calls.map((call) => call.arguments) };
      };
      const reason = "Its workflow run was cancelled";
      const starts = [
        // Its turn is known, but the answer that named it may name the one the message was moved to.
        [
          ["thread-1", "turn-1", { ...message, answered: true }],
          {
            threadId: "thread-1",
            runId: "turn-1",
            ownTurnOnly: { sendRequestId: message.request },
          },
        ],
        [
          ["thread-1", undefined, message],
          { threadId: "thread-1", ownTurnOnly: { sendRequestId: message.request } },
        ],
        [
          ["thread-1", "turn-1", { ...launch, answered: true }],
          { threadId: "thread-1", runId: "turn-1", ownTurnOnly: {} },
        ],
        [
          ["", launch.request, launch],
          { threadId: launch.request, launchRequestId: launch.request, ownTurnOnly: {} },
        ],
      ] as const;
      for (const [start, args] of starts) {
        const alone = stopOver({ status: "interrupt_requested" }, start);
        assert.equal(yield* alone.stop, "stopped");
        assert.deepStrictEqual(alone.asked(), [{ ...args, reason }]);
        assert.equal(yield* stopOver({ status: "completed" }, start).stop, "ended");
        // A person is in it: they have to look.
        const shared = yield* Effect.flip(stopOver({ status: "not_own_turn" }, start).stop);
        assert.deepStrictEqual([shared.machine, shared.notAsked], ["Box", true]);
        // An older machine would stop it without a look.
        const older = stopOver({ status: "interrupt_requested" }, start, { ownTurnStop: false });
        assert.isTrue((yield* Effect.flip(older.stop)).notAsked);
        assert.deepStrictEqual(older.asked(), []);
        // Off, it is asked once it is back.
        const off = stopOver({ status: "interrupt_requested" }, start, { isOn: false });
        const failure = yield* Effect.flip(off.stop);
        assert.deepStrictEqual([failure.machine, failure.notAsked], ["Box", undefined]);
        assert.deepStrictEqual(off.asked(), []);
      }
      for (const [start, args] of starts) {
        // At the cancel itself, the machine checks it just the same.
        const now = stopOver({ status: "not_own_turn" }, start, { late: false });
        assert.isTrue((yield* Effect.flip(now.stop)).notAsked);
        assert.deepStrictEqual(now.asked(), [{ ...args, reason }]);
      }
      // An older one stops a known turn then, as it always did.
      const older = stopOver({ status: "interrupt_requested" }, starts[0][0], {
        late: false,
        ownTurnStop: false,
      });
      assert.equal(yield* older.stop, "stopped");
      assert.deepStrictEqual(older.asked(), [{ threadId: "thread-1", runId: "turn-1", reason }]);
    }),
);

it.effect(
  "a stop at a step's time limit is tried again on a machine that is off for a moment",
  () =>
    Effect.gen(function* () {
      const there = peer({ yunoo_thread_interrupt: [{ status: "interrupt_requested" }] });
      there.looks.push(false, false);
      const stop = Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.interrupt("thread-1", "env-b", "turn-1"),
      ).pipe(Effect.provide(there.layer), hurried);
      assert.equal(yield* stop, "stopped");
      assert.lengthOf(there.calls, 1);
    }),
);

it.effect(
  "a start refused before its run could pause is refused again, and the next one goes",
  () =>
    Effect.gen(function* () {
      const there = peer({ yunoo_thread_send: [answer] });
      there.over.linkedAt = "2026-12-27T09:00:00.000Z";
      const { kept, sent } = notes();
      kept.sent = {
        request: "k",
        thread: "thread-1",
        environment: "env-b",
        machine: "Box",
        linkedAt: "2026-12-27T08:00:00.000Z",
        requesterId: null,
      };
      // A new engine each time: the first one stopped once it had noted the refusal.
      const start = (key: string) =>
        Effect.flatMap(WorkflowAgentLinks.make, (links) =>
          links.start({ ...goOn, sent }, "env-b", key, here),
        ).pipe(Effect.provide(there.layer));
      assert.equal((yield* Effect.flip(start("next"))).maybeStartedOn, "Box");
      assert.equal((yield* Effect.flip(start("next"))).maybeStartedOn, "Box");
      assert.deepStrictEqual(requests(there), []);
      yield* start("after the pause");
      assert.deepStrictEqual(requests(there), ["after the pause"]);
    }),
);

it.effect("asks again for a refused stop after an hour, or as soon as the link is made again", () =>
  Effect.gen(function* () {
    const there = peer({
      yunoo_thread_interrupt: [turnedDown, turnedDown, { status: "interrupt_requested" }],
    });
    const { interrupt } = yield* Effect.provide(WorkflowAgentLinks.make, there.layer);
    const stop = interrupt("thread-1", "env-b", "turn-1", { once: true });
    const failure = yield* Effect.flip(stop);
    assert.include(failure.reason, "read only");
    assert.equal(failure.machine, "Box");
    yield* TestClock.adjust("59 minutes");
    assert.equal((yield* Effect.flip(stop)).machine, "Box");
    assert.lengthOf(there.calls, 1);
    yield* TestClock.adjust("2 minutes");
    yield* Effect.flip(stop);
    assert.lengthOf(there.calls, 2);
    there.over.linkedAt = "2026-12-27T09:00:00.000Z";
    assert.equal(yield* stop, "stopped");
    assert.lengthOf(there.calls, 3);
  }),
);

/** The notice a machine leaves in a turn its restart cut. */
const restartNotice = {
  itemId: derive.runSignalTurnItem({ runId: RunId.make("turn-1"), signal: "server-recovery" }),
  type: "system_notice",
};

it.effect("tells a turn a restart cut from one a person stopped", () =>
  Effect.gen(function* () {
    const cases = [
      { status: "cancelled", items: [restartNotice], isCut: true },
      { status: "cancelled", items: [], isCut: false },
      // Taken up there after the restart by a turn that failed: the job is still cut.
      { status: "failed", runId: "turn-2", items: [restartNotice], isCut: true },
      { status: "failed", items: [], isCut: false },
      { status: "cancelled", stopReason: "Stopped by user", isCut: false },
      { status: "interrupted", isCut: false },
    ];
    for (const { status, runId = "turn-1", items, stopReason, isCut } of cases) {
      const step = { waitedMs: 0, waitingMs: null, ...(stopReason ? { stopReason } : {}) };
      const there = peer({
        yunoo_thread_wait: [{ ...waited, runId, timedOut: false, workflowStep: step }],
        yunoo_thread_read: [
          { recentRuns: [{ runId, status }], items: [] },
          { recentRuns: [], items },
        ],
      });
      const result = yield* Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.result({ threadId: "thread-1", turnId: "turn-1", bot: "hugo" }, "env-b"),
      ).pipe(Effect.provide(there.layer));
      assert.deepStrictEqual(
        result.cut,
        isCut ? { machine: "Box", turnId: runId, at: 0 } : undefined,
      );
    }
  }),
);

it.effect("goes on in a thread only while its cut turn is the last one there", () =>
  Effect.gen(function* () {
    const lastTurn = (runId: string) => ({
      recentRuns: [{ runId, status: "cancelled" }],
      items: [],
    });
    for (const { reads, sends, asked, why } of [
      { reads: [lastTurn("turn-1")], sends: [answer], asked: ["k"], why: undefined },
      { reads: [lastTurn("a person's")], sends: [answer], asked: [], why: "moved" },
      { reads: [noThread], sends: [answer], asked: [], why: "gone" },
      // The later turn may be the one the first try started: the same request finds it.
      {
        reads: [lastTurn("turn-1"), lastTurn("turn-2")],
        sends: [lostReply, answer],
        asked: ["k", "k"],
        why: undefined,
      },
      // What could not be read is read again before anything is sent.
      {
        reads: [lostReply, lastTurn("a person's")],
        sends: [answer],
        asked: [],
        why: "moved",
      },
    ]) {
      const there = peer({ yunoo_thread_read: reads, yunoo_thread_send: sends });
      const { kept, sent } = notes();
      const start = yield* Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.start({ ...goOn, bot: "hugo", after: "turn-1", sent }, "env-b", "k", here),
      ).pipe(Effect.provide(there.layer), Effect.result, hurried);
      const left = there.calls.filter(({ tool }) => tool === "yunoo_thread_send");
      assert.deepStrictEqual(
        left.map((call) => call.arguments.clientRequestId),
        asked,
      );
      assert.deepStrictEqual(
        start._tag === "Failure" ? start.failure.cannotContinue : undefined,
        why === undefined ? undefined : { why, machine: "Box" },
      );
      assert.equal(kept.sent === undefined, why !== undefined);
    }
  }),
);

it.effect("a machine back between a failed try and the look at it does not fail the step", () =>
  Effect.gen(function* () {
    // Off as the step starts, back a moment later.
    const starting = peer({ yunoo_thread_send: [answer] });
    starting.looks.push(false, true);
    const { sent } = notes();
    const start = (there: ReturnType<typeof peer>) =>
      Effect.flatMap(WorkflowAgentLinks.make, (links) =>
        links.start({ ...goOn, bot: "hugo", sent }, "env-b", "k", here),
      ).pipe(Effect.provide(there.layer), hurried);
    assert.deepInclude(yield* start(starting), { away: "Box", turnId: "" });
    // Off right after its launch left.
    const launching = peer({ yunoo_thread_send: [lostReply] });
    launching.looks.push(true, false, true);
    assert.deepInclude(yield* start(launching), { away: "Box", turnId: "k" });
    // Back as soon as the last of the tries for its answer has failed.
    const working = peer({
      yunoo_thread_wait: [
        ...Array(6).fill(lostReply),
        { ...waited, timedOut: false, output: { ok: true } },
      ],
      yunoo_thread_read: [run("completed"), page([assistant(1, "turn-1", "Done.")])],
    });
    const result = yield* Effect.flatMap(WorkflowAgentLinks.make, (links) =>
      links.result({ threadId: "thread-1", turnId: "turn-1", bot: "hugo" }, "env-b"),
    ).pipe(Effect.provide(working.layer), hurried);
    assert.equal(result.reply, "Done.");
  }),
);
