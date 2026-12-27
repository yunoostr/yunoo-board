import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as WebhookIntake from "../WebhookIntake.ts";

/** Reads the calls to these addresses, and to no other. */
export const layerKnownAddresses = (
  addresses: ReadonlyArray<{ readonly hookId: string; readonly token: string }>,
) =>
  WebhookIntake.layer.pipe(
    Layer.provide(
      Layer.effectDiscard(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE automation_hooks (hook_id TEXT, token TEXT)`;
          yield* sql`CREATE TABLE workflow_hooks (hook_id TEXT, token TEXT)`;
          yield* sql`CREATE TABLE automation_tasks (task_id TEXT, webhook_token TEXT)`;
          for (const { hookId, token } of addresses) {
            yield* sql`INSERT INTO workflow_hooks VALUES (${hookId}, ${token})`;
          }
        }),
      ).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
    Layer.provide(NodePlatformCrypto.layerDigest),
  );
