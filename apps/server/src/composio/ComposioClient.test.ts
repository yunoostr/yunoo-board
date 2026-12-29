import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ComposioClient from "./ComposioClient.ts";
import { client, FakeComposio, KEY, layer, services } from "./FakeComposio.testkit.ts";

it.effect("lists the catalog by popularity, without Yunoo's own connections", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const apps = yield* composio.apps;
    assert.deepStrictEqual(
      apps.map((app) => [app.slug, app.rank, app.connection]),
      [
        ["gmail", 0, "managed"],
        ["composio", 1, "none"],
        ["googlecalendar", 2, "managed"],
        ["twitter", 3, "own-app"],
        ["supadata", 4, "key"],
      ],
    );
    assert.deepStrictEqual(apps[0]?.categories, ["email"]);
    assert.strictEqual(apps[0]?.logo, "https://logos.composio.dev/api/gmail");
    yield* composio.apps;
    assert.strictEqual(fake.requests.filter((r) => r.startsWith("GET /toolkits")).length, 1);
    assert.include(fake.requests[0], "sort_by=usage");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("shows the last known state without network, for the same key only", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const read = Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      return { apps: yield* composio.apps, accounts: yield* composio.accounts };
    });
    const first = yield* read.pipe(Effect.provide(client()));
    assert.strictEqual(first.accounts.stale, false);

    fake.online = false;
    yield* TestClock.adjust("25 hours");
    // A new server, offline: what the last one saw.
    const second = yield* read.pipe(Effect.provide(client()));
    assert.deepStrictEqual(second.apps, first.apps);
    assert.deepStrictEqual(second.accounts, { accounts: first.accounts.accounts, stale: true });

    // Another key: nothing read with the old one shows.
    fake.key = `${KEY}-other`;
    const other = yield* Effect.gen(function* () {
      return yield* (yield* ComposioClient.ComposioClient).accounts;
    }).pipe(Effect.provide(client()));
    assert.deepStrictEqual(other, { accounts: [], stale: true });
  }).pipe(Effect.provide(services(fake)));
});

it.effect("ends the save under way when whoever asked for the accounts leaves", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const disk = yield* Deferred.make<void>();
    const slowDisk = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (files) => ({
        ...files,
        writeFileString: (...write: Parameters<typeof files.writeFileString>) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(disk)),
            Effect.andThen(files.writeFileString(...write)),
          ),
      })),
    );
    yield* Effect.gen(function* () {
      const { accounts } = yield* ComposioClient.ComposioClient;
      const reading = yield* Effect.forkChild(accounts);
      yield* Deferred.await(started);
      const leaving = yield* Effect.forkChild(Fiber.interrupt(reading), {
        startImmediately: true,
      });
      yield* Deferred.succeed(disk, undefined);
      yield* Fiber.join(leaving);
    }).pipe(Effect.provide(client().pipe(Layer.provide(slowDisk))));

    // A new server, offline, finds what was being saved.
    fake.online = false;
    const { accounts } = yield* Effect.gen(function* () {
      return yield* (yield* ComposioClient.ComposioClient).accounts;
    }).pipe(Effect.provide(client()));
    assert.lengthOf(accounts, 2);
  }).pipe(Effect.provide(services(fake)));
});

it.effect("keeps each environment to its own accounts, under one key", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      const { accounts } = yield* composio.accounts;
      assert.deepStrictEqual(
        accounts.map((item) => [item.id, item.app, item.status]),
        [
          ["ca_fake000001", "notion", "connecting"],
          ["ca_fake000003", "notion", "expired"],
        ],
      );
      // Another environment's account, and Yunoo's own GitHub copy, are never deleted from here.
      const notOurs = (id: string) =>
        Effect.flip(composio.disconnect(id)).pipe(Effect.map((error) => error.reason));
      assert.strictEqual(yield* notOurs("ca_fake000004"), "not-ours");
      assert.strictEqual(yield* notOurs("ca_fake000002"), "not-ours");
      yield* composio.disconnect("ca_fake000003");
      yield* composio.disconnect("ca_fake999999");
    }).pipe(Effect.provide(client("env-a")));
    const inB = yield* Effect.gen(function* () {
      const { accounts } = yield* (yield* ComposioClient.ComposioClient).accounts;
      return accounts.map((account) => account.id);
    }).pipe(Effect.provide(client("env-b")));
    assert.deepStrictEqual(inB, ["ca_fake000004"]);
    assert.deepStrictEqual(fake.deleted, ["ca_fake000003"]);
  }).pipe(Effect.provide(services(fake)));
});

