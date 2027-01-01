// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no createHmac.
import * as NodeCrypto from "node:crypto";

import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  type ManagedPolicyDocument,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ScheduledTaskUpsertInput,
  SecretRequestError,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import { secretMask } from "@yunoo/shared/secretMask";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import { scheduledTaskLayer } from "./testing/scheduledTaskLayer.ts";
import { WITHHELD } from "./webhookUrlToken.ts";

const decodeUpsertInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);

const waitForSpan = <A, E, R>(work: Effect.Effect<A, E, R>, name: string) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<void>();
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (...args) => {
          end(...args);
          if (span.name === name) Deferred.doneUnsafe(done, Effect.void);
        };
        return span;
      },
    });
    const result = yield* work.pipe(Effect.withTracer(tracer));
    yield* Deferred.await(done);
    return result;
  });

type LaunchInput = ThreadLaunchService.ThreadLaunchInput;

const webhookTaskInput = (overrides: Record<string, unknown> = {}) =>
  decodeUpsertInput({
    id: "scheduled-task:hook",
    title: "Review PRs",
    prompt: "Review this PR: {{body.pull_request.url}}",
    enabled: true,
    schedule: { type: "webhook" },
    projectId: "project-webhook",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    ...overrides,
  });

const pullRequestBody = new TextEncoder().encode(
  JSON.stringify({ pull_request: { url: "https://github.com/org/repo/pull/45" } }),
);

const requestFor = (
  task: { readonly id: string; readonly webhook?: { readonly path: string } | undefined },
  overrides: Partial<ScheduledTaskService.WebhookTriggerRequest> = {},
): ScheduledTaskService.WebhookTriggerRequest => ({
  hookId: task.id,
  token: task.webhook?.path.split("/").at(-1) ?? "",
  method: "POST",
  path: `/api/hooks/${task.id}`,
  query: "",
  headers: { "content-type": "application/json" },
  body: pullRequestBody,
  bodyText: new TextDecoder().decode(pullRequestBody),
  ...overrides,
});

const withService = <A, E>(
  body: (input: {
    readonly service: ScheduledTaskService.ScheduledTaskService["Service"];
    readonly launches: Queue.Queue<LaunchInput>;
    readonly sql: SqlClient.SqlClient;
    readonly secretsByRef: Map<string, string>;
  }) => Effect.Effect<A, E, never>,
  options: {
    readonly onFrame?: () => void;
    readonly frameGate?: {
      readonly started: Deferred.Deferred<void>;
      readonly release: Deferred.Deferred<void>;
      /** Prompts filled in before the one it holds. */
      after?: number;
    };
    readonly isProtected?: true;
    readonly completedLaunches?: Set<string>;
    readonly failLaunches?: {
      remaining: number;
      readonly saying?: string;
      readonly error?: Error;
    };
    readonly gate?: Deferred.Deferred<void>;
    readonly gateForTask?: (input: LaunchInput) => Deferred.Deferred<void> | undefined;
    readonly sql?: SqlClient.SqlClient;
    readonly workers?: Map<string, Effect.Effect<void>>;
    readonly policy?: ManagedPolicyDocument;
    readonly secrets?: ReadonlyArray<string>;
    readonly onSecretStored?: () => void;
  } = {},
) =>
  Effect.gen(function* () {
    const launches = yield* Queue.unbounded<LaunchInput>();
    const secretsByRef = new Map<string, string>();
    const layerDependencies = Layer.mergeAll(
      NodePlatformCrypto.layerDigest,
      NodePlatformCrypto.layerMac,
      options.frameGate === undefined && options.onFrame === undefined
        ? NodePlatformCrypto.layer
        : Layer.effect(
            SecureRandom.SecureRandom,
            Effect.gen(function* () {
              const crypto = yield* SecureRandom.SecureRandom;
              return {
                ...crypto,
                randomBytes: (size: number) =>
                  Effect.suspend(() => {
                    if (size === 6) options.onFrame?.();
                    return size === 6 &&
                      options.frameGate !== undefined &&
                      (options.frameGate.after = (options.frameGate.after ?? 0) - 1) < 0
                      ? Deferred.succeed(options.frameGate.started, undefined).pipe(
                          Effect.andThen(Deferred.await(options.frameGate.release)),
                          Effect.andThen(crypto.randomBytes(size)),
                        )
                      : crypto.randomBytes(size);
                  }),
              };
            }),
          ).pipe(Layer.provide(NodePlatformCrypto.layer)),
      options.workers === undefined
        ? Scheduler.layer
        : Layer.succeed(Scheduler.Scheduler, {
            register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
              Effect.gen(function* () {
                const context = yield* Effect.context<R>();
                options.workers!.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
              }),
          }),
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        botsWorkspace: () => Effect.succeedNone,
        launch: (input) =>
          Effect.suspend(() => {
            if (options.completedLaunches?.has(input.commandId))
              return Effect.succeed({ threadId: "thread-1", resumed: false } as never);
            options.completedLaunches?.add(input.commandId);
            return Queue.offer(launches, input).pipe(
              Effect.andThen(
                (options.gateForTask?.(input) ?? options.gate)
                  ? Deferred.await((options.gateForTask?.(input) ?? options.gate)!)
                  : Effect.void,
              ),
              Effect.andThen(
                Effect.sync(() => {
                  if (options.failLaunches && options.failLaunches.remaining-- > 0)
                    throw (
                      options.failLaunches.error ??
                      new Error(options.failLaunches.saying ?? "injected start failure")
                    );
                }),
              ),
              Effect.as({ threadId: "thread-1", resumed: false } as never),
            );
          }),
      }),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        namedProjectsRoot: "/projects",
        isScratchProject: () => Effect.succeed(false),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(BotAccount.BotAccount)({
        bound: () => false,
        runsAsOwner: () => false,
        release: () => {},
        launch: () => undefined,
        isOn: Effect.succeed(options.isProtected === true),
      }),
      Layer.mock(SecretRequests.SecretRequests)({
        consume: ({ ref }) => {
          const value = secretsByRef.get(ref);
          secretsByRef.delete(ref);
          return value === undefined
            ? Effect.fail(new SecretRequestError({ reason: "ref_unavailable" }))
            : Effect.succeed(value);
        },
      }),
      ManagedPolicy.layerTest(options.policy),
      Layer.effectDiscard(
        Effect.flatMap(LogMask.LogMask, (logs) =>
          logs.follow(Effect.sync(() => options.onSecretStored?.())),
        ),
      ).pipe(Layer.provideMerge(LogMask.layer)),
      Layer.succeed(KnownSecrets.KnownSecrets, {
        mask: Effect.succeed(KnownSecrets.maskOf(secretMask(options.secrets ?? []))),
      }),
    );
    return yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const sql = yield* SqlClient.SqlClient;
      return yield* body({ service, launches, sql, secretsByRef });
    }).pipe(Effect.provide(Layer.fresh(scheduledTaskLayer.pipe(Layer.provide(layerDependencies)))));
  }).pipe(
    Effect.provide(
      options.sql === undefined
        ? SqlitePersistence.layerMemory
        : Layer.succeed(SqlClient.SqlClient, options.sql),
    ),
  );

