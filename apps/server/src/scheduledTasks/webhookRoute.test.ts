import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Stream from "effect/Stream";
import * as Etag from "effect/http/Etag";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  EnvironmentHttpApi,
  type ManagedPolicyDocument,
  ScheduledTaskWebhookDeliveryId,
  ScheduledTaskError,
} from "@yunoo/contracts";
import {
  ScheduledTaskService,
  type WebhookTriggerRequest,
  type WebhookTriggerResult,
} from "./ScheduledTaskService.ts";
import { layerKnownAddresses } from "./testing/knownAddresses.ts";
import { WEBHOOK_MAX_BODY_BYTES } from "./WebhookIntake.ts";
import * as WebhookRoute from "./webhookRoute.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Workflows from "../workflows/Workflows.ts";

class WebhookTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.webhooks) {}

const workflowDeliveries: Array<Parameters<Workflows.Workflows["Service"]["deliver"]>[0]> = [];
const slowDelivery = { wait: Effect.void as Effect.Effect<void> };
const hooks = Layer.mock(Workflows.Workflows)({
  deliver: (delivery) =>
    Effect.suspend(() => (delivery.token === "slow" ? slowDelivery.wait : Effect.void)).pipe(
      Effect.map(() => {
        workflowDeliveries.push(delivery);
        return ["tok", "slow"].includes(delivery.token)
          ? Option.some({ runId: "run-1" })
          : Option.none();
      }),
      Effect.filterOrFail(
        () => delivery.token !== "stopping",
        () => new Workflows.WorkflowsStoppingError(),
      ),
      Effect.filterOrFail(
        () => delivery.token !== "busy",
        () => new Workflows.WorkflowHookBusyError({ hook: "push" }),
      ),
    ),
});

const layerFor = (
  trigger: (
    request: WebhookTriggerRequest,
  ) => Effect.Effect<WebhookTriggerResult, ScheduledTaskError>,
  policy?: ManagedPolicyDocument,
) =>
  HttpApiBuilder.layer(WebhookTestApi).pipe(
    Layer.provide(WebhookRoute.layer),
    Layer.provide(
      layerKnownAddresses([
        ...["tok", "slow", "busy", "stopping"].map((token) => ({
          hookId: "wf-inbound.push",
          token,
        })),
        { hookId: "id", token: "tok" },
      ]),
    ),
    Layer.provide(Layer.mock(ScheduledTaskService)({ triggerWebhook: trigger })),
    Layer.provide([hooks, ManagedPolicy.layerTest(policy)]),
  );

const handlerFor = (...args: Parameters<typeof layerFor>) =>
  HttpRouter.toWebHandler(
    layerFor(...args).pipe(
      Layer.provide(
        HttpPlatform.layer.pipe(
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(Etag.layerWeak),
        ),
      ),
      Layer.provide(NodeServices.layer),
    ),
    { disableLogger: true },
  );

const post = (
  path: string,
  body: string | Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) => new Request(`http://env.local${path}`, { method: "POST", body, headers });

/** A request that its sender, or a server that stops, can cut short. */
const cutShort = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: string | ReadableStream<Uint8Array>,
) => {
  const controller = new AbortController();
  const answer = handler(
    new Request(`http://env.local${path}`, {
      method: "POST",
      body,
      signal: controller.signal,
      // Node's fetch needs duplex for streamed bodies.
      duplex: "half",
    }),
  );
  return { answer, abort: () => controller.abort() };
};

