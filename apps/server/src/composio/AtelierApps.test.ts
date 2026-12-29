import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AppAccess,
  type AppAccessError,
  BotId,
  BotNotFoundError,
  EnvironmentId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { appCategories } from "./appCategories.ts";
import * as AtelierApps from "./AtelierApps.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const LEA = BotId.make("lea");
const HUGO = BotId.make("hugo");

const app = (
  slug: string,
  changes: Partial<ComposioClient.ComposioApp> = {},
): ComposioClient.ComposioApp => ({
  slug,
  name: slug,
  description: `What ${slug} does`,
  logo: null,
  darkLogo: false,
  categories: [],
  rank: 0,
  connection: "managed",
  ...changes,
});
const account = (
  id: string,
  of: string,
  status: ComposioClient.ComposioAccountStatus = "connected",
): ComposioClient.ComposioAccount => ({
  id,
  app: of,
  status,
  label: null,
  createdAt: "2026-12-01T00:00:00.000Z",
});

const tool = (name: string, title: string, kind: AppAccess): ComposioClient.ComposioTool => ({
  name,
  title,
  description: "",
  kind,
  parameters: { type: "object" },
});
/** The same account, as the Atelier gets it. */
const shown = (id: string, of: string, status: "connected" | "expired" | "stopped") => ({
  id,
  app: of,
  status,
  label: null,
  connectedAt: "2026-12-01T00:00:00.000Z",
});

const people = (
  rights: Record<string, Record<string, AppAccess>>,
  { unreadable = false, waiting = [] as ReadonlyArray<string> } = {},
) =>
  Layer.mergeAll(
    Layer.mock(Bots.Bots)({}),
    Layer.mock(BotAppAccess.BotAppAccess)({
      all: unreadable
        ? Effect.fail(new BotAppAccess.BotAppAccessError({}))
        : Effect.succeed(
            Object.entries(rights).flatMap(([botId, accounts]) =>
              Object.entries(accounts).map(([accountId, access]) => ({
                botId: BotId.make(botId),
                accountId,
                access,
                waiting: waiting.includes(botId),
              })),
            ),
          ),
    }),
  );

const apps = (
  composio: Partial<ComposioClient.ComposioClient["Service"]>,
  bots: ReturnType<typeof people> = people({}),
) =>
  AtelierApps.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ComposioClient.ComposioClient)({
          connected: () => true,
          pause: Effect.succeed(null),
          ...composio,
        }),
        ServerSettings.layerTest({ appsEnabled: true }),
        bots,
      ),
    ),
  );

it.effect("sends the catalog in its order, with what the Atelier shows of each app", () =>
  Effect.gen(function* () {
    const { catalog } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* catalog, {
      apps: [
        {
          slug: "gmail",
          name: "Gmail",
          description: "Mail by Google, in one place",
          categories: ["messages"],
        },
        {
          slug: "twitter",
          name: "X",
          description: "What twitter does",
          categories: ["marketing"],
          ownApp: true,
          darkLogo: true,
        },
      ],
    });
  }).pipe(
    Effect.provide(
      apps({
        apps: Effect.succeed([
          app("gmail", {
            name: "Gmail",
            description: "Mail by Google,\n in one place",
            categories: ["email"],
          }),
          app("composio"),
          app("twitter", {
            name: "X",
            categories: ["social media accounts"],
            connection: "own-app",
            darkLogo: true,
          }),
        ]),
      }),
    ),
  ),
);

it.effect("cuts a long description between two words", () =>
  Effect.gen(function* () {
    const { catalog } = yield* AtelierApps.AtelierApps;
    const [long] = (yield* catalog).apps;
    assert.isAtMost(long!.description.length, 141);
    assert.match(long!.description, /word…$/);
  }).pipe(
    Effect.provide(
      apps({ apps: Effect.succeed([app("long", { description: "word ".repeat(100) })]) }),
    ),
  ),
);

it.effect("gives each account the bots that may use it, to read or to write", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, {
      accounts: [
        {
          ...shown("ca_1", "gmail", "connected"),
          bots: [
            { id: LEA, access: "read" },
            { id: HUGO, access: "write", waiting: true },
          ],
        },
        {
          ...shown("ca_2", "notion", "expired"),
          bots: [{ id: HUGO, access: "read", waiting: true }],
        },
        { ...shown("ca_3", "slack", "stopped"), bots: [] },
        { ...shown("ca_4", "slack", "stopped"), bots: [] },
      ],
    });
  }).pipe(
    Effect.provide(
      apps(
        {
          accounts: Effect.succeed({
            stale: false,
            accounts: [
              account("ca_1", "gmail"),
              account("ca_2", "notion", "expired"),
              account("ca_3", "slack", "revoked"),
              account("ca_4", "slack", "disabled"),
              account("ca_5", "figma", "connecting"),
              account("ca_6", "figma", "failed"),
            ],
          }),
        },
        people(
          { lea: { ca_1: "read" }, hugo: { ca_1: "write", ca_2: "read" } },
          { waiting: ["hugo"] },
        ),
      ),
    ),
  ),
);