it.effect("dispatches exactly the rendered prompt and logs the delivery", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput());
      assert.equal(task.nextRunAt, null);
      assert.isDefined(task.webhook);
      assert.isTrue(task.webhook!.path.startsWith("/api/hooks/scheduled-task%3Ahook/"));
      assert.equal(task.webhook!.url, null);

      const result = yield* service.triggerWebhook(requestFor(task));
      assert.equal(result._tag, "accepted");
      const launched = yield* Queue.take(launches);
      const framed =
        /^Review this PR: <(webhook-data-[0-9a-f]{12})>https:\/\/github\.com\/org\/repo\/pull\/45<\/\1>\n\nText between <\1> and <\/\1> was copied from the webhook request\./;
      const frame = framed.exec(launched.initialMessage?.text ?? "")?.[1];
      assert.isDefined(frame);
      assert.equal(
        launched.commandId,
        `scheduled-task:${task.id}:webhook:${result._tag === "accepted" ? result.deliveryId : ""}`,
      );

      const { deliveries } = yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      });
      assert.equal(deliveries.length, 1);
      assert.equal(deliveries[0]?.outcome, "accepted");
      const { delivery } = yield* service.getWebhookDelivery({
        id: task.id,
        deliveryId: deliveries[0]!.id,
      });
      assert.equal(delivery.body, new TextDecoder().decode(pullRequestBody));
      assert.equal(delivery.renderedPrompt, launched.initialMessage?.text);

      yield* service.triggerWebhook(requestFor(task));
      const next = framed.exec((yield* Queue.take(launches)).initialMessage?.text ?? "")?.[1];
      assert.isDefined(next);
      assert.notEqual(next, frame);
    }),
  ),
);

it.effect("answers not found for a wrong token or unknown hook without logging", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput());
      const wrongToken = yield* service.triggerWebhook(requestFor(task, { token: "nope" }));
      assert.equal(wrongToken._tag, "not_found");
      const unknown = yield* service.triggerWebhook(requestFor(task, { hookId: "missing" }));
      assert.equal(unknown._tag, "not_found");
      assert.equal(
        (yield* service.listWebhookDeliveries({ id: task.id, acceptAnyOutcome: true })).deliveries
          .length,
        0,
      );
    }),
  ),
);

it.effect("rotating the token retires the old URL and saving keeps it", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      const input = yield* webhookTaskInput();
      const { task } = yield* service.upsert(input);
      const saved = yield* service.upsert(yield* webhookTaskInput({ title: "Renamed" }));
      assert.equal(saved.task.webhook?.path, task.webhook?.path);

      const rotated = yield* service.rotateWebhookToken({ id: task.id });
      assert.notEqual(rotated.task.webhook?.path, task.webhook?.path);
      assert.equal((yield* service.triggerWebhook(requestFor(task)))._tag, "not_found");
      assert.equal((yield* service.triggerWebhook(requestFor(rotated.task)))._tag, "accepted");
    }),
  ),
);

it.effect("checks the configured signature and keeps the secret write-only", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: {
            type: "webhook",
            signature: {
              header: "X-Hub-Signature-256",
              encoding: "hex",
              prefix: "sha256=",
              secret: "s3cret-of-a-test-only",
            },
          },
        }),
      );
      assert.deepEqual(task.schedule, {
        type: "webhook",
        signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" },
        maxDeliveryAgeMinutes: null,
      });
      assert.isTrue(task.webhook?.hasSecret);

      const unsigned = yield* service.triggerWebhook(requestFor(task));
      assert.equal(unsigned._tag, "rejected_signature");

      const signature = `sha256=${NodeCrypto.createHmac("sha256", "s3cret-of-a-test-only").update(pullRequestBody).digest("hex")}`;
      const signed = yield* service.triggerWebhook(
        requestFor(task, {
          headers: { "content-type": "application/json", "x-hub-signature-256": signature },
        }),
      );
      assert.equal(signed._tag, "accepted");

      const resaved = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: {
            type: "webhook",
            signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" },
          },
        }),
      );
      assert.isTrue(resaved.task.webhook?.hasSecret);

      const outcomes = (yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      })).deliveries.map((delivery) => [delivery.outcome, delivery.signatureVerified]);
      assert.deepEqual(outcomes.toSorted(), [
        ["accepted", true],
        ["rejected_signature", false],
      ]);
    }),
  ),
);

