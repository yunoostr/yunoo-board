import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  type ComposioKeyError,
  type ComposioSetKeyResult,
  type ComposioStatus,
  EnvironmentId,
  ThreadId,
} from "@yunoo/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as NodeUtil from "node:util";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppCalls from "./AppCalls.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import * as ComposioConnection from "./ComposioConnection.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const FIRST = "ak_fakeFirstProject01";
const SAME_PROJECT = "ak_fakeFirstProject02";
const OTHER = "ak_fakeOtherProject01";
const EMPTY_PROJECT = "ak_fakeEmptyProject01";
const HUGO = BotId.make("hugo");
const JUNO = BotId.make("juno");

interface Account {
  readonly id: string;
  readonly app: string;
  readonly status?: string;
  readonly alias?: string;
}
const GMAIL: ReadonlyArray<Account> = [
  { id: "ca_slack", app: "slack", alias: "atelier-nord" },
  { id: "ca_gmail_1", app: "gmail" },
  { id: "ca_gmail_2", app: "gmail" },
];

/** A Composio that knows a few keys, each opening the accounts of its project. */
class FakeComposio {
  readonly projects = new Map<string, ReadonlyArray<Account>>([
    [FIRST, GMAIL],
    [SAME_PROJECT, GMAIL],
    [OTHER, [{ id: "ca_notion", app: "notion" }]],
    [EMPTY_PROJECT, []],
  ]);
  /** What every call gets instead of an answer. */
  trouble: "offline" | { readonly status: number; readonly code: number } | null = null;
  readonly keysSeen: Array<string> = [];
  /** Once set, takes each call and never answers it: from then on, its time limits run. */
  unanswered: Queue.Queue<string> | null = null;
  /** Holds the calls that start while it is set, until it opens; they then get their answer. */
  gate: {
    /** Only the calls whose address ends so, when it says. */
    readonly path?: string;
    readonly reached: Deferred.Deferred<void>;
    readonly open: Deferred.Deferred<void>;
  } | null = null;

  readonly client = HttpClient.make((request, url) => {
    const answer = Effect.suspend(() => {
      const key = request.headers["x-api-key"] ?? "";
      this.keysSeen.push(key);
      if (this.unanswered) {
        return Effect.andThen(Queue.offer(this.unanswered, url.pathname), Effect.never);
      }
      if (this.trouble === "offline") {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request }),
          }),
        );
      }
      const reply = (status: number, body: object) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response(JSON.stringify(body), { status })),
        );
      if (this.trouble) return reply(this.trouble.status, { error: this.trouble });
      const accounts = this.projects.get(key);
      if (accounts === undefined) return reply(401, { error: { code: 801, status: 401 } });
      const items = url.pathname.endsWith("/toolkits")
        ? ["gmail", "slack", "notion"].map((slug) => ({
            slug,
            name: slug === "gmail" ? "Gmail" : slug === "slack" ? "Slack" : "Notion",
            no_auth: false,
            auth_schemes: ["OAUTH2"],
            composio_managed_auth_schemes: ["OAUTH2"],
            meta: { description: "", logo: "", categories: [] },
          }))
        : accounts.map((account) => ({
            id: account.id,
            status: account.status ?? "ACTIVE",
            user_id: "env-a",
            toolkit: { slug: account.app },
            alias: account.alias ?? null,
            created_at: "2026-12-23T00:00:00.000Z",
          }));
      return reply(200, { items, next_cursor: null });
    });
    return Effect.suspend(() => {
      const gate = this.gate;
      if (gate === null || !url.pathname.endsWith(gate.path ?? "")) return answer;
      return Deferred.succeed(gate.reached, undefined).pipe(
        Effect.andThen(Deferred.await(gate.open)),
        Effect.andThen(answer),
      );
    });
  });
}

