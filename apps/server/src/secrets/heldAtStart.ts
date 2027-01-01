// What the server reads of its secrets before it logs or opens anything else.
import { isStoredSecret, SECRET_COLUMNS, storedSecretsOf } from "@yunoo/shared/heldSecrets";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import type * as SqlClient from "effect/sql/SqlClient";

const orWhenGone =
  <Value>(value: Value) =>
  <A, R>(effect: Effect.Effect<A, PlatformError.PlatformError, R>) =>
    Effect.catchIf(
      effect,
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed(value),
    );

/** The secrets kept in `directory`; not `isWhole` when one of them could not be read. */
export const storedSecrets = Effect.fnUntraced(function* (directory: string) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* files.readDirectory(directory).pipe(orWhenGone<ReadonlyArray<string>>([]));
  const read = yield* Effect.forEach(
    names.filter(isStoredSecret),
    (name) =>
      files.readFile(path.join(directory, name)).pipe(
        Effect.map((bytes) => storedSecretsOf(bytes, name)),
        orWhenGone<ReadonlyArray<string>>([]),
        Effect.orElseSucceed(() => null),
      ),
    { concurrency: 16 },
  );
  return {
    secrets: read.flatMap((secrets) => secrets ?? []),
    isWhole: read.every((secrets) => secrets !== null),
  };
});

/** The secrets in a database not migrated yet, which can lack the tables and columns of today. */
export const databaseSecrets = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const present = yield* sql<{ readonly table: string; readonly column: string }>`
    SELECT held.name AS "table", field.name AS "column"
    FROM sqlite_schema AS held JOIN pragma_table_info(held.name) AS field
    WHERE held.type = 'table' AND ${sql.in("held.name", Object.keys(SECRET_COLUMNS))}
  `;
  const columns = Object.entries(SECRET_COLUMNS).flatMap(([table, names]) =>
    names
      .filter((name) => present.some((each) => each.table === table && each.column === name))
      .map((name) => `SELECT "${name}" AS secret FROM "${table}" WHERE "${name}" IS NOT NULL`),
  );
  if (columns.length === 0) return [];
  const rows = yield* sql.unsafe<{ readonly secret: string }>(columns.join(" UNION ALL "));
  return rows.map(({ secret }) => secret);
});