it.effect("a policy without webhook tasks keeps existing ones but refuses saves and requests", () =>
  withService(({ service, sql }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput());
      const timer = yield* webhookTaskInput({
        id: "scheduled-task:timer",
        schedule: { type: "interval", everyMs: 3_600_000 },
      });
      yield* withService(
        ({ service, launches }) =>
          Effect.gen(function* () {
            const blocked = "Example Corp's policy does not allow webhook tasks.";
            const listed = (yield* service.list()).tasks.find(({ id }) => id === task.id);
            assert.equal(listed?.blockedByPolicy, blocked);
            assert.isTrue(listed?.enabled);

            const refused = yield* service.upsert(yield* webhookTaskInput()).pipe(Effect.flip);
            assert.equal(refused.message, blocked);
            const created = yield* service
              .upsert(yield* webhookTaskInput({ id: "scheduled-task:new-hook" }))
              .pipe(Effect.flip);
            assert.equal(created.message, blocked);

            // Turned off, it can still be edited, but not turned back on.
            yield* service.setEnabled({ id: task.id, enabled: false });
            yield* service.upsert(yield* webhookTaskInput({ enabled: false }));
            const reenabled = yield* service
              .setEnabled({ id: task.id, enabled: true })
              .pipe(Effect.flip);
            assert.equal(reenabled.message, blocked);

            const result = yield* service.triggerWebhook(requestFor(task));
            assert.equal(result._tag, "blocked_by_policy");
            assert.equal(yield* Queue.size(launches), 0);
            assert.equal((yield* sql`SELECT * FROM scheduled_task_webhook_deliveries`).length, 0);

            // Timer tasks are unaffected, including a webhook task switched to a timer.
            assert.isUndefined((yield* service.upsert(timer)).task.blockedByPolicy);
            const switched = yield* service.upsert(
              yield* webhookTaskInput({ schedule: { type: "interval", everyMs: 3_600_000 } }),
            );
            assert.isUndefined(switched.task.blockedByPolicy);
          }),
        {
          sql,
          policy: {
            schemaVersion: 1,
            organization: "Example Corp",
            limits: { webhookTasks: false },
          },
        },
      );
    }),
  ),
);

it.effect("logs but does not run deliveries to a disabled task, and refuses run now", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput({ enabled: false }));
      assert.equal((yield* service.triggerWebhook(requestFor(task)))._tag, "disabled");
      assert.equal(yield* Queue.size(launches), 0);
      const runNow = yield* service.runNow({ id: task.id }).pipe(Effect.flip);
      assert.equal(runNow.message, "Webhook tasks run when their URL receives a request.");
    }),
  ),
);

it.effect("keeps credential headers and query values out of the delivery log", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput({ enabled: false }));
      yield* service.triggerWebhook(
        requestFor(task, {
          query: "page=2&api_key=k",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer sender-token",
            "x-webhook-key": "k",
            "x-github-event": "push",
          },
        }),
      );
      const [summary] = (yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      })).deliveries;
      const { delivery } = yield* service.getWebhookDelivery({
        id: task.id,
        deliveryId: summary!.id,
      });
      assert.equal(delivery.query, "page=2&api_key=[redacted]");
      assert.equal(delivery.headers.authorization, "[redacted]");
      assert.equal(delivery.headers["x-webhook-key"], "[redacted]");
      assert.equal(delivery.headers["x-github-event"], "push");
    }),
  ),
);

const queuedDeliveryCases = [
  {
    change: "paused",
    reason: "The task was paused before this delivery ran.",
    apply: (service: ScheduledTaskService.ScheduledTaskService["Service"], id: string) =>
      service.setEnabled({ id: id as never, enabled: false }),
  },
] as const;

it.effect.each(queuedDeliveryCases)(
  "a delivery queued behind a run does not start once the task is $change",
  ({ reason, apply }) =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const deliveryReleased = yield* Deferred.make<void>();
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (...args) => {
            end(...args);
            if (span.name === "ScheduledTaskService.releaseFailedDelivery") {
              Deferred.doneUnsafe(deliveryReleased, Effect.void);
            }
          };
          return span;
        },
      });
      yield* withService(
        ({ service, launches }) =>
          Effect.gen(function* () {
            const { task } = yield* service.upsert(yield* webhookTaskInput());
            yield* service.triggerWebhook(requestFor(task));
            const queued = yield* service.triggerWebhook(requestFor(task));
            yield* Queue.take(launches);
            yield* apply(service, task.id);
            yield* Deferred.succeed(gate, undefined);
            const deliveryId = queued._tag === "accepted" ? queued.deliveryId : undefined;
            yield* Deferred.await(deliveryReleased);
            const delivery = (yield* service.getWebhookDelivery({
              id: task.id,
              deliveryId: deliveryId!,
            })).delivery;
            assert.equal(delivery.outcome, "dispatch_failed");
            assert.equal(delivery.error, reason);
            assert.equal(yield* Queue.size(launches), 0);
          }),
        { gate },
      ).pipe(Effect.withTracer(tracer));
    }),
);

const githubSignature = (secret: string) =>
  `sha256=${NodeCrypto.createHmac("sha256", secret).update(pullRequestBody).digest("hex")}`;

it.effect("a signature can take the user's secret by ref, which works only once", () =>
  withService(({ service, launches, secretsByRef }) =>
    Effect.gen(function* () {
      secretsByRef.set("secret-ref:00000000000000000000000000000001", "github-secret-of-a-test");
      const githubSchedule = (secretRef: string) => ({
        type: "webhook",
        signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=", secretRef },
      });
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: githubSchedule("secret-ref:00000000000000000000000000000001"),
        }),
      );
      assert.isTrue(task.webhook!.hasSecret);
      const signed = yield* service.triggerWebhook(
        requestFor(task, {
          headers: {
            "content-type": "application/json",
            "x-hub-signature-256": githubSignature("github-secret-of-a-test"),
          },
        }),
      );
      assert.equal(signed._tag, "accepted");
      yield* Queue.take(launches);

      const reused = yield* service
        .upsert(
          yield* webhookTaskInput({
            id: "scheduled-task:other",
            schedule: githubSchedule("secret-ref:00000000000000000000000000000001"),
          }),
        )
        .pipe(Effect.flip);
      assert.include(reused.message, "already used");
    }),
  ),
);