const setup = (
  fake: FakeComposio,
  options: {
    readonly appsEnabled?: boolean;
    readonly botsUnreadable?: boolean;
    /** Bots whose file no longer loads. */
    readonly broken?: ReadonlySet<BotId>;
    /** Bots whose settings cannot be read. */
    readonly unset?: ReadonlySet<BotId>;
    /** Runs as the key file is about to be written. */
    readonly beforeWrite?: Effect.Effect<unknown>;
  } = {},
) => {
  const bot = (id: BotId, name: string) => ({ id, name, createdAt: "2026-12-23T00:00:00.000Z" });
  const people = [bot(HUGO, "Hugo"), bot(JUNO, "Juno")];
  return ComposioConnection.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ComposioClient.layer, BotAppAccess.layer, AppCalls.layer)),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          list: Effect.suspend(() =>
            options.botsUnreadable === true
              ? Effect.fail({ _tag: "BotStorageError" } as never)
              : Effect.succeed({
                  bots: people
                    .filter((entry) => options.broken?.has(entry.id) !== true)
                    .map((entry) =>
                      options.unset?.has(entry.id) === true
                        ? { ...entry, settingsNotice: "unreadable" }
                        : entry,
                    ),
                  broken: [...(options.broken ?? [])].map((id) => ({ id })),
                } as never),
          ),
          get: (id) => Effect.succeed(people.find((entry) => entry.id === id) as never),
          events: Stream.empty,
        }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env-a")),
        }),
        Layer.succeed(HttpClient.HttpClient, fake.client),
        ServerSettings.layerTest({ appsEnabled: options.appsEnabled ?? true }),
      ),
    ),
    Layer.provideMerge(
      Layer.effect(
        ComposioKeyStore.ComposioKeyStore,
        Effect.map(ComposioKeyStore.ComposioKeyStore, (keys) => ({
          ...keys,
          write: (key: string) =>
            Effect.andThen(options.beforeWrite ?? Effect.void, keys.write(key)),
        })),
      ).pipe(Layer.provide(ComposioKeyStore.layer)),
    ),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-link-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

/** What the test leaves running, such as a page that follows, stops before its folder goes. */
const withSetup =
  (...options: Parameters<typeof setup>) =>
  <A, E, R>(test: Effect.Effect<A, E, R>) =>
    test.pipe(Effect.scoped, Effect.provide(setup(...options)));

/** What the person agreed to lose, as [bot, account] pairs. */
type Confirmed = ReadonlyArray<readonly [BotId, string]>;
const setKey = (key: string, confirmed: Confirmed = []) =>
  Effect.gen(function* () {
    const connection = yield* ComposioConnection.ComposioConnection;
    return yield* connection.setKey({
      key: Redacted.make(key),
      confirmedLosing: confirmed.map(([botId, accountId]) => ({ botId, accountId })),
    });
  });
const reasonOf = <R>(effect: Effect.Effect<ComposioSetKeyResult, ComposioKeyError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );
const savedKey = Effect.gen(function* () {
  return Option.getOrNull(yield* (yield* ComposioKeyStore.ComposioKeyStore).read);
});
/** Every state the page receives, as it receives them. */
const follow = Effect.gen(function* () {
  const { status } = yield* ComposioConnection.ComposioConnection;
  const seen = yield* Queue.unbounded<ComposioStatus>();
  yield* status.pipe(
    Stream.runForEach((entry) => Queue.offer(seen, entry)),
    Effect.forkScoped,
  );
  return Queue.take(seen);
});

it.effect("saves a key Composio accepts, and tells the page what it opens", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const next = yield* follow;
    const before = yield* next;
    assert.strictEqual(before.state, "none");
    assert.strictEqual(before.keySavedAt, null);

    yield* TestClock.setTime(1_000_000);
    const saved = yield* setKey(`  ${FIRST}\n`);
    const linked = {
      apps: [
        { slug: "gmail", name: "Gmail", accounts: 2, label: null },
        { slug: "slack", name: "Slack", accounts: 1, label: "atelier-nord" },
      ],
      expired: 0,
    };
    assert.deepStrictEqual(saved, { _tag: "saved", linked, botsHaveAccess: false });
    assert.strictEqual(yield* savedKey, FIRST);

    const checking = yield* next;
    assert.strictEqual(checking.state, "checking");
    assert.strictEqual(checking.linked.apps.length, 2);
    const connected = yield* next;
    assert.deepStrictEqual(connected, {
      state: "connected",
      keySavedAt: 1_000_000,
      // Read by devices that may not manage the key: no account's name.
      linked: { ...linked, apps: linked.apps.map((app) => ({ ...app, label: null })) },
      callsThisMonth: 0,
    });
  }).pipe(withSetup(fake));
});

