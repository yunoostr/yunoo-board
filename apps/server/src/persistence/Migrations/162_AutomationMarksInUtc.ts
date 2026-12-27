import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const Ids = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeIds = Schema.decodeEffect(Ids);
const encodeIds = Schema.encodeEffect(Ids);

/** As it is for what is no date, such as the empty mark of a source that had nothing. */
const inUtc = (date: string) =>
  Option.match(DateTime.make(date), { onNone: () => date, onSome: DateTime.formatIso });

/** An address, or an address and the date it was looked at: `url@date`. */
const idInUtc = (id: string) => {
  const cut = id.lastIndexOf("@") + 1;
  const date = id.slice(cut);
  return cut > 0 && /^\d{4}-\d{2}-\d{2}T/.test(date) ? `${id.slice(0, cut)}${inUtc(date)}` : id;
};
/** One that cannot be read stays as it is: it must not keep the server from starting. */
const idsInUtc = (json: string) =>
  decodeIds(json).pipe(
    Effect.flatMap((ids) => encodeIds(ids.map(idInUtc))),
    Effect.orElseSucceed(() => json),
  );

/**
 * How far each source was read, which was in the words of its service, such as
 * `2026-12-23T09:02:00.000-08:00`. Items are now read in UTC and compared with it as text.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const watches = yield* sql<{ readonly id: string; readonly at: string; readonly ids: string }>`
    SELECT automation_id AS "id", marker_at AS "at", marker_ids_json AS "ids"
    FROM automation_watches
  `;
  for (const { id, at, ids } of watches) {
    yield* sql`
      UPDATE automation_watches
      SET marker_at = ${inUtc(at)}, marker_ids_json = ${yield* idsInUtc(ids)}
      WHERE automation_id = ${id}
    `;
  }
  const sources = yield* sql<{
    readonly id: string;
    readonly source: string;
    readonly at: string;
    readonly ids: string;
    readonly looked: string;
    readonly knownAt: string;
  }>`
    SELECT automation_id AS "id", source, marker_at AS "at", marker_ids_json AS "ids",
           looked_json AS "looked", known_at AS "knownAt"
    FROM automation_watch_sources
  `;
  for (const { id, source, at, ids, looked, knownAt } of sources) {
    yield* sql`
      UPDATE automation_watch_sources
      SET marker_at = ${inUtc(at)}, marker_ids_json = ${yield* idsInUtc(ids)},
        looked_json = ${yield* idsInUtc(looked)}, known_at = ${inUtc(knownAt)}
      WHERE automation_id = ${id} AND source = ${source}
    `;
  }
  const baselines = yield* sql<{ readonly id: string; readonly at: string }>`
    SELECT automation_id AS "id", at FROM automation_baselines
  `;
  for (const { id, at } of baselines) {
    yield* sql`UPDATE automation_baselines SET at = ${inUtc(at)} WHERE automation_id = ${id}`;
  }
});
