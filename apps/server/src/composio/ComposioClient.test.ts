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
const account = (status: string, overrides: Record<string, string> = {}) => ({
  ...JSON.parse(recorded("account-initializing")),
  status,
  ...overrides,
});

const KEY = "fake-composio-key";

/** A Composio that answers from the recorded responses, and records what it was asked. */
class FakeComposio {
  online = true;
  key: string | null = KEY;
  status = "INITIALIZING";
  authConfigs: Array<string> = [];
  requests: Array<string> = [];
  deleted: Array<string> = [];

  readonly client = HttpClient.make((request, url) =>
    Effect.suspend(() => {
      const route = `${request.method} ${url.pathname.replace("/api/v3.1", "")}`;
      this.requests.push(`${route}${url.search}`);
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
      if (request.headers["x-api-key"] !== KEY) {
        return reply(401, JSON.stringify({ error: { code: 801, status: 401 } }));
      }
      if (route === "GET /toolkits") return reply(200, recorded("toolkits"));
      if (route === "GET /connected_accounts") {
        const items = [
          account(this.status),
          account("ACTIVE", { id: "ca_fake000002", toolkit: "github" }),
          account("EXPIRED", { id: "ca_fake000003" }),
        ].map((item) =>
          typeof item.toolkit === "string" ? { ...item, toolkit: { slug: item.toolkit } } : item,
        );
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
      if (route === "POST /connected_accounts/link") return reply(201, recorded("link"));
      if (route === "GET /connected_accounts/ca_fake000001") {
        return reply(200, JSON.stringify(account(this.status)));
      }
      if (route === "DELETE /connected_accounts/ca_fake000001") {
        this.deleted.push("ca_fake000001");
        return reply(200, JSON.stringify({ success: true }));
      }
      return reply(404, recorded("error-not-found"));
    }),
  );

  readonly keys = ComposioKeyStore.ComposioKeyStore.of({
    read: Effect.sync(() => Option.fromNullishOr(this.key)),
    write: () => Effect.void,
    remove: Effect.void,
    keychain: Effect.succeed("none"),
  });
}

const services = (fake: FakeComposio) =>
  ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
    Layer.merge(Layer.succeed(HttpClient.HttpClient, fake.client)),
    Layer.merge(Layer.succeed(ComposioKeyStore.ComposioKeyStore, fake.keys)),
    Layer.merge(
      Layer.succeed(
        ServerEnvironment.ServerEnvironment,
        ServerEnvironment.ServerEnvironment.of({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env-test")),
          getDescriptor: Effect.die("unused"),
        }),
      ),
    ),
  );
const layer = (fake: FakeComposio) => ComposioClient.layer.pipe(Layer.provideMerge(services(fake)));

it.effect("lists the catalog by popularity, without Yunoo's own connections", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    const apps = yield* client.apps;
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

    // Read once a day.
    yield* client.apps;
    assert.strictEqual(fake.requests.filter((r) => r.startsWith("GET /toolkits")).length, 1);
    assert.include(fake.requests[0], "sort_by=usage");
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("keeps the known apps and accounts when Composio is out of reach", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const first = yield* Effect.gen(function* () {
      const client = yield* ComposioClient.ComposioClient;
      return { apps: yield* client.apps, accounts: yield* client.accounts };
    }).pipe(Effect.provide(ComposioClient.layer));
    assert.strictEqual(first.accounts.stale, false);

    fake.online = false;
    yield* TestClock.adjust("25 hours");
    // A new server, offline: what the last one saw.
    const second = yield* Effect.gen(function* () {
      const client = yield* ComposioClient.ComposioClient;
      return { apps: yield* client.apps, accounts: yield* client.accounts };
    }).pipe(Effect.provide(ComposioClient.layer));
    assert.deepStrictEqual(second.apps, first.apps);
    assert.deepStrictEqual(second.accounts, { accounts: first.accounts.accounts, stale: true });
  }).pipe(Effect.provide(services(fake)));
});

it.effect("lists this environment's accounts with their state", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    const { accounts } = yield* client.accounts;
    assert.deepStrictEqual(
      accounts.map((item) => [item.id, item.app, item.status]),
      [
        ["ca_fake000001", "notion", "connecting"],
        ["ca_fake000003", "notion", "expired"],
      ],
    );
    assert.include(
      fake.requests.find((r) => r.startsWith("GET /connected_accounts")),
      "user_ids=env-test",
    );
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("connects through Composio's own app, created once", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    const link = yield* client.connect("notion", "http://127.0.0.1:3773/composio/done");
    assert.strictEqual(link.accountId, "ca_fake000001");
    assert.strictEqual(link.url, "https://connect.composio.dev/link/lk_fake");
    yield* client.connect("notion", "http://127.0.0.1:3773/composio/done");
    assert.strictEqual(fake.requests.filter((r) => r === "POST /auth_configs").length, 1);

    const waiting = yield* client.awaitConnected(link).pipe(Effect.forkChild);
    yield* TestClock.adjust("2 seconds");
    fake.status = "ACTIVE";
    yield* TestClock.adjust("2 seconds");
    const connected = yield* Fiber.join(waiting);
    assert.strictEqual(connected.status, "connected");
    assert.deepStrictEqual(fake.deleted, []);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("deletes a connection left unfinished in the browser", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    const link = { accountId: "ca_fake000001", url: "", expiresAt: 10 * 60 * 1000 };
    const waiting = yield* client.awaitConnected(link).pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("11 minutes");
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "abandoned");
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);

    // A wait the user cancels does the same.
    fake.deleted = [];
    const cancelled = yield* client
      .awaitConnected({ ...link, expiresAt: Number.MAX_SAFE_INTEGER })
      .pipe(Effect.forkChild);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.interrupt(cancelled);
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("names a missing or refused key, and never puts it in an error", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    fake.key = null;
    assert.strictEqual((yield* Effect.flip(client.apps)).reason, "no-key");
    fake.key = `${KEY}-old`;
    const refused = yield* Effect.flip(client.connect("notion", "http://127.0.0.1/"));
    assert.strictEqual(refused.reason, "rejected-key");
    assert.notInclude(JSON.stringify(refused), KEY);
    assert.notInclude(String(refused), KEY);
  }).pipe(Effect.provide(layer(fake)));
});

it.effect("disconnects an account, even one already gone", () => {
  const fake = new FakeComposio();
  return Effect.gen(function* () {
    const client = yield* ComposioClient.ComposioClient;
    yield* client.disconnect("ca_fake000001");
    yield* client.disconnect("ca_fake999999");
    assert.deepStrictEqual(fake.deleted, ["ca_fake000001"]);
  }).pipe(Effect.provide(layer(fake)));
});