it.effect("keeps the key in its secret file, out of everything the page or a log can hold", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const next = yield* follow;
    yield* next;
    const answers = [
      yield* setKey(FIRST),
      yield* next,
      yield* next,
      yield* Effect.flip(setKey("ak_fakeUnknown")),
      yield* Effect.flip(setKey("ck_fakeConnect")),
    ];
    fake.trouble = "offline";
    answers.push(yield* Effect.flip(setKey(OTHER)));
    for (const answer of answers) {
      for (const text of [
        JSON.stringify(answer),
        String(answer),
        NodeUtil.inspect(answer, { depth: 20 }),
      ]) {
        assert.notMatch(text, /ak_fake|ck_fake/);
      }
    }
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const files = yield* FileSystem.FileSystem;
    const holding: Array<string> = [];
    for (const file of yield* files.readDirectory(baseDir, { recursive: true })) {
      if ((yield* files.stat(`${baseDir}/${file}`)).type !== "File") continue;
      if ((yield* files.readFileString(`${baseDir}/${file}`)).includes(FIRST)) holding.push(file);
    }
    assert.strictEqual(holding.length, 1);
    assert.match(holding[0]!, /composio-api-key/);
  }).pipe(withSetup(fake));
});

it.effect("never sends what cannot be a project key", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    assert.strictEqual(yield* reasonOf(setKey("ck_fakeConnect")), "connect-key");
    for (const key of [
      "",
      "  ",
      "ak_two words",
      "ak_fake\r\nx-other: 1",
      `ak_${"x".repeat(600)}`,
    ]) {
      assert.strictEqual(yield* reasonOf(setKey(key)), "rejected-key");
    }
    assert.deepStrictEqual(fake.keysSeen, []);
  }).pipe(withSetup(fake));
});

it.effect("keeps the working key when the new one cannot be checked", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    yield* setKey(FIRST);
    assert.strictEqual(yield* reasonOf(setKey("ak_fakeUnknown")), "rejected-key");
    fake.trouble = { status: 403, code: 812 };
    assert.strictEqual(yield* reasonOf(setKey(OTHER)), "missing-permission");
    fake.trouble = { status: 429, code: 1 };
    assert.strictEqual(yield* reasonOf(setKey(OTHER)), "limit");
    fake.trouble = "offline";
    assert.strictEqual(yield* reasonOf(setKey(OTHER)), "unavailable");
    const unanswered = yield* Queue.unbounded<string>();
    fake.unanswered = unanswered;
    const waiting = yield* Effect.forkScoped(reasonOf(setKey(OTHER)));
    yield* Queue.take(unanswered);
    yield* TestClock.adjust("31 seconds");
    assert.strictEqual(yield* Fiber.join(waiting), "unavailable");

    assert.strictEqual(yield* savedKey, FIRST);
    // The bots' tools stay: only the candidate was refused.
    assert.isTrue(composio.connected());
  }).pipe(withSetup(fake));
});

it.effect("keeps the working key when the person cancels, names of the apps included", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    const composio = yield* ComposioClient.ComposioClient;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    const before = yield* composio.lastKnown;
    for (const [path, confirmed] of [
      ["/connected_accounts", []],
      ["/connected_accounts", [[HUGO, "ca_gmail_1"]]],
      ["/toolkits", [[HUGO, "ca_gmail_1"]]],
    ] as const) {
      const reached = yield* Deferred.make<void>();
      fake.gate = { path, reached, open: yield* Deferred.make<void>() };
      const canceled = yield* Effect.forkScoped(setKey(OTHER, confirmed));
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(canceled);
      fake.gate = null;
      assert.strictEqual(yield* savedKey, FIRST);
      assert.deepStrictEqual(yield* composio.lastKnown, before);
    }
  }).pipe(withSetup(fake));
});

