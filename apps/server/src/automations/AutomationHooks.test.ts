// @effect-diagnostics-next-line nodeBuiltinImport:off -- Node's HMAC is an independent oracle for the Effect implementation.
import * as NodeCrypto from "node:crypto";

import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type AutomationCall,
  type AutomationGraph,
  type AutomationId,
  EnvironmentHttpApi,
  type ManagedPolicyDocument,
} from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as LogMask from "../observability/LogMask.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { layerKnownAddresses } from "../scheduledTasks/testing/knownAddresses.ts";
import * as WebhookIntake from "../scheduledTasks/WebhookIntake.ts";
import * as WebhookRoute from "../scheduledTasks/webhookRoute.ts";
import { WITHHELD, withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeServerStop, ServerStop } from "../serverStop.ts";
import { WorkflowForge } from "../workflows/WorkflowForge.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationHooks from "./AutomationHooks.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { fakeTracker } from "./testing/fakeTracker.ts";
import { launch, refusedCode, triedRun } from "./testing/launch.ts";
import { madeOfTask, taskGraph } from "./testing/scheduledTask.ts";

const FORBIDS_WEBHOOKS: ManagedPolicyDocument = {
  schemaVersion: 1,
  organization: "Acme",
  limits: { webhookTasks: false },
};
const KEY = "signing/key+of the=owner";

/** One database, and as many servers started on it as a test restarts. */
const setup = Effect.fnUntraced(function* () {
  const started: Array<{ readonly key: string; readonly call: AutomationCall }> = [];
  /** What the next starts do before one goes through. */
  const next: Array<
    | "notReady"
    | "fails"
    | "startsThenFails"
    | Effect.Effect<void>
    | { readonly after: Effect.Effect<void> }
  > = [];
  /** What happens once a call read an automation's version, or its draft. */
  const onceRead: { version?: Effect.Effect<void>; draft?: Effect.Effect<void> } = {};
  const readOnce = (what: keyof typeof onceRead) =>
    Effect.suspend(() => {
      const then = onceRead[what] ?? Effect.void;
      delete onceRead[what];
      return then;
    });
  const cancelled: Array<string> = [];
  /** Whether the runs that start go on, and how many cancels an engine that stops cuts short. */
  const engine = { runsGoOn: false, cancelsCutShort: 0 };
  const database = yield* Layer.build(SqlitePersistence.layerMemory);
  const sql = Context.get(database, SqlClient.SqlClient);
  yield* runMigrations().pipe(Effect.provideContext(database));
  const endRuns = sql`UPDATE workflow_runs SET ended_at = started_at WHERE ended_at IS NULL`;
  const server = (
    options: { readonly on?: boolean; readonly policy?: ManagedPolicyDocument } = {},
  ) =>
    AutomationHooks.layer.pipe(
      Layer.provideMerge(AutomationRuns.layerTest),
      Layer.provide(ManagedPolicy.layerTest(options.policy)),
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.effect(
            Automations.Automations,
            Effect.map(Automations.Automations, (real) =>
              Automations.Automations.of({
                ...real,
                newest: (id) => Effect.tap(real.newest(id), () => readOnce("version")),
                find: (input) => Effect.tap(real.find(input), () => readOnce("draft")),
              }),
            ),
          ).pipe(Layer.provide(Automations.layer)),
          AutomationInbox.layer,
        ),
      ),
      Layer.provide(
        Layer.mock(Workflows.Workflows)({
          start: (workflow, input, start) =>
            Effect.gen(function* () {
              const fate = next.shift();
              if (typeof fate === "object" && "after" in fate) yield* fate.after;
              else if (typeof fate === "object") yield* fate;
              if (fate === "notReady" || Effect.isEffect(fate)) {
                return yield* new Workflows.WorkflowNotRegisteredError({ workflow });
              }
              if (fate === "fails") return yield* Effect.die(new Error("The engine stopped."));
              const at = DateTime.formatIso(yield* DateTime.now);
              const made = yield* sql`
                INSERT INTO workflow_runs (
                  run_id, workflow, version, engine_tag, idempotency_key, title, status,
                  started_at, updated_at, ended_at, input_json
                ) VALUES (
                  ${start.idempotencyKey}, ${workflow}, ${start.version ?? 1}, 'tag',
                  ${start.idempotencyKey}, ${start.idempotencyKey},
                  ${engine.runsGoOn ? "running" : "succeeded"}, ${at}, ${at},
                  ${engine.runsGoOn ? null : at}, ${JSON.stringify(input)}
                ) ON CONFLICT DO NOTHING RETURNING run_id
              `.pipe(Effect.orDie);
              if (made.length > 0) {
                const { trigger } = input as { readonly trigger: AutomationCall };
                started.push({ key: start.idempotencyKey, call: trigger });
              }
              if (fate === "startsThenFails") {
                return yield* Effect.die(new Error("The server stopped."));
              }
              return { runId: start.idempotencyKey };
            }),
          cancelQueued: (runId) =>
            Effect.suspend(() => {
              if (engine.cancelsCutShort-- > 0) return Effect.die(new Error("The engine stopped."));
              cancelled.push(runId);
              return Effect.as(endRuns, true).pipe(Effect.orDie);
            }),
        }),
      ),
      Layer.provide(
        Layer.mock(WorkflowDefinitions)({
          health: Effect.succeed({ stopped: false, aside: new Map(), unread: false }),
          read: Effect.succeed({
            directory: "",
            single: false,
            files: [{ name: "deploy.ts", source: "", workflows: ["deploy@1"], problems: [] }],
            problems: [],
            revision: 0,
            problem: null,
          }),
        }),
      ),
      Layer.provide(Layer.succeed(WorkflowForge, fakeTracker().service)),
      Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: options.on ?? true })),
      Layer.provide(PlatformNodeCrypto.layer),
      Layer.provideMerge(Layer.succeedContext(database)),
    );
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-24T09:00:00.000Z")));
  return { started, next, onceRead, cancelled, engine, endRuns, sql, server };
});

type Trigger = Partial<Extract<AutomationGraph["trigger"], { readonly type: "webhook" }>>;

const graphOn = (trigger: Trigger, graph: Partial<AutomationGraph> = {}): AutomationGraph => ({
  trigger: { type: "webhook", ...trigger },
  steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Bonjour" }] }],
  links: [{ from: "trigger", to: "tell" }],
  ...graph,
});

/** An automation on a call, published and turned on, with its key when it checks signatures. */
const live = Effect.fnUntraced(function* (trigger: Trigger = {}, graph?: Partial<AutomationGraph>) {
  const automations = yield* Automations.Automations;
  const runs = yield* AutomationRuns.AutomationRuns;
  const hooks = yield* AutomationHooks.AutomationHooks;
  const { id } = yield* automations.create({ name: "Appel", graph: graphOn(trigger, graph) });
  if (trigger.verifySignature === true) yield* hooks.setKey({ id, key: KEY });
  yield* runs.publish({ id, baseVersion: null, revision: 0 }, true);
  yield* runs.setEnabled({ id, enabled: true });
  return id;
});

interface Sent {
  readonly path?: string;
  readonly headers?: Record<string, string>;
  readonly query?: string;
  readonly body?: string;
  readonly isFromInternet?: boolean;
}

const send = Effect.fnUntraced(function* (id: AutomationId, sent: Sent = {}) {
  const hooks = yield* AutomationHooks.AutomationHooks;
  const [hookId = "", token = ""] = (sent.path ?? (yield* hooks.address({ id })).path)
    .replace("/api/hooks/", "")
    .split("/");
  const bodyText = sent.body ?? '{"hello":"world"}';
  return yield* hooks.deliver({
    hookId,
    token,
    method: "POST",
    query: sent.query ?? "",
    headers: { "content-type": "application/json", ...sent.headers },
    body: new TextEncoder().encode(bodyText),
    bodyText,
    ...(sent.isFromInternet === true ? { isFromInternet: true } : {}),
  });
});

const signed = (body: string, key = KEY) => ({
  "x-hub-signature-256": `sha256=${NodeCrypto.createHmac("sha256", key).update(body).digest("hex")}`,
});

const history = Effect.fnUntraced(function* (id: AutomationId) {
  const runs = yield* AutomationRuns.AutomationRuns;
  return (yield* runs.events({ id })).events.map(({ kind, count }) => ({ kind, count }));
});

/** Why its starts did not happen, as the app reads it. */
const causes = Effect.fnUntraced(function* (id: AutomationId) {
  const runs = yield* AutomationRuns.AutomationRuns;
  return (yield* runs.events({ id })).events.map(({ about }) => about);
});

/** A screen that waits for a call: once this returns, it listens. */
const listen = Effect.fnUntraced(function* (id: AutomationId) {
  const hooks = yield* AutomationHooks.AutomationHooks;
  const ready = yield* Deferred.make<void>();
  const screen = yield* Effect.forkChild(
    hooks.waitForCall({ id }).pipe(
      Stream.tap(() => Deferred.succeed(ready, undefined)),
      Stream.runCollect,
    ),
  );
  yield* Deferred.await(ready);
  return screen;
});

const heard = Effect.fnUntraced(function* (screen: Effect.Success<ReturnType<typeof listen>>) {
  const last = (yield* Fiber.join(screen)).at(-1);
  if (last?.kind !== "received") return last?.kind;
  const { signature, outcome, callId } = last;
  return { signature, outcome, kept: callId !== undefined };
});

const withBot = {
  steps: [{ id: "tell", title: "", type: "bot", bot: "bot-1", brief: [{ text: "Trie" }] }],
} satisfies Partial<AutomationGraph>;

/** Twenty-one calls to an automation with a bot: it pauses on the last, `n: 20`, and keeps it. */
const pausedByStarts = Effect.fnUntraced(function* (graph?: Partial<AutomationGraph>) {
  const automations = yield* Automations.Automations;
  const id = yield* live({}, { ...withBot, ...graph });
  for (let count = 0; count < 21; count++) {
    assert.strictEqual(yield* send(id, numbered(count)), "accepted");
  }
  assert.isFalse((yield* automations.find({ id })).enabled);
  // Past the minute that takes sixty calls.
  yield* TestClock.adjust("61 seconds");
  return id;
});
const numbered = (n: number): Sent => ({ body: `{"n":${n}}` });

const heldStarts = Effect.gen(function* () {
  const { automations } = yield* (yield* Automations.Automations).list;
  return automations.map((each) => each.heldStarts);
});

/** Twenty-one runs not over: one goes on and twenty wait, all its queue takes. */
const fillQueue = (sql: SqlClient.SqlClient, id: AutomationId) => sql`
  INSERT INTO workflow_runs (
    run_id, workflow, version, engine_tag, idempotency_key, title, status, started_at, updated_at
  )
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 21)
  SELECT 'held-' || i, ${Automations.workflowName(id)}, 1, 'tag', 'held-' || i, 'held',
    'waiting', '2026-12-24T08:00:00.000Z', '2026-12-24T08:00:00.000Z' FROM n
`;