it.effect("refuses a signing secret too short to save, and keeps one saved before", () =>
  withService(({ service, launches, sql, secretsByRef }) =>
    Effect.gen(function* () {
      const save = Effect.fnUntraced(function* (given: {
        readonly secret?: string;
        readonly secretRef?: string;
      }) {
        const signature = { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" };
        return yield* service.upsert(
          yield* webhookTaskInput({
            schedule: { type: "webhook", signature: { ...signature, ...given } },
          }),
        );
      });
      const ref = "secret-ref:00000000000000000000000000000002";
      secretsByRef.set(ref, "whsec_123456789");
      for (const given of [{ secret: "k" }, { secret: "whsec_123456789" }, { secretRef: ref }]) {
        const refused = yield* Effect.flip(save(given));
        assert.include(refused.message, "at least 16 characters");
        assert.notInclude(refused.message, "123456789");
      }
      assert.lengthOf((yield* service.list()).tasks, 0);

      yield* save({ secret: "long-enough-for-a-test" });
      yield* sql`UPDATE automation_tasks SET webhook_secret = 'short'`;
      for (const given of [{}, { secret: "short" }]) {
        const { task } = yield* save(given);
        const headers = { "x-hub-signature-256": githubSignature("short") };
        const answer = yield* service.triggerWebhook(requestFor(task, { headers }));
        assert.equal(answer._tag, "accepted");
        yield* Queue.take(launches);
      }
    }),
  ),
);

it.effect("dedupes replay keys per task, persists them, and expires them after seven days", () =>
  withService(
    ({ service, launches, sql }) =>
      Effect.gen(function* () {
        const schedule = { type: "webhook", dedupe: { replayKey: "{{headers.delivery-id}}" } };
        const { task } = yield* service.upsert(yield* webhookTaskInput({ schedule }));
        const request = requestFor(task, { headers: { "delivery-id": "A" } });
        const first = yield* service.triggerWebhook(request);
        assert.equal(first._tag === "accepted" && first.outcome, "accepted");
        yield* Queue.take(launches);
        const replay = yield* service.triggerWebhook(request);
        assert.equal(replay._tag === "accepted" && replay.outcome, "duplicate");
        assert.equal(yield* Queue.size(launches), 0);
        const other = yield* service.upsert(
          yield* webhookTaskInput({ id: "scheduled-task:other", schedule }),
        );
        yield* service.triggerWebhook(requestFor(other.task, { headers: request.headers }));
        yield* Queue.take(launches);
        yield* withService(
          ({ service: restarted }) =>
            Effect.gen(function* () {
              const replay = yield* restarted.triggerWebhook(request);
              assert.equal(replay._tag === "accepted" && replay.outcome, "duplicate");
            }),
          { sql, workers: new Map() },
        );
        yield* TestClock.adjust("7 days");
        const expired = yield* service.triggerWebhook(request);
        assert.equal(expired._tag === "accepted" && expired.outcome, "accepted");
        yield* Queue.take(launches);
        assert.include(
          (yield* service.listWebhookDeliveries({
            id: task.id,
            acceptAnyOutcome: true,
          })).deliveries.map((d) => d.outcome),
          "duplicate",
        );
      }),
    { workers: new Map() },
  ),
);

it.effect.each([3])(
  "coalesces %i deliveries into one run with the latest body, headers and query",
  (count) => {
    const workers = new Map<string, Effect.Effect<void>>();
    return withService(
      ({ service, launches }) =>
        Effect.gen(function* () {
          const { task } = yield* service.upsert(
            yield* webhookTaskInput({
              prompt: "{{body.value}} {{headers.version}} {{query.version}}",
              schedule: {
                type: "webhook",
                dedupe: { coalesceKey: "{{body.key}}", coalesceWindowSeconds: 10 },
              },
            }),
          );
          for (let value = 1; value <= count; value++) {
            const bodyText = JSON.stringify({ key: "B", value });
            yield* service.triggerWebhook(
              requestFor(task, {
                bodyText,
                body: new TextEncoder().encode(bodyText),
                headers: { version: String(value) },
                query: `version=${value}`,
              }),
            );
            if (value < count) yield* TestClock.adjust("2 seconds");
          }
          const owner = (yield* service.listWebhookDeliveries({
            id: task.id,
            acceptAnyOutcome: true,
          })).deliveries.find((delivery) => delivery.outcome === "accepted")!;
          assert.isTrue(owner.pendingWindow);
          const beforeDispatch = (yield* service.getWebhookDelivery({
            id: task.id,
            deliveryId: owner.id,
            acceptAnyOutcome: true,
          })).delivery;
          assert.isTrue(beforeDispatch.pendingWindow);
          assert.equal(beforeDispatch.body, JSON.stringify({ key: "B", value: count }));
          assert.equal(beforeDispatch.headers.version, String(count));
          assert.equal(beforeDispatch.query, `version=${count}`);
          assert.equal(
            beforeDispatch.bodyBytes,
            new TextEncoder().encode(beforeDispatch.body).byteLength,
          );
          assert.equal(yield* Queue.size(launches), 0);
          yield* workers.get("webhook-coalescing")!;
          assert.equal(yield* Queue.size(launches), 0);
          yield* TestClock.adjust(count === 1 ? "10 seconds" : "6 seconds");
          yield* workers.get("webhook-coalescing")!;
          const launched = yield* Queue.take(launches);
          assert.equal(
            (launched.initialMessage!.text.match(new RegExp(`>${count}<`, "g")) ?? []).length,
            3,
          );
          yield* workers.get("webhook-coalescing")!;
          assert.equal(yield* Queue.size(launches), 0);
          const outcomes = (yield* service.listWebhookDeliveries({
            id: task.id,
            acceptAnyOutcome: true,
          })).deliveries.map((d) => d.outcome);
          const afterDispatch = (yield* service.getWebhookDelivery({
            id: task.id,
            deliveryId: owner.id,
            acceptAnyOutcome: true,
          })).delivery;
          assert.isFalse(afterDispatch.pendingWindow);
          assert.equal(afterDispatch.body, beforeDispatch.body);
          assert.include(afterDispatch.renderedPrompt!, `>${count}<`);
          assert.equal(outcomes.filter((o) => o === "accepted").length, 1);
          assert.equal(outcomes.filter((o) => o === "coalesced").length, count - 1);
        }),
      { workers },
    );
  },
);

it.effect("recovers a persisted coalescing window after restarting the service", () => {
  const workers = new Map<string, Effect.Effect<void>>();
  return withService(
    ({ service, sql }) =>
      Effect.gen(function* () {
        const { task } = yield* service.upsert(
          yield* webhookTaskInput({
            schedule: {
              type: "webhook",
              dedupe: { coalesceKey: "{{headers.content-type}}", coalesceWindowSeconds: 10 },
            },
          }),
        );
        yield* service.triggerWebhook(requestFor(task));
        yield* TestClock.adjust("4 seconds");
        const restartedWorkers = new Map<string, Effect.Effect<void>>();
        yield* withService(
          ({ launches }) =>
            Effect.gen(function* () {
              yield* restartedWorkers.get("webhook-coalescing")!;
              assert.equal(yield* Queue.size(launches), 0);
              yield* TestClock.adjust("6 seconds");
              yield* restartedWorkers.get("webhook-coalescing")!;
              yield* Queue.take(launches);
              yield* restartedWorkers.get("webhook-coalescing")!;
              assert.equal(yield* Queue.size(launches), 0);
              assert.equal((yield* sql`SELECT * FROM scheduled_task_webhook_pending`).length, 0);
            }),
          { sql, workers: restartedWorkers },
        );
      }),
    { workers },
  );
});

it.effect("queue-full deliveries release replay keys so a later retry runs", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    yield* withService(
      ({ service, launches }) =>
        Effect.gen(function* () {
          const { task } = yield* service.upsert(
            yield* webhookTaskInput({
              schedule: { type: "webhook", dedupe: { replayKey: "{{headers.delivery-id}}" } },
            }),
          );
          const request = (i: number) =>
            requestFor(task, { headers: { "delivery-id": String(i) } });
          for (let i = 0; i < 20; i++) yield* service.triggerWebhook(request(i));
          yield* Queue.take(launches);
          const full = yield* service.triggerWebhook(request(20));
          assert.equal(full._tag === "rate_limited" && full.outcome, "queue_full");
          yield* Deferred.succeed(gate, undefined);
          for (let i = 1; i < 20; i++) yield* Queue.take(launches);
          const retry = yield* service.triggerWebhook(request(20));
          assert.equal(retry._tag === "accepted" && retry.outcome, "accepted");
          yield* Queue.take(launches);
        }),
      { gate },
    );
  }),
);