it.effect("saves a key whose apps' names do not come, under their short names", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    fake.gate = { path: "/toolkits", reached, open: yield* Deferred.make<void>() };
    const saving = yield* Effect.forkScoped(setKey(FIRST));
    yield* Deferred.await(reached);
    assert.strictEqual(yield* savedKey, null);
    yield* TestClock.adjust("8 seconds");
    const saved = yield* Fiber.join(saving);
    assert.deepStrictEqual(saved._tag === "saved" && saved.linked.apps.map((app) => app.name), [
      "gmail",
      "slack",
    ]);
    assert.strictEqual(yield* savedKey, FIRST);
  }).pipe(withSetup(fake));
});

it.effect("asks Composio for nothing more once the key is saved", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    yield* setKey(FIRST);
    const asked = fake.keysSeen.length;
    assert.strictEqual((yield* composio.lastKnown).apps.length, 3);
    yield* composio.apps;
    assert.strictEqual(fake.keysSeen.length, asked);
  }).pipe(withSetup(fake));
});

it.effect("tells whoever asks during the save about the new key, once and whole", () => {
  const fake = new FakeComposio();
  const writing = Deferred.makeUnsafe<void>();
  const written = Deferred.makeUnsafe<void>();
  return Effect.gen(function* () {
    const { status } = yield* ComposioConnection.ComposioConnection;
    const calls = yield* AppCalls.AppCalls;
    yield* TestClock.setTime(1_000_000);
    const saving = yield* Effect.forkScoped(setKey(FIRST));
    yield* Deferred.await(writing);
    // Canceled during the save: what the window reads next must already be the outcome.
    const canceling = yield* Effect.forkScoped(Fiber.interrupt(saving));
    const reading = yield* Effect.forkScoped(Stream.runHead(status));
    // Time for a read that would not wait: it does the same work, twice.
    for (let turn = 0; turn < 2; turn++) {
      yield* savedKey;
      yield* calls.callsSince(0);
    }
    yield* Deferred.succeed(written, undefined);
    yield* Fiber.join(canceling);
    const read = Option.getOrThrow(yield* Fiber.join(reading));
    assert.strictEqual(read.keySavedAt, 1_000_000);
    assert.deepStrictEqual(
      read.linked.apps.map((app) => app.name),
      ["Gmail", "Slack"],
    );
    assert.strictEqual(yield* savedKey, FIRST);
  }).pipe(
    Effect.provide(
      setup(fake, {
        beforeWrite: Effect.andThen(Deferred.succeed(writing, undefined), Deferred.await(written)),
      }),
    ),
  );
});

it.effect("takes a key only while apps are on, and lets go of it at any time", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    assert.strictEqual(yield* reasonOf(setKey(FIRST)), "off");
    assert.deepStrictEqual(fake.keysSeen, []);
    yield* (yield* ComposioKeyStore.ComposioKeyStore).write(FIRST);
    yield* (yield* ComposioConnection.ComposioConnection).disconnect;
    assert.strictEqual(yield* savedKey, null);
  }).pipe(withSetup(fake, { appsEnabled: false }));
});

it.effect("changes for a key of the same project without touching the bots' rights", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    const changed = yield* setKey(SAME_PROJECT);
    assert.strictEqual(changed._tag === "saved" && changed.botsHaveAccess, true);
    assert.strictEqual(yield* savedKey, SAME_PROJECT);
    assert.deepStrictEqual([...(yield* access.of(HUGO))], [["ca_gmail_1", "write"]]);
  }).pipe(withSetup(fake));
});

