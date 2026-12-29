// Which workflow runs a bot may read: none that may hold data of an app account it has no access to.
import { assert, it } from "@effect/vitest";
import { BotId, type OrchestrationV2ThreadShell, ThreadId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as BotMail from "../bots/BotMail.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as RunAppData from "./RunAppData.ts";

const NOON = "2026-12-26T12:00:00.000Z";
const at = (time: string) => `2026-12-26T${time}:00.000Z`;

/** Hugo has the mail account, Megumi has it with the bank, and Nobara has none. */
const RIGHTS: Readonly<Record<string, ReadonlyArray<string>>> = {
  hugo: ["mail"],
  megumi: ["mail", "bank"],
  nobara: [],
};
const shell = (id: string, more: Partial<OrchestrationV2ThreadShell> = {}) => ({
  ...liveThreadShell(ThreadId.make(id)),
  ...more,
});
const READERS: ReadonlyArray<OrchestrationV2ThreadShell> = [
  ...Object.keys(RIGHTS).map((id) => shell(id, { botId: BotId.make(id) })),
  shell("megumi for hugo", {
    botId: BotId.make("megumi"),
    spawnedBy: { threadId: ThreadId.make("hugo") },
  }),
  shell("megumi for a gone thread", {
    botId: BotId.make("megumi"),
    spawnedBy: { threadId: ThreadId.make("gone") },
  }),
  shell("plain thread of hugo", { spawnedBy: { threadId: ThreadId.make("hugo") } }),
  shell("person"),
];

interface Run {
  readonly id: string;
  readonly parent?: string;
  readonly key?: string;
  readonly input?: object;
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  /** Null is a run that does not say who started it; its owner did when left out. */
  readonly from?: string | null;
  readonly feeds?: ReadonlyArray<string>;
}
interface Thread {
  readonly id: string;
  readonly payload?: object;
  readonly deleted?: boolean;
}
interface Case {
  readonly what: string;
  readonly runs?: ReadonlyArray<Run>;
  readonly steps?: ReadonlyArray<{ run: string; thread?: string; away?: boolean }>;
  readonly threads?: ReadonlyArray<Thread>;
  /** Who wrote to which thread: a bot by mail, any other agent by a message. */
  readonly mails?: ReadonlyArray<readonly [from: string, to: string]>;
  readonly messages?: ReadonlyArray<readonly [from: string, to: string]>;
  readonly calls?: ReadonlyArray<{
    thread: string;
    account: string;
    result?: string;
    at?: string;
  }>;
  readonly appsEnabled?: boolean;
  /** Who reads it; Hugo when left out. */
  readonly as?: string | null;
  readonly why: "app" | "unsure" | null;
}

const BANK = { thread: "step", account: "bank" };
const MAIL = { thread: "step", account: "mail" };
const ELSEWHERE = { thread: "elsewhere", account: "bank" };
const child = (id: string, parentThreadId: string, relationshipToParent = "subagent"): Thread => ({
  id,
  payload: { lineage: { parentThreadId, relationshipToParent } },
});

const seeded = Effect.fnUntraced(function* ({
  runs = [{ id: "run" }],
  steps = [{ run: "run", thread: "step" }],
  threads = [],
  mails = [],
  messages = [],
  calls = [],
}: Partial<Case>) {
  const sql = yield* SqlClient.SqlClient;
  for (const run of runs) {
    const startedAt = run.startedAt ?? at("09:00");
    yield* sql`
      INSERT INTO workflow_runs (run_id, workflow, version, engine_tag, idempotency_key, title,
        status, input_json, started_at, updated_at, ended_at, parent_run_id, started_by)
      VALUES (${run.id}, 'review', 1, 'tag', ${run.key ?? run.id}, 'Title', 'completed',
        ${run.input === undefined ? null : JSON.stringify(run.input)}, ${startedAt}, ${startedAt},
        ${run.endedAt === undefined ? at("10:00") : run.endedAt}, ${run.parent ?? null},
        ${run.from === undefined ? "own" : run.from})
    `;
    for (const source of run.feeds ?? []) {
      yield* sql`INSERT INTO workflow_run_feeds (run_id, source) VALUES (${run.id}, ${source})`;
    }
  }
  for (const [index, step] of steps.entries()) {
    yield* sql`
      INSERT INTO workflow_steps (run_id, name, kind, status, started_at, thread_id, environment_id)
      VALUES (${step.run}, ${`step-${index}`}, 'agent', 'completed', ${at("09:00")},
        ${step.thread ?? null}, ${step.away ? "environment:laptop" : null})
    `;
  }
  const known = new Set(threads.map(({ id }) => id));
  for (const { id, payload = {}, deleted = false } of [
    ...threads,
    ...(known.has("step") ? [] : [{ id: "step" }]),
  ] as ReadonlyArray<Thread>) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title,
        default_provider, runtime_mode, interaction_mode, created_at, updated_at, deleted_at,
        payload_json)
      VALUES (${id}, 'project', ${id}, 'codex', 'full-access', 'default', ${NOON}, ${NOON},
        ${deleted ? NOON : null}, ${JSON.stringify(payload)})
    `;
  }
  for (const [from, to] of mails) {
    yield* sql`
      INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
        to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
      VALUES (${from}, ${from}, 'ask', ${from}, ${from}, ${to}, ${to}, 'Look', '', '[]',
        'delivered', ${NOON})
    `;
  }
  for (const [from, to] of messages) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
        created_at, updated_at, payload_json)
      VALUES (${from}, ${to}, 'user', 0, ${NOON}, ${NOON},
        ${JSON.stringify({ senderThreadId: from })})
    `;
  }
  for (const [index, call] of calls.entries()) {
    yield* sql`
      INSERT INTO app_calls (call_id, started_at, bot_id, thread_id, app, account_id, tool, kind,
        result)
      VALUES (${`call-${index}`}, ${call.at ?? at("09:30")}, 'megumi', ${call.thread}, 'app',
        ${call.account}, 'tool', 'read', ${call.result ?? "ok"})
    `;
  }
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(NOON)));
});