it.effect("guards bad-signature floods separately from valid run admission", () =>
  withService(({ service, sql }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: {
            type: "webhook",
            signature: {
              header: "signature",
              encoding: "hex",
              prefix: "",
              secret: "secret-of-a-test-only",
            },
          },
        }),
      );
      const results = yield* Effect.forEach(Array.from({ length: 75 }), () =>
        service.triggerWebhook(requestFor(task)),
      );
      assert.equal(results.filter((result) => result._tag === "rejected_signature").length, 60);
      assert.equal(results.filter((result) => result._tag === "rate_limited").length, 15);
      assert.equal((yield* sql`SELECT * FROM scheduled_task_webhook_deliveries`).length, 51);
    }),
  ),
);

it.effect("a flood of calls signed wrong keeps none signed well from starting", () =>
  withService(({ service, sql, launches }) =>
    Effect.gen(function* () {
      const secret = "secret-of-a-test-only";
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: {
            type: "webhook",
            signature: { header: "signature", encoding: "hex", prefix: "", secret },
          },
        }),
      );
      let reads = 0;
      const call = (key: string) =>
        service.triggerWebhook({
          hookId: task.id,
          token: task.webhook!.path.split("/").at(-1)!,
          method: "POST",
          path: `/api/hooks/${task.id}`,
          query: "",
          headers: {
            "content-type": "application/json",
            signature: NodeCrypto.createHmac("sha256", key).update(pullRequestBody).digest("hex"),
          },
          body: pullRequestBody,
          get bodyText() {
            reads += 1;
            return new TextDecoder().decode(pullRequestBody);
          },
        });
      yield* Effect.forEach(Array.from({ length: 65 }), () => call("another"));
      const written = sql<{ readonly changes: number }>`SELECT total_changes() AS changes`;
      const before = yield* written;
      reads = 0;
      for (let count = 0; count < 100; count++) {
        assert.equal((yield* call("another"))._tag, "rate_limited");
      }
      // Past the limit, a call signed wrong is not read, and nothing is written of it.
      assert.equal(reads, 0);
      assert.deepEqual(yield* written, before);
      assert.deepInclude(yield* call(secret), { _tag: "accepted", outcome: "accepted" });
      yield* Queue.take(launches);
      assert.equal((yield* call("another"))._tag, "rate_limited");
    }),
  ),
);

