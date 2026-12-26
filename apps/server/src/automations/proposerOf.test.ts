// Which threads may prepare a change to an automation: a bot's own, and none that an automation's
// run is behind, however far.
import { assert, it } from "@effect/vitest";
import {
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2WorkflowOrigin,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AutomationProposals from "./AutomationProposals.ts";

const RUN: OrchestrationV2WorkflowOrigin = {
  environmentId: EnvironmentId.make("here"),
  runId: "run-1",
  workflow: "automation:one",
  step: "work",
};
const at = (id: string) => ThreadId.make(id);
const threadOf = (
  id: string,
  more: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(at(id)),
  botId: BotId.make("hugo"),
  ...more,
});
const childOf = (parent: string, relationshipToParent: "fork" | "subagent") => ({
  lineage: { parentThreadId: at(parent), relationshipToParent, rootThreadId: at(parent) },
});

interface Said {
  readonly by: keyof typeof SAID;
  /** The minute it was written, and that of the turn that took it when it waited in the queue. */
  readonly at: number;
  readonly taken?: number | "queued" | "cancelled";
  readonly in?: string;
}
const minute = (at: number) => `2026-12-26T09:${String(at).padStart(2, "0")}:00.000Z`;
const SAID = {
  person: { createdBy: "user", creationSource: "web" },
  // A task the owner made keeps the owner as its author.
  schedule: { createdBy: "user", creationSource: "web", scheduledTaskId: "task" },
  workflow: { createdBy: "system", creationSource: "server", fromWorkflow: true },
  /** The thread "child", opened from this one, finished or asks a question. */
  report: {
    createdBy: "agent",
    creationSource: "server",
    notification: {
      source: { kind: "background_task", work: "subagent", childThreadId: "child" },
      outcome: "updated",
      summary: "It is waiting for the user",
    },
  },
  /** The task delegated to the thread "child" ended. */
  completion: {
    createdBy: "agent",
    creationSource: "server",
    delegatedCompletion: { parentRunId: "run", generation: 1, taskIds: ["delegated"] },
  },
  /** The same report, once the task delegated to the thread "second" joined it. */
  joined: {
    createdBy: "agent",
    creationSource: "server",
    delegatedCompletion: { parentRunId: "run", generation: 1, taskIds: ["delegated", "second"] },
  },
  /** A watched pull request changed. */
  watch: {
    createdBy: "agent",
    creationSource: "server",
    notification: {
      source: {
        kind: "monitor",
        pullRequest: {
          host: "github.com",
          repository: "owner/repo",
          number: 1,
          watchStartedAt: "2026-12-26T09:00:00.000Z",
          headSha: null,
        },
      },
      outcome: "updated",
      summary: "#1: new comments",
    },
  },
};

/**
 * Whether the first thread may, among these; `asks` are mails, and `person` writes at that time.
 * "denied for good" sends the owner to another thread, as writing in this one changes nothing.
 */