it.effect("says so when the accounts are only the last known ones", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, {
      accounts: [{ ...shown("ca_1", "gmail", "connected"), bots: [] }],
      problem: "unavailable",
    });
  }).pipe(
    Effect.provide(
      apps({
        accounts: Effect.succeed({ stale: true, accounts: [account("ca_1", "gmail")] }),
      }),
    ),
  ),
);

it.effect("fails rather than show an app as used by no bot when the rights cannot be read", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.strictEqual((yield* Effect.flip(accounts))._tag, "AppsError");
  }).pipe(
    Effect.provide(
      apps(
        { accounts: Effect.succeed({ stale: false, accounts: [account("ca_1", "gmail")] }) },
        people({}, { unreadable: true }),
      ),
    ),
  ),
);

it.effect.each([
  { reason: "no-key", problem: "no-key" },
  { reason: "rejected-key", problem: "rejected-key" },
  { reason: "missing-permission", problem: "missing-permission" },
  { reason: "limit", problem: "limit" },
  { reason: "unavailable", problem: "unavailable" },
  { reason: "not-found", problem: "unavailable" },
] as const)('tells "$problem" when Composio answers "$reason"', ({ reason, problem }) =>
  Effect.gen(function* () {
    const { accounts, catalog } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, { accounts: [], problem });
    assert.deepStrictEqual(yield* catalog, { apps: [], problem });
  }).pipe(
    Effect.provide(
      apps({
        apps: Effect.fail(new ComposioClient.ComposioError({ reason })),
        accounts: Effect.fail(new ComposioClient.ComposioError({ reason })),
        lastKnown: Effect.succeed({ apps: [], accounts: [], keySavedAt: null }),
      }),
    ),
  ),
);

it.effect("keeps showing what a key had once Composio no longer accepts it", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, {
      accounts: [{ ...shown("ca_1", "gmail", "connected"), bots: [{ id: LEA, access: "read" }] }],
      problem: "rejected-key",
    });
  }).pipe(
    Effect.provide(
      apps(
        {
          accounts: Effect.fail(new ComposioClient.ComposioError({ reason: "rejected-key" })),
          lastKnown: Effect.succeed({
            apps: [],
            accounts: [account("ca_1", "gmail")],
            keySavedAt: null,
          }),
        },
        people({ lea: { ca_1: "read" } }),
      ),
    ),
  ),
);

it.effect("says since when the plan is used up, and since when an account is lost", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, {
      accounts: [
        { ...shown("ca_1", "gmail", "expired"), lostAt: "1970-01-01T00:01:00.000Z", bots: [] },
      ],
      pausedAt: "1970-01-01T00:00:00.000Z",
    });
  }).pipe(
    Effect.provide(
      apps({
        accounts: Effect.succeed({
          stale: false,
          accounts: [{ ...account("ca_1", "gmail", "expired"), lostAt: 60_000 }],
        }),
        pause: Effect.succeed({ at: 0, seen: true }),
      }),
    ),
  ),
);

it.effect("never sends the key, even when Composio repeats it", () => {
  const key = "fake-composio-key";
  const http = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json(
          { error: { code: 801, status: 401, message: `bad ${key}` } },
          { status: 401 },
        ),
      ),
    ),
  );
  const composio = ComposioClient.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.succeed(
          ComposioKeyStore.ComposioKeyStore,
          ComposioKeyStore.ComposioKeyStore.of({
            read: Effect.succeedSome(key),
            write: () => Effect.void,
            remove: Effect.void,
          }),
        ),
        Layer.succeed(
          ServerEnvironment.ServerEnvironment,
          ServerEnvironment.ServerEnvironment.of({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-a")),
            getDescriptor: Effect.die("unused"),
          }),
        ),
        ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-apps-" }),
      ),
    ),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return Effect.gen(function* () {
    const { accounts, catalog } = yield* AtelierApps.AtelierApps;
    const sent = JSON.stringify([yield* accounts, yield* catalog]);
    assert.include(sent, "rejected-key");
    assert.notInclude(sent, key);
  }).pipe(
    Effect.provide(
      AtelierApps.layer.pipe(
        Layer.provide(
          Layer.mergeAll(composio, people({}), ServerSettings.layerTest({ appsEnabled: true })),
        ),
      ),
    ),
  );
});