it.effect.each([true, false])(
  "takes sixty calls a minute whose prompt is too long, beside those that start, signed: %s",
  (isSigned) =>
    withService(({ service, sql, launches }) =>
      Effect.gen(function* () {
        const secret = "secret-of-a-test-only";
        const { task } = yield* service.upsert(
          yield* webhookTaskInput({
            prompt: "Read {{body.text}}",
            schedule: {
              type: "webhook",
              ...(isSigned
                ? { signature: { header: "signature", encoding: "hex", prefix: "", secret } }
                : {}),
            },
          }),
        );
        const call = (length: number) => {
          const bodyText = JSON.stringify({ text: "x".repeat(length) });
          const signature = NodeCrypto.createHmac("sha256", secret).update(bodyText).digest("hex");
          return service.triggerWebhook(
            requestFor(task, {
              headers: { "content-type": "application/json", signature },
              body: new TextEncoder().encode(bodyText),
              bodyText,
            }),
          );
        };
        const tooLong = call(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
        const answers = yield* Effect.forEach(Array.from({ length: 63 }), () => tooLong);
        assert.deepEqual(
          answers.map((answer) => ("outcome" in answer ? answer.outcome : answer._tag)),
          Array.from({ length: 63 }, (_, at) => (at < 60 ? "prompt_too_long" : "rate_limited")),
        );
        // Past the limit, nothing more is written of them.
        const written = sql<{ readonly changes: number }>`SELECT total_changes() AS changes`;
        const before = yield* written;
        assert.equal((yield* tooLong)._tag, "rate_limited");
        assert.deepEqual(yield* written, before);
        assert.deepInclude(yield* call(1), { _tag: "accepted", outcome: "accepted" });
        yield* Queue.take(launches);
        yield* TestClock.adjust("61 seconds");
        assert.deepInclude(yield* tooLong, { outcome: "prompt_too_long" });
      }),
    ),
);

it.effect.each([true, false])(
  "takes sixty updates of one coalesced run a minute, signed: %s",
  (isSigned) =>
    withService(({ service }) =>
      Effect.gen(function* () {
        const secret = "secret-of-a-test-only";
        const { task } = yield* service.upsert(
          yield* webhookTaskInput({
            schedule: {
              type: "webhook",
              dedupe: { coalesceKey: "{{headers.content-type}}", coalesceWindowSeconds: 600 },
              ...(isSigned
                ? { signature: { header: "signature", encoding: "hex", prefix: "", secret } }
                : {}),
            },
          }),
        );
        const signature = NodeCrypto.createHmac("sha256", secret)
          .update(pullRequestBody)
          .digest("hex");
        const answers = yield* Effect.forEach(Array.from({ length: 63 }), () =>
          service.triggerWebhook(
            requestFor(task, { headers: { "content-type": "application/json", signature } }),
          ),
        );
        assert.deepEqual(
          answers.map((answer) => ("outcome" in answer ? answer.outcome : answer._tag)),
          [
            "accepted",
            ...Array.from({ length: 60 }, () => "coalesced"),
            "rate_limited",
            "rate_limited",
          ],
        );
      }),
    ),
);

it.effect("a call under way while its task is deleted hears it is unknown", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* withService(
      ({ service, launches }) =>
        Effect.gen(function* () {
          const { task } = yield* service.upsert(yield* webhookTaskInput());
          const call = yield* Effect.forkChild(service.triggerWebhook(requestFor(task)));
          yield* Deferred.await(started);
          yield* service.delete({ id: task.id });
          yield* Deferred.succeed(release, undefined);
          assert.equal((yield* Fiber.join(call))._tag, "not_found");
          assert.equal(yield* Queue.size(launches), 0);
        }),
      { frameGate: { started, release } },
    );
  }),
);

it.effect("a call filled in from a bot's prompt stays the bot's, whatever is saved meanwhile", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* withService(
      ({ service, launches }) =>
        Effect.gen(function* () {
          const input = yield* webhookTaskInput();
          const { task } = yield* service.upsert(input, { botId: BotId.make("arthur") });
          const ended = yield* Effect.forkChild(
            waitForSpan(
              service.triggerWebhook(requestFor(task)),
              "ScheduledTaskService.runWebhookDelivery",
            ),
          );
          yield* Deferred.await(started);
          yield* service.upsert({ ...input, prompt: "The owner's words" });
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(ended);
          assert.equal(yield* Queue.size(launches), 0);
          assert.include((yield* service.list()).tasks[0]!.lastRunError, "a bot wrote this prompt");
        }),
      { frameGate: { started, release, after: 1 }, isProtected: true },
    );
  }),
);

it.effect("start failures release replay keys for redelivery", () =>
  withService(
    ({ service, sql, launches }) =>
      Effect.gen(function* () {
        const { task } = yield* service.upsert(
          yield* webhookTaskInput({
            schedule: { type: "webhook", dedupe: { replayKey: "{{body}}" } },
          }),
        );
        const request = requestFor(task);
        yield* waitForSpan(
          service.triggerWebhook(request),
          "ScheduledTaskService.runWebhookDelivery",
        );
        yield* Queue.take(launches);
        assert.equal((yield* sql`SELECT * FROM scheduled_task_webhook_replay_keys`).length, 0);
        assert.equal((yield* service.list()).tasks[0]!.lastRunError, "injected start failure");
        const retry = yield* service.triggerWebhook(request);
        assert.equal(retry._tag === "accepted" && retry.outcome, "accepted");
        yield* Queue.take(launches);
        // Whoever runs the first call may take this one too.
        yield* service
          .list()
          .pipe(Effect.repeat({ until: ({ tasks }) => tasks[0]!.lastRunStatus === "succeeded" }));
      }),
    { failLaunches: { remaining: 1 } },
  ),
);

it.effect("the logs are told of each address and key a task stores", () => {
  let reads = 0;
  return withService(
    ({ service }) =>
      Effect.gen(function* () {
        const begun = reads;
        const { task } = yield* service.upsert(yield* webhookTaskInput());
        const saved = reads;
        assert.isAbove(saved, begun);
        yield* service.rotateWebhookToken({ id: task.id });
        assert.isAbove(reads, saved);
      }),
    { onSecretStored: () => void (reads += 1) },
  );
});

it.effect(
  "a secret in a delivery reaches the agent and is withheld wherever the task is read",
  () => {
    const secret = "planted-9f27c1d4";
    return withService(
      ({ service, sql, launches }) =>
        Effect.gen(function* () {
          const { task } = yield* service.upsert(
            yield* webhookTaskInput({ prompt: "Look: {{body}}" }),
          );
          // Cut in the middle of the secret, in the body and in the prompt that quotes it.
          const limit = 64 * 1024;
          // The prompt has 33 characters before what it quotes.
          const said = `${secret} ${"-".repeat(limit - 41 - 17)}${secret}${"-".repeat(12)}`;
          const bodyText = `${said}${secret}${"-".repeat(1_000)}`;
          yield* waitForSpan(
            service.triggerWebhook(
              requestFor(task, {
                headers: { "content-type": `text/plain; ${secret}`, "x-note": secret },
                query: `note=${secret}`,
                body: new TextEncoder().encode(bodyText),
                bodyText,
              }),
            ),
            "ScheduledTaskService.runWebhookDelivery",
          );
          const { initialMessage } = yield* Queue.take(launches);
          assert.include(initialMessage?.text, bodyText);

          const list = yield* service.listWebhookDeliveries({
            id: task.id,
            acceptAnyOutcome: true,
          });
          const { delivery } = yield* service.getWebhookDelivery({
            id: task.id,
            deliveryId: list.deliveries[0]!.id,
          });
          for (const field of ["contentType", "query", "body", "renderedPrompt"] as const) {
            assert.include(delivery[field], WITHHELD, field);
          }
          assert.strictEqual(delivery.headers["x-note"], WITHHELD);
          assert.isTrue(delivery.bodyTruncated);
          assert.isAbove(delivery.body?.length ?? 0, limit - 100);
          assert.isAbove(delivery.renderedPrompt?.length ?? 0, limit - 100);
          const read = JSON.stringify([
            list,
            delivery,
            (yield* service.list()).tasks[0]!.lastRunError,
          ]);
          assert.include(read, `Refused with ${WITHHELD}.`);
          assert.notInclude(read, "plant");

          const [row] = yield* sql`SELECT last_run_error FROM scheduled_tasks`;
          assert.deepStrictEqual(row, { last_run_error: `Refused with ${WITHHELD}.` });
          // What was kept before the secret was known is withheld when it is read.
          yield* sql`UPDATE scheduled_task_webhook_deliveries SET
          error = ${`Before ${secret}`}, missing_fields_json = ${JSON.stringify([secret])}`;
          const [kept] = (yield* service.listWebhookDeliveries({
            id: task.id,
            acceptAnyOutcome: true,
          })).deliveries;
          assert.strictEqual(kept?.error, `Before ${WITHHELD}`);
          assert.deepStrictEqual(kept?.missingFields, [WITHHELD]);
          yield* sql`UPDATE automation_tasks SET last_run_error = ${`Before ${secret}`}`;
          assert.strictEqual((yield* service.list()).tasks[0]!.lastRunError, `Before ${WITHHELD}`);
        }),
      { secrets: [secret], failLaunches: { remaining: 1, saying: `Refused with ${secret}.` } },
    );
  },
);