/** Changes the draft of a published automation, and nothing of what is published. */
const redraft = Effect.fnUntraced(function* (
  id: AutomationId,
  trigger: Trigger,
  graph?: Partial<AutomationGraph>,
) {
  const automations = yield* Automations.Automations;
  const { draft } = yield* automations.find({ id });
  yield* automations.updateDraft({
    id,
    graph: graphOn(trigger, graph),
    revision: draft.revision,
  });
});

describe("AutomationHooks", () => {
  it.effect("a call on screen or kept shows no other secret, and a run reads what came", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      const secrets = KnownSecrets.layer.pipe(
        Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({})),
        Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
      );
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const other = (yield* hooks.address({ id: yield* live() })).path.split("/").at(-1) ?? "";
        const id = yield* live();
        const screen = yield* listen(id);
        const sent = { body: `{"note":"${other}"}`, headers: { "x-note": other } };
        assert.strictEqual(yield* send(id, sent), "accepted");
        const shown = (yield* Fiber.join(screen)).at(-1);
        assert.strictEqual(shown?.kind, "received");
        const callId = shown?.kind === "received" ? (shown.callId ?? "") : "";
        yield* hooks.keepExample({ id, callId });
        const kept = yield* (yield* AutomationRuns.AutomationRuns).examples({ id });
        for (const told of [JSON.stringify(shown), JSON.stringify(kept)]) {
          assert.include(told, WITHHELD);
          assert.notInclude(told, other);
        }
        assert.deepStrictEqual(started[0]?.call.body, { note: other });
      }).pipe(Effect.provide(server().pipe(Layer.provide(secrets))));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("starts a run on what a call says, with its secrets nowhere but in their table", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const { path, hasKey } = yield* hooks.address({ id });
        assert.isTrue(hasKey);
        const token = path.split("/").at(-1) ?? "";
        const body = JSON.stringify({
          action: "ping",
          hook: { config: { url: `https://yunoo.test${path}` } },
          note: KEY,
        });
        const headers = {
          ...signed(body),
          authorization: "Bearer of-the-caller",
          cookie: "session=of-the-caller",
          "x-api-key": "of-the-caller",
          "x-github-event": "ping",
          "x-github-delivery": "delivery-1",
          referer: `https://yunoo.test${path}`,
        };
        const query = `ref=main&access_token=of-the-caller&again=${token}`;
        assert.strictEqual(yield* send(id, { headers, query, body }), "accepted");
        assert.deepStrictEqual(
          started.map(({ call }) => call),
          [
            {
              receivedAt: "2026-12-24T09:00:00.000Z",
              method: "POST",
              query: { ref: "main", access_token: "[redacted]", again: "[withheld]" },
              headers: {
                "content-type": "application/json",
                "x-github-event": "ping",
                "x-github-delivery": "delivery-1",
                referer: `https://yunoo.test/api/hooks/auto-${id}/[withheld]`,
              },
              body: {
                action: "ping",
                hook: { config: { url: `https://yunoo.test/api/hooks/auto-${id}/[withheld]` } },
                note: "[withheld]",
              },
            },
          ],
        );
        yield* send(id, { headers: { ...headers, ...signed(body, "another") }, body });
        yield* send(id, { headers, query, body });
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'automation_hooks'
        `;
        for (const { name } of tables) {
          const rows = JSON.stringify(yield* sql`SELECT * FROM ${sql(name)}`);
          for (const secret of [token, KEY, "of-the-caller"]) assert.notInclude(rows, secret, name);
        }
        const refused = yield* Effect.flip(hooks.setKey({ id, key: null }));
        for (const secret of [token, KEY]) assert.notInclude(JSON.stringify(refused), secret);
        assert.strictEqual(
          withoutWebhookUrlToken(`see ${path}`),
          `see /api/hooks/auto-${id}/[withheld]`,
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("keeps the key out of a call that writes it another way", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live({ verifySignature: true });
        const form = { "content-type": "application/x-www-form-urlencoded" };
        const escaped = KEY.replaceAll("/", "\\/");
        const encoded = encodeURIComponent(KEY);
        const letters = Array.from(
          KEY,
          (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
        ).join("");
        const calls: ReadonlyArray<readonly [Sent, Pick<AutomationCall, "query" | "body">]> = [
          [
            { body: `{"note":"${escaped}","${escaped}":["${letters}"]}` },
            { query: {}, body: { note: "[withheld]", "[withheld]": ["[withheld]"] } },
          ],
          [
            { headers: form, body: `note=${encoded}&${encoded}=1` },
            { query: {}, body: { note: "[withheld]", "[withheld]": "1" } },
          ],
          [
            { headers: form, body: `payload=${encodeURIComponent(`{"note":"${escaped}"}`)}` },
            { query: {}, body: { payload: '{"note":"[withheld]"}' } },
          ],
          [
            { query: `note=${encoded}&${encoded}=1`, body: "{}" },
            { query: { note: "[withheld]", "[withheld]": "1" }, body: {} },
          ],
          [
            { headers: { "content-type": "text/plain" }, body: `see ${encoded} or ${escaped}` },
            { query: {}, body: "see [withheld] or [withheld]" },
          ],
        ];
        for (const [sent] of calls) {
          const headers = { ...sent.headers, ...signed(sent.body ?? "") };
          assert.strictEqual(yield* send(id, { ...sent, headers }), "accepted");
        }
        assert.deepStrictEqual(
          started.map(({ call: { query, body } }) => ({ query, body })),
          calls.map(([, expected]) => expected),
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("reads a form, a text and JSON nested without end", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live();
        const form = { "content-type": "application/x-www-form-urlencoded" };
        yield* send(id, { headers: form, body: "state=open&name=Fix+it" });
        yield* send(id, { headers: { "content-type": "text/plain" }, body: "hello" });
        const endless = "[".repeat(200_000) + "]".repeat(200_000);
        yield* send(id, { body: endless });
        assert.deepStrictEqual(
          started.map(({ call }) => call.body),
          [{ state: "open", name: "Fix it" }, "hello", endless],
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("refuses a call signed wrong, or not at all, and says so once in the history", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live({ verifySignature: true });
        const body = '{"action":"opened"}';
        assert.strictEqual(yield* send(id, { body }), "rejected_signature");
        assert.strictEqual(
          yield* send(id, { body, headers: signed(body, "another") }),
          "rejected_signature",
        );
        assert.deepStrictEqual(yield* history(id), [{ kind: "refused", count: 2 }]);
        // Should its key be gone all the same, nothing passes, a signature with no key included.
        yield* sql`UPDATE automation_hooks SET signing_key = NULL`;
        assert.strictEqual(
          yield* send(id, { body, headers: signed(body, "") }),
          "rejected_signature",
        );
        assert.lengthOf(started, 0);
        // A signature its service puts in a header of its own.
        const custom = yield* live({
          verifySignature: true,
          signature: { header: "X-Seal", encoding: "base64" },
        });
        const seal = NodeCrypto.createHmac("sha256", KEY).update(body).digest("base64");
        assert.strictEqual(yield* send(custom, { body, headers: { "x-seal": seal } }), "accepted");
        assert.notProperty(started[0]?.call.headers, "x-seal");
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("reads what a call says only once its signature is good", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const [hookId = "", token = ""] = (yield* hooks.address({ id })).path
          .replace("/api/hooks/", "")
          .split("/");
        const bodyText = '{"action":"opened"}';
        let reads = 0;
        const call = (headers: Record<string, string>) =>
          hooks.deliver({
            hookId,
            token,
            method: "POST",
            query: "",
            headers,
            body: new TextEncoder().encode(bodyText),
            get bodyText() {
              reads += 1;
              return bodyText;
            },
          });
        assert.strictEqual(yield* call(signed(bodyText, "another")), "rejected_signature");
        assert.strictEqual(reads, 0);
        assert.strictEqual(yield* call(signed(bodyText)), "accepted");
        assert.isAbove(reads, 0);
        assert.deepStrictEqual(started[0]?.call.body, { action: "opened" });
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("wants a key before it checks signatures, and keeps it while it does", () =>
    Effect.gen(function* () {
      const { server, sql } = yield* setup();
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const hooks = yield* AutomationHooks.AutomationHooks;
        const codes = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.map(Effect.flip(effect), (error) =>
            "problems" in error ? JSON.stringify(error.problems) : error._tag,
          );
        const graph = graphOn({ verifySignature: true });
        const { id } = yield* automations.create({ name: "Appel", graph });
        const publish = runs.publish({ id, baseVersion: null, revision: 0 }, false);
        assert.include(yield* codes(publish), '"code":"missingKey","step":"trigger"');
        yield* hooks.setKey({ id, key: KEY });
        yield* publish;
        assert.include(yield* codes(hooks.setKey({ id, key: null })), "missingKey");
        yield* sql`UPDATE automation_hooks SET signing_key = NULL`;
        assert.include(yield* codes(runs.setEnabled({ id, enabled: true })), "missingKey");
        assert.isFalse((yield* automations.find({ id })).enabled);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("refuses a key too short to save, and goes on with one saved before", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        for (const key of ["k", "whsec_123456789"]) {
          const refused = yield* Effect.flip(hooks.setKey({ id, key }));
          assert.strictEqual(refused._tag, "AutomationGraphError");
          assert.include(refused.message, "at least 16 characters");
          assert.notInclude(JSON.stringify(refused), "123456789");
        }
        assert.strictEqual(
          yield* send(id, { headers: signed('{"n":1}'), body: '{"n":1}' }),
          "accepted",
        );
        yield* sql`UPDATE automation_hooks SET signing_key = 'whsec_a-word-8'`;
        const body = '{"note":"a-word-8 of whsec_a-word-8"}';
        const headers = signed(body, "whsec_a-word-8");
        assert.strictEqual(yield* send(id, { headers, body }), "accepted");
        // As before: only the whole of it is withheld.
        assert.deepStrictEqual(started.at(-1)?.call.body, { note: "a-word-8 of [withheld]" });
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("keeps the key out of a call that writes it without its prefix, or with it", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const bare = "bm90LWEtcmVhbC1rZXk=";
        for (const key of [bare, `whsec_${bare}`]) {
          yield* hooks.setKey({ id, key });
          const body = JSON.stringify({
            key,
            a: bare,
            b: `whsec_${bare}`,
            c: encodeURIComponent(bare),
          });
          assert.strictEqual(yield* send(id, { headers: signed(body, key), body }), "accepted");
          assert.notInclude(JSON.stringify(started.at(-1)), "bm90LWEtcmVhbC1rZXk");
        }
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("tells a stranger the same of an address unknown, wrong, old, deleted or off", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      const [id, path] = yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const runs = yield* AutomationRuns.AutomationRuns;
        const gone = yield* live();
        const { path: goneTo } = yield* hooks.address({ id: gone });
        yield* runs.delete({ id: gone });
        assert.strictEqual(yield* send(gone, { path: goneTo }), "not_found");
        const id = yield* live();
        const { path: old } = yield* hooks.address({ id });
        const { path } = yield* hooks.rotate({ id });
        for (const each of [old, `/api/hooks/auto-${id}/wrong`, "/api/hooks/auto-none/wrong"]) {
          assert.strictEqual(yield* send(id, { path: each }), "not_found");
        }
        assert.lengthOf(started, 0);
        assert.deepStrictEqual(yield* history(id), []);
        assert.strictEqual(yield* send(id, { path }), "accepted");
        return [id, path] as const;
      }).pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* send(id, { path }), "not_found");
      }).pipe(Effect.provide(server({ on: false })));
      assert.lengthOf(started, 1);
    }),
  );

  it.effect("tells the logs of each address and key once it is stored", () =>
    Effect.gen(function* () {
      const { server, sql } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const logs = yield* LogMask.LogMask;
        const id = yield* live();
        let known = "";
        yield* logs.follow(
          sql`SELECT token, signing_key FROM automation_hooks`.pipe(
            Effect.map((rows) => void (known = JSON.stringify(rows))),
            Effect.orDie,
          ),
        );
        for (const make of [hooks.address({ id }), hooks.rotate({ id })]) {
          const { path } = yield* make;
          assert.include(known, path.split("/").at(-1)!);
        }
        yield* hooks.setKey({ id, key: KEY });
        assert.include(known, KEY);
      }).pipe(Effect.provide(server().pipe(Layer.provideMerge(LogMask.layer))));
    }),
  );

  it.effect("starts nothing while paused or never turned on", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const draft = yield* automations.create({ name: "Brouillon", graph: graphOn({}) });
        assert.strictEqual(yield* send(draft.id), "disabled");
        const id = yield* live();
        yield* runs.setEnabled({ id, enabled: false });
        assert.strictEqual(yield* send(id), "disabled");
        assert.deepStrictEqual(yield* history(id), [{ kind: "refused", count: 1 }]);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("is not published or turned on where an organization forbids webhooks", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      const id = yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const made = yield* live();
        yield* runs.setEnabled({ id: made, enabled: false });
        return made;
      }).pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const publish = runs.publish({ id, baseVersion: 1, revision: 0 }, false);
        for (const each of [publish, runs.setEnabled({ id, enabled: true })]) {
          assert.include(JSON.stringify(yield* Effect.flip(each)), "blockedByPolicy");
        }
      }).pipe(Effect.provide(server({ policy: FORBIDS_WEBHOOKS })));
    }),
  );

  it.effect.each([
    ["active", "version"],
    ["active", "draft"],
    ["off", "draft"],
    ["paused", "draft"],
  ] as const)(
    "a call under way while its automation is deleted hears it is unknown: %s, its %s read",
    ([how, read]) =>
      Effect.gen(function* () {
        const { server, sql, started, onceRead } = yield* setup();
        yield* Effect.gen(function* () {
          const hooks = yield* AutomationHooks.AutomationHooks;
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* live();
          const { path } = yield* hooks.address({ id });
          if (how === "off") yield* sql`UPDATE automations SET published_version = NULL`;
          if (how === "paused") yield* runs.setEnabled({ id, enabled: false });
          onceRead[read] = runs.delete({ id }).pipe(Effect.asVoid, Effect.orDie);
          assert.strictEqual(yield* send(id, { path }), "not_found");
          assert.lengthOf(started, 0);
        }).pipe(Effect.provide(server()));
      }),
  );

  it.effect("starts once for a call sent twice, at once or after a restart", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      const named = { headers: { "x-github-delivery": "delivery-1" } };
      const id = yield* Effect.gen(function* () {
        const made = yield* live();
        const answers = yield* Effect.all([send(made, named), send(made, named)], {
          concurrency: "unbounded",
        });
        assert.sameMembers(answers, ["accepted", "duplicate"]);
        return made;
      }).pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("6 days");
        assert.strictEqual(yield* send(id, named), "duplicate");
        assert.lengthOf(started, 1);
        assert.deepStrictEqual(yield* history(id), [
          { kind: "duplicate", count: 1 },
          { kind: "duplicate", count: 1 },
        ]);
        // Another delivery that says the same is another call.
        assert.strictEqual(
          yield* send(id, { headers: { "x-github-delivery": "delivery-2" } }),
          "accepted",
        );
        const stripe = (event: string, time: number) => ({
          headers: { "stripe-signature": `t=${time},v1=00` },
          body: JSON.stringify({ id: event, sent: time }),
        });
        assert.strictEqual(yield* send(id, stripe("evt_1", 1)), "accepted");
        assert.strictEqual(yield* send(id, stripe("evt_1", 2)), "duplicate");
        assert.strictEqual(yield* send(id, stripe("evt_2", 2)), "accepted");
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("tells a signed call by the id its signature covers, before any other", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live();
        const call = (headers: Record<string, string>, body?: string) =>
          send(id, { headers, ...(body === undefined ? {} : { body }) });
        for (const [format, headers, body] of [
          ["webhook", { "webhook-id": "msg-1", "webhook-signature": "v1,AAAA" }, "{}"],
          ["svix", { "svix-id": "msg-2", "svix-signature": "v1,AAAA" }, "{}"],
          ["stripe", { "stripe-signature": "t=1,v1=00" }, '{"id":"evt_1"}'],
        ] as const) {
          for (const [other, answer] of [
            ["a", "accepted"],
            ["b", "duplicate"],
          ] as const) {
            const beside = { "idempotency-key": other, "x-github-delivery": other };
            assert.strictEqual(yield* call({ ...beside, ...headers }, body), answer, format);
          }
        }
        // Svix sends the same id again with another time.
        assert.strictEqual(yield* call({ "svix-id": "msg-3", a: "1" }), "accepted");
        assert.strictEqual(yield* call({ "svix-id": "msg-3", a: "2" }), "duplicate");
        // GitLab gives one id to every call an event leads to.
        const gitlab = { "x-gitlab-event-uuid": "event-1" };
        assert.strictEqual(yield* call({ ...gitlab, "idempotency-key": "1" }), "accepted");
        assert.strictEqual(yield* call({ ...gitlab, "idempotency-key": "2" }), "accepted");
        assert.strictEqual(yield* call(gitlab, '{"n":1}'), "accepted");
        assert.strictEqual(yield* call(gitlab, '{"n":2}'), "accepted");
        assert.strictEqual(yield* call(gitlab, '{"n":2}'), "duplicate");
        assert.lengthOf(started, 8);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("takes the same words within two minutes as one call when it has no id", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live();
        assert.strictEqual(yield* send(id), "accepted");
        assert.strictEqual(yield* send(id, { query: "button=2" }), "accepted");
        yield* TestClock.adjust("119 seconds");
        assert.strictEqual(yield* send(id), "duplicate");
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(yield* send(id), "accepted");
        assert.lengthOf(started, 3);
        const all = yield* live({ ignoreDuplicates: false });
        const named = { headers: { "webhook-id": "msg-1" } };
        assert.strictEqual(yield* send(all, named), "accepted");
        assert.strictEqual(yield* send(all, named), "accepted");
        assert.lengthOf(started, 5);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("lets a call through when it is sent again after a start that did not happen", () =>
    Effect.gen(function* () {
      const { next, server, sql, started } = yield* setup();
      const call = (name: string) => ({ headers: { "idempotency-key": name } });
      yield* Effect.gen(function* () {
        const id = yield* live({}, { whileRunning: "queue" });
        // The sender is told before it gives up waiting, those behind the first one included.
        next.push(...Array.from({ length: 40 }, () => "notReady" as const));
        const waiting = yield* Effect.forEach(["a", "b"], (name) =>
          Effect.forkChild(send(id, call(name))),
        );
        yield* TestClock.adjust("8 seconds");
        assert.deepStrictEqual(yield* Effect.forEach(waiting, Fiber.join), ["error", "error"]);
        assert.deepStrictEqual(yield* history(id), [{ kind: "refused", count: 2 }]);
        next.length = 0;
        assert.strictEqual(yield* send(id, call("a")), "accepted");
        // Ready a moment later, it takes the call without its sender noticing.
        next.push("notReady", "fails", "notReady");
        const soon = yield* Effect.forkChild(send(id, call("b")));
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* Fiber.join(soon), "accepted");

        yield* fillQueue(sql, id);
        assert.strictEqual(yield* send(id, call("c")), "queue_full");
        yield* sql`DELETE FROM workflow_runs WHERE status = 'waiting'`;
        assert.strictEqual(yield* send(id, call("c")), "accepted");
        assert.lengthOf(started, 3);

        // The engine stops once the run is stored, before it says so: the call did start one.
        next.push("startsThenFails");
        assert.strictEqual(yield* send(id, call("d")), "accepted");
        assert.lengthOf(started, 4);
        assert.notInclude(
          (yield* history(id)).map(({ kind }) => kind),
          "duplicate",
        );
        const all = yield* live({ ignoreDuplicates: false });
        next.push("startsThenFails");
        assert.strictEqual(yield* send(all), "accepted");
        assert.lengthOf(started, 5);
        assert.deepStrictEqual(yield* history(all), []);
      }).pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        const list = yield* (yield* Automations.Automations).list;
        const answers = yield* Effect.forEach(list.automations, ({ id }) => send(id, call("d")));
        assert.sameMembers(answers, ["duplicate", "accepted"]);
        assert.lengthOf(started, 6);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a stop lets the call it is on be stored, and stores nothing of those behind it", () =>
    Effect.gen(function* () {
      const { next, server, sql, started } = yield* setup();
      const call = (name: string) => ({ headers: { "idempotency-key": name }, body: name });
      const rows = Effect.map(
        sql<{ readonly n: number }>`
          SELECT (SELECT COUNT(*) FROM workflow_runs) AS n
          UNION ALL SELECT COUNT(*) FROM automation_hook_calls
          UNION ALL SELECT COUNT(*) FROM automation_held_starts
          UNION ALL SELECT COUNT(*) FROM automation_events
        `,
        (counts) => counts.map(({ n }) => n),
      );
      const stop = makeServerStop();
      const id = yield* Effect.gen(function* () {
        const id = yield* live({}, { whileRunning: "queue" });
        const slow = yield* live();
        const reached = yield* Deferred.make<void>();
        // It is being stored when the second is over, 1.5 seconds after the stop is asked.
        next.push({
          after: Effect.andThen(Deferred.succeed(reached, undefined), Effect.sleep("1500 millis")),
        });
        const first = yield* Effect.forkChild(send(id, call("first")));
        yield* Deferred.await(reached);
        const behind = yield* Effect.forEach(["a", "b"], (name) =>
          Effect.forkChild(send(id, call(name))),
        );
        yield* stop.ask;
        yield* TestClock.adjust("900 millis");
        // Another automation's turn is free: it is still taken in.
        assert.strictEqual(yield* send(slow, call("other")), "accepted");
        yield* TestClock.adjust("100 millis");
        assert.strictEqual(yield* send(slow, call("late")), "error");
        assert.isUndefined(first.pollUnsafe());
        yield* TestClock.adjust("500 millis");
        assert.strictEqual(yield* Fiber.join(first), "accepted");
        assert.deepStrictEqual(yield* Effect.forEach(behind, Fiber.join), ["error", "error"]);
        assert.deepStrictEqual(
          started.map((run) => run.call.body),
          ["other", "first"],
        );
        assert.deepStrictEqual(yield* rows, [2, 2, 0, 0]);
        return id;
      }).pipe(Effect.provide(server()), Effect.provideService(ServerStop, stop));
      // Sent again to the next server, those turned away start once, and the one stored does not.
      yield* Effect.gen(function* () {
        const again = ["a", "b", "first", "a"];
        assert.deepStrictEqual(yield* Effect.forEach(again, (name) => send(id, call(name))), [
          "accepted",
          "accepted",
          "duplicate",
          "duplicate",
        ]);
        assert.lengthOf(started, 4);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a stop does not wait for a call that no engine takes", () =>
    Effect.gen(function* () {
      const { next, server, sql } = yield* setup();
      const stop = makeServerStop();
      yield* Effect.gen(function* () {
        const id = yield* live();
        next.push(...Array.from({ length: 40 }, () => "notReady" as const));
        const waiting = yield* Effect.forkChild(send(id));
        yield* TestClock.adjust("1 second");
        yield* stop.ask;
        yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("250 millis");
        assert.strictEqual(waiting.pollUnsafe()?._tag, "Success");
        assert.strictEqual(yield* Fiber.join(waiting), "error");
        assert.deepStrictEqual(yield* sql`SELECT run_id FROM workflow_runs`, []);
      }).pipe(Effect.provide(server()), Effect.provideService(ServerStop, stop));
    }),
  );

  it.effect("a run that is stored is accepted, though what tells its call apart is not noted", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      const call = { headers: { "idempotency-key": "once" } };
      yield* Effect.gen(function* () {
        const id = yield* live();
        yield* sql`
          CREATE TRIGGER refuse BEFORE UPDATE ON automation_hook_calls
          BEGIN SELECT RAISE(ABORT, 'refused'); END
        `;
        // The clock runs, or a call that is tried again would never give up.
        const sent = Effect.raceFirst(send(id, call), Effect.forever(TestClock.adjust("1 second")));
        assert.strictEqual(yield* sent, "accepted");
        assert.strictEqual(yield* sent, "duplicate");
        yield* sql`DROP TRIGGER refuse`;
        assert.strictEqual(yield* send(id, call), "duplicate");
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a start that is kept is accepted, though what tells its call apart is not noted", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* pausedByStarts();
        assert.deepStrictEqual(yield* heldStarts, [1]);
        yield* sql`
          CREATE TRIGGER refuse BEFORE UPDATE ON automation_hook_calls
          BEGIN SELECT RAISE(ABORT, 'refused'); END
        `;
        // The clock runs, or a call that is tried again would never give up.
        const call = Effect.raceFirst(
          send(id, numbered(30)),
          Effect.forever(TestClock.adjust("1 second")),
        );
        assert.strictEqual(yield* call, "accepted");
        assert.strictEqual(yield* call, "accepted");
        assert.deepStrictEqual(yield* heldStarts, [2]);
        assert.lengthOf(started, 20);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a caller that hangs up before its automation is found starts nothing", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ ignoreDuplicates: false });
        const { path } = yield* hooks.address({ id });
        const busy = yield* Deferred.make<void>();
        const free = yield* Deferred.make<void>();
        const holding = yield* Deferred.succeed(busy, undefined).pipe(
          Effect.andThen(Deferred.await(free)),
          sql.withTransaction,
          Effect.forkChild,
        );
        yield* Deferred.await(busy);
        // As a request asks: nothing else interrupts it.
        const sent = Effect.uninterruptible(send(id, { path }));
        const waiting = yield* Effect.forkChild(sent, { startImmediately: true });
        const hangUp = yield* Effect.forkChild(Fiber.interrupt(waiting), {
          startImmediately: true,
        });
        yield* Deferred.succeed(free, undefined);
        yield* Effect.forEach([holding, hangUp], Fiber.await);
        assert.lengthOf(started, 0);
        assert.strictEqual(yield* sent, "accepted");
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("takes sixty calls a minute, and a flood fills neither the history nor hides it", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live({ ignoreDuplicates: false });
        const calls = (count: number, sent?: Sent) =>
          Effect.forEach(Array.from({ length: count }), () => send(id, sent));
        assert.deepStrictEqual(new Set(yield* calls(60)), new Set(["accepted"]));
        assert.deepStrictEqual(yield* calls(3), ["rate_limited", "rate_limited", "rate_limited"]);
        assert.lengthOf(started, 60);
        assert.deepStrictEqual(yield* history(id), [{ kind: "refused", count: 1 }]);
        yield* TestClock.adjust("61 seconds");
        assert.strictEqual(yield* send(id), "accepted");

        yield* sql`
          INSERT INTO automation_events (automation_id, kind, reason, first_at, last_at, count)
          VALUES (${id}, 'cancelled', 'Paused', '2026-12-24T09:00:00.000Z',
            '2026-12-24T09:00:00.000Z', 1)
        `;
        for (let hour = 0; hour < 60; hour++) {
          yield* TestClock.adjust("61 minutes");
          yield* runs.noteCall(id, "refused", "Wrong signature.", "badSignature");
        }
        const kept = yield* history(id);
        assert.lengthOf(kept, 51);
        assert.deepInclude(kept, { kind: "cancelled", count: 1 });
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a flood of calls signed wrong keeps none signed well from starting", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const [hookId = "", token = ""] = (yield* hooks.address({ id })).path
          .replace("/api/hooks/", "")
          .split("/");
        let reads = 0;
        const call = (count: number, key?: string) => {
          const bodyText = `{"count":${count}}`;
          return hooks.deliver({
            hookId,
            token,
            method: "POST",
            query: "",
            headers: signed(bodyText, key),
            body: new TextEncoder().encode(bodyText),
            get bodyText() {
              reads += 1;
              return bodyText;
            },
          });
        };
        const calls = (from: number, count: number, key?: string) =>
          Effect.forEach(Array.from({ length: count }), (_, at) => call(from + at, key));
        assert.deepStrictEqual(new Set(yield* calls(0, 60, "x")), new Set(["rejected_signature"]));
        assert.deepStrictEqual(new Set(yield* calls(60, 5, "x")), new Set(["rate_limited"]));
        const written = sql<{ readonly changes: number }>`SELECT total_changes() AS changes`;
        const before = yield* written;
        const noted = yield* history(id);
        assert.deepStrictEqual(noted, [
          { kind: "refused", count: 1 },
          { kind: "refused", count: 60 },
        ]);
        assert.deepStrictEqual(new Set(yield* calls(65, 100, "x")), new Set(["rate_limited"]));
        // Past the limit, a call signed wrong is not read, and nothing is written of it.
        assert.strictEqual(reads, 0);
        assert.deepStrictEqual(yield* written, before);
        assert.strictEqual(yield* call(200), "accepted");
        assert.deepStrictEqual(started[0]?.call.body, { count: 200 });
        assert.strictEqual(yield* call(201, "x"), "rate_limited");
        // Those signed well have a limit of their own.
        assert.deepStrictEqual(new Set(yield* calls(300, 59)), new Set(["accepted"]));
        assert.strictEqual(yield* call(400), "rate_limited");
        assert.lengthOf(started, 60);
        yield* TestClock.adjust("61 seconds");
        assert.strictEqual(yield* call(400), "accepted");
      }).pipe(Effect.provide(server()));
    }),
  );

  const onIssue = {
    type: "issue",
    project: "project-1",
    issue: [{ text: "https://linear.app/atelier/issue/VEL-1" }],
  } as const;
  it.effect.each([
    {
      name: "comments",
      step: { ...onIssue, action: "comment", body: [{ text: "Vu" }] },
      pauses: true,
    },
    { name: "starts a workflow", step: { type: "workflow", workflow: "deploy" }, pauses: true },
    { name: "only reads", step: { ...onIssue, action: "read" }, pauses: false },
  ] as const)("one that $name pauses past twenty starts in an hour: $pauses", ({ step, pauses }) =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const id = yield* live({}, { steps: [{ id: "tell", title: "", ...step }] });
        for (let count = 0; count < 20; count++) yield* send(id, numbered(count));
        assert.isTrue((yield* automations.find({ id })).enabled);
        assert.strictEqual(yield* send(id, numbered(20)), "accepted");
        assert.strictEqual((yield* automations.find({ id })).enabled, !pauses);
        assert.deepStrictEqual(
          yield* causes(id),
          pauses ? [{ code: "tooManyWrites", count: 20 }] : [],
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("keeps the calls that come once it paused by itself, each for one start", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* pausedByStarts();
        assert.lengthOf(started, 20);
        const paused = (yield* runs.events({ id })).events.find(({ kind }) => kind === "cancelled");
        assert.include(paused?.reason, "What comes meanwhile waits");
        assert.deepStrictEqual(paused?.about, { code: "tooManyStarts", count: 20 });
        const screen = yield* listen(id);
        for (let count = 21; count < 31; count++) {
          assert.strictEqual(yield* send(id, numbered(count)), "accepted");
          yield* TestClock.adjust("1 second");
        }
        assert.deepInclude(yield* heard(screen), { outcome: "held" });
        assert.strictEqual(yield* send(id, numbered(30)), "duplicate");
        assert.lengthOf(started, 20);
        assert.deepStrictEqual(yield* heldStarts, [11]);
        yield* runs.setEnabled({ id, enabled: true });
        assert.deepStrictEqual(
          started.map(({ call }) => call.body),
          Array.from({ length: 31 }, (_, n) => ({ n })),
        );
        yield* runs.sweep;
        assert.lengthOf(started, 31);
        assert.deepStrictEqual(yield* heldStarts, [0]);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("takes no more than sixty calls a minute while it is paused by itself", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* pausedByStarts();
        const answers = yield* Effect.forEach(Array.from({ length: 65 }), (_, at) =>
          send(id, numbered(100 + at)),
        );
        assert.strictEqual(
          answers.findIndex((answer) => answer === "rate_limited"),
          60,
        );
        assert.deepStrictEqual(new Set(answers.slice(60)), new Set(["rate_limited"]));
        assert.lengthOf(started, 20);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("keeps a call to a paused automation whose bot was taken away since", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      const id = yield* pausedByStarts().pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const { draft } = yield* automations.find({ id });
        const { revision } = (yield* automations.updateDraft({
          id,
          graph: graphOn({}),
          revision: draft.revision,
        })).draft ?? { revision: -1 };
        yield* runs.publish({ id, baseVersion: 1, revision }, true);
        assert.strictEqual(yield* send(id, numbered(21)), "accepted");
        assert.lengthOf(started, 20);
        yield* runs.setEnabled({ id, enabled: true, held: "drop" });
        assert.deepInclude(yield* causes(id), { code: "dropped", count: 2 });
        yield* runs.sweep;
        assert.lengthOf(started, 20);
        assert.strictEqual(yield* send(id, numbered(22)), "accepted");
        assert.lengthOf(started, 21);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("refuses for good a call that comes once a person paused it", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* pausedByStarts();
        yield* runs.setEnabled({ id, enabled: false });
        assert.strictEqual(yield* send(id, numbered(21)), "disabled");
        yield* runs.setEnabled({ id, enabled: true });
        assert.deepStrictEqual(started.at(-1)?.call.body, { n: 20 });
        yield* runs.setEnabled({ id, enabled: false });
        assert.strictEqual(yield* send(id, numbered(22)), "disabled");
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.sweep;
        assert.lengthOf(started, 21);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect(
    "refuses a call past what a paused automation keeps, and takes it once there is room",
    () =>
      Effect.gen(function* () {
        const { server, sql, started } = yield* setup();
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* pausedByStarts();
          yield* sql`
          INSERT INTO automation_held_starts (
            automation_id, start_key, trigger_json, watched, held_at
          )
          WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 198)
          SELECT ${id}, 'kept-' || i, '{}', 'webhook:', '2026-12-24T09:00:00.000Z' FROM n
        `;
          assert.strictEqual(yield* send(id, numbered(21)), "accepted");
          yield* TestClock.adjust("1 second");
          const screen = yield* listen(id);
          assert.strictEqual(yield* send(id, numbered(22)), "queue_full");
          assert.deepInclude(yield* heard(screen), { outcome: "queueFull" });
          assert.deepStrictEqual(yield* heldStarts, [200]);
          assert.deepInclude(yield* history(id), { kind: "refused", count: 1 });
          assert.deepInclude(yield* causes(id), { code: "heldFull" });
          // One kept already is said again to be, however full it is.
          assert.strictEqual(yield* send(id, numbered(21)), "duplicate");
          yield* sql`DELETE FROM automation_held_starts WHERE start_key LIKE 'kept-%'`;
          assert.strictEqual(yield* send(id, numbered(22)), "accepted");
          yield* TestClock.adjust("1 second");
          yield* sql`
          INSERT INTO automation_held_starts (
            automation_id, start_key, trigger_json, watched, held_at
          ) VALUES (
            ${id}, 'large', '"' || replace(hex(zeroblob(10485760)), '00', 'éa') || '"', 'webhook:',
            '2026-12-24T09:00:00.000Z'
          )
        `;
          assert.strictEqual(yield* send(id, numbered(23)), "queue_full");
          yield* sql`DELETE FROM automation_held_starts WHERE start_key = 'large'`;
          assert.strictEqual(yield* send(id, numbered(23)), "accepted");
          yield* TestClock.adjust("61 seconds");
          yield* runs.setEnabled({ id, enabled: true });
          assert.deepStrictEqual(
            started.slice(20).map(({ call }) => call.body),
            [20, 21, 22, 23].map((n) => ({ n })),
          );
        }).pipe(Effect.provide(server()));
      }),
  );

  it.effect("keeps a call that comes while it makes those it kept, behind them", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* pausedByStarts();
        for (let count = 21; count < 45; count++) yield* send(id, numbered(count));
        yield* TestClock.adjust("61 seconds");
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(started, 40);
        assert.deepStrictEqual(yield* heldStarts, [5]);
        // Its sender is told the same as when it waits its turn, and what listens that it waits.
        const screen = yield* listen(id);
        assert.strictEqual(yield* send(id, numbered(45)), "accepted");
        assert.deepInclude(yield* heard(screen), { outcome: "held" });
        assert.strictEqual(yield* send(id, numbered(45)), "duplicate");
        assert.lengthOf(started, 40);
        assert.deepStrictEqual(yield* heldStarts, [6]);
        yield* sql`
          INSERT INTO automation_held_starts (
            automation_id, start_key, trigger_json, watched, held_at
          )
          WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 194)
          SELECT ${id}, 'kept-' || i, '{}', 'webhook:', '2026-12-24T09:00:00.000Z' FROM n
        `;
        assert.strictEqual(yield* send(id, numbered(46)), "queue_full");
        assert.deepInclude(yield* causes(id), { code: "heldFull" });
        yield* sql`DELETE FROM automation_held_starts WHERE start_key LIKE 'kept-%'`;
        yield* TestClock.adjust("61 minutes");
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.map(({ call }) => call.body),
          Array.from({ length: 46 }, (_, n) => ({ n })),
        );
        // None waits any more: the next starts at once.
        assert.strictEqual(yield* send(id, numbered(46)), "accepted");
        assert.lengthOf(started, 47);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("starts what it kept once no run goes on, though turned back on before", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* pausedByStarts({ whileRunning: "queue" });
        yield* fillQueue(sql, id);
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.sweep;
        assert.lengthOf(started, 20);
        assert.deepStrictEqual(yield* heldStarts, [1]);
        assert.notInclude(
          (yield* history(id)).map(({ kind }) => kind),
          "queueFull",
        );
        yield* sql`DELETE FROM workflow_runs WHERE run_id = 'held-1'`;
        yield* runs.sweep;
        assert.deepStrictEqual(yield* heldStarts, [1]);
        yield* sql`DELETE FROM workflow_runs WHERE run_id LIKE 'held-%'`;
        yield* runs.sweep;
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.slice(20).map(({ call }) => call.body),
          [{ n: 20 }],
        );
        assert.deepStrictEqual(yield* heldStarts, [0]);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect.each(["queued", "held"])(
    "runs the calls accepted before it paused by itself, not before a person did (place %s)",
    (state) =>
      Effect.gen(function* () {
        const { cancelled, engine, server, sql } = yield* setup();
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* live({}, withBot);
          engine.runsGoOn = true;
          yield* send(id, numbered(0));
          engine.runsGoOn = false;
          yield* sql`
          INSERT INTO workflow_pool_places (pool, size, run_id, name, state)
          SELECT workflow, 1, run_id, 'run', ${state} FROM workflow_runs
        `;
          for (let count = 1; count < 21; count++) yield* send(id, numbered(count));
          assert.isFalse((yield* (yield* Automations.Automations).find({ id })).enabled);
          assert.lengthOf(cancelled, 0);
          yield* runs.setEnabled({ id, enabled: false });
          assert.lengthOf(cancelled, 1);
        }).pipe(Effect.provide(server()));
      }),
  );

  it.effect("says when a pause could not stop a run that was waiting", () =>
    Effect.gen(function* () {
      const { cancelled, engine, server } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live();
        engine.runsGoOn = true;
        yield* send(id);
        engine.cancelsCutShort = Infinity;
        const pausing = yield* Effect.forkChild(runs.setEnabled({ id, enabled: false }));
        yield* TestClock.adjust("30 seconds");
        assert.isFalse((yield* Fiber.join(pausing)).enabled);
        assert.lengthOf(cancelled, 0);
        assert.deepStrictEqual(yield* history(id), [{ kind: "failed", count: 1 }]);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("starts what it kept one after the other when it skips a start while one runs", () =>
    Effect.gen(function* () {
      const { endRuns, engine, server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* pausedByStarts({ whileRunning: "skip" });
        for (let count = 21; count < 26; count++) {
          assert.strictEqual(yield* send(id, numbered(count)), "accepted");
          yield* TestClock.adjust("1 second");
        }
        engine.runsGoOn = true;
        yield* runs.setEnabled({ id, enabled: true });
        for (let more = 1; more <= 6; more++) {
          yield* runs.sweep;
          assert.lengthOf(started, 20 + more);
          assert.deepStrictEqual(yield* heldStarts, [6 - more]);
          yield* endRuns;
        }
        assert.deepStrictEqual(
          started.slice(20).map(({ call }) => call.body),
          [20, 21, 22, 23, 24, 25].map((n) => ({ n })),
        );
        assert.notInclude(
          (yield* history(id)).map(({ kind }) => kind),
          "skipped",
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("stops a run stored before a person's pause, though its start or its engine lags", () =>
    Effect.gen(function* () {
      const { cancelled, engine, next, server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live();
        engine.runsGoOn = true;
        const starting = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        next.push({
          after: Deferred.succeed(starting, undefined).pipe(Effect.andThen(Deferred.await(go))),
        });
        const sent = yield* Effect.forkChild(send(id));
        yield* Deferred.await(starting);
        engine.cancelsCutShort = 2;
        const pausing = yield* Effect.forkChild(runs.setEnabled({ id, enabled: false }));
        yield* TestClock.adjust("1 second");
        yield* Deferred.succeed(go, undefined);
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(pausing);
        assert.strictEqual(yield* Fiber.join(sent), "accepted");
        assert.deepStrictEqual(
          cancelled,
          started.map(({ key }) => key),
        );
        assert.lengthOf(cancelled, 1);
        assert.deepStrictEqual(yield* history(id), [{ kind: "cancelled", count: 1 }]);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect.each([
    { trigger: { ignoreDuplicates: false }, behind: "accepted", versions: [1, 2] },
    // It checks signatures: the call it no longer takes starts nothing.
    { trigger: { verifySignature: true }, behind: "rejected_signature", versions: [1] },
  ])(
    "published while a call starts, waits for it, and the call behind is on the new version: $behind",
    ({ trigger, behind, versions }) =>
      Effect.gen(function* () {
        const { next, server, sql } = yield* setup();
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* live();
          yield* (yield* AutomationHooks.AutomationHooks).setKey({ id, key: KEY });
          yield* redraft(id, trigger);
          const starting = yield* Deferred.make<void>();
          const go = yield* Deferred.make<void>();
          next.push({
            after: Deferred.succeed(starting, undefined).pipe(Effect.andThen(Deferred.await(go))),
          });
          const first = yield* Effect.forkChild(send(id, numbered(1)));
          yield* Deferred.await(starting);
          const publishing = yield* Effect.forkChild(
            runs.publish({ id, baseVersion: 1, revision: 1 }, false),
          );
          yield* TestClock.adjust("1 second");
          const second = yield* Effect.forkChild(send(id, numbered(2)));
          yield* TestClock.adjust("1 second");
          yield* Deferred.succeed(go, undefined);
          assert.strictEqual(yield* Fiber.join(first), "accepted");
          assert.strictEqual((yield* Fiber.join(publishing)).publishedVersion, 2);
          assert.strictEqual(yield* Fiber.join(second), behind);
          const started = yield* sql<{ readonly version: number }>`
            SELECT version FROM workflow_runs WHERE workflow = ${Automations.workflowName(id)}
            ORDER BY version
          `;
          assert.deepStrictEqual(
            started.map(({ version }) => version),
            versions,
          );
        }).pipe(Effect.provide(server()));
      }),
  );

  it.effect("tells two events with one body apart, and one sent again with a new time", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const id = yield* live();
        const event = (name: string, at: string) => ({
          headers: {
            "x-event-key": name,
            "x-slack-request-timestamp": at,
            "x-slack-signature": `v0=sealed-at-${at}`,
          },
        });
        assert.strictEqual(yield* send(id, event("repo:push", "1766566800")), "accepted");
        assert.strictEqual(yield* send(id, event("pr:opened", "1766566800")), "accepted");
        yield* TestClock.adjust("30 seconds");
        assert.strictEqual(yield* send(id, event("repo:push", "1766566830")), "duplicate");
        assert.lengthOf(started, 2);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("shows a call to every screen that waits on a draft, and keeps it as the example", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const hooks = yield* AutomationHooks.AutomationHooks;
        const { id } = yield* automations.create({
          name: "Brouillon",
          graph: graphOn({ verifySignature: true }),
        });
        yield* hooks.setKey({ id, key: KEY });
        const { path } = yield* hooks.address({ id });
        const screens = [yield* listen(id), yield* listen(id)];
        const body = JSON.stringify({ title: "Bug", url: path, note: KEY });
        // One call answers the wait: the one that comes with it finds nobody.
        const sent = send(id, { body, headers: signed(body) });
        const answers = yield* Effect.all([sent, sent], { concurrency: "unbounded" });
        assert.sameMembers(answers, ["accepted", "disabled"]);
        const [first, second] = yield* Effect.forEach(screens, (screen) => Fiber.join(screen));
        assert.deepStrictEqual(first, second);
        const [waits, received] = first ?? [];
        assert.deepStrictEqual(waits, { kind: "waiting", until: "2026-12-24T09:02:00.000Z" });
        if (received?.kind !== "received") return assert.fail("No call was shown.");
        const { call, callId = "", signature, outcome } = received;
        assert.deepStrictEqual([signature, outcome], ["verified", "shown"]);
        const title = { title: "Bug", url: `/api/hooks/auto-${id}/[withheld]`, note: "[withheld]" };
        assert.deepStrictEqual(call.body, title);
        assert.deepStrictEqual(call.headers, { "content-type": "application/json" });
        assert.lengthOf(started, 0);
        assert.deepStrictEqual((yield* runs.examples({ id })).results, {});
        const another = yield* Effect.flip(hooks.keepExample({ id, callId: "another" }));
        assert.strictEqual(another._tag, "AutomationRunError");
        yield* hooks.keepExample({ id, callId });
        assert.deepStrictEqual((yield* runs.examples({ id })).results, { trigger: { ...call } });
        const [row] = yield* sql<{ readonly example: string }>`
          SELECT example_json AS example FROM automation_hooks
        `;
        for (const secret of [KEY, path, signed(body)["x-hub-signature-256"]]) {
          assert.notInclude(row?.example, secret);
        }
        yield* runs.publish({ id, baseVersion: null, revision: 0 }, false);
        yield* runs.setEnabled({ id, enabled: true });
        yield* launch({ id });
        assert.deepStrictEqual(
          started.map((run) => run.call),
          [call],
        );
        yield* TestClock.adjust("16 minutes");
        assert.strictEqual(
          (yield* Effect.flip(hooks.keepExample({ id, callId })))._tag,
          "AutomationRunError",
        );
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("a draft nobody can read keeps no call from the version that runs", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const { path } = yield* hooks.address({ id });
        yield* sql`UPDATE automations SET draft_json = '{}'`;
        assert.strictEqual((yield* hooks.address({ id })).path, path);
        const body = '{"n":1}';
        assert.strictEqual(yield* send(id, { path, body, headers: signed(body) }), "accepted");
        assert.strictEqual(yield* send(id, { path, body }), "rejected_signature");
        assert.lengthOf(started, 1);
        assert.deepStrictEqual(yield* history(id), [{ kind: "refused", count: 1 }]);

        // What its calls are checked with is that of the version too.
        const missing = yield* Effect.flip(hooks.setKey({ id, key: null }));
        assert.strictEqual(missing._tag, "AutomationGraphError");
        assert.isTrue((yield* hooks.setInternet({ id, isOpen: true })).internet?.isOpen);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("checks a call for a screen as the version does when nobody can read the draft", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        yield* runs.setEnabled({ id, enabled: false });
        yield* sql`UPDATE automations SET draft_json = '{}'`;
        const body = '{"n":1}';
        const good = yield* listen(id);
        assert.strictEqual(yield* send(id, { body, headers: signed(body) }), "accepted");
        assert.deepInclude(yield* heard(good), { signature: "verified", outcome: "shown" });
        const wrong = yield* listen(id);
        assert.strictEqual(yield* send(id, { body }), "rejected_signature");
        assert.deepInclude(yield* heard(wrong), { signature: "invalid", outcome: "refused" });
        // From the Internet, an address open to signed calls answers that screen too.
        yield* hooks.setInternet({ id, isOpen: true });
        const far = yield* listen(id);
        const call = { body, headers: signed(body), isFromInternet: true };
        assert.strictEqual(yield* send(id, call), "accepted");
        assert.deepInclude(yield* heard(far), { signature: "verified", outcome: "shown" });
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("a key replaced is withheld from the example, and a try made on it still runs", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live();
        const receive = Effect.fnUntraced(function* () {
          const screen = yield* listen(id);
          yield* send(id, { body: JSON.stringify({ title: "Bug", note: `with ${KEY} in it` }) });
          const last = (yield* Fiber.join(screen)).at(-1);
          return last?.kind === "received" ? (last.callId ?? "") : "";
        });
        const stored = Effect.gen(function* () {
          const [row] = yield* sql<{ readonly example: string }>`
            SELECT example_json AS example FROM automation_hooks WHERE automation_id = ${id}
          `;
          return row?.example ?? "";
        });
        // Both came before the server knew the key: one is kept, the other is still on a screen.
        yield* hooks.keepExample({ id, callId: yield* receive() });
        yield* TestClock.adjust("3 minutes");
        const onScreen = yield* receive();
        yield* hooks.setKey({ id, key: KEY });
        const tried = yield* triedRun({ id });
        const other = yield* live();
        yield* hooks.setKey({ id: other, key: KEY });
        yield* sql`
          UPDATE automation_hooks SET example_json = ${yield* stored}
          WHERE automation_id = ${other}
        `;
        const triedOnOther = yield* triedRun({ id: other });
        const before = started.length;
        yield* hooks.setKey({ id, key: "another signing key" });
        const withheld = { title: "Bug", note: "with [withheld] in it" };
        assert.notInclude(yield* stored, KEY);
        const { trigger } = (yield* runs.examples({ id })).results;
        assert.deepInclude(trigger, { body: withheld });
        yield* runs.runNow(tried, "test");
        assert.deepStrictEqual(
          started.slice(before).map(({ call }) => call.body),
          [withheld],
        );
        // The same call, kept by an automation whose key did not change.
        yield* runs.runNow(triedOnOther, "test");
        assert.lengthOf(started, before + 2);
        yield* hooks.keepExample({ id, callId: onScreen });
        assert.include(yield* stored, "Bug");
        assert.notInclude(yield* stored, KEY);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("an example kept with a key replaced since shows no field that carries one", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const signature = { header: "X-Acme-Check", encoding: "hex" as const };
        const token = { step: "trigger", path: ["body", "verification-token"] };
        const steps: AutomationGraph["steps"] = [
          { id: "tell", title: "", type: "notify", message: [{ text: "Told " }, { ref: token }] },
        ];
        const id = yield* live({}, { steps });
        yield* (yield* AutomationHooks.AutomationHooks).address({ id });
        const kept = {
          receivedAt: "2026-12-24T09:00:00.000Z",
          method: "POST",
          query: { key: "replaced-1", page: "2" },
          headers: { "x-acme-check": "replaced-2", "x-event": "opened" },
          body: {
            issue: { key: "YB-12", author: "Ada" },
            hook: [{ signingKey: "replaced-3", api_key: "replaced-4", signature_256: "" }],
            "verification-token": "replaced-5",
          },
        };
        yield* redraft(id, { signature }, { steps });
        yield* runs.publish({ id, baseVersion: 1, revision: 1 }, true);
        const shows = {
          ...kept,
          query: { key: WITHHELD, page: "2" },
          headers: { "x-event": "opened" },
          body: {
            issue: { key: "YB-12", author: "Ada" },
            hook: [{ signingKey: WITHHELD, api_key: WITHHELD, signature_256: "" }],
            "verification-token": WITHHELD,
          },
        };
        yield* sql`
          UPDATE automation_hooks SET example_json = ${JSON.stringify(kept)}
          WHERE automation_id = ${id}
        `;
        assert.deepStrictEqual((yield* runs.examples({ id })).results, { trigger: shows });
        const graph = graphOn({ signature }, { steps });
        const shown = JSON.stringify(yield* runs.tryIt({ id, graph }));
        assert.include(shown, WITHHELD);
        assert.notInclude(shown, "replaced-");
        yield* launch({ id });
        // Without an example, the call of the last run is one: here a run of before.
        yield* sql`UPDATE automation_hooks SET example_json = NULL`;
        yield* sql`UPDATE workflow_runs SET input_json = ${JSON.stringify({ trigger: kept })}`;
        assert.deepStrictEqual((yield* runs.examples({ id })).results, { trigger: shows });
        yield* TestClock.adjust("1 second");
        yield* launch({ id });
        assert.deepStrictEqual(
          started.map(({ call }) => call),
          [shows, shows],
        );
        yield* TestClock.adjust("1 second");
        const screen = yield* listen(id);
        yield* send(id, { body: JSON.stringify(kept.body), query: "key=replaced-1&page=2" });
        const received = (yield* Fiber.join(screen)).at(-1);
        if (received?.kind !== "received") return assert.fail("No call was shown.");
        assert.deepStrictEqual(received.call.body, shows.body);
        assert.deepStrictEqual(received.call.query, shows.query);
        // With no trigger from now on, its last run is still the one of a call.
        yield* redraft(id, {}, { trigger: null, links: [] });
        assert.notInclude(JSON.stringify(yield* runs.examples({ id })), "replaced-");
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("runs for real on the call its try was on, never on another", () =>
    Effect.gen(function* () {
      const { server, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live();
        const bodies = () => started.map(({ call }) => call.body);
        yield* send(id, numbered(1));
        const onFirst = yield* triedRun({ id });
        const again = yield* triedRun({ id });
        yield* TestClock.adjust("1 second");
        yield* send(id, numbered(2));
        yield* TestClock.adjust("1 second");
        const onSecond = yield* triedRun({ id });
        yield* runs.runNow(onFirst, "test");
        assert.deepStrictEqual(bodies(), [{ n: 1 }, { n: 2 }, { n: 1 }]);
        assert.strictEqual(yield* refusedCode(runs.runNow(again, "test")), "tryUsed");
        yield* TestClock.adjust("1 second");
        yield* runs.runNow(onSecond, "test");
        assert.deepStrictEqual(bodies(), [{ n: 1 }, { n: 2 }, { n: 1 }, { n: 2 }]);

        const keep = (n: number) => sql`
          UPDATE automation_hooks SET example_json = (
            SELECT json_extract(input_json, '$.trigger') FROM workflow_runs
            WHERE json_extract(input_json, '$.trigger.body.n') = ${n}
          )
        `;
        yield* keep(1);
        const onExample = yield* triedRun({ id });
        yield* keep(2);
        assert.strictEqual(yield* refusedCode(runs.runNow(onExample, "test")), "callGone");
        yield* sql`UPDATE automation_hooks SET example_json = NULL`;
        const onRun = yield* triedRun({ id });
        yield* sql`DELETE FROM workflow_runs`;
        yield* TestClock.adjust("1 second");
        yield* send(id, numbered(3));
        assert.strictEqual(yield* refusedCode(runs.runNow(onRun, "test")), "callGone");
        assert.lengthOf(started, 5);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect(
    "a try can still run once the engine refused, and writes once when it did not say",
    () =>
      Effect.gen(function* () {
        const { server, started, next } = yield* setup();
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* live();
          yield* send(id, numbered(1));
          const all = (fate: "notReady" | "fails") => Array.from({ length: 21 }, () => fate);
          const refusedLate = Effect.fnUntraced(function* (run: typeof here) {
            const running = yield* Effect.forkChild(refusedCode(runs.runNow(run, "test")));
            yield* TestClock.adjust("6 seconds");
            return yield* Fiber.join(running);
          });
          const here = yield* triedRun({ id });
          const otherWindow = yield* triedRun({ id });
          next.push(...all("notReady"));
          assert.isUndefined(yield* refusedLate(here));
          next.push(...all("fails"));
          assert.strictEqual(yield* refusedLate(otherWindow), "startUnknown");
          assert.lengthOf(started, 1);
          // Whether that one started is not known: only it can run again, under the same key.
          assert.strictEqual(yield* refusedCode(runs.runNow(here, "test")), "tryUsed");
          next.push("startsThenFails");
          const running = yield* Effect.forkChild(runs.runNow(otherWindow, "test"));
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(running);
          assert.lengthOf(started, 2);
          assert.strictEqual(yield* refusedCode(runs.runNow(otherWindow, "test")), "tryUsed");
          assert.lengthOf(started, 2);
        }).pipe(Effect.provide(server()));
      }),
  );

  it.effect("stops listening when its screen closes, and after two minutes", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const { id } = yield* automations.create({ name: "Brouillon", graph: graphOn({}) });
        yield* Fiber.interrupt(yield* listen(id));
        assert.strictEqual(yield* send(id), "disabled");
        const screen = yield* listen(id);
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(yield* heard(screen), "ended");
        assert.strictEqual(yield* send(id), "disabled");
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("starts an active automation on the call a screen waits for, and no paused one", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live();
        const active = yield* listen(id);
        assert.strictEqual(yield* send(id), "accepted");
        const unsigned = { signature: "notChecked", kept: true } as const;
        assert.deepStrictEqual(yield* heard(active), { ...unsigned, outcome: "started" });
        assert.lengthOf(started, 1);
        const again = yield* listen(id);
        assert.strictEqual(yield* send(id), "duplicate");
        assert.deepStrictEqual(yield* heard(again), { ...unsigned, outcome: "duplicate" });
        yield* runs.setEnabled({ id, enabled: false });
        const paused = yield* listen(id);
        assert.strictEqual(yield* send(id, { body: "{}" }), "accepted");
        assert.deepStrictEqual(yield* heard(paused), { ...unsigned, outcome: "shown" });
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.effect("starts by the published signature settings, and shows what the draft's say", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const open = yield* live();
        yield* hooks.setKey({ id: open, key: KEY });
        yield* redraft(open, { verifySignature: true });
        const strictDraft = yield* listen(open);
        assert.strictEqual(yield* send(open), "accepted");
        assert.deepStrictEqual(yield* heard(strictDraft), {
          signature: "invalid",
          outcome: "started",
          kept: false,
        });
        assert.lengthOf(started, 1);
        const strict = yield* live({ verifySignature: true });
        yield* redraft(strict, {});
        const openDraft = yield* listen(strict);
        assert.strictEqual(yield* send(strict), "rejected_signature");
        assert.deepStrictEqual(yield* heard(openDraft), {
          signature: "notChecked",
          outcome: "refused",
          kept: true,
        });
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(server()));
    }),
  );

  it.live("answers over HTTP with no word of why an address is unknown", () =>
    Effect.gen(function* () {
      const received: Array<AutomationHooks.HookRequest> = [];
      const expected: Record<AutomationHooks.HookAnswer, readonly [number, object]> = {
        accepted: [202, { status: "accepted" }],
        duplicate: [202, { status: "duplicate" }],
        not_found: [404, { error: "hook_not_found" }],
        rejected_signature: [401, { error: "invalid_signature" }],
        disabled: [409, { error: "hook_disabled" }],
        rate_limited: [429, { error: "rate_limited" }],
        queue_full: [429, { error: "queue_full" }],
        error: [503, { error: "try_again" }],
      };
      const handlerFor = (policy?: ManagedPolicyDocument) =>
        HttpRouter.toWebHandler(
          HttpApiBuilder.layer(
            HttpApi.make("environment").add(EnvironmentHttpApi.groups.webhooks),
          ).pipe(
            Layer.provide(WebhookRoute.layer),
            Layer.provide(
              layerKnownAddresses(
                Object.keys(expected).map((token) => ({ hookId: "auto-1", token })),
              ),
            ),
            Layer.provide([
              Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
              Layer.mock(Workflows.Workflows)({}),
              Layer.mock(AutomationHooks.AutomationHooks)({
                deliver: (request) =>
                  Effect.sync(() => {
                    received.push(request);
                    return request.token as AutomationHooks.HookAnswer;
                  }),
              }),
              ManagedPolicy.layerTest(policy),
            ]),
            Layer.provide(
              HttpPlatform.layer.pipe(
                Layer.provideMerge(NodeServices.layer),
                Layer.provideMerge(Etag.layerWeak),
              ),
            ),
          ),
          { disableLogger: true },
        );
      const open = handlerFor();
      const call = (handler: typeof open.handler, answer: string) =>
        Effect.promise(async () => {
          const response = await handler(
            new Request(`http://env.local/api/hooks/auto-1/${answer}?a=1`, {
              method: "POST",
              body: "hello",
              headers: { cookie: "yunoo_session=secret" },
            }),
          );
          return [response.status, await response.json()];
        });
      for (const [answer, response] of Object.entries(expected)) {
        assert.deepStrictEqual(yield* call(open.handler, answer), [...response]);
      }
      assert.include(received[0], { hookId: "auto-1", query: "a=1", bodyText: "hello" });
      assert.notProperty(received[0]?.headers, "cookie");
      const calls = received.length;
      const managed = handlerFor(FORBIDS_WEBHOOKS);
      assert.deepStrictEqual(yield* call(managed.handler, "accepted"), [
        403,
        { error: "blocked_by_policy" },
      ]);
      assert.lengthOf(received, calls);
      yield* Effect.promise(() => Promise.all([open.dispose(), managed.dispose()]));
    }),
  );
});

