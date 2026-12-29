import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AppCallReason, BotId, ThreadId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppCalls from "./AppCalls.ts";
import * as BotAppAccess from "./BotAppAccess.ts";

const HUGO = BotId.make("hugo");
const JUNO = BotId.make("juno");
const THREAD = ThreadId.make("thread-hugo");
const CREATED = "2026-12-23T00:00:00.000Z";

/** Names bots have now. */
const names = new Map<string, string>();
const bots = Layer.mock(Bots.Bots)({
  get: (id) => Effect.succeed({ id, name: names.get(id) ?? id, createdAt: CREATED } as never),
  events: Stream.empty,
});
const over = (database: typeof SqlitePersistence.layerMemory, appsEnabled = true) =>
  Layer.mergeAll(AppCalls.layer, BotAppAccess.layer).pipe(
    Layer.provide(bots),
    Layer.provide(ServerSettings.layerTest({ appsEnabled })),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(database),
    Layer.provideMerge(NodeServices.layer),
  );
const layer = over(SqlitePersistence.layerMemory);

const search = {
  botId: HUGO,
  threadId: THREAD,
  app: "gmail",
  accountId: "ca_gmail_1",
  tool: { name: "GMAIL_FETCH_EMAILS", title: "Fetch emails", kind: "read" },
  label: { kind: "search", text: "facture Cyclo Pro" },
} satisfies AppCalls.AppCall;
const unknown = { ...search, app: null, accountId: null, tool: null, label: null };

it.effect("writes a call before it ends, bounds its label, and counts the longest month", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const first = yield* calls.begin({
      ...search,
      label: { kind: "search", text: "x".repeat(200) },
    });
    const [line] = (yield* calls.history({})).calls;
    assert.strictEqual(line?.result, "pending");
    assert.strictEqual(line?.label?.text.length, 120);
    yield* calls.finish(first, "ok");

    // On the last day of a long month, its first calls still count.
    yield* TestClock.adjust("31 days");
    yield* calls.begin(search);
    assert.strictEqual(yield* calls.callsSince(0), 2);
  }).pipe(Effect.provide(layer)),
);

it.effect("lists the latest first, page by page, by bot and by app", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    names.set("hugo", "Hugo");
    // Two calls of the same millisecond, around the end of a page.
    for (const [index, app] of ["gmail", "slack", "gmail", "notion"].entries()) {
      if (index !== 2) yield* TestClock.adjust("1 minute");
      const botId = index === 3 ? JUNO : HUGO;
      yield* calls.finish(yield* calls.begin({ ...search, app, botId }), "ok");
    }
    yield* TestClock.adjust("1 minute");
    names.set("hugo", "Victor");
    yield* calls.refuse(unknown, "no-access");
    names.clear();

    const seen: Array<string> = [];
    let page = yield* calls.history({ limit: 2 });
    seen.push(...page.calls.map((call) => call.app ?? "none"));
    while (page.next !== undefined) {
      page = yield* calls.history({ limit: 2, before: page.next });
      seen.push(...page.calls.map((call) => call.app ?? "none"));
    }
    assert.strictEqual(seen.length, 5);
    assert.deepStrictEqual(seen.slice(0, 2), ["none", "notion"]);
    assert.deepStrictEqual([...seen].sort(), ["gmail", "gmail", "none", "notion", "slack"]);

    const juno = yield* calls.history({ botId: JUNO });
    assert.deepStrictEqual(
      juno.calls.map((call) => call.app),
      ["notion"],
    );
    const gmail = yield* calls.history({ app: "gmail" });
    // Under the name it had then; the filter shows the latest, and is whole under any filter.
    assert.deepStrictEqual(
      gmail.calls.map((call) => call.bot.name),
      ["Hugo", "Hugo"],
    );
    assert.deepStrictEqual(gmail.apps, ["gmail", "notion", "slack"]);
    assert.deepStrictEqual(gmail.bots, [
      { id: HUGO, name: "Victor" },
      { id: JUNO, name: "juno" },
    ]);
  }).pipe(Effect.provide(layer)),
);

const everything = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return JSON.stringify(yield* sql`SELECT * FROM app_calls`);
});

it.effect("erases the words after 30 days by itself, and the line two days later", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const sql = yield* SqlClient.SqlClient;
    yield* calls.finish(yield* calls.begin(search), "ok");
    yield* calls.refuse(search, "read-only");
    yield* TestClock.adjust("29 days");
    assert.strictEqual((yield* calls.history({})).calls.length, 2);
    // No call wakes it: a server left alone cleans up too.
    yield* TestClock.adjust("26 hours");
    assert.deepStrictEqual(yield* calls.history({}), { calls: [], bots: [], apps: [] });
    assert.notInclude(yield* everything, "facture");
    // `RunAppData` still asks which account a thread used.
    assert.deepStrictEqual(yield* sql`SELECT thread_id, account_id, result FROM app_calls`, [
      { thread_id: THREAD, account_id: "ca_gmail_1", result: "ok" },
    ]);
    yield* TestClock.adjust("2 days");
    assert.strictEqual(yield* everything, "[]");
  }).pipe(Effect.provide(layer)),
);

