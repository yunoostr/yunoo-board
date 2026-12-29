import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the recorded Composio responses.
import * as NodeFS from "node:fs";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComposioClient from "./ComposioClient.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

// Responses recorded from a test project on 23 December 2026, ids and links replaced.
const recorded = (name: string) =>
  NodeFS.readFileSync(new URL(`./testdata/${name}.json`, import.meta.url), "utf8");

const KEY = "fake-composio-key";

interface RemoteAccount {
  readonly id: string;
  status: string;
  readonly user_id: string;
  readonly toolkit: { readonly slug: string };
}

/** A Composio that answers from the recorded responses, and records what it was asked. */
class FakeComposio {
  online = true;
  key: string | null = KEY;
  /** Answer every call with this HTTP status and Composio code. */
  failure: { readonly status: number; readonly code: number } | null = null;
  /** Calls that never answer: all of them, or those whose route starts with this. */
  hang: boolean | string = false;
  /** A name Composio would send for the first app. */
  firstName: string | null = null;
  linkExpiry: string = JSON.parse(recorded("link")).expires_at;
  linkUrl: string = JSON.parse(recorded("link")).redirect_url;
  authConfigs: Array<string> = [];
  requests: Array<string> = [];
  deleted: Array<string> = [];
  sessions: Array<object> = [];
  accounts: Array<RemoteAccount> = [
    { id: "ca_fake000001", status: "INITIALIZING", user_id: "env-a", toolkit: { slug: "notion" } },
    { id: "ca_fake000002", status: "ACTIVE", user_id: "env-a", toolkit: { slug: "github" } },
    { id: "ca_fake000003", status: "EXPIRED", user_id: "env-a", toolkit: { slug: "notion" } },
    { id: "ca_fake000004", status: "ACTIVE", user_id: "env-b", toolkit: { slug: "gmail" } },
  ];

  account(id: string) {
    const remote = this.accounts.find((account) => account.id === id);
    return remote && { ...JSON.parse(recorded("account-initializing")), ...remote };
  }

  readonly client = HttpClient.make((request, url) =>
    Effect.suspend(() => {
      const route = `${request.method} ${url.pathname.replace("/api/v3.1", "")}`;
      this.requests.push(`${route}${url.search}`);
      if (this.hang === true || (typeof this.hang === "string" && route.startsWith(this.hang))) {
        return Effect.never;
      }
      if (!this.online) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request }),
          }),
        );
      }
      const reply = (status: number, body: string) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(body, { status, headers: { "content-type": "application/json" } }),
          ),
        );
      const error = (status: number, code: number) =>
        reply(status, JSON.stringify({ error: { code, status } }));
      if (request.headers["x-api-key"] !== KEY) return error(401, 801);
      if (this.failure) return error(this.failure.status, this.failure.code);
      if (route === "GET /toolkits") {
        const toolkits = JSON.parse(recorded("toolkits"));
        if (this.firstName !== null) toolkits.items[0].name = this.firstName;
        return reply(200, JSON.stringify(toolkits));
      }
      if (route === "GET /connected_accounts") {
        const users = url.searchParams.get("user_ids")?.split(",") ?? [];
        const items = this.accounts
          .filter((account) => users.includes(account.user_id))
          .map((account) => this.account(account.id));
        return reply(200, JSON.stringify({ items, next_cursor: null }));
      }
      if (route === "GET /auth_configs") {
        const items = this.authConfigs.map((id) => ({ id, is_composio_managed: true }));
        return reply(200, JSON.stringify({ items, next_cursor: null }));
      }
      if (route === "POST /auth_configs") {
        this.authConfigs.push("ac_fake000001");
        return reply(201, recorded("auth-config-created"));
      }
      if (route === "POST /connected_accounts/link") {
        const body = JSON.parse(recorded("link"));
        return reply(
          201,
          JSON.stringify({ ...body, expires_at: this.linkExpiry, redirect_url: this.linkUrl }),
        );
      }
      if (route === "GET /tools") {
        const recordedTools = JSON.parse(recorded("tools-gmail"));
        // Not from the recording: one of Composio's own tools, and one with no clear tag.
        recordedTools.items.push(
          { ...recordedTools.items[0], slug: "COMPOSIO_REMOTE_BASH_TOOL", tags: ["readOnlyHint"] },
          { ...recordedTools.items[0], slug: "GMAIL_UNTAGGED", tags: ["important"] },
        );
        return reply(200, JSON.stringify(recordedTools));
      }
      if (route === "POST /tool_router/session") {
        const raw = "body" in request.body ? request.body.body : undefined;
        if (raw instanceof Uint8Array)
          this.sessions.push(JSON.parse(new TextDecoder().decode(raw)));
        return reply(201, JSON.stringify({ session_id: "trs_fake" }));
      }
      if (route === "POST /tool_router/session/trs_fake/execute") {
        // Reconstructed from Composio's documentation: no recording of a successful call yet.
        return reply(
          200,
          JSON.stringify({ data: { labels: ["INBOX"] }, successful: true, error: null }),
        );
      }
      if (route === "DELETE /tool_router/session/trs_fake") {
        this.deleted.push("trs_fake");
        return reply(200, JSON.stringify({ session_id: "trs_fake", deleted: true }));
      }
      const match = /^(GET|DELETE) \/connected_accounts\/(.+)$/.exec(route);
      const found = match ? this.account(decodeURIComponent(match[2] ?? "")) : undefined;
      if (match && found) {
        if (match[1] === "GET") return reply(200, JSON.stringify(found));
        this.deleted.push(found.id);
        this.accounts = this.accounts.filter((account) => account.id !== found.id);
        return reply(200, JSON.stringify({ success: true }));
      }
      return reply(404, recorded("error-not-found"));
    }),
  );

  readonly keys = ComposioKeyStore.ComposioKeyStore.of({
    read: Effect.sync(() => Option.fromNullishOr(this.key)),
    write: () => Effect.void,
    remove: Effect.void,
  });
}