it.effect("main retention keeps fifty runs and preserves filtered and dedupe buckets", () =>
  withService(({ service, sql, launches }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput());
      yield* service.triggerWebhook(requestFor(task));
      yield* Queue.take(launches);
      for (const outcome of ["filtered", "duplicate"]) {
        yield* sql`WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 20)
        INSERT INTO scheduled_task_webhook_deliveries
        SELECT ${outcome} || n.value, d.task_id, d.received_at, d.method, d.query, d.headers_json, d.body,
          d.body_bytes, d.body_truncated, ${outcome}, d.signature_verified, d.missing_fields_json, d.rendered_prompt, d.error
        FROM n CROSS JOIN (SELECT * FROM scheduled_task_webhook_deliveries WHERE outcome = 'accepted' LIMIT 1) d`;
      }
      for (let i = 0; i < 59; i++) {
        assert.equal((yield* service.triggerWebhook(requestFor(task)))._tag, "accepted");
        yield* Queue.take(launches);
      }
      const counts = yield* sql<{
        outcome: string;
        count: number;
      }>`SELECT outcome, COUNT(*) AS count FROM scheduled_task_webhook_deliveries GROUP BY outcome ORDER BY outcome`;
      assert.deepEqual(counts, [
        { outcome: "accepted", count: 50 },
        { outcome: "duplicate", count: 20 },
        { outcome: "filtered", count: 20 },
      ]);
    }),
  ),
);

it.effect("checks filters after the signature and max age, and runs only matching deliveries", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: {
            type: "webhook",
            signature: {
              header: "x-hub-signature-256",
              encoding: "hex",
              prefix: "sha256=",
              secret: "s3cret-of-a-test-only",
            },
            maxDeliveryAgeMinutes: 30,
            filters: [
              { path: "headers.x-github-event", op: "equals", value: "pull_request" },
              { path: "body.action", op: "in", value: ["opened", "reopened"] },
            ],
          },
        }),
      );
      const delivery = (
        event: string,
        action: string,
        options: { readonly signed?: boolean } = {},
      ) => {
        const body = new TextEncoder().encode(
          JSON.stringify({ action, pull_request: { url: "https://github.com/org/repo/pull/45" } }),
        );
        const signature = `sha256=${NodeCrypto.createHmac("sha256", "s3cret-of-a-test-only").update(body).digest("hex")}`;
        return requestFor(task, {
          headers: {
            "content-type": "application/json",
            "x-github-event": event,
            ...(options.signed === false ? {} : { "x-hub-signature-256": signature }),
          },
          body,
          bodyText: new TextDecoder().decode(body),
        });
      };
      // A request failing a filter is still refused first for its signature.
      const unsigned = yield* service.triggerWebhook(delivery("push", "opened", { signed: false }));
      assert.equal(unsigned._tag, "rejected_signature");

      const wrongEvent = yield* service.triggerWebhook(delivery("push", "opened"));
      const wrongAction = yield* service.triggerWebhook(delivery("pull_request", "closed"));
      assert.deepInclude(wrongEvent, { _tag: "accepted", outcome: "filtered" });
      assert.deepInclude(wrongAction, { _tag: "accepted", outcome: "filtered" });
      assert.equal(yield* Queue.size(launches), 0);
      const [listed] = (yield* service.list()).tasks;
      assert.equal(listed?.runCount, 0);
      assert.equal(listed?.lastRunStatus, "never");

      const matched = yield* service.triggerWebhook(delivery("pull_request", "opened"));
      assert.deepInclude(matched, { _tag: "accepted", outcome: "accepted" });
      assert.include((yield* Queue.take(launches)).initialMessage?.text ?? "", "pull/45");

      const deliveries = (yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      })).deliveries;
      const filtered = deliveries
        .filter((entry) => entry.outcome === "filtered")
        .map((entry) => [entry.signatureVerified, entry.error]);
      assert.sameDeepMembers(filtered, [
        [true, "Filter 1 (headers.x-github-event) did not match."],
        [true, "Filter 2 (body.action) did not match."],
      ]);
    }),
  ),
);