it.effect("asks before a key that takes apps from bots, and saves nothing until then", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    // Gone from Composio before this change: this key takes nothing away.
    yield* access.set(JUNO, "ca_long_gone", "read");
    const asked = yield* setKey(OTHER);
    assert.deepStrictEqual(asked, {
      _tag: "confirm",
      bots: [{ id: HUGO, name: "Hugo", accountIds: ["ca_gmail_1"] }],
    });
    assert.strictEqual(yield* savedKey, FIRST);

    // Another bot got the very same account while the question was on screen: it is asked again.
    yield* access.set(JUNO, "ca_gmail_1", "read");
    const again = yield* setKey(OTHER, [[HUGO, "ca_gmail_1"]]);
    assert.deepStrictEqual(again._tag === "confirm" && again.bots.map((bot) => bot.name), [
      "Hugo",
      "Juno",
    ]);
    assert.strictEqual(yield* savedKey, FIRST);

    const saved = yield* setKey(OTHER, [
      [HUGO, "ca_gmail_1"],
      [JUNO, "ca_gmail_1"],
    ]);
    assert.strictEqual(saved._tag === "saved" && saved.botsHaveAccess, false);
    assert.strictEqual(yield* savedKey, OTHER);
    // The first project's key gives the rights back.
    const back = yield* setKey(FIRST);
    assert.strictEqual(back._tag === "saved" && back.botsHaveAccess, true);
  }).pipe(withSetup(fake));
});

it.effect("names the bots that cannot be read too: they keep their rights", () => {
  const fake = new FakeComposio();
  const broken = new Set<BotId>();
  const unset = new Set<BotId>();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    yield* access.set(JUNO, "ca_slack", "read");
    broken.add(HUGO);
    unset.add(JUNO);
    assert.deepStrictEqual(yield* setKey(OTHER), {
      _tag: "confirm",
      bots: [
        { id: HUGO, name: "hugo", accountIds: ["ca_gmail_1"] },
        { id: JUNO, name: "Juno", accountIds: ["ca_slack"] },
      ],
    });
    assert.strictEqual(yield* savedKey, FIRST);
  }).pipe(withSetup(fake, { broken, unset }));
});

it.effect("asks only once about apps a project without any took away", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    assert.strictEqual((yield* setKey(EMPTY_PROJECT))._tag, "confirm");
    assert.strictEqual((yield* setKey(EMPTY_PROJECT, [[HUGO, "ca_gmail_1"]]))._tag, "saved");
    assert.strictEqual((yield* setKey(OTHER))._tag, "saved");
  }).pipe(withSetup(fake));
});

it.effect("disconnects at once, and finds the rights again with the key", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    const connection = yield* ComposioConnection.ComposioConnection;
    const composio = yield* ComposioClient.ComposioClient;
    yield* setKey(FIRST);
    yield* access.set(HUGO, "ca_gmail_1", "write");
    const next = yield* follow;
    yield* next;
    yield* next;
    fake.trouble = "offline";
    yield* connection.disconnect;
    const gone = yield* next;
    assert.strictEqual(gone.state, "none");
    assert.deepStrictEqual(gone.linked, { apps: [], expired: 0 });
    assert.isFalse(composio.connected());
    assert.deepStrictEqual([...(yield* access.of(HUGO))], [["ca_gmail_1", "write"]]);

    fake.trouble = null;
    // Another project's key, with no key in use: the bot still does not get its apps back.
    assert.strictEqual((yield* setKey(OTHER))._tag, "confirm");
    const back = yield* setKey(FIRST);
    assert.strictEqual(back._tag === "saved" && back.botsHaveAccess, true);
  }).pipe(withSetup(fake));
});

it.effect("saves nothing when the bots' rights cannot be read", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    assert.strictEqual(yield* reasonOf(setKey(FIRST)), "storage");
    assert.strictEqual(yield* savedKey, null);
  }).pipe(withSetup(fake, { botsUnreadable: true }));
});

it.effect("shows the last known apps through an outage, then recovers by itself", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* setKey(FIRST);
    fake.trouble = "offline";
    const next = yield* follow;
    assert.strictEqual((yield* next).state, "checking");
    const stale = yield* next;
    assert.strictEqual(stale.state, "stale");
    assert.deepStrictEqual(
      stale.linked.apps.map((app) => app.slug),
      ["gmail", "slack"],
    );
    fake.trouble = null;
    yield* TestClock.adjust("30 seconds");
    assert.strictEqual((yield* next).state, "connected");
  }).pipe(withSetup(fake));
});