describe("an address open to the Internet", () => {
  const body = '{"n":1}';
  const fromInternet = (sent: Sent = {}): Sent => ({ ...sent, isFromInternet: true });
  const internet = Effect.fnUntraced(function* (id: AutomationId) {
    const hooks = yield* AutomationHooks.AutomationHooks;
    return (yield* hooks.address({ id })).internet;
  });
  const CLOSED = { isOpen: false, allowsUnsigned: false };
  const OPEN = { isOpen: true, allowsUnsigned: false };
  const signedOpen = (id: AutomationId) => ({ id, allowsUnsigned: false });
  /** Publishes a draft whose trigger is `trigger`, as a person or a bot's proposal does. */
  const republish = Effect.fnUntraced(function* (
    id: AutomationId,
    trigger: Trigger,
    graph?: Partial<AutomationGraph>,
  ) {
    const automations = yield* Automations.Automations;
    const runs = yield* AutomationRuns.AutomationRuns;
    yield* redraft(id, trigger, graph);
    const { draft, publishedVersion } = yield* automations.find({ id });
    yield* runs.publish({ id, baseVersion: publishedVersion, revision: draft.revision }, true);
  });

  it.effect("is one its owner opened, and says of any other what it says of none", () =>
    Effect.gen(function* () {
      const { server, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        const call = fromInternet({ body, headers: signed(body) });
        assert.deepStrictEqual(yield* internet(id), CLOSED);
        assert.strictEqual(yield* send(id, call), "not_found");
        assert.deepStrictEqual((yield* hooks.setInternet({ id, isOpen: true })).internet, OPEN);
        assert.strictEqual(yield* send(id, call), "accepted");
        assert.strictEqual(yield* send(id, fromInternet({ body: "{}" })), "rejected_signature");
        const { path } = yield* hooks.rotate({ id });
        assert.strictEqual(yield* send(id, fromInternet({ path: `${path}x` })), "not_found");
        assert.deepStrictEqual((yield* hooks.setInternet({ id, isOpen: false })).internet, CLOSED);
        const other = '{"n":2}';
        const again = { body: other, headers: signed(other) };
        assert.strictEqual(yield* send(id, fromInternet(again)), "not_found");
        assert.strictEqual(yield* send(id, again), "accepted");
        assert.lengthOf(started, 2);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("needs signed calls, or its owner's word, which ends once they are signed", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live();
        const refused = yield* Effect.flip(hooks.setInternet({ id, isOpen: true }));
        assert.strictEqual(
          refused._tag === "AutomationInternetError" ? refused.problem : refused._tag,
          "needsSignature",
        );
        assert.deepStrictEqual(yield* internet(id), CLOSED);
        yield* hooks.setInternet({ id, isOpen: true, allowsUnsigned: true });
        assert.deepStrictEqual(yield* internet(id), { isOpen: true, allowsUnsigned: true });
        assert.strictEqual(yield* send(id, fromInternet()), "accepted");
        // Another version its owner agreed to in advance.
        yield* republish(id, {}, { steps: graphOn({}).steps });
        assert.deepStrictEqual(yield* internet(id), { isOpen: true, allowsUnsigned: true });
        yield* hooks.setKey({ id, key: KEY });
        yield* republish(id, { verifySignature: true });
        assert.deepStrictEqual(yield* internet(id), OPEN);
        assert.deepStrictEqual(yield* causes(id), []);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("closes with the version that no longer checks calls, or takes none", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const unsigned = yield* live({ verifySignature: true });
        const timed = yield* live({ verifySignature: true });
        for (const id of [unsigned, timed]) yield* hooks.setInternet({ id, isOpen: true });
        yield* redraft(unsigned, {});
        // A draft changes nothing of what runs.
        assert.deepStrictEqual(yield* internet(unsigned), OPEN);
        yield* republish(unsigned, {});
        yield* republish(timed, {}, { trigger: { type: "interval", everyMinutes: 60 } });
        for (const id of [unsigned, timed]) assert.deepStrictEqual(yield* internet(id), CLOSED);
        assert.deepStrictEqual(yield* causes(unsigned), [{ code: "closedUnsigned" }]);
        assert.deepStrictEqual(yield* causes(timed), [{ code: "closedNoCall" }]);
        assert.strictEqual(yield* send(unsigned, fromInternet()), "not_found");
        assert.deepStrictEqual(yield* hooks.internet, { open: [], takesCalls: false });
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("closes when its automation starts as the scheduled task it holds", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        yield* madeOfTask(id);
        yield* hooks.setInternet({ id, isOpen: true });
        const { path } = yield* hooks.address({ id });
        // On a call as well: the address of a task is another one.
        yield* republish(id, {}, taskGraph({}, { type: "webhook", signature: null }));
        assert.deepStrictEqual(yield* internet(id), CLOSED);
        assert.deepStrictEqual(yield* causes(id), [{ code: "closedNoCall" }]);
        assert.strictEqual(yield* send(id, fromInternet({ path })), "not_found");
        assert.deepStrictEqual(yield* hooks.internet, { open: [], takesCalls: false });
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is never one a scheduled task had, whatever its owner agrees to", () =>
    Effect.gen(function* () {
      const { server, sql } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const automations = yield* Automations.Automations;
        const webhook = taskGraph({}, { type: "webhook", signature: null });
        const { id } = yield* automations.create({ name: "Rapport", graph: webhook });
        yield* madeOfTask(id);
        const address = { hookId: `task-of-${id}`, token: "token-of-the-task" };
        yield* sql`UPDATE automation_tasks SET webhook_token = ${address.token}`;
        yield* automations.publish({ id, baseVersion: null, revision: 0 });
        const refused = yield* Effect.flip(
          hooks.setInternet({ id, isOpen: true, allowsUnsigned: true }),
        );
        assert.deepInclude(refused, { problem: "startsOnNoCall" });
        assert.deepStrictEqual(yield* internet(id), CLOSED);
        yield* (yield* WebhookIntake.make("devices")).knows(address);
        const outside = yield* WebhookIntake.make("internet");
        assert.strictEqual(yield* Effect.flip(outside.knows(address)), "not_found");
      }).pipe(Effect.provide(server()));
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, PlatformNodeCrypto.layerDigest)),
    ),
  );

  it.effect(
    "stays closed while its automation starts on no call, whatever its owner agrees to",
    () =>
      Effect.gen(function* () {
        const { server } = yield* setup();
        yield* Effect.gen(function* () {
          const hooks = yield* AutomationHooks.AutomationHooks;
          const id = yield* live();
          yield* republish(id, {}, { trigger: { type: "interval", everyMinutes: 60 } });
          const refused = yield* Effect.flip(
            hooks.setInternet({ id, isOpen: true, allowsUnsigned: true }),
          );
          assert.deepInclude(refused, { problem: "startsOnNoCall" });
          assert.deepStrictEqual(yield* internet(id), CLOSED);
          assert.deepStrictEqual(
            (yield* hooks.setInternet({ id, isOpen: false })).internet,
            CLOSED,
          );
        }).pipe(Effect.provide(server()));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("closes with its owner's word where it was not opened, and says so", () =>
    Effect.gen(function* () {
      const { server, sql } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const copied = yield* live();
        const kept = yield* live({ verifySignature: true });
        yield* hooks.setInternet({ id: copied, isOpen: true, allowsUnsigned: true });
        yield* hooks.setInternet({ id: kept, isOpen: true });
        // Agreed to in an older backup: one is signed since, as it was here, and one is not.
        const [signedSince, unsigned] = [yield* live({ verifySignature: true }), yield* live()];
        yield* hooks.setInternet({ id: signedSince, isOpen: true });
        yield* sql`UPDATE automation_hooks SET allows_unsigned = 1 WHERE automation_id = ${signedSince}`;
        yield* hooks.setInternet({ id: unsigned, isOpen: true, allowsUnsigned: true });
        yield* hooks.closeCopied([copied], [signedSince, unsigned]);
        assert.deepStrictEqual(yield* internet(signedSince), OPEN);
        assert.deepStrictEqual(yield* causes(signedSince), []);
        assert.deepStrictEqual(yield* internet(unsigned), CLOSED);
        assert.deepStrictEqual(yield* causes(unsigned), [{ code: "closedCopied" }]);
        assert.deepStrictEqual(yield* internet(copied), CLOSED);
        assert.deepStrictEqual(yield* causes(copied), [{ code: "closedCopied" }]);
        assert.strictEqual(yield* send(copied, fromInternet()), "not_found");
        assert.deepStrictEqual(yield* internet(kept), OPEN);
        assert.deepStrictEqual(yield* causes(kept), []);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("opens and closes an address on what runs, when nobody can read the draft", () =>
    Effect.gen(function* () {
      const { server, sql } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const [isSigned, unsigned] = [yield* live({ verifySignature: true }), yield* live()];
        const manual = yield* automations.create({
          name: "Main",
          graph: { ...graphOn({}), trigger: { type: "manual" } },
        });
        yield* runs.publish({ id: manual.id, baseVersion: null, revision: 0 }, true);
        yield* sql`UPDATE automations SET draft_json = '{}'`;
        // The version that runs takes unsigned calls: its owner has to agree to it.
        const refused = yield* Effect.flip(hooks.setInternet({ id: unsigned, isOpen: true }));
        assert.deepInclude(refused, {
          _tag: "AutomationInternetError",
          problem: "needsSignature",
        });
        assert.deepStrictEqual(yield* internet(unsigned), CLOSED);
        const agreed = yield* hooks.setInternet({
          id: unsigned,
          isOpen: true,
          allowsUnsigned: true,
        });
        assert.deepStrictEqual(agreed.internet, { isOpen: true, allowsUnsigned: true });
        yield* hooks.setInternet({ id: isSigned, isOpen: true });
        yield* sql`UPDATE automation_hooks SET allows_unsigned = 1`;
        yield* hooks.closeCopied([], [isSigned, unsigned]);
        assert.deepStrictEqual(yield* internet(isSigned), OPEN);
        assert.deepStrictEqual(yield* internet(unsigned), CLOSED);
        assert.deepStrictEqual(yield* causes(unsigned), [{ code: "closedCopied" }]);

        // One no call starts is not opened, and closing it needs nothing to be read.
        yield* hooks.address({ id: manual.id });
        yield* sql`UPDATE automation_hooks SET is_public = 1 WHERE automation_id = ${manual.id}`;
        yield* Effect.flip(hooks.setInternet({ id: manual.id, isOpen: true }));
        const closed = yield* hooks.setInternet({ id: manual.id, isOpen: false });
        assert.deepStrictEqual(closed.internet, CLOSED);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not take a call its address closed on while it came", () =>
    Effect.gen(function* () {
      const { server, onceRead, sql, started } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ verifySignature: true });
        yield* hooks.setInternet({ id, isOpen: true });
        // The call was found good; the address closes before it starts.
        onceRead.draft = sql`UPDATE automation_hooks SET is_public = 0`.pipe(Effect.orDie);
        const call = fromInternet({ body, headers: signed(body) });
        assert.strictEqual(yield* send(id, call), "not_found");
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the way open while it can take a call, and only then", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      const first = yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const takes = Effect.map(hooks.internet, ({ takesCalls }) => takesCalls);
        const id = yield* live({ verifySignature: true });
        assert.deepStrictEqual(yield* hooks.internet, { open: [], takesCalls: false });
        yield* hooks.setInternet({ id, isOpen: true });
        assert.isTrue(yield* takes);
        assert.isTrue(yield* hooks.takesFromInternet(`auto-${id}`));
        // It paused by itself: what comes meanwhile is kept. A person's pause turns it away.
        yield* automations.setEnabled({ id, enabled: false }, "starts");
        assert.isTrue(yield* takes);
        yield* automations.setEnabled({ id, enabled: true });
        yield* runs.setEnabled({ id, enabled: false });
        assert.deepStrictEqual(yield* hooks.internet, {
          open: [signedOpen(id)],
          takesCalls: false,
        });
        assert.isFalse(yield* hooks.takesFromInternet(`auto-${id}`));
        const screen = yield* listen(id);
        assert.isTrue(yield* takes);
        const call = fromInternet({ body, headers: signed(body) });
        assert.strictEqual(yield* send(id, call), "accepted");
        assert.strictEqual((yield* Fiber.join(screen)).at(-1)?.kind, "received");
        assert.isFalse(yield* takes);
        return id;
      }).pipe(Effect.provide(server()));
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const runs = yield* AutomationRuns.AutomationRuns;
        assert.deepStrictEqual(yield* hooks.internet, {
          open: [signedOpen(first)],
          takesCalls: false,
        });
        yield* runs.setEnabled({ id: first, enabled: true });
        assert.isTrue((yield* hooks.internet).takesCalls);
        yield* runs.delete({ id: first });
        assert.deepStrictEqual(yield* hooks.internet, { open: [], takesCalls: false });
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("shows no unsigned call to a screen its owner did not agree to open", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* live({ verifySignature: true });
        yield* hooks.setInternet({ id, isOpen: true });
        yield* runs.setEnabled({ id, enabled: false });
        yield* redraft(id, {});
        const screen = yield* listen(id);
        assert.strictEqual(yield* send(id, fromInternet()), "disabled");
        // Still there for a call from the owner's own devices.
        assert.strictEqual(yield* send(id), "accepted");
        assert.strictEqual((yield* heard(screen)) !== "ended", true);
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("flooded from the Internet, it still takes the calls of its owner's devices", () =>
    Effect.gen(function* () {
      const { server } = yield* setup();
      yield* Effect.gen(function* () {
        const hooks = yield* AutomationHooks.AutomationHooks;
        const id = yield* live({ ignoreDuplicates: false });
        yield* hooks.setInternet({ id, isOpen: true, allowsUnsigned: true });
        for (let count = 0; count < 60; count++) yield* send(id, fromInternet(numbered(count)));
        assert.strictEqual(yield* send(id, fromInternet(numbered(60))), "rate_limited");
        assert.strictEqual(yield* send(id, numbered(61)), "accepted");
      }).pipe(Effect.provide(server()));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
