// What the logs and the traces of a server keep of the calls to its addresses.
import * as NodeUtil from "node:util";

import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentHttpApi } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as AutomationHooks from "../automations/AutomationHooks.ts";
import * as ServerConfig from "../config.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as Observability from "../observability/Observability.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ResourceAttribution from "../resourceTelemetry/ResourceAttribution.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import * as WebhookIntake from "./WebhookIntake.ts";
import * as WebhookRoute from "./webhookRoute.ts";

class WebhookTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.webhooks) {}

const KEY = "c2lnbmluZy1rZXktb2YtYS10ZXN0LW9ubHk";
const ADDRESSES = [
  { hookId: "auto-a1", token: "automation-token-1f0c9b", old: "automation-before-77aa21" },
  { hookId: "wf-inbound.push", token: "workflow-token-5e2d8a4b", old: "workflow-before-90cc13" },
  { hookId: "scheduled-task:t1", token: "task-token-3b7a6c5d2e", old: "task-before-64be08f1" },
];
const SECRETS = [KEY, ...ADDRESSES.flatMap(({ token, old }) => [token, old])];

/** Whatever takes a call it knows says in its logs and in its failure all that it was given. */
const failing =
  <Unknown>(unknown: Unknown) =>
  (given: { readonly hookId: string; readonly token: string }) =>
    ADDRESSES.some(({ token }) => token === given.token)
      ? Effect.logWarning("A call failed", { given }).pipe(
          Effect.andThen(Effect.die(new Error(`Refused ${JSON.stringify(given)} for ${KEY}`))),
          Effect.withSpan(`take ${given.token}`, { attributes: { given: JSON.stringify(given) } }),
        )
      : Effect.succeed(unknown);

const layerCalled = HttpApiBuilder.layer(WebhookTestApi).pipe(
  Layer.provide(WebhookRoute.layer.pipe(Layer.provide(WebhookIntake.layer))),
  Layer.provide([
    Layer.mock(ScheduledTaskService.ScheduledTaskService)({
      triggerWebhook: failing({ _tag: "not_found" }),
    }),
    Layer.mock(Workflows.Workflows)({ deliver: failing(Option.none()) }),
    Layer.mock(AutomationHooks.AutomationHooks)({ deliver: failing("not_found") }),
    ManagedPolicy.layerTest(),
  ]),
  Layer.merge(HttpRouter.add("*", "*", HttpServerResponse.text("Not Found", { status: 404 }))),
);

/** The secrets as the database keeps them. */
const layerHeld = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [automation, workflow, task] = ADDRESSES;
    yield* sql`CREATE TABLE automation_hooks (hook_id TEXT, token TEXT, signing_key TEXT)`;
    yield* sql`CREATE TABLE workflow_hooks (hook_id TEXT, token TEXT)`;
    yield* sql`
      CREATE TABLE scheduled_tasks (task_id TEXT, webhook_token TEXT, webhook_secret TEXT)
    `;
    yield* sql`
      INSERT INTO automation_hooks
      VALUES (${automation!.hookId}, ${automation!.token}, ${`whsec_${KEY}`})
    `;
    yield* sql`INSERT INTO workflow_hooks VALUES (${workflow!.hookId}, ${workflow!.token})`;
    yield* sql`
      CREATE TABLE automation_tasks (task_id TEXT, webhook_token TEXT, webhook_secret TEXT)
    `;
    yield* sql`INSERT INTO automation_tasks VALUES (${task!.hookId}, ${task!.token}, NULL)`;
    yield* (yield* KnownSecrets.KnownSecrets).mask;
  }),
).pipe(
  Layer.provideMerge(KnownSecrets.layer),
  Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({})),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provideMerge(NodePlatformCrypto.layerDigest),
);

it.effect("no log and no trace holds an address or a key, whatever the form of the call", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    yield* Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      for (const { hookId, token, old } of ADDRESSES) {
        for (const each of [token, old]) {
          const path = `/api/hooks/${encodeURIComponent(hookId)}/${each}`;
          const requests = [
            HttpClientRequest.post(path),
            HttpClientRequest.head(path),
            HttpClientRequest.options(path),
            HttpClientRequest.delete(path),
            HttpClientRequest.post(`${path}/`),
            HttpClientRequest.post(`${path}/more?again=${token}`),
            HttpClientRequest.post(`${path}?key=${KEY}&note=${KEY}`),
            HttpClientRequest.post(`/${path}`),
            HttpClientRequest.post(path.replaceAll("/", "//")),
            HttpClientRequest.post(path.toUpperCase().replace(each.toUpperCase(), each)),
            HttpClientRequest.post(`/${encodeURIComponent(path)}`),
            HttpClientRequest.post(`/api/hooks/${each}`),
            HttpClientRequest.get("/elsewhere", {
              headers: { "user-agent": `caller of https://yunoo.test${path} with ${KEY}` },
            }),
          ];
          for (const request of requests) yield* client.execute(request);
        }
      }
    }).pipe(
      Effect.provide(
        HttpRouter.serve(layerCalled, { disableListenLog: true }).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(layerHeld),
          Layer.provideMerge(Observability.layer),
          Layer.provide(ServerConfig.layer({ ...config, logLevel: "Info" })),
          Layer.provide(ResourceAttribution.layer),
          Layer.provide(LogMask.layer),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
      Effect.scoped,
    );
    const files = yield* FileSystem.FileSystem;
    const traced = yield* files.readFileString(config.serverTracePath);
    const logged = NodeUtil.inspect(yield* TestConsole.logLines, {
      depth: null,
      maxArrayLength: null,
      maxStringLength: null,
    });
    for (const [name, text, how] of [
      ["traces", traced, "take [withheld]"],
      ["logs", logged, "A call failed"],
    ] as const) {
      // What tells which address was called, and how it ended, stays.
      for (const kept of ["auto-a1", "wf-inbound.push", "/elsewhere", "404", how]) {
        assert.isTrue(text.includes(kept), `${name} say ${kept}`);
      }
      const found = SECRETS.flatMap((secret) => {
        const at = text.indexOf(secret);
        return at === -1 ? [] : [text.slice(Math.max(0, at - 80), at + secret.length)];
      });
      assert.deepStrictEqual(found, [], name);
    }
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-hook-secrecy-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.merge(TestConsole.layer),
      ),
    ),
  ),
);