it.effect("clears every word at once, and keeps which thread used which account", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    yield* calls.finish(yield* calls.begin(search), "ok");
    yield* calls.refuse(search, "read-only");
    const going = yield* calls.begin(search);
    yield* calls.clear;
    assert.deepStrictEqual((yield* calls.history({})).calls, []);
    const left = yield* everything;
    for (const word of ["facture", "GMAIL_FETCH_EMAILS", "Fetch emails", "refused"]) {
      assert.notInclude(left, word);
    }
    // One that ends after stays out of the history.
    yield* calls.finish(going, "ok");
    assert.deepStrictEqual((yield* calls.history({})).calls, []);
    assert.deepStrictEqual(yield* calls.callsIn(THREAD), [{ app: "gmail", count: 2 }]);
    assert.strictEqual(yield* calls.callsSince(0), 2);
    // The next one shows.
    yield* calls.begin(search);
    assert.strictEqual((yield* calls.history({})).calls.length, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("adds up the same refused call within the hour, whatever the thread", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    for (let time = 0; time < 40; time++) {
      yield* calls.refuse({ ...unknown, threadId: ThreadId.make(`thread-${time}`) }, "no-access");
    }
    yield* calls.refuse(unknown, "cut");
    yield* calls.refuse({ ...unknown, botId: JUNO }, "no-access");
    const lines = () =>
      calls
        .history({})
        .pipe(
          Effect.map((page) =>
            page.calls.map((call) => `${call.bot.id} ${call.reason} ${call.times}`).sort(),
          ),
        );
    assert.deepStrictEqual(yield* lines(), ["hugo cut 1", "hugo no-access 40", "juno no-access 1"]);
    yield* TestClock.adjust("61 minutes");
    yield* calls.refuse(unknown, "no-access");
    assert.strictEqual((yield* lines()).filter((line) => line === "hugo no-access 1").length, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("turns a request a person answered into what followed, and leaves the others", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const other = { ...search, threadId: ThreadId.make("thread-other") };
    yield* calls.refuse(search, "asked");
    yield* calls.refuse(search, "asked");
    yield* calls.refuse(other, "asked");
    yield* calls.answered(search);
    const asked = Effect.map(calls.history({}), (page) => page.calls.map((call) => call.times));
    assert.deepStrictEqual(yield* asked, [1, 1]);
    yield* calls.answered(search);
    yield* calls.answered(search);
    assert.deepStrictEqual(yield* asked, [1]);
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps the apps cut through a restart, and gives back only what still stands", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const database = path.join(directory, "state.sqlite");
    const running = <A, E>(
      run: Effect.Effect<A, E, AppCalls.AppCalls | BotAppAccess.BotAppAccess>,
      appsEnabled = true,
    ) =>
      run.pipe(
        Effect.provide(
          over(
            SqlitePersistence.layerFromPath(database).pipe(
              Layer.provide(NodeServices.layer),
              Layer.orDie,
            ),
            appsEnabled,
          ),
        ),
      );

    const since = yield* running(
      Effect.gen(function* () {
        const calls = yield* AppCalls.AppCalls;
        const access = yield* BotAppAccess.BotAppAccess;
        yield* access.set(HUGO, "ca_gmail_1", "write");
        yield* access.set(HUGO, "ca_slack_1", "read");
        yield* calls.begin(search);
        assert.isFalse(calls.isCut());
        yield* TestClock.adjust("1 minute");
        const { cutAt } = yield* calls.cut;
        yield* TestClock.adjust("1 minute");
        // Cut again from another device: it dates from the first time.
        assert.deepStrictEqual(yield* calls.cut, { cutAt });
        return cutAt;
      }),
    );
    assert.isNotNull(since);

    yield* running(
      Effect.gen(function* () {
        const calls = yield* AppCalls.AppCalls;
        const access = yield* BotAppAccess.BotAppAccess;
        assert.isTrue(calls.isCut());
        assert.deepStrictEqual(
          [...(yield* Stream.runCollect(Stream.take(calls.status, 1)))],
          [{ cutAt: since }],
        );
        // The call the stop cut short.
        assert.deepStrictEqual(
          (yield* calls.history({})).calls.map((call) => call.result),
          ["unsure"],
        );
        yield* access.set(HUGO, "ca_slack_1", "none");
        assert.deepStrictEqual(yield* calls.restore, { cutAt: null });
        assert.isFalse(calls.isCut());
        assert.deepStrictEqual([...(yield* access.of(HUGO))], [["ca_gmail_1", "write"]]);
      }),
    );
    yield* running(
      Effect.gen(function* () {
        const calls = yield* AppCalls.AppCalls;
        assert.isFalse(calls.isCut());
        // With the apps setting off, they can be cut, not given back.
        yield* calls.cut;
        assert.strictEqual((yield* Effect.flip(calls.restore)).reason, "off");
        assert.isTrue(calls.isCut());
      }),
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("cuts even when it cannot save it, and stays cut when it cannot save the return", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE apps_cut`;
    assert.strictEqual((yield* Effect.flip(calls.cut)).reason, "storage");
    assert.isTrue(calls.isCut());
    assert.strictEqual((yield* Effect.flip(calls.restore)).reason, "storage");
    assert.isTrue(calls.isCut());
  }).pipe(Effect.provide(layer)),
);

it.effect("names the bot that asked only when nothing else can have", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const sql = yield* SqlClient.SqlClient;
    const thread = (id: string, payload: object) => sql`
      INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title,
        default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
      VALUES (${id}, 'project', 'Title', 'codex', 'full-access', 'default', ${CREATED}, ${CREATED}, ${JSON.stringify(payload)})
    `;
    yield* thread("thread-juno", { botId: "juno" });
    yield* thread("thread-hugo-main", { botId: "hugo" });
    yield* thread("thread-person", {});
    yield* thread("thread-child", { botId: "juno", spawnedBy: { threadId: THREAD } });
    const mail = (id: string, type: string) => sql`
      INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
        to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
      VALUES (${id}, ${id}, ${type}, 'juno', 'thread-juno', 'hugo', ${THREAD}, 'Subject', '',
        '[]', 'delivered', ${CREATED})
    `;
    yield* thread("thread-asked", { botId: "juno" });
    yield* sql`
      INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
        to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
      VALUES ('asked', 'asked', 'question', 'hugo', ${THREAD}, 'juno', 'thread-asked', 'Subject', '',
        '[]', 'answered', ${CREATED})
    `;
    yield* mail("handoff", "handoff");
    yield* mail("question", "question");
    yield* mail("reply", "reply");

    let turn = 0;
    /** Who is named for a call made in a turn that these messages started. */
    const askedBy = Effect.fnUntraced(function* (
      messages: ReadonlyArray<readonly [id: string, payload: object]>,
      status = "running",
    ) {
      turn += 1;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'`;
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status,
          requested_at, payload_json)
        VALUES (${`run-${turn}`}, ${THREAD}, ${turn}, 'codex', ${status}, ${CREATED}, '{}')
      `;
      for (const [id, payload] of messages) {
        yield* sql`
          INSERT OR REPLACE INTO orchestration_v2_projection_messages (message_id, thread_id,
            run_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${id}, ${THREAD}, ${`run-${turn}`}, 'user', 0, ${CREATED}, ${CREATED},
            ${JSON.stringify(payload)})
        `;
      }
      yield* calls.clear;
      yield* calls.begin(search);
      return (yield* calls.history({})).calls[0]?.askedBy?.id;
    });
    const agent = { createdBy: "agent", creationSource: "mcp" };
    const fromJuno = { ...agent, senderThreadId: "thread-juno" };
    const typed = { createdBy: "user", creationSource: "web" };

    assert.strictEqual(yield* askedBy([["bot-mail:handoff", fromJuno]]), JUNO);
    assert.strictEqual(yield* askedBy([["bot-mail:question", fromJuno]]), JUNO);
    assert.strictEqual(yield* askedBy([["sent", fromJuno]]), JUNO);
    assert.strictEqual(
      yield* askedBy([
        ["sent-1", fromJuno],
        ["sent-2", fromJuno],
      ]),
      JUNO,
    );

    const nobody: Record<string, Parameters<typeof askedBy>[0]> = {
      "a person": [["typed", typed]],
      "a reply to its own question": [["bot-mail:reply", fromJuno]],
      "a bot, then a person": [
        ["sent-3", fromJuno],
        ["typed-2", typed],
      ],
      "two bots' worth of doubt": [
        ["sent-4", fromJuno],
        ["sent-5", { ...agent, senderThreadId: "thread-person" }],
      ],
      "its own bot": [["own", { ...agent, senderThreadId: "thread-hugo-main" }]],
      "a thread it opened": [["report", { ...agent, senderThreadId: "thread-child" }]],
      "a thread it asked, sending its result": [
        ["result", { ...agent, senderThreadId: "thread-asked" }],
      ],
      "a thread that is gone": [["gone", { ...agent, senderThreadId: "thread-gone" }]],
      "a schedule": [["schedule", { ...fromJuno, scheduledTaskId: "task" }]],
      "an automation": [["workflow", { ...fromJuno, fromWorkflow: true }]],
      "a notification": [["notice", { ...fromJuno, notification: {} }]],
      "a message edited since": [["edited", { ...fromJuno, editedFrom: [] }]],
      nothing: [],
    };
    for (const [who, messages] of Object.entries(nobody)) {
      assert.isUndefined(yield* askedBy(messages), who);
    }
    assert.isUndefined(yield* askedBy([["sent-6", fromJuno]], "completed"), "a turn that is over");
  }).pipe(Effect.provide(layer)),
);

it.effect("writes the line of a call when who asked for it cannot be read", () =>
  Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE bot_messages`;
    const reason: AppCallReason = "read-only";
    yield* calls.refuse(search, reason);
    const [line] = (yield* calls.history({})).calls;
    assert.strictEqual(line?.reason, reason);
    assert.isUndefined(line?.askedBy);
  }).pipe(Effect.provide(layer)),
);