it.effect("tells what each level allows by the rule that checks every call", () =>
  Effect.gen(function* () {
    const { actions } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* actions("gmail"), {
      read: [{ name: "GMAIL_FETCH_EMAILS", title: "Fetch emails" }],
      write: [{ name: "GMAIL_SEND_EMAIL", title: "Send email" }],
    });
    assert.deepStrictEqual(yield* actions("notion"), {
      read: [],
      write: [],
      problem: "unavailable",
    });
    for (const kind of ["read", "write"] as const) {
      assert.isTrue(BotAppAccess.allows("write", kind));
      assert.isFalse(BotAppAccess.allows(undefined, kind));
    }
    assert.isTrue(BotAppAccess.allows("read", "read"));
    assert.isFalse(BotAppAccess.allows("read", "write"));
  }).pipe(
    Effect.provide(
      apps({
        tools: (slug) =>
          slug === "gmail"
            ? Effect.succeed([
                tool("GMAIL_SEND_EMAIL", "Send email", "write"),
                tool("GMAIL_FETCH_EMAILS", "Fetch emails", "read"),
              ])
            : Effect.fail(new ComposioClient.ComposioError({ reason: "unavailable" })),
      }),
    ),
  ),
);

/** The real rights on a database in memory; with `notice`, Hugo's settings cannot be read. */
const giving = (
  composio: Partial<ComposioClient.ComposioClient["Service"]>,
  { appsEnabled = true, notice = false, createdAt = (): string => "2026-12-01T00:00:00.000Z" } = {},
) => {
  const bot = (id: BotId) => ({
    id,
    createdAt: createdAt(),
    ...(notice && id === HUGO ? { settingsNotice: "unreadable" } : {}),
  });
  return AtelierApps.layer.pipe(
    Layer.provideMerge(BotAppAccess.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ComposioClient.ComposioClient)({
          connected: () => true,
          successors: (accountId) => Effect.succeed([accountId]),
          ...composio,
        }),
        ServerSettings.layerTest({ appsEnabled }),
        Layer.mock(Bots.Bots)({
          list: Effect.sync(() => ({ bots: [bot(LEA), bot(HUGO)], broken: [] }) as never),
          get: (id) =>
            id === LEA || id === HUGO
              ? Effect.succeed(bot(id) as never)
              : Effect.fail(new BotNotFoundError({ id })),
          events: Stream.empty,
        }),
        SecureRandom.layerWebCrypto,
      ),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(NodeServices.layer),
  );
};
const known = (...accounts: ReadonlyArray<ComposioClient.ComposioAccount>) =>
  Effect.succeed({ accounts, stale: false });
const remembered = (...accounts: ReadonlyArray<ComposioClient.ComposioAccount>) =>
  Effect.succeed({ apps: [], accounts, keySavedAt: null });
const down = Effect.fail(new ComposioClient.ComposioError({ reason: "unavailable" }));
const reasonOf = <A, R>(effect: Effect.Effect<A, AppAccessError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.reason));

it.effect("gives, changes and takes away a bot's right, and answers with the account's bots", () =>
  Effect.gen(function* () {
    const { setAccess } = yield* AtelierApps.AtelierApps;
    const { of } = yield* BotAppAccess.BotAppAccess;
    const on = { accountId: "ca_1" };
    assert.deepStrictEqual(yield* setAccess({ ...on, botId: LEA, access: "read" }), [
      { id: LEA, access: "read" },
    ]);
    assert.deepStrictEqual(yield* setAccess({ ...on, botId: HUGO, access: "write" }), [
      { id: HUGO, access: "write" },
      { id: LEA, access: "read" },
    ]);
    assert.deepStrictEqual(yield* setAccess({ ...on, botId: HUGO, access: "read" }), [
      { id: HUGO, access: "read" },
      { id: LEA, access: "read" },
    ]);
    assert.deepStrictEqual(yield* setAccess({ ...on, botId: LEA, access: "none" }), [
      { id: HUGO, access: "read" },
    ]);
    assert.strictEqual((yield* of(LEA)).size, 0);
  }).pipe(Effect.provide(giving({ lastKnown: down, accounts: known(account("ca_1", "gmail")) }))),
);

it.effect("gives nothing on an account that is not this environment's, nor to an unknown bot", () =>
  Effect.gen(function* () {
    const { setAccess } = yield* AtelierApps.AtelierApps;
    const give = (accountId: string, botId: BotId) =>
      reasonOf(setAccess({ accountId, botId, access: "read" }));
    assert.strictEqual(yield* give("ca_other", LEA), "unknown-account");
    assert.strictEqual(yield* give("ca_pending", LEA), "unknown-account");
    assert.strictEqual(yield* give("ca_1", BotId.make("nobody")), "unknown-bot");
    assert.strictEqual(yield* give("ca_1", HUGO), "unknown-bot");
    assert.deepStrictEqual(yield* (yield* BotAppAccess.BotAppAccess).all, []);
  }).pipe(
    Effect.provide(
      giving(
        {
          lastKnown: remembered(),
          accounts: known(account("ca_1", "gmail"), account("ca_pending", "gmail", "connecting")),
        },
        { notice: true },
      ),
    ),
  ),
);