it.effect("skips a request its sender dates past the task's maximum age", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      // The test clock starts at 1970, before which no request is dated. A body's time is given in
      // seconds here: in milliseconds, one of 1970 is too small to be told apart.
      yield* TestClock.adjust("1 hour");
      const secret = "s3cret-of-a-test-only";
      const signature = { header: "x-signature", encoding: "hex", prefix: "", secret } as const;
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({
          schedule: { type: "webhook", signature, maxDeliveryAgeMinutes: 5 },
        }),
      );
      const nowMs = yield* Clock.currentTimeMillis;
      const seconds = (minutesAgo: number) => String(Math.floor(nowMs / 1000) - minutesAgo * 60);
      const send = (headers: Readonly<Record<string, string>>, content: object = { id: 1 }) => {
        const bodyText = JSON.stringify(content);
        const body = new TextEncoder().encode(bodyText);
        const tag = NodeCrypto.createHmac("sha256", secret).update(body).digest("hex");
        return service.triggerWebhook(
          requestFor(task, { headers: { "x-signature": tag, ...headers }, body, bodyText }),
        );
      };

      for (const headers of [
        { "webhook-timestamp": seconds(10) },
        { "svix-timestamp": seconds(10) },
        { "x-slack-request-timestamp": seconds(10) },
        { "stripe-signature": `t=${seconds(10)},v1=00` },
      ]) {
        assert.equal((yield* send(headers))._tag, "expired", JSON.stringify(headers));
      }
      assert.equal((yield* send({}, { webhookTimestamp: Number(seconds(10)) }))._tag, "expired");
      // The time in the signed body wins over a header, which the signature does not cover.
      assert.equal(
        (yield* send(
          { "webhook-timestamp": seconds(0) },
          { webhookTimestamp: Number(seconds(10)) },
        ))._tag,
        "expired",
      );
      assert.equal(yield* Queue.size(launches), 0);

      // Inside the age, within the clock tolerance, undated, or dated in a way that says nothing.
      for (const headers of [
        { "webhook-timestamp": seconds(4) },
        { "webhook-timestamp": seconds(5.5) },
        {},
        { "webhook-timestamp": "yesterday" },
        { "webhook-timestamp": seconds(-10) },
      ]) {
        assert.equal((yield* send(headers))._tag, "accepted", JSON.stringify(headers));
        yield* Queue.take(launches);
      }

      const { deliveries } = yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      });
      assert.equal(deliveries.filter((entry) => entry.outcome === "expired").length, 6);
    }),
  ),
);

it.effect("requests past the maximum age leave their places to others", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("1 hour");
      const { task } = yield* service.upsert(
        yield* webhookTaskInput({ schedule: { type: "webhook", maxDeliveryAgeMinutes: 5 } }),
      );
      const old = requestFor(task, { headers: { "webhook-timestamp": "1" } });
      for (let sent = 0; sent < 100; sent++) {
        assert.equal((yield* service.triggerWebhook(old))._tag, "expired");
      }
      assert.equal((yield* service.triggerWebhook(requestFor(task)))._tag, "accepted");
      yield* Queue.take(launches);
      // The log keeps ten of them a minute, not each.
      const { deliveries } = yield* service.listWebhookDeliveries({
        id: task.id,
        acceptAnyOutcome: true,
      });
      assert.lengthOf(
        deliveries.filter((entry) => entry.outcome === "expired"),
        10,
      );
    }),
  ),
);

it.effect("runs an old request when the task sets no maximum age", () =>
  withService(({ service, launches }) =>
    Effect.gen(function* () {
      const { task } = yield* service.upsert(yield* webhookTaskInput());
      const sent = yield* service.triggerWebhook(
        requestFor(task, { headers: { "webhook-timestamp": "1" } }),
      );
      assert.equal(sent._tag, "accepted");
      yield* Queue.take(launches);
    }),
  ),
);

it.effect("an error kept before its secret was known is withheld in every answer", () => {
  const secret = "planted-9f27c1d4";
  return withService(
    ({ service, sql }) =>
      Effect.gen(function* () {
        const input = yield* webhookTaskInput();
        const { task } = yield* service.upsert(input);
        yield* sql`UPDATE automation_tasks SET last_run_error = ${`Before ${secret}`}`;
        const answers = {
          "turned off": yield* service.setEnabled({ id: task.id, enabled: false }),
          "already off": yield* service.setEnabled({ id: task.id, enabled: false }),
          rotated: yield* service.rotateWebhookToken({ id: task.id }),
          saved: yield* service.upsert(input),
        };
        for (const [name, answer] of Object.entries(answers)) {
          assert.strictEqual(answer.task.lastRunError, `Before ${WITHHELD}`, name);
        }
        const [row] = yield* sql`SELECT last_run_error FROM scheduled_tasks`;
        assert.deepStrictEqual(row, { last_run_error: `Before ${secret}` });
      }),
    { secrets: [secret] },
  );
});

it.effect("a run started by hand answers with no secret of the error stored meanwhile", () =>
  Effect.gen(function* () {
    const secret = "planted-9f27c1d4";
    const gate = yield* Deferred.make<void>();
    yield* withService(
      ({ service, sql, launches }) =>
        Effect.gen(function* () {
          const { task } = yield* service.upsert(
            yield* webhookTaskInput({ schedule: { type: "interval", everyMs: 60_000 } }),
          );
          const run = yield* Effect.forkChild(service.runNow({ id: task.id }));
          yield* Queue.take(launches);
          yield* sql`UPDATE automation_tasks
            SET last_run_at = NULL, last_run_error = ${`Before ${secret}`}`;
          yield* Deferred.succeed(gate, undefined);
          assert.strictEqual((yield* Fiber.join(run)).task.lastRunError, `Before ${WITHHELD}`);
        }),
      { secrets: [secret], gate },
    );
  }),
);

it.effect("a run that breaks before it is recorded keeps no secret in its error", () => {
  const secret = "planted-9f27c1d4";
  const unreadable = Object.defineProperty(new Error(), "message", {
    get: () => {
      throw new Error(`Broke on ${secret}.`);
    },
  });
  return withService(
    ({ service, sql }) =>
      Effect.gen(function* () {
        const { task } = yield* service.upsert(
          yield* webhookTaskInput({ schedule: { type: "interval", everyMs: 60_000 } }),
        );
        yield* Effect.exit(service.runNow({ id: task.id }));
        const [row] = yield* sql`SELECT last_run_status, last_run_error FROM scheduled_tasks`;
        assert.deepStrictEqual(row, {
          last_run_status: "failed",
          last_run_error: `Broke on ${WITHHELD}.`,
        });
      }),
    { secrets: [secret], failLaunches: { remaining: 1, error: unreadable } },
  );
});
