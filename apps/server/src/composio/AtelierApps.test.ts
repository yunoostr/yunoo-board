import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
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

const people = (
  rights: Record<string, Record<string, BotAppAccess.AppAccess>>,
  unreadable = false,
) =>
  Layer.mergeAll(
    Layer.mock(Bots.Bots)({
      list: Effect.succeed({ bots: [{ id: LEA }, { id: HUGO }], broken: [] } as never),
    }),
    Layer.mock(BotAppAccess.BotAppAccess)({
      of: (botId) =>
        unreadable
          ? Effect.fail(new BotAppAccess.BotAppAccessError({}))
          : Effect.succeed(new Map(Object.entries(rights[botId] ?? {}))),
    }),
  );

const apps = (
  composio: Partial<Pick<ComposioClient.ComposioClient["Service"], "apps" | "accounts">>,
  bots: ReturnType<typeof people> = people({}),
) =>
  AtelierApps.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ComposioClient.ComposioClient)({ connected: () => true, ...composio }),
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
        { id: "ca_1", app: "gmail", status: "connected", botIds: [LEA, HUGO] },
        { id: "ca_2", app: "notion", status: "expired", botIds: [HUGO] },
        { id: "ca_3", app: "slack", status: "stopped", botIds: [] },
        { id: "ca_4", app: "slack", status: "stopped", botIds: [] },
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
        people({ lea: { ca_1: "read" }, hugo: { ca_1: "write", ca_2: "read" } }),
      ),
    ),
  ),
);

it.effect("says so when the accounts are only the last known ones", () =>
  Effect.gen(function* () {
    const { accounts } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* accounts, {
      accounts: [{ id: "ca_1", app: "gmail", status: "connected", botIds: [] }],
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
        people({}, true),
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
  }).pipe(Effect.provide(AtelierApps.layer.pipe(Layer.provide(Layer.merge(composio, people({}))))));
});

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