it.effect("connects catalog apps only, through one auth config, on Composio's host", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    for (const app of ["supadata", "github", "unknown"]) {
      const error = yield* Effect.flip(composio.connect(app));
      assert.strictEqual(error.reason, "not-connectable");
    }
    const [first] = yield* Effect.all([composio.connect("gmail"), composio.connect("gmail")], {
      concurrency: 2,
    });
    assert.strictEqual(first.url, "https://connect.composio.dev/link/lk_fake");
    assert.strictEqual(fake.requests.filter((r) => r === "POST /auth_configs").length, 1);

    // An unreadable date still bounds the wait; a link elsewhere is refused.
    fake.linkExpiry = "not a date";
    assert.isTrue((yield* composio.connect("gmail")).expiresAt <= 15 * 60 * 1000);
    fake.linkUrl = "http://connect.composio.dev.example.invalid/link";
    assert.strictEqual((yield* Effect.flip(composio.connect("gmail"))).reason, "unavailable");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("never waits forever on a call that hangs", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    fake.hang = true;
    const reading = yield* composio.apps.pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("21 seconds");
    assert.strictEqual((yield* Fiber.join(reading)).reason, "unavailable");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("tells a missing or refused key, a limit and a missing permission apart", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const reason = Effect.flip(composio.accounts).pipe(Effect.map((error) => error.reason));
    fake.key = null;
    assert.strictEqual(yield* reason, "no-key");
    fake.key = `${KEY}-old`;
    const refused = yield* Effect.flip(composio.connect("gmail"));
    assert.strictEqual(refused.reason, "rejected-key");
    assert.notInclude(JSON.stringify(refused), KEY);
    fake.key = KEY;
    fake.failure = { status: 429, code: 0 };
    // The lists serve their last state at the limit; a change says so.
    const limited = yield* Effect.flip(composio.disconnect("ca_fake000001"));
    assert.strictEqual(limited.reason, "limit");
    fake.failure = { status: 403, code: 812 };
    assert.strictEqual(yield* reason, "missing-permission");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("keeps a connection started while the accounts were read", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      yield* composio.apps;
      fake.hang = "GET /connected_accounts";
      const reading = yield* composio.accounts.pipe(Effect.forkChild);
      fake.hang = false;
      yield* composio.connect("gmail");
      yield* TestClock.adjust("21 seconds");
      yield* Fiber.join(reading);
    }).pipe(Effect.provide(client()));
    // Still recorded as pending: the next start goes on with it.
    yield* Effect.gen(function* () {
      const [entry] = yield* (yield* ComposioClient.ComposioClient).pending;
      assert.strictEqual(entry?.accountId, "ca_fake000001");
      assert.strictEqual(entry?.url, fake.linkUrl);
    }).pipe(Effect.provide(client()));
  }).pipe(Effect.provide(services(fake)));
});