it.effect("answers for a Composio that never does", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* setKey(FIRST);
    const unanswered = yield* Queue.unbounded<string>();
    fake.unanswered = unanswered;
    const next = yield* follow;
    assert.strictEqual((yield* next).state, "checking");
    yield* Queue.take(unanswered);
    yield* TestClock.adjust("31 seconds");
    assert.strictEqual((yield* next).state, "stale");
  }).pipe(withSetup(fake));
});

it.effect("says when Composio no longer takes the saved key", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* setKey(FIRST);
    fake.projects.delete(FIRST);
    const next = yield* follow;
    yield* next;
    const refused = yield* next;
    assert.strictEqual(refused.state, "rejected-key");
    assert.strictEqual(refused.linked.apps.length, 2);
  }).pipe(withSetup(fake));
});

it.effect("tells a key file it cannot read from no key", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* setKey(FIRST);
    const { secretsDir } = yield* ServerConfig.ServerConfig;
    const files = yield* FileSystem.FileSystem;
    const file = (yield* files.readDirectory(secretsDir)).find((name) =>
      name.startsWith("composio-api-key"),
    );
    yield* files.remove(`${secretsDir}/${file}`);
    yield* files.makeDirectory(`${secretsDir}/${file}`);
    const next = yield* follow;
    assert.strictEqual((yield* next).state, "unreadable");
  }).pipe(withSetup(fake));
});

it.effect("leaves out accounts that need a new sign-in, and counts them", () => {
  const fake = new FakeComposio();
  fake.projects.set(FIRST, [
    { id: "ca_gmail_1", app: "gmail", status: "EXPIRED" },
    { id: "ca_slack", app: "slack", status: "INITIATED" },
  ]);
  return Effect.gen(function* () {
    const saved = yield* setKey(FIRST);
    assert.deepStrictEqual(saved, {
      _tag: "saved",
      linked: { apps: [], expired: 1 },
      botsHaveAccess: false,
    });
  }).pipe(withSetup(fake));
});

it.effect("lets no call made with the old key change what the new one read", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    yield* setKey(FIRST);
    const late = (answered: () => void) =>
      Effect.gen(function* () {
        const gate = {
          reached: yield* Deferred.make<void>(),
          open: yield* Deferred.make<void>(),
        };
        fake.gate = gate;
        const old = yield* Effect.forkScoped(Effect.exit(composio.accounts));
        yield* Deferred.await(gate.reached);
        fake.gate = null;
        yield* setKey(OTHER);
        answered();
        yield* Deferred.succeed(gate.open, undefined);
        yield* Fiber.join(old);
        const known = yield* composio.lastKnown;
        assert.deepStrictEqual(
          known.accounts.map((account) => account.id),
          ["ca_notion"],
        );
        assert.isTrue(composio.connected());
      });
    // The old key still answers, with its own accounts.
    yield* late(() => {});
    yield* setKey(FIRST);
    // The old key was deleted at Composio meanwhile.
    yield* late(() => fake.projects.delete(FIRST));
  }).pipe(withSetup(fake));
});

it.effect("counts the calls of the month in progress, without the refused ones", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const calls = yield* AppCalls.AppCalls;
    const sql = yield* SqlClient.SqlClient;
    const call = (result: AppCalls.AppCallResult) =>
      calls
        .begin({
          botId: HUGO,
          threadId: ThreadId.make("thread-1"),
          app: "gmail",
          accountId: "ca_gmail_1",
          tool: { name: "GMAIL_FETCH_EMAILS", title: "Fetch emails", kind: "read" },
          label: null,
        })
        .pipe(Effect.flatMap((id) => calls.finish(id, result)));
    // 2 January 1970, whatever the zone of the machine.
    yield* TestClock.adjust("36 hours");
    yield* call("ok");
    yield* sql`UPDATE app_calls SET started_at = '1969-12-30T12:00:00.000Z'`;
    yield* call("ok");
    yield* call("failed");
    yield* call("refused");
    const next = yield* follow;
    assert.strictEqual((yield* next).callsThisMonth, 2);
  }).pipe(withSetup(fake));
});