const layerWith = (settings: { readonly appsEnabled?: boolean } = {}) =>
  RunAppData.layer.pipe(
    Layer.provide(ServerSettings.layerTest(settings)),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(BotAppAccess.BotAppAccess)({
          of: (bot) =>
            Effect.succeed(
              new Map((RIGHTS[bot] ?? []).map((account) => [account, "read" as const])),
            ),
        }),
        Layer.mock(BotMail.BotMail)({ sendersInto: () => Effect.succeed([]) }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(READERS.find((each) => each.id === id) ?? null),
        }),
      ),
    ),
  );
const layer = layerWith();
const readerOf = Effect.fnUntraced(function* (as: string | null) {
  const data = yield* RunAppData.RunAppData;
  return yield* data.readerFor(as === null ? null : ThreadId.make(as));
});

it.effect.each<Case>([
  { what: "a step that used no app", why: null },
  { what: "an account the bot has", calls: [MAIL], why: null },
  { what: "an account the bot does not have", calls: [MAIL, BANK], why: "app" },
  { what: "that account, for a bot that has it", calls: [BANK], as: "megumi", why: null },
  { what: "any account, for a bot with none", calls: [MAIL], as: "nobara", why: "app" },
  {
    what: "a refused call, which gave nothing",
    calls: [{ ...BANK, result: "refused" }],
    why: null,
  },
  { what: "a call that was cut short", calls: [{ ...BANK, result: "pending" }], why: "app" },
  { what: "a call after the run ended", calls: [{ ...BANK, at: at("11:00") }], why: null },
  {
    what: "a call of a run still going",
    runs: [{ id: "run", endedAt: null }],
    calls: [{ ...BANK, at: at("11:00") }],
    why: "app",
  },
  // Who asks.
  { what: "a bot asked by one without it", calls: [BANK], as: "megumi for hugo", why: "app" },
  {
    what: "a bot whose asker cannot be found",
    calls: [BANK],
    as: "megumi for a gone thread",
    why: "app",
  },
  { what: "a thread a bot opened", calls: [BANK], as: "plain thread of hugo", why: "app" },
  { what: "a caller that is not known", calls: [BANK], as: null, why: "app" },
  // Where it came from.
  {
    what: "a run it invoked",
    runs: [{ id: "run" }, { id: "child", parent: "run" }],
    steps: [{ run: "child", thread: "step" }],
    calls: [BANK],
    why: "app",
  },
  {
    what: "the run that invoked it, with another",
    runs: [{ id: "root" }, { id: "run", parent: "root" }, { id: "other", parent: "root" }],
    steps: [{ run: "other", thread: "step" }],
    calls: [BANK],
    why: "app",
  },
  {
    what: "another run",
    runs: [{ id: "run" }, { id: "other" }],
    steps: [{ run: "other", thread: "step" }],
    calls: [BANK],
    why: null,
  },
  {
    what: "an earlier try of a step, in a thread it no longer names",
    threads: [{ id: "first", payload: { workflowRun: { runId: "run" } } }],
    calls: [{ thread: "first", account: "bank" }],
    why: "app",
  },
  {
    what: "a task the step delegated, and one of that task",
    threads: [child("task", "step"), child("below", "task")],
    calls: [{ thread: "below", account: "bank" }],
    why: "app",
  },
  {
    what: "a thread the step opened",
    threads: [{ id: "opened", payload: { spawnedBy: { threadId: "step" } } }],
    calls: [{ thread: "opened", account: "bank" }],
    why: "app",
  },
  {
    what: "the original of a copy",
    threads: [child("step", "original", "fork"), { id: "original" }],
    calls: [{ thread: "original", account: "bank" }],
    why: "app",
  },
  {
    what: "a bot that wrote to it",
    threads: [{ id: "friend" }],
    mails: [["friend", "step"]],
    calls: [{ thread: "friend", account: "bank" }],
    why: "app",
  },
  {
    what: "an agent that wrote to it",
    threads: [{ id: "friend" }],
    messages: [["friend", "step"]],
    calls: [{ thread: "friend", account: "bank" }],
    why: "app",
  },
  { what: "a thread with no link to it", calls: [ELSEWHERE], why: null },
  // Who gave it something.
  {
    what: "a bot that started it with what it read",
    runs: [{ id: "run", from: "thread:friend" }],
    threads: [{ id: "friend" }],
    calls: [{ thread: "friend", account: "bank" }],
    why: "app",
  },
  {
    what: "a bot that started it, with an account this one has",
    runs: [{ id: "run", from: "thread:friend" }],
    threads: [{ id: "friend" }],
    calls: [{ thread: "friend", account: "mail" }],
    why: null,
  },
  {
    what: "a bot told by another before it started it",
    runs: [{ id: "run", from: "thread:friend" }],
    threads: [{ id: "friend" }, { id: "teller" }],
    mails: [["teller", "friend"]],
    calls: [{ thread: "teller", account: "bank" }],
    why: "app",
  },
  {
    what: "a bot that signalled it",
    runs: [{ id: "run", feeds: ["thread:friend"] }],
    threads: [{ id: "friend" }],
    calls: [{ thread: "friend", account: "bank" }],
    why: "app",
  },
  {
    what: "a step of a run that a bot started",
    runs: [
      { id: "run", from: "run:first" },
      { id: "first", from: "thread:friend" },
    ],
    threads: [{ id: "friend" }],
    calls: [{ thread: "friend", account: "bank" }],
    why: "app",
  },
  {
    what: "a step of a run whose agent used an app",
    runs: [{ id: "run", from: "run:first" }, { id: "first" }],
    steps: [{ run: "first", thread: "step" }],
    calls: [BANK],
    why: "app",
  },
  {
    what: "a run it invoked, signalled by another run",
    runs: [
      { id: "run" },
      { id: "child", parent: "run", from: "run:run", feeds: ["run:other"] },
      { id: "other" },
    ],
    steps: [{ run: "other", thread: "step" }],
    calls: [BANK],
    why: "app",
  },
  {
    what: "a run it started, which gives it nothing back",
    runs: [{ id: "run" }, { id: "later", from: "run:run" }],
    steps: [{ run: "later", thread: "step" }],
    calls: [BANK],
    why: null,
  },
  {
    what: "runs that signal each other",
    runs: [
      { id: "run", feeds: ["run:other"] },
      { id: "other", feeds: ["run:run"] },
    ],
    calls: [{ thread: "elsewhere", account: "bank" }],
    why: null,
  },
  {
    what: "a run that is gone",
    runs: [{ id: "run", from: "run:gone" }],
    calls: [MAIL],
    why: "unsure",
  },
  ...[
    { what: "nobody known", run: { from: null } },
    { what: "a caller that named no thread", run: { from: "unknown" } },
    { what: "a thread not kept", run: { from: "thread:nowhere" } },
    { what: "what other runs left", run: { feeds: ["shared"] } },
    { what: "a signal of nobody known", run: { feeds: ["unknown"] } },
  ].flatMap(({ what, run }): ReadonlyArray<Case> => {
    const runs = [{ id: "run", ...run }];
    return [
      { what: `${what}, where a bot used an app`, runs, calls: [MAIL], why: "unsure" },
      { what: `${what}, where bots used no app`, runs, appsEnabled: true, why: null },
    ];
  }),
  // What the bot gave itself.
  {
    what: "the thread that reads it",
    runs: [{ id: "run", from: "thread:hugo", feeds: ["thread:hugo"] }],
    threads: [{ id: "hugo", payload: { botId: "hugo" } }, { id: "friend" }],
    mails: [["friend", "hugo"]],
    calls: [
      { thread: "hugo", account: "bank" },
      { thread: "friend", account: "bank" },
    ],
    why: null,
  },
  {
    what: "another thread of the bot that reads it, whoever wrote there",
    runs: [{ id: "run", from: "thread:mine" }],
    threads: [{ id: "mine", payload: { botId: "hugo" } }, { id: "friend" }],
    mails: [["friend", "mine"]],
    calls: [{ thread: "friend", account: "bank" }],
    why: null,
  },
  {
    what: "another thread of that bot, with an account it no longer has",
    runs: [{ id: "run", from: "thread:mine" }],
    threads: [{ id: "mine", payload: { botId: "hugo" } }],
    calls: [{ thread: "mine", account: "bank" }],
    why: "app",
  },
  {
    what: "a thread of the bot that reads it for another",
    runs: [{ id: "run", from: "thread:mine" }],
    threads: [{ id: "mine", payload: { botId: "megumi" } }, { id: "friend" }],
    mails: [["friend", "mine"]],
    calls: [{ thread: "friend", account: "bank" }],
    as: "megumi for hugo",
    why: "app",
  },
  {
    what: "the thread that reads it, with a step that used an app",
    runs: [{ id: "run", from: "thread:hugo" }],
    threads: [{ id: "hugo", payload: { botId: "hugo" } }],
    calls: [BANK],
    why: "app",
  },
  // What cannot be told.
  {
    what: "a step on another machine, where bots used an app",
    steps: [{ run: "run", thread: "step", away: true }],
    calls: [{ ...ELSEWHERE, account: "mail" }],
    why: "unsure",
  },
  {
    what: "a step on another machine, where apps are on",
    steps: [{ run: "run", thread: "step", away: true }],
    appsEnabled: true,
    why: "unsure",
  },
  {
    what: "a step on another machine, where apps are off and none was used",
    steps: [{ run: "run", thread: "step", away: true }],
    why: null,
  },
  {
    what: "a deleted thread",
    threads: [{ id: "step", deleted: true }],
    calls: [ELSEWHERE],
    why: "unsure",
  },
  {
    what: "a deleted thread, where no call was the bot's to miss",
    threads: [{ id: "step", deleted: true }],
    calls: [{ thread: "elsewhere", account: "mail" }],
    why: null,
  },
  {
    what: "a thread not kept",
    steps: [{ run: "run", thread: "unknown" }],
    calls: [ELSEWHERE],
    why: "unsure",
  },
  {
    what: "a run from before the calls that are kept",
    runs: [{ id: "run", startedAt: "2026-11-20T09:00:00.000Z" }],
    calls: [ELSEWHERE],
    why: "unsure",
  },
  {
    what: "a run no longer kept, below another",
    runs: [{ id: "run", parent: "gone" }],
    calls: [MAIL],
    why: "unsure",
  },
  { what: "a run that is gone", runs: [], steps: [], why: "unsure" },
  { what: "a hook", runs: [{ id: "run", key: "hook:abc:1" }], calls: [MAIL], why: "unsure" },
  {
    what: "a call to an automation",
    runs: [{ id: "run", input: { trigger: { headers: {}, body: "paid" } } }],
    calls: [MAIL],
    why: "unsure",
  },
  {
    what: "a call to a scheduled task",
    runs: [{ id: "run", input: { trigger: { prompt: "paid" } } }],
    calls: [MAIL],
    why: "unsure",
  },
  {
    what: "a call to an automation, where bots used no app",
    runs: [{ id: "run", input: { trigger: { headers: {}, body: "paid" } } }],
    why: null,
  },
  {
    what: "more threads than are followed",
    threads: Array.from({ length: 70 }, (_, index) => child(`task-${index}`, "step")),
    calls: [ELSEWHERE],
    why: "unsure",
  },
])(
  "a run is read or withheld by what fed it: $what",
  ({ as = "hugo", why, appsEnabled = false, ...data }) =>
    Effect.gen(function* () {
      yield* seeded(data);
      const reader = yield* readerOf(as);
      assert.isDefined(reader);
      const withheld = yield* reader.withheld(["run"]);
      assert.strictEqual(
        withheld.get("run") ?? null,
        why === null ? null : why === "app" ? RunAppData.WITHHELD_APP : RunAppData.WITHHELD_UNSURE,
      );
    }).pipe(Effect.provide(layerWith({ appsEnabled }))),
);

