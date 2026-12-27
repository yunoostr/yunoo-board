// @effect-diagnostics nodeBuiltinImport:off -- what is on trial is a real connection, byte by byte.
import * as NodeNet from "node:net";

import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import { WEBHOOK_MAX_BODY_BYTES } from "../scheduledTasks/WebhookIntake.ts";
import { listenPublicly, PUBLIC_LIMITS, publicAddressOf } from "./publicListener.ts";

const OPEN = "/api/hooks/auto-open/right";

const calls: Array<AutomationHooks.HookRequest> = [];
const layer = Layer.mergeAll(
  Layer.mock(AutomationHooks.AutomationHooks)({
    takesFromInternet: (hookId) => Effect.succeed(hookId !== "auto-off"),
    deliver: (request) =>
      Effect.sync(() => {
        calls.push(request);
        if (request.bodyText === "many") return "rate_limited";
        return request.bodyText === "off" ? "disabled" : "accepted";
      }),
  }),
  Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE automation_hooks (hook_id TEXT, token TEXT, is_public INTEGER)`;
      for (const [id, isPublic] of [
        ["auto-open", 1],
        ["auto-other", 1],
        ["auto-off", 1],
        ["auto-private", 0],
      ] as const) {
        yield* sql`INSERT INTO automation_hooks VALUES (${id}, 'right', ${isPublic})`;
      }
    }),
  ).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" }))),
  NodePlatformCrypto.layerDigest,
);

/** Sends `bytes` as they are, and gives all that came back once the server closed. */
const exchange = (port: number, bytes: string, onSent = () => {}) =>
  Effect.callback<string>((resume) => {
    let heard = "";
    const socket = NodeNet.connect(port, "127.0.0.1", () => {
      if (bytes !== "") socket.write(bytes);
      onSent();
    });
    socket.setEncoding("utf8");
    socket.on("data", (text) => (heard += text));
    socket.on("error", () => {});
    socket.on("close", () => resume(Effect.succeed(heard)));
    return Effect.sync(() => socket.destroy());
  });
/** Starts an exchange that is not to end yet, once it is connected. */
const begin = Effect.fnUntraced(function* (port: number, bytes: string) {
  const sent = yield* Deferred.make<void>();
  const answer = yield* Effect.forkChild(
    exchange(port, bytes, () => Deferred.doneUnsafe(sent, Effect.void)),
  );
  yield* Deferred.await(sent);
  return answer;
});
const statusOf = (answer: string) => Number(answer.split(" ")[1]);
/** An answer without what changes from one second to the next. */
const undated = (answer: string) => answer.replace(/\r\ndate: [^\r]*/i, "");
const request = (line: string, headers: ReadonlyArray<string> = [], body = "") =>
  [`${line} HTTP/1.1`, "Host: box.tail1234.ts.net", ...headers, "", body].join("\r\n");
const post = (path: string, body: string) =>
  request(`POST ${path}`, [`Content-Length: ${body.length}`], body);
/** A call whose body never comes. */
const stalled = (path: string) => request(`POST ${path}`, ["Content-Length: 10"], "a");

describe("the server the Internet reaches", () => {
  it.live("knows the addresses open to it, and answers the same for anything else", () =>
    Effect.gen(function* () {
      const port = yield* listenPublicly(PUBLIC_LIMITS);
      calls.length = 0;
      const called = yield* exchange(port, post(`${OPEN}?from=stripe`, "hello"));
      assert.strictEqual(statusOf(called), 202);
      assert.lengthOf(calls, 1);
      assert.deepInclude(calls[0], {
        hookId: "auto-open",
        token: "right",
        query: "from=stripe",
        bodyText: "hello",
        isFromInternet: true,
      });

      const nothing = undated(yield* exchange(port, post("/api/hooks/auto-none/right", "hello")));
      assert.strictEqual(statusOf(nothing), 404);
      const lines = [
        "/",
        "/ws",
        "/mcp",
        "/api",
        "/api/hooks",
        "/api/hooks/",
        "/api/hooks/auto-open",
        "/api/hooks/auto-open/",
        "/api/hooks/auto-open/wrong",
        "/api/hooks/auto-private/right",
        "/api/auth/session",
        "/.well-known/yunoo/environment",
        "/assets/index.js",
        // The same places, written to be read as an open address.
        "//api/hooks/auto-open/right",
        "/api//hooks/auto-open/right",
        "/api/hooks/auto-open/right/",
        "/api/hooks/auto-open/right/../../../ws",
        "/api/hooks/../../ws",
        "/api/hooks/..%2f..%2fws",
        "/api/hooks/%2e%2e/%2e%2e",
        "/api/hooks/auto-open%2fright/x",
        "/api/hooks\\..\\..\\ws",
        "/%61pi/hooks/auto-open/right",
        "/API/HOOKS/auto-open/right",
        "/api/hooks/auto-open/right%00",
        "/api/hooks/auto-open/%",
        "/ws?/api/hooks/auto-open/right",
        "http://127.0.0.1/ws",
        "http://127.0.0.1/api/hooks/auto-private/right",
      ];
      const answers = yield* Effect.forEach(lines, (path) => exchange(port, post(path, "hello")), {
        concurrency: 8,
      });
      answers.forEach((answer, index) =>
        assert.strictEqual(undated(answer), nothing, lines[index]),
      );
      for (const method of ["DELETE", "OPTIONS", "PROPFIND"]) {
        assert.strictEqual(
          undated(yield* exchange(port, request(`${method} ${OPEN}`))),
          nothing,
          method,
        );
      }
      assert.strictEqual(statusOf(yield* exchange(port, request(`HEAD ${OPEN}`))), 404);
      const upgrade = ["Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13"];
      for (const path of ["/ws", OPEN]) {
        const answer = yield* exchange(
          port,
          request(`GET ${path}`, [...upgrade, "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="]),
        );
        assert.strictEqual(statusOf(answer), 404, `upgrade ${path}`);
      }
      assert.lengthOf(calls, 1);
      // An automation turned off by hand is closed too.
      assert.strictEqual(undated(yield* exchange(port, post(OPEN, "off"))), nothing);
      // The one other spelling HTTP gives an address: with its host.
      const full = yield* exchange(port, post(`http://box.tail1234.ts.net${OPEN}`, "hello"));
      assert.strictEqual(statusOf(full), 202);
      assert.lengthOf(calls, 3);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it("reads an address as it is written, or not at all", () => {
    assert.deepStrictEqual(publicAddressOf("GET", "/api/hooks/a%3Ab/c?d=/e"), {
      hookId: "a:b",
      token: "c",
    });
    assert.isUndefined(publicAddressOf("GET", "*"));
    assert.isUndefined(publicAddressOf("GET", "/api/hooks/a/b#c"));
  });

  it.live("cuts off whoever says nothing, or not all, and gives its place to the next", () =>
    Effect.gen(function* () {
      const port = yield* listenPublicly({
        connections: 3,
        callsPerAddress: 16,
        headersWithinMs: 700,
        requestWithinMs: 1_200,
      });
      const silent = [
        yield* begin(port, ""),
        yield* begin(port, `POST ${OPEN} HTTP/1.1\r\nHost: a`),
        yield* begin(port, stalled(OPEN)),
      ];
      // All the places are taken: one more is not even answered.
      assert.strictEqual(yield* exchange(port, post(OPEN, "hello")), "");
      yield* Effect.forEach(silent, Fiber.join).pipe(Effect.timeout("8 seconds"));
      assert.strictEqual(statusOf(yield* exchange(port, post(OPEN, "hello"))), 202);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.live("does not wait for the body of a call it turns away", () =>
    Effect.gen(function* () {
      // With one connection, the next call is only answered once the one before let go.
      const port = yield* listenPublicly({ ...PUBLIC_LIMITS, connections: 1 });
      for (const path of ["/ws", "/api/hooks/auto-none/right", "/api/hooks/auto-private/right"]) {
        assert.strictEqual(statusOf(yield* exchange(port, stalled(path))), 404, path);
      }
      assert.strictEqual(statusOf(yield* exchange(port, post(OPEN, "hello"))), 202);
    }).pipe(Effect.scoped, Effect.timeout("5 seconds"), Effect.provide(layer)),
  );

  it.live("says of an address turned off by hand what it says of none, however it is called", () =>
    Effect.gen(function* () {
      const off = "/api/hooks/auto-off/right";
      const full = yield* listenPublicly({ ...PUBLIC_LIMITS, callsPerAddress: 0 });
      const nothing = undated(yield* exchange(full, post("/api/hooks/auto-none/right", "hello")));
      assert.strictEqual(statusOf(nothing), 404);
      assert.strictEqual(statusOf(yield* exchange(full, post(OPEN, "hello"))), 429);
      assert.strictEqual(undated(yield* exchange(full, post(off, "hello"))), nothing);
      const port = yield* listenPublicly(PUBLIC_LIMITS);
      const large = "a".repeat(WEBHOOK_MAX_BODY_BYTES + 1);
      assert.strictEqual(statusOf(yield* exchange(port, post(OPEN, large))), 413);
      assert.strictEqual(undated(yield* exchange(port, post(off, large))), nothing);
      // Too many in a minute, as the automation counts them.
      assert.strictEqual(statusOf(yield* exchange(port, post(OPEN, "many"))), 429);
      assert.strictEqual(undated(yield* exchange(port, post(off, "many"))), nothing);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.live("keeps room for an address while another is called too much at once", () =>
    Effect.gen(function* () {
      const port = yield* listenPublicly({ ...PUBLIC_LIMITS, callsPerAddress: 2 });
      for (let count = 0; count < 2; count++) yield* begin(port, stalled(OPEN));
      // Answered until the two that stall have both been read as far as they go.
      yield* exchange(port, post(OPEN, "hello")).pipe(
        Effect.repeat({ until: (answer) => statusOf(answer) === 429 }),
        Effect.timeout("5 seconds"),
      );
      const other = yield* exchange(port, post("/api/hooks/auto-other/right", "hello"));
      assert.strictEqual(statusOf(other), 202);
      // It never says that an address is busy to who does not have it.
      const wrong = yield* exchange(port, post("/api/hooks/auto-open/wrong", "hello"));
      assert.strictEqual(statusOf(wrong), 404);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