const mayPropose = (
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  asks: ReadonlyArray<{ readonly from: string; readonly to: string; readonly at?: number }> = [],
  person?: string,
  said: ReadonlyArray<Said> = [],
  /** The minute each delegated task ended. */
  ended: { readonly child?: number; readonly second?: number } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const [index, { by, at: written, taken, in: thread = "own" }] of said.entries()) {
      const run = `run-${index}`;
      if (taken !== undefined) {
        const started = typeof taken === "number";
        const payload = JSON.stringify({ startedAt: started ? minute(taken) : null });
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
            status, requested_at, payload_json)
          VALUES (${run}, ${thread}, ${index}, 'claude', ${started ? "completed" : taken},
            ${minute(written)}, ${payload})
        `;
      }
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, role,
          streaming, created_at, updated_at, payload_json)
        VALUES (${`said-${index}`}, ${thread}, ${taken === undefined ? null : run}, 'user', 0,
          ${minute(written)}, ${minute(written)}, ${JSON.stringify(SAID[by])})
      `;
    }
    yield* sql`
      INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, parent_node_id,
        provider, origin, status, child_thread_id, completed_at, updated_at, payload_json)
      VALUES
        ('delegated', 'own', 'node', 'claude', 'app_owned', 'completed', 'child',
          ${ended.child === undefined ? null : minute(ended.child)}, ${minute(0)}, '{}'),
        ('second', 'own', 'node', 'claude', 'app_owned', 'completed', 'second',
          ${ended.second === undefined ? null : minute(ended.second)}, ${minute(0)}, '{}')
    `;
    for (const [index, { from, to, at: written = 0 }] of asks.entries()) {
      const mail = `mail-${index}`;
      yield* sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES (${mail}, ${mail}, 'ask', 'megumi', ${from}, 'hugo', ${to}, 'Change it', '', '[]',
          'delivered', ${minute(written)})
      `;
      const delivered = JSON.stringify({ createdBy: "agent", creationSource: "server" });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
          created_at, updated_at, payload_json)
        VALUES (${`bot-mail:${mail}`}, ${to}, 'user', 0,
          ${minute(written)}, ${minute(written)}, ${delivered})
      `;
    }
    if (person !== undefined) {
      const written = JSON.stringify({ createdBy: "user", creationSource: "web" });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
          created_at, updated_at, payload_json)
        VALUES ('person', ${threads[0]!.id}, 'user', 0, ${person}, ${person}, ${written})
      `;
    }
    const { id } = threads[0]!;
    return yield* AutomationProposals.proposerOf(id).pipe(
      Effect.map((proposer) => {
        assert.deepStrictEqual({ ...proposer }, { botId: BotId.make("hugo"), threadId: id });
        return "allowed";
      }),
      Effect.catchTags({
        AutomationProposalError: ({ code, problem }) =>
          Effect.succeed(problem.includes("in your main chat") ? "denied for good" : code),
      }),
    );
  }).pipe(
    Effect.provide(
      Layer.merge(
        SqlitePersistence.layerMemory,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed(threads.find((thread) => thread.id === id) ?? null),
        }),
      ),
    ),
    Effect.scoped,
  );

const launched = threadOf("launched", { workflowRun: RUN });
const createdAt = (at: number) => ({ createdAt: DateTime.makeUnsafe(minute(at)) });
const spawnedBy = (id: string) => ({ spawnedBy: { threadId: at(id) } });

it.effect.each([
  { what: "a bot's own task", threads: [threadOf("own")], may: "allowed" },
  {
    what: "a task another bot's task opened",
    threads: [threadOf("own", spawnedBy("other")), threadOf("other")],
    may: "allowed",
  },
  { what: "a thread with no bot", threads: [liveThreadShell(at("own"))], may: "denied" },
  { what: "a bot an automation started", threads: [launched], may: "denied for good" },
  {
    what: "a task that bot opened",
    threads: [threadOf("own", spawnedBy("launched")), launched],
    may: "denied for good",
  },
  {
    what: "a copy of its thread",
    threads: [threadOf("own", childOf("launched", "fork")), launched],
    may: "denied for good",
  },
  {
    what: "a task it delegated",
    threads: [threadOf("own", childOf("launched", "subagent")), launched],
    may: "denied for good",
  },
  {
    what: "a task opened by a copy of a task it opened",
    threads: [
      threadOf("own", spawnedBy("copy")),
      threadOf("copy", childOf("opened", "fork")),
      threadOf("opened", spawnedBy("launched")),
      launched,
    ],
    may: "denied for good",
  },
  {
    what: "a task whose opener is gone",
    threads: [threadOf("own", spawnedBy("gone"))],
    may: "denied for good",
  },
])("$what: $may", ({ threads, may }) =>
  Effect.gen(function* () {
    assert.strictEqual(yield* mayPropose(threads), may);
  }),
);

it.effect("a bot asked by one an automation started is refused until a person writes to it", () =>
  Effect.gen(function* () {
    const own = threadOf("own");
    const asks = [{ from: "launched", to: "own" }];
    assert.strictEqual(yield* mayPropose([own, launched], asks), "denied");
    assert.strictEqual(
      yield* mayPropose([own, launched], asks, "2026-12-26T08:00:00.000Z"),
      "denied",
    );
    assert.strictEqual(
      yield* mayPropose([own, launched], asks, "2026-12-26T10:00:00.000Z"),
      "allowed",
    );
    // Its thread deleted, nothing says what started it.
    assert.strictEqual(yield* mayPropose([own], asks), "denied");
    assert.strictEqual(yield* mayPropose([own, threadOf("launched")], asks), "allowed");
  }),
);

const asked = (threads: ReadonlyArray<OrchestrationV2ThreadShell>, said: ReadonlyArray<Said>) =>
  mayPropose(threads, [], undefined, said);
const WAKERS = [{ by: "schedule" as const }, { by: "workflow" as const }];

it.effect.each(WAKERS)("a bot a $by set to work is refused until a person writes there", ({ by }) =>
  Effect.gen(function* () {
    const own = [threadOf("own")];
    const woken = { by, at: 5 };
    assert.strictEqual(yield* asked(own, [woken]), "denied");
    assert.strictEqual(yield* asked(own, [{ by: "person", at: 1 }, woken]), "denied");
    assert.strictEqual(yield* asked(own, [woken, { by: "person", at: 6 }]), "allowed");
  }),
);

it.effect.each(WAKERS)("what a bot a $by set to work hands on is refused too", ({ by }) =>
  Effect.gen(function* () {
    const other = threadOf("other");
    const woken = { by, at: 5, in: "other" };
    const answered = [woken, { by: "person" as const, at: 9, in: "other" }];
    const openedAt = (at: number) => threadOf("own", { ...spawnedBy("other"), ...createdAt(at) });
    assert.strictEqual(yield* asked([openedAt(10), other], answered), "allowed");
    // It still works on what woke its opener, whoever writes to either since.
    for (const said of [[woken], answered, [...answered, { by: "person" as const, at: 10 }]]) {
      assert.strictEqual(yield* asked([openedAt(7), other], said), "denied for good");
    }
    // Opened for a person, before its opener was woken.
    assert.strictEqual(yield* asked([openedAt(4), other], [woken]), "allowed");
    const mails = [{ from: "other", to: "own", at: 6 }];
    assert.strictEqual(
      yield* mayPropose([threadOf("own"), other], mails, undefined, [woken]),
      "denied",
    );
  }),
);

it.effect("a message counts from the turn that took it, not from when it was queued", () =>
  Effect.gen(function* () {
    const own = [threadOf("own")];
    const workflow = { by: "workflow" as const, at: 1, taken: 5 };
    // The person's message still waits, or went first though written later.
    for (const taken of ["queued", 3] as const) {
      assert.strictEqual(yield* asked(own, [workflow, { by: "person", at: 2, taken }]), "denied");
    }
    // Written into the turn under way: the person leads it.
    assert.strictEqual(yield* asked(own, [workflow, { by: "person", at: 6, taken: 5 }]), "allowed");
    // No turn took it, so the person still leads.
    for (const taken of ["queued", "cancelled"] as const) {
      const person = { by: "person" as const, at: 1, taken: 1 };
      assert.strictEqual(yield* asked(own, [person, { by: "schedule", at: 2, taken }]), "allowed");
    }
  }),
);

const PERSON = { by: "person" as const };
const SCHEDULE = { by: "schedule" as const };

const CHILDREN = [
  { by: "report" as const, link: spawnedBy("own") },
  { by: "completion" as const, link: childOf("own", "subagent") },
];

it.effect.each(CHILDREN)(
  "a $by from a thread no person set to work is refused until one writes",
  ({ by, link }) =>
    Effect.gen(function* () {
      const threads = [threadOf("own"), threadOf("child", { ...link, ...createdAt(3) })];
      const heard = [
        { ...PERSON, at: 1 },
        { by, at: 8 },
      ];
      // The person's own work coming back.
      assert.strictEqual(yield* asked(threads, heard), "allowed");
      for (const waker of ["schedule", "watch"] as const) {
        const woken = [...heard, { by: waker, at: 5, in: "child" }];
        assert.strictEqual(yield* asked(threads, woken), "denied");
        assert.strictEqual(yield* asked(threads, [...woken, { ...PERSON, at: 9 }]), "allowed");
      }
    }),
);

it.effect.each(CHILDREN)(
  "a $by of work handed on before a person wrote is refused until one writes again",
  ({ by, link }) =>
    Effect.gen(function* () {
      const threads = [threadOf("own"), threadOf("child", { ...link, ...createdAt(3) })];
      const heard = [
        { ...SCHEDULE, at: 2 },
        { ...PERSON, at: 5 },
        { by, at: 8 },
      ];
      assert.strictEqual(yield* asked(threads, heard), "denied");
      assert.strictEqual(yield* asked(threads, [...heard, { ...PERSON, at: 9 }]), "allowed");
    }),
);

it.effect("each task of a report counts as its thread was when the task ended", () =>
  Effect.gen(function* () {
    const delegated = { ...childOf("own", "subagent"), ...createdAt(3) };
    const threads = [threadOf("own"), threadOf("child", delegated), threadOf("second", delegated)];
    const may = (
      woken: Said & { readonly in: string },
      ended: { readonly child: number; readonly second: number },
    ) =>
      mayPropose(
        threads,
        [],
        undefined,
        [
          { ...PERSON, at: 1, taken: 1 },
          { by: "joined", at: 4, taken: 8 },
          woken,
          { ...PERSON, at: 7, in: woken.in },
        ],
        ended,
      );
    const ended = { child: 4, second: 6 };
    // Woken before it ended, whoever writes there before the report is taken.
    assert.strictEqual(yield* may({ ...SCHEDULE, at: 5, in: "second" }, ended), "denied");
    // Woken once it had ended: the report owes nothing to that.
    assert.strictEqual(yield* may({ ...SCHEDULE, at: 5, in: "child" }, ended), "allowed");
    // Ended again since the report was taken: that date says nothing of the first end.
    assert.strictEqual(
      yield* may({ ...SCHEDULE, at: 4, in: "child" }, { ...ended, child: 9 }),
      "denied",
    );
  }),
);

it.effect("a report from a thread that is gone is refused", () =>
  Effect.gen(function* () {
    for (const by of ["report", "completion"] as const) {
      assert.strictEqual(yield* asked([threadOf("own")], [{ by, at: 8 }]), "denied");
    }
  }),
);

it.effect("a bot a watched pull request woke is refused until a person writes there", () =>
  Effect.gen(function* () {
    const own = [threadOf("own")];
    const woken = [
      { ...PERSON, at: 1 },
      { by: "watch" as const, at: 5 },
    ];
    assert.strictEqual(yield* asked(own, woken), "denied");
    assert.strictEqual(yield* asked(own, [...woken, { ...PERSON, at: 6 }]), "allowed");
  }),
);

it.effect("a mail counts as its sender was then, whoever writes to the sender later", () =>
  Effect.gen(function* () {
    const threads = [threadOf("own"), threadOf("other"), threadOf("first")];
    const mails = [
      { from: "first", to: "other", at: 6 },
      { from: "other", to: "own", at: 7 },
    ];
    const may = (said: ReadonlyArray<Said>) => mayPropose(threads, mails, undefined, said);
    for (const woken of ["other", "first"]) {
      const said = [
        { ...SCHEDULE, at: 5, in: woken },
        { ...PERSON, at: 9, in: "other" },
        { ...PERSON, at: 9, in: "first" },
      ];
      assert.strictEqual(yield* may(said), "denied");
      assert.strictEqual(yield* may([...said, { ...PERSON, at: 10 }]), "allowed");
    }
    // Woken once its mail was sent.
    assert.strictEqual(yield* may([{ ...SCHEDULE, at: 8, in: "first" }]), "allowed");
  }),
);

it.effect("bots that write to each other are told apart by who started them", () =>
  Effect.gen(function* () {
    const threads = [threadOf("own"), threadOf("other")];
    const mails = Array.from({ length: 50 }, (_, at) =>
      at % 2 === 0 ? { from: "other", to: "own", at } : { from: "own", to: "other", at },
    );
    const may = (said: ReadonlyArray<Said>) => mayPropose(threads, mails, undefined, said);
    assert.strictEqual(yield* may([{ ...PERSON, at: 0, in: "other" }]), "allowed");
    assert.strictEqual(yield* may([{ ...SCHEDULE, at: 0, in: "other" }]), "denied");
  }),
);

it.effect("a chain too long to follow is refused", () =>
  Effect.gen(function* () {
    const line = (length: number) =>
      Array.from({ length }, (_, index) =>
        threadOf(`bot-${index}`, index + 1 < length ? spawnedBy(`bot-${index + 1}`) : {}),
      );
    assert.strictEqual(yield* mayPropose(line(64)), "allowed");
    assert.strictEqual(yield* mayPropose(line(66)), "denied for good");
  }),
);