it.effect("serves the last state at the limit", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const apps = yield* composio.apps;
    yield* composio.accounts;
    fake.failure = { status: 429, code: 0 };
    yield* TestClock.adjust("25 hours");
    assert.deepStrictEqual(yield* composio.apps, apps);
    assert.strictEqual((yield* composio.accounts).stale, true);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("drops invisible and direction characters from names", () => {
  const fake = new FakeComposio();
  fake.firstName = "Gm\u202eail\u200b\u2066";
  return Effect.gen(function* () {
    const apps = yield* (yield* ComposioClient.ComposioClient).apps;
    assert.strictEqual(apps[0]?.name, "Gmail");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("hands bots an app's tools, read only when Composio says so, never its own", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const tools = yield* (yield* ComposioClient.ComposioClient).tools("gmail");
    assert.deepStrictEqual(
      tools.map((tool) => [tool.name, tool.kind]),
      [
        ["GMAIL_BATCH_DELETE_MESSAGES", "write"],
        ["GMAIL_CREATE_EMAIL_DRAFT", "write"],
        ["GMAIL_FETCH_EMAILS", "read"],
        ["GMAIL_LIST_LABELS", "read"],
        ["GMAIL_SEND_EMAIL", "write"],
        ["GMAIL_UNTAGGED", "write"],
      ],
    );
    assert.include(JSON.stringify(tools[2]?.parameters), "query");
  }).pipe(Effect.provide(layer(fake)));
});

it("reads by the first verb after the app, and writes what adds an effect or makes something", () => {
  const kind = (slug: string, app: string, tags = ["readOnlyHint"]) =>
    ComposioClient.kindOf({ slug, tags }, app);
  for (const [slug, app] of [
    ["GMAIL_LIST_LABELS", "gmail"],
    ["GOOGLEDRIVE_DOWNLOAD_FILE", "googledrive"],
    ["NOTION_FETCH_BLOCK_CONTENTS", "notion"],
    ["SLACK_LIST_PENDING_WORKSPACE_INVITE_REQUESTS", "slack"],
    ["MICROSOFT_TEAMS_GET_CHANNEL_MESSAGE_REPLY", "microsoft_teams"],
    ["GMAIL_SETTINGS_SEND_AS_GET", "gmail"],
    ["JIRA_GET_ISSUE_CREATE_METADATA", "jira"],
  ] as const) {
    assert.strictEqual(kind(slug, app), "read", slug);
  }
  for (const [slug, app] of [
    ["GITHUB_GET_REPO_AND_DELETE", "github"],
    ["SUPABASE_GET_SIGNED_OBJECT_HEADERS", "supabase"],
    ["SUPABASE_CREATE_SIGNED_DOWNLOAD_URL", "supabase"],
    ["GMAIL_FORWARD_MESSAGE", "gmail"],
    ["SNOWFLAKE_CORTEX_COMPLETE", "snowflake"],
    ["GITHUB_ACTIONS_DOWNLOAD_ARTIFACT", "github"],
    ["GITHUB_LIST_RUNS_THEN_RETRY", "github"],
    ["CANVAS_EXPORT_CONTENT", "canvas"],
  ] as const) {
    assert.strictEqual(kind(slug, app), "write", slug);
  }
  assert.strictEqual(kind("GMAIL_LIST_LABELS", "gmail", ["readOnlyHint", "updateHint"]), "write");
  assert.strictEqual(kind("GMAIL_LIST_LABELS", "gmail", []), "write");
});

it.effect("runs a tool in a session limited to one app and one account", () => {
  const fake = new FakeComposio();
  fake.accounts.push({
    id: "ca_gmail",
    status: "ACTIVE",
    user_id: "env-a",
    toolkit: { slug: "gmail" },
  });
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const input = {
      accountId: "ca_gmail",
      app: "gmail",
      tool: "GMAIL_LIST_LABELS",
      arguments: {},
      access: "read" as const,
      stillAllowed: Effect.void,
    };
    assert.deepStrictEqual(yield* composio.execute(input), {
      data: { labels: ["INBOX"] },
      failed: false,
    });
    assert.deepStrictEqual(fake.sessions, [
      {
        user_id: "env-a",
        toolkits: { enable: ["gmail"] },
        connected_accounts: { gmail: "ca_gmail" },
        workbench: { enable: false },
        manage_connections: { enable: false },
        search: { enable: false },
        tags: { disable: ["createHint", "updateHint", "destructiveHint"] },
      },
    ]);
    assert.deepStrictEqual(fake.deleted, ["trs_fake"]);

    const reason = (changes: Partial<typeof input>) =>
      Effect.flip(composio.execute({ ...input, ...changes })).pipe(
        Effect.map((error) => error.reason),
      );
    assert.strictEqual(yield* reason({ accountId: "ca_fake000004" }), "not-ours");
    assert.strictEqual(yield* reason({ app: "notion" }), "not-ours");
    assert.strictEqual(yield* reason({ tool: "COMPOSIO_REMOTE_BASH_TOOL" }), "refused");
    assert.strictEqual(fake.sessions.length, 1);

    // Refused by the last check: the session is open by then, and closed without a call.
    const sent = () => fake.requests.filter((request) => request.endsWith("/execute")).length;
    assert.strictEqual(sent(), 1);
    const stillAllowed = Effect.failSync(() => `${fake.sessions.length} sessions`);
    assert.strictEqual(
      yield* Effect.flip(composio.execute({ ...input, stillAllowed })),
      "2 sessions",
    );
    assert.strictEqual(sent(), 1);
    assert.deepStrictEqual(fake.deleted, ["trs_fake", "trs_fake"]);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("sends nothing with a key changed while the last check ran", () => {
  const fake = new FakeComposio();
  fake.accounts.push({
    id: "ca_gmail",
    status: "ACTIVE",
    user_id: "env-a",
    toolkit: { slug: "gmail" },
  });
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const error = yield* Effect.flip(
      composio.execute({
        accountId: "ca_gmail",
        app: "gmail",
        tool: "GMAIL_LIST_LABELS",
        arguments: {},
        access: "read",
        stillAllowed: Effect.orDie(composio.forget),
      }),
    );
    assert.strictEqual(error.reason, "no-key");
    assert.isFalse(fake.requests.some((request) => request.endsWith("/execute")));
  }).pipe(Effect.provide(layer(fake)));
});

const gmail = (): FakeComposio["accounts"][number] => ({
  id: "ca_gmail",
  status: "ACTIVE",
  user_id: "env-a",
  toolkit: { slug: "gmail" },
});
const listLabels = {
  accountId: "ca_gmail",
  app: "gmail",
  tool: "GMAIL_LIST_LABELS",
  arguments: {},
  access: "read" as const,
  stillAllowed: Effect.void,
};
/** As Composio's own command line reads it in its tests: no call was made against a used-up plan. */
const USED_UP = {
  status: 402,
  body: {
    error: {
      code: 5509,
      slug: "Metering_FreeAllowanceExhausted",
      message: "You have reached the free tool call limit for the Hobby plan.",
      status: 402,
    },
  },
};
const now = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  return Option.getOrThrow(yield* Stream.runHead(composio.troubles));
});
const failure = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  return yield* composio.execute(listLabels).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error.reason)),
  );
});