it.effect("a thread with no bot behind it reads everything", () =>
  Effect.gen(function* () {
    yield* seeded({ calls: [BANK] });
    assert.isUndefined(yield* readerOf("person"));
  }).pipe(Effect.provide(layer)),
);

it.effect("each run of a list is judged by itself", () =>
  Effect.gen(function* () {
    yield* seeded({
      runs: [{ id: "bank" }, { id: "mail" }, { id: "none" }],
      steps: [
        { run: "bank", thread: "step" },
        { run: "mail", thread: "mailed" },
      ],
      threads: [{ id: "mailed" }],
      calls: [BANK, { thread: "mailed", account: "mail" }],
    });
    const reader = yield* readerOf("hugo");
    assert.deepStrictEqual(
      [...(yield* reader!.withheld(["bank", "mail", "none"]))],
      [["bank", RunAppData.WITHHELD_APP]],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("what workflows keep is withheld from bots once one used an app", () =>
  Effect.gen(function* () {
    yield* seeded({ calls: [{ ...MAIL, result: "refused" }] });
    const reader = yield* readerOf("megumi");
    assert.isNull(yield* reader!.storeWithheld);
    yield* (yield* SqlClient.SqlClient)`UPDATE app_calls SET result = 'ok'`;
    assert.strictEqual(yield* reader!.storeWithheld, RunAppData.WITHHELD_UNSURE);
  }).pipe(Effect.provide(layer)),
);