describe("webhook route", () => {
  it.live("a workflow's hook starts a run and never reaches the scheduled tasks", () =>
    Effect.gen(function* () {
      let tasks = 0;
      const { handler, dispose } = handlerFor(() => {
        tasks += 1;
        return Effect.succeed({ _tag: "not_found" });
      });
      const send = (token: string) =>
        Effect.promise(() =>
          handler(post(`/api/hooks/wf-inbound.push/${token}?a=1`, "hello", { "X-Delivery": "d1" })),
        );
      const accepted = yield* send("tok");
      expect(accepted.status).toBe(202);
      expect(yield* Effect.promise(() => accepted.json())).toEqual({ runId: "run-1" });
      expect((yield* send("wrong")).status).toBe(404);
      const busy = yield* send("busy");
      expect([busy.status, busy.headers.get("retry-after")]).toEqual([429, "60"]);
      expect(yield* Effect.promise(() => busy.json())).toEqual({ error: "rate_limited" });
      expect(tasks).toBe(0);
      expect(workflowDeliveries[0]).toMatchObject({
        hookId: "wf-inbound.push",
        request: { method: "POST", query: "a=1", body: "hello", headers: { "x-delivery": "d1" } },
      });
      yield* Effect.promise(dispose);
    }),
  );

  it.live("a request cut short once its run is being stored still says that it started", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const stored = yield* Deferred.make<void>();
      const triggering = yield* Deferred.make<void>();
      const { handler, dispose } = handlerFor(() =>
        Effect.andThen(Deferred.succeed(triggering, undefined), Effect.never),
      );
      const cut = (path: string, body: string | ReadableStream<Uint8Array>) => {
        const sent = cutShort(handler, path, body);
        return Effect.map(Effect.forkChild(Effect.promise(() => sent.answer)), (answer) => ({
          answer,
          abort: Effect.sync(sent.abort),
        }));
      };
      slowDelivery.wait = Effect.andThen(
        Deferred.succeed(reached, undefined),
        Deferred.await(stored),
      );
      const starting = yield* cut("/api/hooks/wf-inbound.push/slow", "hello");
      yield* Deferred.await(reached);
      yield* starting.abort;
      yield* Deferred.succeed(stored, undefined);
      expect((yield* Fiber.join(starting.answer)).status).toBe(202);

      // One still sending its body, or starting a scheduled task, holds up nothing.
      const before = workflowDeliveries.length;
      const reading = yield* Deferred.make<void>();
      const endless = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(1));
          Deferred.doneUnsafe(reading, Effect.void);
          return new Promise(() => {});
        },
      });
      const sending = yield* cut("/api/hooks/wf-inbound.push/slow", endless);
      yield* Deferred.await(reading);
      yield* sending.abort;
      expect((yield* Fiber.join(sending.answer)).status).toBeGreaterThanOrEqual(499);
      expect(workflowDeliveries).toHaveLength(before);
      const task = yield* cut("/api/hooks/id/tok", "{}");
      yield* Deferred.await(triggering);
      yield* task.abort;
      expect((yield* Fiber.join(task.answer)).status).toBeGreaterThanOrEqual(499);
      yield* Effect.promise(dispose);
    }).pipe(Effect.timeout("5 seconds")),
  );

  it.live("a workflow's delivery turned away by a stop may be sent again", () =>
    Effect.gen(function* () {
      const { handler, dispose } = handlerFor(() => Effect.succeed({ _tag: "not_found" }));
      const answer = yield* Effect.promise(() =>
        handler(post("/api/hooks/wf-inbound.push/stopping", "hello")),
      );
      expect([answer.status, answer.headers.get("retry-after")]).toEqual([503, "60"]);
      yield* Effect.promise(dispose);
    }),
  );

  it.effect("reads over a real connection what a known address is sent, and only that", () =>
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const send = (path: string, size: number, sized = true) => {
        const body = new Uint8Array(size).fill(120);
        return client
          .execute(
            HttpClientRequest.post(path).pipe(
              sized
                ? HttpClientRequest.bodyUint8Array(body)
                : HttpClientRequest.bodyStream(Stream.make(body)),
            ),
          )
          .pipe(Effect.map(({ status }) => status));
      };
      const known = "/api/hooks/wf-inbound.push/tok";
      const before = workflowDeliveries.length;
      expect(yield* send(known, 300_000)).toBe(202);
      expect(yield* send(known, 300_000, false)).toBe(202);
      expect(yield* send(known, 0)).toBe(202);
      expect(workflowDeliveries.slice(before).map(({ request }) => request.body.length)).toEqual([
        300_000, 300_000, 0,
      ]);
      expect(yield* send(known, WEBHOOK_MAX_BODY_BYTES + 1, false)).toBe(413);
      expect(yield* send("/api/hooks/wf-inbound.push/wrong", 300_000)).toBe(404);
      expect(yield* send("/api/hooks/wf-other.push/tok", 300_000, false)).toBe(404);
      // Some services call an address with GET, which has no body at all.
      const got = yield* client.get(`${known}?a=1`);
      expect([got.status, workflowDeliveries.at(-1)?.request]).toMatchObject([
        202,
        { method: "GET", query: "a=1", body: "" },
      ]);
      // The connections it turned away hold up none that comes after.
      expect(yield* send(known, 1)).toBe(202);
    }).pipe(
      Effect.provide(
        HttpRouter.serve(
          layerFor(() => Effect.succeed({ _tag: "not_found" })),
          { disableListenLog: true, disableLogger: true },
        ).pipe(Layer.provideMerge(NodeHttpServer.layerTest)),
      ),
    ),
  );

  it("keeps a browser's session cookie out of the request a task reads", async () => {
    const received: Array<WebhookTriggerRequest> = [];
    const { handler, dispose } = handlerFor((request) => {
      received.push(request);
      return Effect.succeed({
        _tag: "accepted",
        deliveryId: ScheduledTaskWebhookDeliveryId.make("delivery:1"),
        outcome: "accepted",
      });
    });
    try {
      const response = await handler(
        new Request("http://env.local/api/hooks/id/tok", {
          headers: { Cookie: "yunoo_session=session-secret", "x-github-event": "push" },
        }),
      );
      expect(response.status).toBe(202);
      expect(received[0]?.headers).not.toHaveProperty("cookie");
      expect(received[0]?.headers["x-github-event"]).toBe("push");
    } finally {
      await dispose();
    }
  });

  it("accepts a request a task skips for its age, so its service neither retries nor leaves", async () => {
    const { handler, dispose } = handlerFor(() => Effect.succeed({ _tag: "expired" }));
    try {
      const answer = await handler(post("/api/hooks/id/tok", "{}"));
      expect([answer.status, await answer.json()]).toEqual([202, { skipped: "delivery_too_old" }]);
    } finally {
      await dispose();
    }
  });

  it("starts nothing where an organization forbids webhooks", async () => {
    let calls = 0;
    const before = workflowDeliveries.length;
    const { handler, dispose } = handlerFor(
      () => {
        calls += 1;
        return Effect.succeed({ _tag: "not_found" });
      },
      { schemaVersion: 1, organization: "Acme", limits: { webhookTasks: false } },
    );
    try {
      for (const path of ["/api/hooks/wf-inbound.push/tok", "/api/hooks/id/tok"]) {
        const answer = await handler(post(path, "{}"));
        expect([answer.status, await answer.json()]).toEqual([403, { error: "blocked_by_policy" }]);
      }
      expect([calls, workflowDeliveries.length]).toEqual([0, before]);
    } finally {
      await dispose();
    }
  });

  it("rejects oversized bodies and malformed paths before reaching the service", async () => {
    let calls = 0;
    const { handler, dispose } = handlerFor(() => {
      calls += 1;
      return Effect.succeed({ _tag: "not_found" });
    });
    try {
      const big = new Uint8Array(WEBHOOK_MAX_BODY_BYTES + 1);
      expect((await handler(post("/api/hooks/id/tok", big))).status).toBe(413);
      // An address nobody has reads the same whatever is sent to it.
      const unknown = await handler(post("/api/hooks/id/wrong", big));
      expect([unknown.status, await unknown.json()]).toEqual([404, { error: "hook_not_found" }]);
      expect((await handler(post("/api/hooks/id", "{}"))).status).toBe(404);
      expect((await handler(post("/api/hooks/id/tok/extra", "{}"))).status).toBe(404);
      expect((await handler(post("/api/hooks/%E0/tok", "{}"))).status).toBe(404);
      const chunked = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let sent = 0; sent <= WEBHOOK_MAX_BODY_BYTES; sent += 64 * 1024) {
            controller.enqueue(new Uint8Array(64 * 1024));
          }
          controller.close();
        },
      });
      const streamed = await handler(
        new Request("http://env.local/api/hooks/id/tok", {
          method: "POST",
          body: chunked,
          // Node's fetch needs duplex for streamed bodies.
          duplex: "half",
        }),
      );
      expect(streamed.status).toBe(413);
      expect(calls).toBe(0);
    } finally {
      await dispose();
    }
  });
});