it.effect(
  "pauses once the plan is used up, through a restart, and tries it again sparingly",
  () => {
    const fake = new FakeComposio();
    fake.accounts.push(gmail());
    const executions = () => fake.requests.filter((request) => request.endsWith("/execute")).length;
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const composio = yield* ComposioClient.ComposioClient;
        yield* composio.accounts;
        // Too many calls at once, or an outage, is no used-up plan.
        for (const [status, reason] of [
          [429, "limit"],
          [500, "unavailable"],
        ] as const) {
          fake.executes = { status, body: { error: { code: 0, status } } };
          assert.strictEqual(yield* failure, reason);
          assert.isNull((yield* now).pause);
        }
        // An empty prepaid balance refuses one tool, not every account.
        fake.executes = { status: 402, body: { error: { code: 5508, status: 402 } } };
        assert.strictEqual(yield* failure, "refused");
        assert.isNull((yield* now).pause);

        yield* TestClock.adjust("1 minute");
        fake.executes = USED_UP;
        assert.strictEqual(yield* failure, "used-up");
        assert.deepStrictEqual((yield* now).pause, { at: 60_000, seen: false });
        assert.isTrue(yield* composio.isPaused);

        // Ten bots at once: nothing leaves, and the message stays the same one.
        fake.requests.length = 0;
        const all = yield* Effect.all(
          Array.from({ length: 10 }, () => failure),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual([...new Set(all)], ["used-up"]);
        assert.deepStrictEqual(fake.requests, []);
        yield* composio.dismissPause(1);
        assert.strictEqual((yield* now).pause?.seen, false);
        yield* composio.dismissPause(60_000);
      }).pipe(Effect.provide(client()));

      yield* Effect.gen(function* () {
        const composio = yield* ComposioClient.ComposioClient;
        assert.deepStrictEqual((yield* now).pause, { at: 60_000, seen: true });
        assert.isTrue(yield* composio.isPaused);
        // A quarter of an hour later one call goes and see, and one only.
        yield* TestClock.adjust("15 minutes");
        const again = yield* Effect.all(
          Array.from({ length: 10 }, () => failure),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual([...new Set(again)], ["used-up"]);
        assert.strictEqual(executions(), 1);
        assert.deepStrictEqual((yield* now).pause, { at: 60_000, seen: true });
        // The plan has calls again: said by the first that works.
        fake.executes = null;
        assert.strictEqual(yield* failure, "used-up");
        yield* TestClock.adjust("15 minutes");
        assert.strictEqual(yield* failure, "ok");
        assert.isNull((yield* now).pause);
        assert.isFalse(yield* composio.isPaused);
      }).pipe(Effect.provide(client()));
    }).pipe(Effect.provide(services(fake)));
  },
);