it.effect("with Composio down or apps turned off, still takes away and lowers, never gives", () => {
  const on = { accountId: "ca_1", botId: LEA };
  const check = (expected: AppAccessError["reason"]) =>
    Effect.gen(function* () {
      const { setAccess } = yield* AtelierApps.AtelierApps;
      const access = yield* BotAppAccess.BotAppAccess;
      assert.strictEqual(yield* reasonOf(setAccess({ ...on, access: "read" })), expected);
      yield* access.set(LEA, "ca_1", "write");
      assert.deepStrictEqual(yield* setAccess({ ...on, access: "read" }), [
        { id: LEA, access: "read" },
      ]);
      assert.deepStrictEqual(yield* setAccess({ ...on, access: "none" }), []);
    });
  return Effect.gen(function* () {
    yield* check("unavailable").pipe(Effect.provide(giving({ lastKnown: down, accounts: down })));
    yield* check("off").pipe(
      Effect.provide(
        giving({ lastKnown: remembered(account("ca_1", "gmail")) }, { appsEnabled: false }),
      ),
    );
  });
});

it.effect("does not give back a right taken away while it waited on Composio", () =>
  Effect.gen(function* () {
    const asked = yield* Deferred.make<void>();
    const answered = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      const { setAccess } = yield* AtelierApps.AtelierApps;
      const on = { accountId: "ca_1", botId: LEA };
      const late = yield* setAccess({ ...on, access: "write" }).pipe(Effect.forkChild);
      yield* Deferred.await(asked);
      assert.deepStrictEqual(yield* setAccess({ ...on, access: "none" }), []);
      yield* Deferred.succeed(answered, undefined);
      assert.deepStrictEqual(yield* Fiber.join(late), []);
      assert.strictEqual((yield* (yield* BotAppAccess.BotAppAccess).of(LEA)).size, 0);
    }).pipe(
      Effect.provide(
        giving({
          lastKnown: down,
          accounts: Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(answered)),
            Effect.andThen(known(account("ca_1", "gmail"))),
          ),
        }),
      ),
    );
  }),
);

it("places an app by the words of its Composio labels", () => {
  assert.deepStrictEqual(appCategories(["scheduling & booking"]), ["calendar"]);
  assert.deepStrictEqual(appCategories(["social media accounts"]), ["marketing"]);
  assert.deepStrictEqual(appCategories(["Accounting"]), ["finance"]);
  assert.deepStrictEqual(appCategories(["marketing automation"]), ["marketing"]);
  assert.deepStrictEqual(appCategories(["email newsletters"]), ["marketing"]);
  assert.deepStrictEqual(appCategories(["email"]), ["messages"]);
  assert.deepStrictEqual(appCategories(["video conferencing"]), ["messages"]);
  assert.deepStrictEqual(appCategories(["spreadsheets"]), ["docs", "data"]);
  assert.deepStrictEqual(appCategories(["ai agents", "developer tools"]), ["code", "ai"]);
  assert.deepStrictEqual(appCategories(["education"]), []);
});

it.effect(
  "gives nothing to a bot made again under the same name while it waited on Composio",
  () => {
    let createdAt = "2026-12-01T00:00:00.000Z";
    return Effect.gen(function* () {
      const { setAccess } = yield* AtelierApps.AtelierApps;
      const { all, of } = yield* BotAppAccess.BotAppAccess;
      const on = { accountId: "ca_1", botId: LEA };
      assert.strictEqual(yield* reasonOf(setAccess({ ...on, access: "write" })), "unknown-bot");
      assert.deepStrictEqual(yield* all, []);
      assert.strictEqual((yield* of(LEA)).size, 0);
      // Chosen again, the new bot gets its own right.
      assert.deepStrictEqual(yield* setAccess({ ...on, access: "read" }), [
        { id: LEA, access: "read" },
      ]);
    }).pipe(
      Effect.provide(
        giving(
          {
            lastKnown: down,
            accounts: Effect.sync(() => {
              createdAt = "2026-12-02T00:00:00.000Z";
            }).pipe(Effect.andThen(known(account("ca_1", "gmail")))),
          },
          { createdAt: () => createdAt },
        ),
      ),
    );
  },
);