const environment = (id: string) =>
  Layer.succeed(
    ServerEnvironment.ServerEnvironment,
    ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(EnvironmentId.make(id)),
      getDescriptor: Effect.die("unused"),
    }),
  );

const services = (fake: FakeComposio) =>
  ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-" }).pipe(
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.merge(Layer.succeed(HttpClient.HttpClient, fake.client)),
    Layer.merge(Layer.succeed(ComposioKeyStore.ComposioKeyStore, fake.keys)),
  );
/** A client for environment `id`, over shared services: one data directory, one Composio. */
const client = (id = "env-a") => ComposioClient.layer.pipe(Layer.provide(environment(id)));
const layer = (fake: FakeComposio) => client().pipe(Layer.provideMerge(services(fake)));
const link = (accountId: string, expiresAt: number): ComposioClient.ComposioLink => ({
  accountId,
  url: "",
  expiresAt,
});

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
    for (const app of ["twitter", "supadata", "github", "unknown"]) {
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

it.effect("follows a connection, and keeps one connected at the last moment", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const waiting = yield* composio
      .awaitConnected(link("ca_fake000001", 10 * 60 * 1000))
      .pipe(Effect.forkChild);
    yield* TestClock.adjust("9 minutes");
    fake.accounts[0]!.status = "ACTIVE";
    yield* TestClock.adjust("2 minutes");
    assert.strictEqual((yield* Fiber.join(waiting)).status, "connected");

    // Cancelled once connected: kept.
    const cancelled = yield* composio
      .awaitConnected(link("ca_fake000001", Number.MAX_SAFE_INTEGER))
      .pipe(Effect.forkChild);
    yield* Fiber.interrupt(cancelled);
    assert.deepStrictEqual(fake.deleted, []);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("deletes a connection left unfinished or cancelled", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const waiting = yield* composio
      .awaitConnected(link("ca_fake000001", 10 * 60 * 1000))
      .pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("11 minutes");
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "abandoned");
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);

    fake.accounts.push({
      id: "ca_fake000005",
      status: "INITIATED",
      user_id: "env-a",
      toolkit: { slug: "gmail" },
    });
    const cancelled = yield* composio
      .awaitConnected(link("ca_fake000005", Number.MAX_SAFE_INTEGER))
      .pipe(Effect.forkChild);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.interrupt(cancelled);
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001", "ca_fake000005"]);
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

it.effect("cleans up, after a restart, a connection a stopped server left pending", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* (yield* ComposioClient.ComposioClient).connect("gmail");
    }).pipe(Effect.provide(client()));
    yield* Effect.gen(function* () {
      yield* ComposioClient.ComposioClient;
      yield* TestClock.adjust("16 minutes");
      assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
    }).pipe(Effect.provide(client()));
  }).pipe(Effect.provide(services(fake)));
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
    // Still recorded as pending: the next start cleans it up.
    yield* Effect.gen(function* () {
      yield* ComposioClient.ComposioClient;
      yield* TestClock.adjust("16 minutes");
      assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
    }).pipe(Effect.provide(client()));
  }).pipe(Effect.provide(services(fake)));
});

it.effect("forgets a pending connection only once Composio answered", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* (yield* ComposioClient.ComposioClient).connect("gmail");
    }).pipe(Effect.provide(client()));
    fake.online = false;
    yield* Effect.gen(function* () {
      yield* ComposioClient.ComposioClient;
      yield* TestClock.adjust("16 minutes");
    }).pipe(Effect.provide(client()));
    assert.deepStrictEqual(fake.deleted, []);
    fake.online = true;
    yield* Effect.gen(function* () {
      yield* ComposioClient.ComposioClient;
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
    }).pipe(Effect.provide(client()));
  }).pipe(Effect.provide(services(fake)));
});

it.effect("goes on waiting through a failed read, and serves the last state at the limit", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    const apps = yield* composio.apps;
    const waiting = yield* composio
      .awaitConnected(link("ca_fake000001", 10 * 60 * 1000))
      .pipe(Effect.forkChild);
    fake.online = false;
    yield* TestClock.adjust("1 minute");
    fake.online = true;
    fake.accounts[0]!.status = "ACTIVE";
    yield* TestClock.adjust("2 seconds");
    assert.strictEqual((yield* Fiber.join(waiting)).status, "connected");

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

it.effect("retries a failed cleanup later, and gives up once the key is gone for days", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const composio = yield* ComposioClient.ComposioClient;
    yield* composio.connect("gmail");
    fake.online = false;
    yield* TestClock.adjust("20 minutes");
    assert.deepStrictEqual(fake.deleted, []);
    // Back online: the same server cleans it up at its next look.
    fake.online = true;
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);

    fake.accounts.push({
      id: "ca_fake000001",
      status: "INITIALIZING",
      user_id: "env-a",
      toolkit: { slug: "notion" },
    });
    yield* composio.connect("gmail");
    fake.key = null;
    yield* TestClock.adjust("4 days");
    fake.key = KEY;
    yield* TestClock.adjust("2 minutes");
    // Forgotten while the key was gone: nothing more is deleted.
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
  }).pipe(Effect.provide(layer(fake)));
});