it.effect("ends a pause no plan can still be in, and one of another key", () => {
  const fake = new FakeComposio();
  fake.accounts.push(gmail());
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    yield* composio.accounts;
    fake.executes = USED_UP;
    yield* failure;
    yield* TestClock.adjust("30 days");
    yield* composio.accounts;
    assert.isNotNull((yield* now).pause);
    yield* TestClock.adjust("1 day");
    yield* composio.accounts;
    assert.isNull((yield* now).pause);

    yield* failure;
    assert.isNotNull((yield* now).pause);
    yield* composio.forget;
    assert.deepStrictEqual(yield* now, { lost: [], pause: null });
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("dates a lost account once, through a restart, until it works again or is gone", () => {
  const fake = new FakeComposio();
  const lost = gmail();
  fake.accounts = [lost];
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      yield* composio.accounts;
      assert.deepStrictEqual((yield* now).lost, []);
      // Composio learns it from the call: the tool fails, then the account is no longer active.
      yield* TestClock.adjust("1 minute");
      fake.executes = { status: 200, body: { data: {}, successful: false, error: "401" } };
      fake.before = (route) => {
        if (route.endsWith("/execute")) lost.status = "EXPIRED";
      };
      assert.deepStrictEqual(yield* composio.execute(listLabels), {
        data: { error: "401", data: {} },
        failed: true,
        accountLost: true,
      });
      fake.before = () => {};
      assert.deepStrictEqual((yield* now).lost, [{ id: "ca_gmail", seenAt: 60_000 }]);
      // From then on nothing is sent.
      fake.requests.length = 0;
      assert.strictEqual(yield* failure, "signed-out");
      assert.isFalse(fake.requests.some((request) => request.endsWith("/execute")));
    }).pipe(Effect.provide(client()));

    yield* Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      yield* TestClock.adjust("1 hour");
      yield* composio.accounts;
      assert.deepStrictEqual((yield* now).lost, [{ id: "ca_gmail", seenAt: 60_000 }]);
      // Out of reach, the last known state stands.
      fake.online = false;
      yield* composio.accounts;
      assert.strictEqual((yield* now).lost.length, 1);
      fake.online = true;
      lost.status = "ACTIVE";
      yield* composio.accounts;
      assert.deepStrictEqual((yield* now).lost, []);
      lost.status = "REVOKED";
      yield* composio.accounts;
      assert.strictEqual((yield* now).lost.length, 1);
      yield* composio.disconnect("ca_gmail");
      assert.deepStrictEqual((yield* now).lost, []);
    }).pipe(Effect.provide(client()));
  }).pipe(Effect.provide(services(fake)));
});
